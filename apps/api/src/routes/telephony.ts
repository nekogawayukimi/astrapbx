import { Router } from 'express';
import { z } from 'zod';
import {
  calendarSchema, conferenceRoomSchema, defaultFeatureCodes, didSchema, findFeatureCodeConflicts, frenchHolidays, inboundRouteSchema,
  ivrMenuSchema, mohClassSchema, outboundRouteSchema, queueSchema, ringGroupSchema, trunkSchema, voicemailBoxSchema,
} from '@astrapbx/shared';
import { queueName, simulateOutbound } from '@astrapbx/asterisk-gen';
import type { Prisma } from '@prisma/client';
import { prisma } from '../db.js';
import { HttpError, notFound } from '../errors.js';
import { requirePerm, departmentScope } from '../auth/session.js';
import { audit } from '../audit.js';
import { encrypt, generatePin } from '../crypto.js';
import { crudRouter } from './crud.js';
import { buildPbxSnapshot } from '../services/snapshot.js';
import type { AppContext } from '../context.js';

const id = (v: unknown) => z.coerce.number().int().positive().parse(v);
const slugEndpoint = (name: string) => `trunk-${name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`.slice(0, 40);

/** Modèles d'opérateurs préremplis et modifiables (EF-20). */
export const trunkTemplates = [
  { provider: 'orange-business', label: 'Orange Business (BTIP)', type: 'ip', host: 'btip.orange-business.com', port: 5060, transport: 'udp', codecs: ['alaw'], numberFormat: 'e164', dtmf: 'rfc4733' },
  { provider: 'ovh', label: 'OVHcloud Téléphonie', type: 'registration', host: 'sip3.ovh.fr', port: 5060, transport: 'udp', codecs: ['alaw', 'g722'], numberFormat: 'e164', dtmf: 'rfc4733' },
  { provider: 'sfr', label: 'SFR Business', type: 'ip', host: 'sip.sfrbusinessteam.fr', port: 5060, transport: 'udp', codecs: ['alaw'], numberFormat: 'national', dtmf: 'rfc4733' },
  { provider: 'bouygues', label: 'Bouygues Telecom Entreprises', type: 'registration', host: 'sip.bouyguestelecom-entreprises.fr', port: 5060, transport: 'udp', codecs: ['alaw'], numberFormat: 'e164', dtmf: 'rfc4733' },
  { provider: 'keyyo', label: 'Keyyo', type: 'registration', host: 'keyyo.net', port: 5060, transport: 'udp', codecs: ['alaw', 'ulaw'], numberFormat: 'national', dtmf: 'rfc4733' },
  { provider: 'twilio', label: 'Twilio Elastic SIP', type: 'ip', host: 'example.pstn.twilio.com', port: 5061, transport: 'tls', codecs: ['ulaw', 'alaw'], numberFormat: 'e164', dtmf: 'rfc4733' },
  { provider: 'custom', label: 'Autre opérateur', type: 'registration', host: '', port: 5060, transport: 'udp', codecs: ['alaw', 'ulaw'], numberFormat: 'national', dtmf: 'rfc4733' },
];

export function telephonyRouter(ctx: AppContext) {
  const r = Router();

  // ---------- Trunks (EF-20 à EF-24) ----------
  const trunkPresent = (t: Record<string, unknown>) => {
    const { passwordEnc, ...rest } = t;
    const live = ctx.pbx.live.trunks.get(t.endpoint as string);
    return { ...rest, hasPassword: !!passwordEnc, live: live ?? { status: 'unknown', since: Date.now() } };
  };
  r.get('/trunk-templates', requirePerm('trunks', 'read'), (_req, res) => res.json(trunkTemplates));
  r.use('/trunks', crudRouter({
    model: 'trunk', module: 'trunks', object: 'trunks', schema: trunkSchema, include: { dids: true }, present: trunkPresent,
    toDb: (input, _req, existing) => {
      const { password, ...rest } = input as z.infer<typeof trunkSchema>;
      return { ...rest, ...(existing ? {} : { endpoint: slugEndpoint(rest.name) }), ...(password ? { passwordEnc: encrypt(password) } : password === '' ? { passwordEnc: null } : {}) };
    },
    afterWrite: async (row) => { ctx.pbx.live.trunkEndpoints.add(row.endpoint as string); },
  }));
  r.post('/trunks/:id/test', requirePerm('trunks', 'read'), async (req, res) => {
    const t = await prisma.trunk.findUnique({ where: { id: id(req.params.id) } });
    if (!t) throw notFound('Trunk');
    const result = await ctx.pbx.qualify(t.endpoint);
    await audit(req, 'test', 'trunks', t.id, undefined, result);
    res.json({ ...result, live: ctx.pbx.live.trunks.get(t.endpoint) ?? null });
  });

  // ---------- SDA ----------
  r.use('/dids', crudRouter({ model: 'did', module: 'trunks', object: 'dids', schema: didSchema, include: { trunk: { select: { id: true, name: true } }, inboundRoute: { select: { id: true, name: true } } }, orderBy: { number: 'asc' } }));

  // ---------- Routes entrantes et sortantes ----------
  r.use('/inbound-routes', crudRouter({ model: 'inboundRoute', module: 'routes', object: 'inbound_routes', schema: inboundRouteSchema, include: { dids: true, calendar: { select: { id: true, name: true } } }, orderBy: { priority: 'asc' } }));
  r.post('/outbound-routes/simulate', requirePerm('routes', 'read'), async (req, res) => {
    const { number, extension } = z.object({ number: z.string().min(1).max(30), extension: z.string().min(2).max(6) }).parse(req.body);
    res.json(simulateOutbound(await buildPbxSnapshot(), number, extension));
  });
  r.use('/outbound-routes', crudRouter({ model: 'outboundRoute', module: 'routes', object: 'outbound_routes', schema: outboundRouteSchema, orderBy: { priority: 'asc' } }));

  // ---------- Calendriers (EF-50 à EF-52) ----------
  r.get('/calendars/holidays/:year', requirePerm('calendars', 'read'), (req, res) => res.json(frenchHolidays(z.coerce.number().int().min(2000).max(2100).parse(req.params.year))));
  r.post('/calendars/:id/force', requirePerm('calendars', 'update'), async (req, res) => {
    const { force } = z.object({ force: z.enum(['none', 'open', 'closed']) }).parse(req.body);
    const before = await prisma.timeCalendar.findUnique({ where: { id: id(req.params.id) } });
    if (!before) throw notFound('Calendrier');
    // La bascule manuelle est immédiate : AstDB, sans attendre « Appliquer »
    const c = await prisma.timeCalendar.update({ where: { id: before.id }, data: { force } });
    await ctx.pbx.dbPut(`ASTRAPBX/calendar/${c.id}`, 'force', force).catch(() => {});
    await audit(req, 'force', 'calendars', c.id, { force: before.force }, { force });
    res.json(c);
  });
  r.get('/calendars/:id/state', requirePerm('calendars', 'read'), async (req, res) => {
    const c = await prisma.timeCalendar.findUnique({ where: { id: id(req.params.id) } });
    if (!c) throw notFound('Calendrier');
    res.json({ state: calendarState(c as never, new Date()) });
  });
  r.use('/calendars', crudRouter({ model: 'timeCalendar', module: 'calendars', object: 'calendars', schema: calendarSchema.omit({ force: true }) }));

  // ---------- SVI (EF-60 à EF-64) ----------
  const ivrToDb = (input: Partial<z.infer<typeof ivrMenuSchema>>, update: boolean) => {
    const { options, ...rest } = input;
    return { ...rest, ...(options ? { options: { ...(update ? { deleteMany: {} } : {}), create: options.map((o) => ({ key: o.key, destination: o.destination as Prisma.InputJsonValue })) } } : {}) };
  };
  r.use('/ivr-menus', crudRouter({
    model: 'ivrMenu', module: 'ivr', object: 'ivr_menus', schema: ivrMenuSchema, include: { options: { orderBy: { key: 'asc' } } },
    toDb: (input, _req, existing) => {
      const i = input as Partial<z.infer<typeof ivrMenuSchema>>;
      if (existing && i.parentId === existing.id) throw new HttpError(422, 'cycle', 'Un menu ne peut pas être son propre parent');
      return ivrToDb(i, !!existing);
    },
  }));

  // ---------- Files d'attente (EF-70 à EF-74) ----------
  const queueToDb = (input: Partial<z.infer<typeof queueSchema>>, update: boolean) => {
    const { members, overflow, ...rest } = input;
    return { ...rest, ...(overflow !== undefined ? { overflow: (overflow ?? undefined) as Prisma.InputJsonValue } : {}), ...(members ? { members: { ...(update ? { deleteMany: {} } : {}), create: members } } : {}) };
  };
  r.get('/queues/live', requirePerm('queues', 'read'), async (req, res) => {
    const scope = departmentScope(req);
    const queues = await prisma.queue.findMany({ where: scope ? { departmentId: { in: scope } } : {}, include: { members: { include: { extension: { select: { number: true, name: true } } } } }, orderBy: { number: 'asc' } });
    res.json(queues.map((q) => {
      const live = ctx.pbx.live.queues.get(queueName(q));
      const members = q.members.map((m) => {
        const lm = live?.members.find((x) => x.iface === `PJSIP/${m.extension.number}`);
        return { extensionId: m.extensionId, number: m.extension.number, name: m.extension.name, penalty: m.penalty, dynamic: m.dynamic, status: lm?.status ?? (m.dynamic ? 'offline' : 'available'), paused: lm?.paused ?? false, pausedReason: lm?.pausedReason, callsTaken: lm?.callsTaken ?? 0, loggedIn: !!lm || !m.dynamic };
      });
      const answered = live?.answered ?? 0, abandoned = live?.abandoned ?? 0;
      return {
        id: q.id, name: q.name, number: q.number, asteriskName: queueName(q), serviceLevelSec: q.serviceLevelSec, serviceLevelTarget: q.serviceLevelTarget,
        waiting: (live?.waiting ?? []).map((w) => ({ ...w, waitSec: Math.round((Date.now() - w.since) / 1000) })),
        members, stats: { answered, abandoned, answerRate: answered + abandoned ? Math.round((answered / (answered + abandoned)) * 100) : 100, avgWaitSec: answered ? Math.round((live?.holdtimeTotal ?? 0) / answered) : 0, serviceLevel: answered ? Math.round(((live?.answeredInSl ?? 0) / answered) * 100) : 100 },
      };
    }));
  });
  r.post('/queues/:id/members/:extensionId/pause', requirePerm('queues', 'update'), async (req, res) => {
    const { paused, reason } = z.object({ paused: z.boolean(), reason: z.string().max(60).optional() }).parse(req.body);
    const q = await prisma.queue.findUnique({ where: { id: id(req.params.id) } });
    const e = await prisma.extension.findUnique({ where: { id: id(req.params.extensionId) } });
    if (!q || !e) throw notFound();
    await ctx.pbx.queuePause(queueName(q), `PJSIP/${e.number}`, paused, reason);
    await audit(req, paused ? 'pause' : 'unpause', 'queues', q.id, undefined, { agent: e.number, reason });
    res.status(204).end();
  });
  r.post('/queues/:id/members/:extensionId/login', requirePerm('queues', 'update'), async (req, res) => {
    const { loggedIn } = z.object({ loggedIn: z.boolean() }).parse(req.body);
    const q = await prisma.queue.findUnique({ where: { id: id(req.params.id) } });
    const m = await prisma.queueMember.findUnique({ where: { queueId_extensionId: { queueId: id(req.params.id), extensionId: id(req.params.extensionId) } }, include: { extension: true } });
    if (!q || !m) throw notFound();
    await ctx.pbx.queueMember(queueName(q), `PJSIP/${m.extension.number}`, loggedIn, m.penalty);
    res.status(204).end();
  });
  r.use('/queues', crudRouter({ model: 'queue', module: 'queues', object: 'queues', schema: queueSchema, include: { members: { include: { extension: { select: { id: true, number: true, name: true } } } } }, orderBy: { number: 'asc' }, toDb: (i, _r, ex) => queueToDb(i as never, !!ex) }));

  // ---------- Groupes d'appel (EF-80 à EF-82) ----------
  r.use('/ring-groups', crudRouter({
    model: 'ringGroup', module: 'ring_groups', object: 'ring_groups', schema: ringGroupSchema, include: { members: { orderBy: { position: 'asc' }, include: { extension: { select: { id: true, number: true, name: true } } } } }, orderBy: { number: 'asc' },
    toDb: (input, _req, existing) => {
      const { members, noAnswer, ...rest } = input as Partial<z.infer<typeof ringGroupSchema>>;
      return { ...rest, ...(noAnswer !== undefined ? { noAnswer: (noAnswer ?? undefined) as Prisma.InputJsonValue } : {}), ...(members ? { members: { ...(existing ? { deleteMany: {} } : {}), create: members.map((m, i) => ({ extensionId: m.extensionId ?? null, external: m.external ?? null, position: i })) } } : {}) };
    },
  }));

  // ---------- Boîtes vocales (EF-90 à EF-93) ----------
  r.use('/voicemail-boxes', crudRouter({
    model: 'voicemailBox', module: 'voicemail', object: 'voicemail_boxes', schema: voicemailBoxSchema, orderBy: { mailbox: 'asc' },
    include: { extension: { select: { id: true, number: true, name: true } } },
    present: (b) => { const { pinEnc, ...rest } = b; void pinEnc; return rest; },
    toDb: (input, _req, existing) => {
      const { pin, email, ...rest } = input as Partial<z.infer<typeof voicemailBoxSchema>>;
      return { ...rest, ...(email !== undefined ? { email: email || null } : {}), ...(pin ? { pinEnc: encrypt(pin) } : existing ? {} : { pinEnc: encrypt(generatePin(4)) }) };
    },
  }));

  // ---------- Musiques d'attente, conférences ----------
  r.use('/moh-classes', crudRouter({ model: 'mohClass', module: 'moh', object: 'moh_classes', schema: mohClassSchema, orderBy: { name: 'asc' } }));
  r.use('/conference-rooms', crudRouter({ model: 'conferenceRoom', module: 'feature_codes', object: 'conference_rooms', schema: conferenceRoomSchema, orderBy: { number: 'asc' } }));

  // ---------- Codes étoile (EF-114) ----------
  r.get('/feature-codes', requirePerm('feature_codes', 'read'), async (_req, res) => {
    const rows = await prisma.featureCode.findMany();
    const list = defaultFeatureCodes.map((d) => { const row = rows.find((x) => x.key === d.key); return { key: d.key, label: d.label, code: row?.code ?? d.code, enabled: row?.enabled ?? true, default: d.code, inProfile: !!d.profileKey }; });
    res.json({ codes: list, conflicts: findFeatureCodeConflicts(list, await allNumbers()) });
  });
  r.put('/feature-codes/:key', requirePerm('feature_codes', 'update'), async (req, res) => {
    const def = defaultFeatureCodes.find((d) => d.key === req.params.key);
    if (!def) throw notFound('Code');
    const b = z.object({ code: z.string().regex(/^[0-9*#]{1,6}$/, 'Chiffres, * et # uniquement'), enabled: z.boolean().default(true) }).parse(req.body);
    const before = await prisma.featureCode.findUnique({ where: { key: def.key } });
    const others = (await prisma.featureCode.findMany()).filter((c) => c.key !== def.key);
    const conflicts = findFeatureCodeConflicts([...others, { key: def.key, code: b.code, enabled: b.enabled }], await allNumbers()).filter((c) => c.key === def.key || c.conflictsWith === def.key);
    if (conflicts.length) throw new HttpError(409, 'conflict', `Conflit : ${conflicts.map((c) => `${c.code} ${c.reason.toLowerCase()} (${c.conflictsWith})`).join(', ')}`, conflicts);
    const row = await prisma.featureCode.upsert({ where: { key: def.key }, create: { key: def.key, label: def.label, ...b }, update: b });
    await audit(req, 'update', 'feature_codes', def.key, before, b);
    res.json(row);
  });

  // ---------- Départements ----------
  r.get('/departments', requirePerm('extensions', 'read'), async (_req, res) => res.json(await prisma.department.findMany({ orderBy: { name: 'asc' }, include: { _count: { select: { extensions: true } } } })));
  r.post('/departments', requirePerm('extensions', 'create'), async (req, res) => {
    const d = await prisma.department.create({ data: z.object({ name: z.string().min(1).max(60) }).parse(req.body) });
    await audit(req, 'create', 'departments', d.id, undefined, d);
    res.status(201).json(d);
  });
  r.delete('/departments/:id', requirePerm('extensions', 'delete'), async (req, res) => { await prisma.department.delete({ where: { id: id(req.params.id) } }); res.status(204).end(); });

  // ---------- Recherche globale ----------
  r.get('/search', async (req, res) => {
    const q = z.string().min(1).max(60).parse(req.query.q);
    const like = { contains: q, mode: 'insensitive' as const };
    const [extensions, dids, queues, groups, ivrs, trunks] = await Promise.all([
      prisma.extension.findMany({ where: { OR: [{ number: { contains: q } }, { name: like }, { email: like }] }, take: 8 }),
      prisma.did.findMany({ where: { number: { contains: q.replace(/\s/g, '') } }, take: 5 }),
      prisma.queue.findMany({ where: { OR: [{ number: { contains: q } }, { name: like }] }, take: 5 }),
      prisma.ringGroup.findMany({ where: { OR: [{ number: { contains: q } }, { name: like }] }, take: 5 }),
      prisma.ivrMenu.findMany({ where: { name: like }, take: 5 }),
      prisma.trunk.findMany({ where: { name: like }, take: 5 }),
    ]);
    res.json([
      ...extensions.map((x) => ({ type: 'extension', id: x.id, label: `${x.number} · ${x.name}`, url: `/extensions/${x.id}` })),
      ...dids.map((x) => ({ type: 'did', id: x.id, label: `SDA ${x.number}`, url: '/trunks' })),
      ...queues.map((x) => ({ type: 'queue', id: x.id, label: `File ${x.number} · ${x.name}`, url: '/queues' })),
      ...groups.map((x) => ({ type: 'ring_group', id: x.id, label: `Groupe ${x.number} · ${x.name}`, url: '/queues' })),
      ...ivrs.map((x) => ({ type: 'ivr', id: x.id, label: `SVI ${x.name}`, url: `/ivr?menu=${x.id}` })),
      ...trunks.map((x) => ({ type: 'trunk', id: x.id, label: `Trunk ${x.name}`, url: '/trunks' })),
    ]);
  });

  return r;
}

async function allNumbers() {
  const [e, q, g, m, c] = await Promise.all([prisma.extension.findMany({ select: { number: true } }), prisma.queue.findMany({ select: { number: true } }), prisma.ringGroup.findMany({ select: { number: true } }), prisma.ivrMenu.findMany({ select: { number: true } }), prisma.conferenceRoom.findMany({ select: { number: true } })]);
  return [...e, ...q, ...g, ...m, ...c].map((x) => x.number).filter(Boolean) as string[];
}

/** État d'un calendrier à un instant donné (même logique que le plan de numérotation, pour l'affichage). */
export function calendarState(c: { slots: { day: number; start: string; end: string }[]; useFrenchHolidays: boolean; closures: { date: string }[]; force: string }, at: Date, tz = 'Europe/Paris'): 'open' | 'closed' | 'holiday' {
  if (c.force === 'open') return 'open';
  if (c.force === 'closed') return 'closed';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false }).formatToParts(at).map((p) => [p.type, p.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  if ((c.useFrenchHolidays && frenchHolidays(Number(parts.year)).some((h) => h.date === date)) || c.closures.some((x) => x.date === date)) return 'holiday';
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
  const hm = `${parts.hour === '24' ? '00' : parts.hour}:${parts.minute}`;
  return c.slots.some((s) => s.day === day && hm >= s.start && hm < (s.end === '24:00' ? '24:01' : s.end)) ? 'open' : 'closed';
}
