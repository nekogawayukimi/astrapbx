import { createHash } from 'node:crypto';

/** Lignes realtime PJSIP (schéma officiel Asterisk : ps_endpoints, ps_auths, ps_aors, ps_registrations, ps_endpoint_id_ips). */
export interface RealtimeRows {
  endpoints: Record<string, string | number | null>[];
  auths: Record<string, string | number | null>[];
  aors: Record<string, string | number | null>[];
  registrations: Record<string, string | number | null>[];
  identifies: Record<string, string | number | null>[];
}

export const REALM = 'astrapbx';
export const md5Cred = (user: string, password: string, realm = REALM) => createHash('md5').update(`${user}:${realm}:${password}`).digest('hex');

const codecMap: Record<string, string> = { opus: 'opus', g722: 'g722', alaw: 'alaw', ulaw: 'ulaw', g729: 'g729' };

export interface RtExtension {
  number: string; name: string; callClass: string; codecs: string[]; transport: string; srtp: boolean; maxContacts: number;
  cli: string | null; cliHidden: boolean; callPin: string | null; mohClass: string | null; pickupGroup: number | null;
  mailbox: string | null; sipPassword: string;
  devices: { endpoint: string; password: string; transport: string; srtp: boolean }[];
}
export interface RtTrunk {
  endpoint: string; type: 'registration' | 'ip'; host: string; port: number; transport: string; username: string | null; password: string | null;
  fromUser: string | null; fromDomain: string | null; codecs: string[]; dtmf: string; enabled: boolean;
}

function endpointRow(id: string, opts: { context: string; codecs: string[]; transport: string; srtp: boolean; callerid?: string; aors: string; auth?: string; mailbox?: string | null; vars?: string; mohClass?: string | null; pickupGroup?: number | null; dtmf?: string; outboundAuth?: string; fromUser?: string | null; fromDomain?: string | null; trunk?: boolean }) {
  return {
    id, transport: `transport-${opts.transport === 'wss' ? 'wss' : opts.transport}`, aors: opts.aors, auth: opts.auth ?? null,
    outbound_auth: opts.outboundAuth ?? null, context: opts.context, disallow: 'all', allow: opts.codecs.map((c) => codecMap[c] ?? c).join(','),
    direct_media: 'no', rtp_symmetric: 'yes', force_rport: 'yes', rewrite_contact: 'yes', ice_support: opts.transport === 'wss' ? 'yes' : 'no',
    media_encryption: opts.srtp ? 'sdes' : 'no', media_encryption_optimistic: opts.srtp && opts.transport !== 'tls' ? 'yes' : 'no',
    dtmf_mode: opts.dtmf ?? 'rfc4733', callerid: opts.callerid ?? null, mailboxes: opts.mailbox ? `${opts.mailbox}@default` : null,
    set_var: opts.vars ?? null, moh_suggest: opts.mohClass ?? 'default', named_call_group: opts.pickupGroup ? `g${opts.pickupGroup}` : null,
    named_pickup_group: opts.pickupGroup ? `g${opts.pickupGroup}` : null, device_state_busy_at: opts.trunk ? null : 1, allow_transfer: 'yes',
    from_user: opts.fromUser ?? null, from_domain: opts.fromDomain ?? null, send_pai: 'yes', trust_id_inbound: opts.trunk ? 'yes' : 'no',
    language: 'fr', webrtc: opts.transport === 'wss' ? 'yes' : 'no', timers: 'yes', '100rel': 'yes',
  };
}

export function buildRealtime(extensions: RtExtension[], trunks: RtTrunk[]): RealtimeRows {
  const rows: RealtimeRows = { endpoints: [], auths: [], aors: [], registrations: [], identifies: [] };
  for (const e of extensions) {
    const vars = [`ASTRAPBX_EXT=${e.number}`, ...(e.cli ? [`ASTRAPBX_CLI=${e.cli}`] : []), ...(e.cliHidden ? ['ASTRAPBX_CLIR=1'] : []), ...(e.callPin ? [`ASTRAPBX_PIN=${e.callPin}`] : [])].join(';');
    const context = `astrapbx-from-ext-${e.callClass}`;
    const ids = [{ endpoint: e.number, password: e.sipPassword, transport: e.transport, srtp: e.srtp, max: e.maxContacts }, ...e.devices.map((d) => ({ ...d, max: 1 }))];
    for (const d of ids) {
      rows.endpoints.push(endpointRow(d.endpoint, { context, codecs: e.codecs, transport: d.transport, srtp: d.srtp, callerid: `"${e.name.replace(/"/g, '')}" <${e.number}>`, aors: d.endpoint, auth: d.endpoint, mailbox: e.mailbox, vars, mohClass: e.mohClass, pickupGroup: e.pickupGroup }));
      rows.auths.push({ id: d.endpoint, auth_type: 'digest', username: d.endpoint, realm: REALM, md5_cred: md5Cred(d.endpoint, d.password), password: null });
      rows.aors.push({ id: d.endpoint, max_contacts: d.max, remove_existing: 'yes', remove_unavailable: 'yes', qualify_frequency: 60, minimum_expiration: 60, default_expiration: 300, maximum_expiration: 3600, mailboxes: e.mailbox ? `${e.mailbox}@default` : null, support_path: 'yes' });
    }
  }
  for (const t of trunks.filter((x) => x.enabled)) {
    const uri = `sip:${t.host}:${t.port}`;
    const auth = t.username && t.password ? `${t.endpoint}-auth` : undefined;
    rows.endpoints.push(endpointRow(t.endpoint, { context: 'astrapbx-from-trunk', codecs: t.codecs, transport: t.transport, srtp: false, aors: t.endpoint, outboundAuth: auth, dtmf: t.dtmf === 'info' ? 'info' : t.dtmf === 'inband' ? 'inband' : 'rfc4733', fromUser: t.fromUser ?? t.username, fromDomain: t.fromDomain ?? t.host, trunk: true }));
    rows.aors.push({ id: t.endpoint, contact: uri, qualify_frequency: 30, max_contacts: 1, remove_existing: null, remove_unavailable: null, minimum_expiration: null, default_expiration: null, maximum_expiration: null, mailboxes: null, support_path: null });
    if (auth) rows.auths.push({ id: auth, auth_type: 'digest', username: t.username, realm: null, md5_cred: null, password: t.password });
    if (t.type === 'registration' && auth) {
      rows.registrations.push({ id: t.endpoint, transport: `transport-${t.transport}`, outbound_auth: auth, server_uri: uri, client_uri: `sip:${t.username}@${t.host}`, contact_user: t.username, retry_interval: 60, forbidden_retry_interval: 600, fatal_retry_interval: 600, expiration: 3600, line: 'yes', endpoint: t.endpoint });
    } else {
      rows.identifies.push({ id: t.endpoint, endpoint: t.endpoint, match: t.host });
    }
  }
  return rows;
}
