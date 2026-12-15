import { EventEmitter } from 'node:events';
import type { AmiMessage } from './ami.js';

export type CallState = 'ringing' | 'up' | 'hold' | 'transfer';
export interface LiveChannel { name: string; uniqueid: string; linkedid: string; num: string; cidName: string; exten: string; context: string; state: string; createdAt: number; onHold: boolean; app?: string }
export interface LiveCall {
  id: string; from: { num: string; name: string }; to: { num: string; name: string }; via: string;
  startedAt: number; answeredAt: number | null; state: CallState; channel: string; channels: string[]; queue?: string; codec?: string;
}
export interface EndpointState { endpoint: string; status: 'registered' | 'inuse' | 'ringing' | 'offline' | 'unavailable'; contacts: { uri: string; userAgent?: string; rttMs?: number; ip?: string }[]; updatedAt: number }
export interface TrunkState { endpoint: string; status: 'registered' | 'rejected' | 'unreachable' | 'online' | 'unknown'; lastCode?: string; since: number }
export interface QueueMemberState { iface: string; name: string; status: 'available' | 'inuse' | 'ringing' | 'paused' | 'offline'; paused: boolean; pausedReason?: string; callsTaken: number; lastCall: number; dynamic: boolean }
export interface QueueState { name: string; waiting: { channel: string; caller: string; name: string; since: number; position: number }[]; members: QueueMemberState[]; answered: number; abandoned: number; answeredInSl: number; holdtimeTotal: number }

const devState: Record<string, EndpointState['status']> = { NOT_INUSE: 'registered', INUSE: 'inuse', BUSY: 'inuse', RINGING: 'ringing', RINGINUSE: 'inuse', ONHOLD: 'inuse', UNAVAILABLE: 'offline', INVALID: 'offline', UNKNOWN: 'offline' };

/** État en direct d'Asterisk alimenté par les événements AMI (ou par le simulateur). */
export class LiveState extends EventEmitter {
  channels = new Map<string, LiveChannel>();
  calls = new Map<string, LiveCall>();
  endpoints = new Map<string, EndpointState>();
  trunks = new Map<string, TrunkState>();
  queues = new Map<string, QueueState>();
  parked = new Map<string, { slot: string; caller: string; callerName: string; since: number; parker: string }>();
  trunkEndpoints = new Set<string>();
  names = new Map<string, string>(); // numéro → nom (extensions, files, SVI) pour l'affichage
  private dirty = new Set<string>();
  private timer: NodeJS.Timeout | null = null;

  touch(kind: 'calls' | 'endpoints' | 'trunks' | 'queues' | 'parking') {
    this.dirty.add(kind);
    if (!this.timer) this.timer = setTimeout(() => { const k = [...this.dirty]; this.dirty.clear(); this.timer = null; this.emit('changed', k); }, 150);
  }

  resolveName(num: string) { return this.names.get(num) ?? ''; }

  private endpointOf(channel: string) { const m = /^PJSIP\/(.+)-[0-9a-f]+$/.exec(channel); return m?.[1] ?? null; }

  rebuildCall(linkedid: string) {
    const chans = [...this.channels.values()].filter((c) => c.linkedid === linkedid).sort((a, b) => a.createdAt - b.createdAt);
    if (!chans.length) { if (this.calls.delete(linkedid)) this.touch('calls'); return; }
    const first = chans[0];
    const other = chans.find((c) => c !== first && !c.name.startsWith('Local/'));
    const ep = this.endpointOf(first.name);
    const ep2 = other ? this.endpointOf(other.name) : null;
    const via = [ep, ep2].find((e) => e && this.trunkEndpoints.has(e)) ?? null;
    const prev = this.calls.get(linkedid);
    const up = chans.some((c) => c.state === 'Up') && chans.length > 1;
    const toNum = other?.num && other !== first ? (ep2 && !this.trunkEndpoints.has(ep2) ? ep2.replace(/-mob-\d+$/, '') : other.num) : first.exten;
    const call: LiveCall = {
      id: linkedid,
      from: { num: first.num || 'anonymous', name: first.cidName && first.cidName !== '<unknown>' ? first.cidName : this.resolveName(first.num) },
      to: { num: toNum, name: this.resolveName(toNum) || (other?.cidName && other.cidName !== '<unknown>' ? other.cidName : '') },
      via: via ? `trunk:${via}` : 'Interne',
      startedAt: prev?.startedAt ?? first.createdAt,
      answeredAt: prev?.answeredAt ?? (up ? Date.now() : null),
      state: chans.some((c) => c.onHold) ? 'hold' : prev?.state === 'transfer' ? 'transfer' : up ? 'up' : 'ringing',
      channel: first.name, channels: chans.map((c) => c.name), queue: prev?.queue,
    };
    if (call.state === 'up' && !call.answeredAt) call.answeredAt = Date.now();
    this.calls.set(linkedid, call);
    this.touch('calls');
  }

  applyAmi(e: AmiMessage) {
    switch (e.Event) {
      case 'Newchannel':
        this.channels.set(e.Channel, { name: e.Channel, uniqueid: e.Uniqueid, linkedid: e.Linkedid ?? e.Uniqueid, num: e.CallerIDNum, cidName: e.CallerIDName, exten: e.Exten, context: e.Context, state: e.ChannelStateDesc, createdAt: Date.now(), onHold: false });
        this.rebuildCall(e.Linkedid ?? e.Uniqueid); break;
      case 'Newstate': case 'NewCallerid': case 'NewConnectedLine': {
        const c = this.channels.get(e.Channel); if (!c) break;
        c.state = e.ChannelStateDesc ?? c.state; if (e.CallerIDNum && e.Event !== 'NewConnectedLine') c.num = e.CallerIDNum; if (e.CallerIDName && e.Event !== 'NewConnectedLine') c.cidName = e.CallerIDName;
        this.rebuildCall(c.linkedid); break;
      }
      case 'Newexten': { const c = this.channels.get(e.Channel); if (c) { c.app = e.Application; if (c.exten !== e.Exten && /^[0-9+*#]+$/.test(e.Exten)) c.exten = e.Exten; } break; }
      case 'Hangup': { const c = this.channels.get(e.Channel); this.channels.delete(e.Channel); if (c) this.rebuildCall(c.linkedid); break; }
      case 'Hold': case 'Unhold': { const c = this.channels.get(e.Channel); if (c) { c.onHold = e.Event === 'Hold'; this.rebuildCall(c.linkedid); } break; }
      case 'BlindTransfer': case 'AttendedTransfer': { const id = e.TransfererLinkedid; const call = id && this.calls.get(id); if (call) { call.state = 'transfer'; this.touch('calls'); } break; }
      case 'DeviceStateChange': {
        const m = /^PJSIP\/(.+)$/.exec(e.Device ?? ''); if (!m) break;
        const cur = this.endpoints.get(m[1]) ?? { endpoint: m[1], status: 'offline', contacts: [], updatedAt: 0 };
        cur.status = devState[e.State] ?? 'offline'; cur.updatedAt = Date.now();
        this.endpoints.set(m[1], cur); this.touch('endpoints'); break;
      }
      case 'ContactStatus': {
        const ep = e.EndpointName; if (!ep) break;
        const cur = this.endpoints.get(ep) ?? { endpoint: ep, status: 'offline', contacts: [], updatedAt: 0 };
        const uri = e.URI;
        cur.contacts = cur.contacts.filter((c) => c.uri !== uri);
        if (!['Removed', 'Unreachable'].includes(e.ContactStatus)) cur.contacts.push({ uri, userAgent: e.UserAgent, rttMs: e.RoundtripUsec ? Math.round(Number(e.RoundtripUsec) / 1000) : undefined, ip: /@([^:;>]+)/.exec(uri)?.[1] });
        if (cur.contacts.length && cur.status === 'offline') cur.status = 'registered';
        if (!cur.contacts.length && !this.trunkEndpoints.has(ep)) cur.status = 'offline';
        if (this.trunkEndpoints.has(ep)) {
          const t = this.trunks.get(ep);
          const st: TrunkState['status'] = e.ContactStatus === 'Reachable' ? (t?.status === 'registered' ? 'registered' : 'online') : e.ContactStatus === 'Unreachable' ? 'unreachable' : t?.status ?? 'unknown';
          this.setTrunk(ep, st, t?.lastCode);
        }
        cur.updatedAt = Date.now(); this.endpoints.set(ep, cur); this.touch('endpoints');
        this.emit('contact', { endpoint: ep, status: e.ContactStatus });
        break;
      }
      case 'Registry': {
        const ep = (e.Username ?? '').replace(/^sip:/, '').split('@')[0];
        const name = [...this.trunkEndpoints].find((t) => e.Domain?.includes(t) || t === ep || e.Username?.includes(t)) ?? ep;
        const st: TrunkState['status'] = e.Status === 'Registered' ? 'registered' : e.Status === 'Rejected' ? 'rejected' : 'unreachable';
        this.setTrunk(name, st, e.Cause); break;
      }
      case 'QueueCallerJoin': {
        const q = this.queue(e.Queue);
        q.waiting.push({ channel: e.Channel, caller: e.CallerIDNum, name: e.CallerIDName, since: Date.now(), position: Number(e.Position) });
        const call = this.calls.get(e.Linkedid ?? ''); if (call) call.queue = e.Queue;
        this.touch('queues'); break;
      }
      case 'QueueCallerLeave': case 'QueueCallerAbandon': {
        const q = this.queue(e.Queue);
        const w = q.waiting.find((x) => x.channel === e.Channel);
        q.waiting = q.waiting.filter((x) => x.channel !== e.Channel);
        if (e.Event === 'QueueCallerAbandon') q.abandoned++;
        void w; this.touch('queues'); break;
      }
      case 'AgentConnect': {
        const q = this.queue(e.Queue);
        const hold = Number(e.HoldTime ?? 0);
        q.answered++; q.holdtimeTotal += hold; if (hold <= (this.serviceLevels.get(e.Queue) ?? 20)) q.answeredInSl++;
        this.touch('queues'); break;
      }
      case 'QueueMemberAdded': case 'QueueMemberStatus': case 'QueueMemberPause': case 'QueueMember': {
        const q = this.queue(e.Queue);
        const iface = e.Interface ?? e.Location;
        let m = q.members.find((x) => x.iface === iface);
        if (!m) { m = { iface, name: e.MemberName ?? e.Name ?? iface, status: 'offline', paused: false, callsTaken: 0, lastCall: 0, dynamic: e.Membership === 'dynamic' }; q.members.push(m); }
        m.paused = e.Paused === '1'; m.pausedReason = e.PausedReason || undefined;
        m.callsTaken = Number(e.CallsTaken ?? m.callsTaken); m.lastCall = Number(e.LastCall ?? 0) * 1000;
        const st = Number(e.Status);
        m.status = m.paused ? 'paused' : st === 1 ? 'available' : st === 2 || st === 3 ? 'inuse' : st === 6 || st === 7 ? 'ringing' : st === 0 ? 'available' : 'offline';
        this.touch('queues'); break;
      }
      case 'QueueMemberRemoved': { const q = this.queue(e.Queue); q.members = q.members.filter((x) => x.iface !== e.Interface); this.touch('queues'); break; }
      case 'ParkedCall': this.parked.set(e.ParkingSpace, { slot: e.ParkingSpace, caller: e.ParkeeCallerIDNum, callerName: e.ParkeeCallerIDName, since: Date.now(), parker: e.ParkerDialString ?? '' }); this.touch('parking'); break;
      case 'UnParkedCall': case 'ParkedCallGiveUp': case 'ParkedCallTimeOut': this.parked.delete(e.ParkingSpace); this.touch('parking'); break;
    }
  }

  serviceLevels = new Map<string, number>();
  queue(name: string): QueueState {
    let q = this.queues.get(name);
    if (!q) { q = { name, waiting: [], members: [], answered: 0, abandoned: 0, answeredInSl: 0, holdtimeTotal: 0 }; this.queues.set(name, q); }
    return q;
  }
  setTrunk(endpoint: string, status: TrunkState['status'], lastCode?: string) {
    const prev = this.trunks.get(endpoint);
    this.trunks.set(endpoint, { endpoint, status, lastCode: lastCode ?? prev?.lastCode, since: prev?.status === status ? prev.since : Date.now() });
    this.touch('trunks');
  }

  snapshot() {
    return {
      calls: [...this.calls.values()],
      endpoints: Object.fromEntries(this.endpoints),
      trunks: Object.fromEntries(this.trunks),
      queues: [...this.queues.values()],
      parking: [...this.parked.values()],
    };
  }
}
