import { EventEmitter } from 'node:events';
import { AmiClient, type AmiMessage } from './ami.js';
import { AriClient } from './ari.js';
import { LiveState } from './live.js';
import { logger } from '../logger.js';
import type { Env } from '../env.js';

export type SpyMode = 'listen' | 'whisper' | 'barge';

/** Façade unique vers Asterisk : AMI (commandes, événements) et ARI (passerelle push). */
export interface Pbx extends EventEmitter {
  readonly mode: 'ami' | 'mock' | 'off';
  readonly live: LiveState;
  readonly ari: AriClient | null;
  isConnected(): boolean;
  command(cmd: string): Promise<string>;
  dbPut(family: string, key: string, value: string): Promise<void>;
  dbDel(family: string, key: string): Promise<void>;
  hangup(channel: string): Promise<void>;
  redirect(channel: string, exten: string, context?: string): Promise<void>;
  spy(supervisorEndpoint: string, channel: string, mode: SpyMode): Promise<void>;
  queuePause(queue: string, iface: string, paused: boolean, reason?: string): Promise<void>;
  queueMember(queue: string, iface: string, add: boolean, penalty?: number): Promise<void>;
  qualify(endpoint: string): Promise<{ ok: boolean; rttMs?: number; detail: string }>;
  unregister(endpoint: string): Promise<void>;
  notifyMwi(mailbox: string, newCount: number, oldCount: number): Promise<void>;
  close(): void;
}

class AmiPbx extends EventEmitter implements Pbx {
  readonly mode = 'ami' as const;
  readonly live = new LiveState();
  readonly ami: AmiClient;
  readonly ari: AriClient;

  constructor(env: Env) {
    super();
    this.ami = new AmiClient({ host: env.AMI_HOST, port: env.AMI_PORT, username: env.AMI_USER, secret: env.AMI_SECRET });
    this.ami.on('event', (e: AmiMessage) => { this.live.applyAmi(e); this.emit('ami', e); });
    this.ami.on('connected', () => { this.resync().catch((err) => logger.warn({ err }, 'Resynchronisation AMI incomplète')); this.emit('connected'); });
    this.ami.on('disconnected', () => this.emit('disconnected'));
    this.ari = new AriClient({ url: env.ARI_URL, user: env.ARI_USER, password: env.ARI_PASSWORD, app: 'pushgw' });
    this.ami.connect();
    this.ari.connect();
  }
  isConnected() { return this.ami.connected; }

  /** Au (re)démarrage : reconstruit l'état en direct depuis Asterisk. */
  private async resync() {
    const lists = [
      { Action: 'CoreShowChannels' }, { Action: 'PJSIPShowContacts' }, { Action: 'DeviceStateList' },
      { Action: 'PJSIPShowRegistrationsOutbound' }, { Action: 'QueueStatus' }, { Action: 'ParkedCalls' },
    ];
    for (const a of lists) {
      const r = await this.ami.action(a, 15_000).catch(() => null);
      for (const e of r?.events ?? []) {
        if (e.Event === 'CoreShowChannel') this.live.applyAmi({ ...e, Event: 'Newchannel' } as unknown as AmiMessage);
        else if (e.Event === 'ContactList') this.live.applyAmi({ Event: 'ContactStatus', EndpointName: e.Endpoint, URI: e.Uri, ContactStatus: e.Status === 'Reachable' || e.Status === 'NonQualified' ? 'Reachable' : e.Status, UserAgent: e.UserAgent, RoundtripUsec: e.RoundtripUsec });
        else if (e.Event === 'DeviceStateChange') this.live.applyAmi(e);
        else if (e.Event === 'OutboundRegistrationDetail') this.live.setTrunk(e.ObjectName, e.Status === 'Registered' ? 'registered' : e.Status === 'Rejected' ? 'rejected' : 'unreachable');
        else if (e.Event === 'QueueMember') this.live.applyAmi(e);
        else if (e.Event === 'QueueEntry') this.live.applyAmi({ ...e, Event: 'QueueCallerJoin' } as unknown as AmiMessage);
        else if (e.Event === 'ParkedCall') this.live.applyAmi(e);
      }
    }
    for (const c of this.live.channels.values()) this.live.rebuildCall(c.linkedid);
  }

  async command(cmd: string) {
    const r = await this.ami.action({ Action: 'Command', Command: cmd }, 30_000);
    if (r.Response === 'Error') throw new Error(`« ${cmd} » refusée par Asterisk : ${(r.Output ?? r.Message ?? '').trim().slice(0, 300)}`);
    return r.Output ?? '';
  }
  async dbPut(family: string, key: string, value: string) { await this.ami.action({ Action: 'DBPut', Family: family, Key: key, Val: value }); }
  async dbDel(family: string, key: string) { await this.ami.action({ Action: 'DBDel', Family: family, Key: key }); }
  async hangup(channel: string) { await this.ami.action({ Action: 'Hangup', Channel: channel, Cause: 16 }); }
  async redirect(channel: string, exten: string, context = 'astrapbx-local') { await this.ami.action({ Action: 'Redirect', Channel: channel, Exten: exten, Context: context, Priority: 1 }); }
  async spy(sup: string, channel: string, mode: SpyMode) {
    const opts = mode === 'whisper' ? 'qw' : mode === 'barge' ? 'qB' : 'q';
    await this.ami.action({ Action: 'Originate', Channel: `PJSIP/${sup}`, Application: 'ChanSpy', Data: `${channel},${opts}`, CallerID: `"Supervision" <${sup}>`, Async: 'true' });
  }
  async queuePause(queue: string, iface: string, paused: boolean, reason?: string) { await this.ami.action({ Action: 'QueuePause', Queue: queue, Interface: iface, Paused: paused ? 'true' : 'false', Reason: reason }); }
  async queueMember(queue: string, iface: string, add: boolean, penalty = 0) {
    await this.ami.action(add ? { Action: 'QueueAdd', Queue: queue, Interface: iface, Penalty: penalty, StateInterface: iface } : { Action: 'QueueRemove', Queue: queue, Interface: iface });
  }
  async qualify(endpoint: string) {
    const start = Date.now();
    const out = await this.command(`pjsip qualify ${endpoint}`).catch((e: Error) => e.message);
    await new Promise((r) => setTimeout(r, 1500));
    const st = this.live.endpoints.get(endpoint);
    const c = st?.contacts[0];
    return { ok: !!c, rttMs: c?.rttMs ?? (c ? Date.now() - start : undefined), detail: out.trim() || (c ? 'OPTIONS : 200 OK' : 'Aucune réponse aux OPTIONS') };
  }
  async unregister(endpoint: string) {
    await this.command(`pjsip delete contact ${endpoint}`).catch(() => {});
    for (const c of this.live.channels.values()) if (c.name.startsWith(`PJSIP/${endpoint}-`)) await this.hangup(c.name).catch(() => {});
  }
  async notifyMwi(mailbox: string, n: number, o: number) { await this.ami.action({ Action: 'MWIUpdate', Mailbox: `${mailbox}@default`, NewMessages: n, OldMessages: o }).catch(() => {}); }
  close() { this.ami.close(); this.ari.close(); }
}

/** Sans Asterisk : les commandes sont ignorées (installation, tests). */
class OffPbx extends EventEmitter implements Pbx {
  readonly mode: 'off' | 'mock' = 'off';
  readonly live = new LiveState();
  readonly ari = null;
  commands: string[] = [];
  db = new Map<string, string>();
  isConnected() { return false; }
  async command(cmd: string) { this.commands.push(cmd); return ''; }
  async dbPut(f: string, k: string, v: string) { this.db.set(`${f}/${k}`, v); }
  async dbDel(f: string, k: string) { this.db.delete(`${f}/${k}`); }
  async hangup(channel: string) {
    for (const [id, call] of this.live.calls) if (call.channels.includes(channel) || call.id === channel) this.live.calls.delete(id);
    this.live.touch('calls');
  }
  async redirect(channel: string) { const call = [...this.live.calls.values()].find((c) => c.channel === channel); if (call) { call.state = 'transfer'; this.live.touch('calls'); } }
  async spy() { /* rien */ }
  async queuePause(queue: string, iface: string, paused: boolean, reason?: string) {
    const m = this.live.queue(queue).members.find((x) => x.iface === iface);
    if (m) { m.paused = paused; m.pausedReason = reason; m.status = paused ? 'paused' : 'available'; this.live.touch('queues'); }
  }
  async queueMember(queue: string, iface: string, add: boolean) {
    const q = this.live.queue(queue);
    if (add && !q.members.some((m) => m.iface === iface)) q.members.push({ iface, name: iface, status: 'available', paused: false, callsTaken: 0, lastCall: 0, dynamic: true });
    if (!add) q.members = q.members.filter((m) => m.iface !== iface);
    this.live.touch('queues');
  }
  async qualify(endpoint: string) {
    const t = this.live.trunks.get(endpoint);
    const ok = this.mode === 'mock' ? t?.status !== 'rejected' && t?.status !== 'unreachable' : false;
    return { ok, rttMs: ok ? 18 + Math.round(Math.random() * 20) : undefined, detail: ok ? 'OPTIONS : 200 OK' : this.mode === 'mock' ? `OPTIONS : ${t?.lastCode ?? 'pas de réponse'}` : 'Asterisk non connecté' };
  }
  async unregister(endpoint: string) { this.live.endpoints.delete(endpoint); this.live.touch('endpoints'); }
  async notifyMwi() { /* rien */ }
  close() { /* rien */ }
}

export class MockPbx extends OffPbx {
  override readonly mode = 'mock' as const;
  override isConnected() { return true; }
}

export function createPbx(env: Env): Pbx {
  if (env.ASTERISK_MODE === 'ami') return new AmiPbx(env);
  if (env.ASTERISK_MODE === 'mock') return new MockPbx();
  return new OffPbx();
}
export type { OffPbx };
