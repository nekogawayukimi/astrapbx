import type { PbxSnapshot } from './types.js';
import { esc, queueName, rbtClass, mohName, soundPath } from './dialplan.js';

const HEADER = '; Fichier généré par AstraPBX — NE PAS MODIFIER À LA MAIN.\n';

export function generateQueues(snap: PbxSnapshot): string {
  const out = [HEADER];
  for (const q of snap.queues) {
    out.push(`[${queueName(q)}]`, `; ${esc(q.name)} (${q.number})`, `strategy = ${q.strategy}`, `timeout = 15`, `retry = 3`,
      `wrapuptime = ${q.wrapupSec}`, `servicelevel = ${q.serviceLevelSec}`, `maxlen = 0`, `joinempty = yes`, `leavewhenempty = no`,
      `ringinuse = no`, `announce-frequency = ${q.announcePosition || q.announceHoldtime ? 60 : 0}`,
      `announce-position = ${q.announcePosition ? 'yes' : 'no'}`, `announce-holdtime = ${q.announceHoldtime ? 'once' : 'no'}`,
      `musicclass = ${mohName(snap, q.mohClassId) ?? 'default'}`, 'setinterfacevar = yes', 'setqueueentryvar = yes');
    for (const m of q.members.filter((x) => !x.dynamic)) {
      const e = snap.extensions.find((x) => x.id === m.extensionId);
      if (e) out.push(`member => PJSIP/${e.number},${m.penalty},${esc(e.name)},PJSIP/${e.number}`);
    }
    out.push('');
  }
  return out.join('\n');
}

export function generateVoicemail(snap: PbxSnapshot): string {
  const out = [HEADER, '[default]'];
  for (const b of snap.voicemailBoxes) {
    const opts = [`attach=${b.attachAudio ? 'yes' : 'no'}`, `delete=${b.deleteAfterEmail ? 'yes' : 'no'}`, `maxmsg=${b.maxMessages}`, `maxsecs=${b.maxMessageSec}`, 'tz=europe', 'saycid=yes', 'envelope=no'];
    out.push(`${b.mailbox} => ${b.pin.replace(/[^0-9]/g, '')},${esc(b.name)},${b.email ? esc(b.email) : ''},,${opts.join('|')}`);
  }
  return out.join('\n') + '\n';
}

export const DEFAULT_MOH_DIR = '/var/lib/asterisk/moh/astrapbx';
export const DEFAULT_KEYS_DIR = '/etc/asterisk/keys';
export function mohDirectory(name: string, base = DEFAULT_MOH_DIR) { return `${base.replace(/\/$/, '')}/${name}`; }

export function generateMoh(snap: PbxSnapshot): string {
  const out = [HEADER];
  for (const m of snap.mohClasses) {
    out.push(`[${m.name}]`);
    if (m.mode === 'stream' && m.streamUrl) {
      out.push('mode = custom', `application = /usr/bin/ffmpeg -loglevel quiet -i ${esc(m.streamUrl).replace(/\s/g, '')} -ar 8000 -ac 1 -f s16le -`, 'format = slin');
    } else {
      out.push('mode = files', `directory = ${mohDirectory(m.name, snap.paths?.mohDir)}`, `sort = ${m.sort === 'random' ? 'random' : 'alpha'}`);
    }
    out.push('');
  }
  // Une classe par son de RBT (EF-102) : jouée à l'appelant pendant la sonnerie avec Dial(...,m(classe))
  const rbtIds = new Set<number>();
  for (const r of snap.inboundRoutes) if (r.rbtSoundId) rbtIds.add(r.rbtSoundId);
  for (const g of snap.ringGroups) if (g.rbtSoundId) rbtIds.add(g.rbtSoundId);
  for (const e of snap.extensions) if (e.rbtSoundId) rbtIds.add(e.rbtSoundId);
  for (const id of rbtIds) out.push(`[${rbtClass(id)}]`, 'mode = files', `directory = ${mohDirectory(rbtClass(id), snap.paths?.mohDir)}`, '');
  return out.join('\n');
}

/** Liste des fichiers à placer dans chaque dossier de MOH : { dossier: [fichiers source] } */
export function mohFileLayout(snap: PbxSnapshot): Record<string, string[]> {
  const layout: Record<string, string[]> = {};
  const file = (id: number) => snap.sounds.find((s) => s.id === id)?.file;
  for (const m of snap.mohClasses) if (m.mode === 'files') layout[mohDirectory(m.name, snap.paths?.mohDir)] = m.soundIds.map(file).filter(Boolean) as string[];
  const rbt = [...snap.inboundRoutes, ...snap.ringGroups, ...snap.extensions].map((x) => x.rbtSoundId).filter(Boolean) as number[];
  for (const id of new Set(rbt)) layout[mohDirectory(rbtClass(id), snap.paths?.mohDir)] = [file(id)].filter(Boolean) as string[];
  return layout;
}

const fcode = (snap: PbxSnapshot, key: string, def: string) => snap.featureCodes.find((c) => c.key === key && c.enabled)?.code ?? def;

export function generateFeatures(snap: PbxSnapshot): string {
  const tr = snap.settings.transfer;
  const xferMoh = mohName(snap, tr.mohClassId);
  return [HEADER, '[general]', `transferdigittimeout = 3`, `atxfernoanswertimeout = ${tr.attendedTimeoutSec}`, 'atxferdropcall = no', 'atxferloopdelay = 10', 'atxfercallbackretries = 2',
    'xfersound = beep', 'xferfailsound = beeperr', ...(xferMoh ? [`transferdialattempts = 3`] : []), '',
    '[featuremap]', `blindxfer = ${fcode(snap, 'blind_transfer', '##')}`, `atxfer = ${fcode(snap, 'attended_transfer', '*2')}`,
    `automixmon = ${fcode(snap, 'record_on_demand', '*1')}`, 'disconnect = *0', ''].join('\n');
}

export function generateParking(snap: PbxSnapshot): string {
  const p = snap.settings.parking;
  return [HEADER, '[general]', 'parkeddynamic = no', '', '[default]', `parkext = ${p.lot}`, `parkpos = ${p.first}-${p.last}`, 'context = parkedcalls',
    `parkingtime = ${p.timeoutSec}`, 'comebacktoorigin = yes', 'comebackdialtime = 30', 'courtesytone = beep', 'parkedplay = caller',
    `parkedmusicclass = ${mohName(snap, p.mohClassId) ?? 'default'}`, 'findslot = next', ''].join('\n');
}

export function generateConfbridge(snap: PbxSnapshot): string {
  const out = [HEADER, '[astrapbx_bridge]', 'type = bridge', 'max_members = 50', 'record_conference = no', '',
    '[astrapbx_user]', 'type = user', 'announce_user_count = yes', 'music_on_hold_when_empty = yes', 'dsp_drop_silence = yes', '',
    '[astrapbx_menu]', 'type = menu', '*1 = toggle_mute', '*2 = leave_conference', '*3 = admin_toggle_conference_lock', ''];
  for (const c of snap.conferenceRooms) {
    out.push(`[astrapbx_room_${c.number}]`, 'type = user', ...(c.pin ? [`pin = ${c.pin.replace(/[^0-9]/g, '')}`] : []), '');
    out.push(`[astrapbx_bridge_${c.number}]`, 'type = bridge', `max_members = ${c.maxMembers}`, '');
  }
  return out.join('\n');
}

export function generatePjsipTransports(snap: PbxSnapshot): string {
  const s = snap.settings.sip;
  const ext = s.externalIp ? [`external_media_address = ${s.externalIp}`, `external_signaling_address = ${s.externalIp}`, 'local_net = 10.0.0.0/8', 'local_net = 172.16.0.0/12', 'local_net = 192.168.0.0/16'] : [];
  const keys = (snap.paths?.keysDir ?? DEFAULT_KEYS_DIR).replace(/\/$/, '');
  return [HEADER,
    '[transport-udp]', 'type = transport', 'protocol = udp', `bind = 0.0.0.0:${s.udpPort}`, ...ext, '',
    '[transport-tcp]', 'type = transport', 'protocol = tcp', `bind = 0.0.0.0:${s.udpPort}`, ...ext, '',
    '[transport-tls]', 'type = transport', 'protocol = tls', `bind = 0.0.0.0:${s.tlsPort}`, `cert_file = ${keys}/astrapbx.crt`,
    `priv_key_file = ${keys}/astrapbx.key`, 'method = tlsv1_2', ...ext, '',
    '[transport-wss]', 'type = transport', 'protocol = wss', 'bind = 0.0.0.0', '',
    '[global]', 'type = global', `user_agent = AstraPBX`, 'endpoint_identifier_order = ip,username,anonymous', ''].join('\n');
}

export function generateRtp(snap: PbxSnapshot): string {
  const s = snap.settings.sip;
  const stun = snap.settings.stun[0]?.replace(/^stuns?:/, '');
  return [HEADER, '[general]', `rtpstart = ${s.rtpStart}`, `rtpend = ${s.rtpEnd}`, 'icesupport = yes', ...(stun ? [`stunaddr = ${stun}`] : []), ''].join('\n');
}

void soundPath;
