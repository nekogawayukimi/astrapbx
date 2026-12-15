import { prisma } from '../db.js';
import { queueName } from '@astrapbx/asterisk-gen';
import type { Pbx } from './pbx.js';

/**
 * Simulateur de démonstration (ASTERISK_MODE=mock) : postes enregistrés, appels qui arrivent et se terminent,
 * files et trunks, pour utiliser la console sans Asterisk. N'écrit jamais en base hors CDR de démonstration.
 */
export async function startSimulator(pbx: Pbx) {
  const live = pbx.live;
  const refresh = async () => {
    const [exts, devices, trunks, queues] = await Promise.all([
      prisma.extension.findMany(), prisma.device.findMany({ where: { revokedAt: null } }), prisma.trunk.findMany(),
      prisma.queue.findMany({ include: { members: { include: { extension: true } } } }),
    ]);
    for (const e of exts) {
      live.names.set(e.number, e.name);
      if (!live.endpoints.has(e.number)) {
        const on = Number(e.number) % 9 !== 0;
        live.endpoints.set(e.number, { endpoint: e.number, status: on ? 'registered' : 'offline', contacts: on ? [{ uri: `sip:${e.number}@10.0.12.${Number(e.number) % 200}:5060`, userAgent: 'Yealink T54W 96.86', rttMs: 12 + (Number(e.number) % 30), ip: `10.0.12.${Number(e.number) % 200}` }] : [], updatedAt: Date.now() });
      }
    }
    for (const d of devices) if (d.fcmToken && !live.endpoints.has(d.endpointId)) live.endpoints.set(d.endpointId, { endpoint: d.endpointId, status: 'registered', contacts: [{ uri: `sip:${d.endpointId}@100.64.3.9:41122;transport=tls`, userAgent: `AsterPhone ${d.appVersion ?? '1.0'}`, rttMs: 48, ip: '100.64.3.9' }], updatedAt: Date.now() });
    for (const t of trunks) {
      live.trunkEndpoints.add(t.endpoint);
      if (!live.trunks.has(t.endpoint)) live.setTrunk(t.endpoint, t.enabled ? (/secours|backup/i.test(t.name) ? 'rejected' : t.type === 'registration' ? 'registered' : 'online') : 'unknown', /secours|backup/i.test(t.name) ? '403 Forbidden' : '200 OK');
    }
    for (const q of queues) {
      const st = live.queue(queueName(q));
      live.serviceLevels.set(queueName(q), q.serviceLevelSec);
      for (const m of q.members) {
        if (!st.members.some((x) => x.iface === `PJSIP/${m.extension.number}`) && (!m.dynamic || Number(m.extension.number) % 2 === 0)) st.members.push({ iface: `PJSIP/${m.extension.number}`, name: m.extension.name, status: 'available', paused: false, callsTaken: Math.floor(Math.random() * 30), lastCall: 0, dynamic: m.dynamic });
      }
      if (!st.answered) { st.answered = 40 + Math.floor(Math.random() * 60); st.abandoned = Math.floor(Math.random() * 8); st.answeredInSl = Math.floor(st.answered * 0.82); st.holdtimeTotal = st.answered * 25; }
    }
    live.touch('endpoints'); live.touch('trunks'); live.touch('queues');
  };
  await refresh();
  setInterval(() => void refresh().catch(() => {}), 15_000).unref();

  const callers = [['Client externe', '+33612487790'], ['Fournisseur', '+33472105518'], ['', 'anonymous'], ['Cabinet Martin', '+33145228703'], ['Mairie', '+33388001122']];
  let seq = 1;
  const tick = async () => {
    const exts = await prisma.extension.findMany({ take: 50 });
    const queues = await prisma.queue.findMany();
    const trunks = [...live.trunks.values()].filter((t) => t.status !== 'rejected');
    if (live.calls.size < 8 && exts.length >= 2 && Math.random() < 0.6) {
      const id = `${Math.floor(Date.now() / 1000)}.${seq++}`;
      const internal = Math.random() < 0.35 || !trunks.length;
      const a = exts[Math.floor(Math.random() * exts.length)];
      const b = exts[Math.floor(Math.random() * exts.length)];
      const c = callers[Math.floor(Math.random() * callers.length)];
      const q = !internal && queues.length && Math.random() < 0.5 ? queues[Math.floor(Math.random() * queues.length)] : null;
      const call = {
        id, from: internal ? { num: a.number, name: a.name } : { num: c[1], name: c[0] || 'Numéro masqué' },
        to: q ? { num: q.number, name: q.name } : { num: b.number, name: b.name }, via: internal ? 'Interne' : `trunk:${trunks[0].endpoint}`,
        startedAt: Date.now(), answeredAt: null as number | null, state: 'ringing' as const, channel: `PJSIP/${internal ? a.number : trunks[0]?.endpoint}-${id.replace('.', '')}`, channels: [] as string[], queue: q ? queueName(q) : undefined,
      };
      call.channels = [call.channel];
      live.calls.set(id, call);
      if (q) { const st = live.queue(queueName(q)); st.waiting.push({ channel: call.channel, caller: call.from.num, name: call.from.name, since: Date.now(), position: st.waiting.length + 1 }); live.touch('queues'); }
      live.touch('calls');
      const ringMs = 3000 + Math.random() * 15000;
      setTimeout(() => {
        const cur = live.calls.get(id); if (!cur) return;
        Object.assign(cur, { state: 'up', answeredAt: Date.now() });
        if (q) { const st = live.queue(queueName(q)); st.waiting = st.waiting.filter((w) => w.channel !== call.channel); st.answered++; st.answeredInSl++; }
        live.touch('calls'); live.touch('queues');
        setTimeout(async () => {
          if (!live.calls.has(id)) return;
          live.calls.delete(id); live.touch('calls');
          const dur = Math.round((Date.now() - call.startedAt) / 1000);
          await prisma.cdr.create({ data: { calldate: new Date(call.startedAt), clid: `"${call.from.name}" <${call.from.num}>`, src: call.from.num, dst: call.to.num, dcontext: internal ? 'astrapbx-local' : 'astrapbx-from-trunk', channel: call.channel, dstchannel: `PJSIP/${b.number}-0000${seq}`, lastapp: 'Dial', duration: dur, billsec: Math.max(0, dur - Math.round(ringMs / 1000)), disposition: 'ANSWERED', uniqueid: id, linkedid: id, userfield: q ? `queue:${q.id}` : '' } }).catch(() => {});
        }, 20_000 + Math.random() * 120_000);
      }, ringMs);
    }
  };
  setInterval(() => void tick().catch(() => {}), 6000).unref();
}
