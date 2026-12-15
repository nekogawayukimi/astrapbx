import { Router } from 'express';
import fs from 'node:fs';
import { z } from 'zod';
import QRCode from 'qrcode';
import { rateLimit } from 'express-rate-limit';
import { forwardsSchema } from '@astrapbx/shared';
import { queueName } from '@astrapbx/asterisk-gen';
import { prisma } from '../db.js';
import { env } from '../env.js';
import { HttpError, notFound } from '../errors.js';
import { requireDevice, requireSelf, selfExtensionId } from '../auth/session.js';
import { audit } from '../audit.js';
import { buildProfile, createProvisioning, redeemToken, signProfile, signingKeys } from '../services/provisioning.js';
import { upsertDeviceEndpoint } from '../services/realtime.js';
import { declineCall } from '../services/push.js';
import { syncExtensionAstDb } from '../services/astdb.js';
import { counts, deleteMessage, findMessage, listMessages, markRead } from '../services/voicemail.js';
import { cdrForExtension } from './cdr.js';
import type { AppContext } from '../context.js';

const provisionLimiter = rateLimit({ windowMs: 60_000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: { code: 'rate_limited', message: 'Trop de tentatives' } }, skip: () => env.NODE_ENV === 'test' && !process.env.TEST_RATE_LIMIT });

/** Routes publiques et « appareil » du contrat console ↔ AsterPhone v1. */
export function mobileRouter(ctx: AppContext) {
  const r = Router();

  r.get('/provisioning/keys', async (_req, res) => {
    const k = await signingKeys();
    res.json({ kid: k.kid, alg: 'ES256', publicKey: k.spkiB64, fingerprint: k.fingerprint });
  });

  // §2 : échange du jeton (usage unique, 15 min) contre le profil signé
  r.get('/provisioning/:token', provisionLimiter, async (req, res) => {
    const { deviceId, profile } = await redeemToken(req.params.token);
    await audit(null, 'provisioned', 'devices', deviceId, undefined, { endpoint: profile.device.endpoint, ip: req.ip });
    res.set('Cache-Control', 'no-store').json(await signProfile(profile));
  });

  // §3 : relecture du profil avec le jeton d'appareil
  r.get('/devices/me/profile', requireDevice, async (req, res) => {
    const token = req.headers.authorization!.slice(7).trim();
    res.set('Cache-Control', 'no-store').json(await signProfile(await buildProfile(req.device!.id, token)));
  });

  // §4 : jeton FCM et informations de l'appareil → « Mobile connecté »
  r.post('/devices', requireDevice, async (req, res) => {
    const b = z.object({ fcmToken: z.string().min(10).max(4096), platform: z.string().max(20).default('android'), appVersion: z.string().max(40).optional(), model: z.string().max(80).optional(), osVersion: z.string().max(40).optional() }).parse(req.body);
    const before = await prisma.device.findUniqueOrThrow({ where: { id: req.device!.id } });
    await prisma.device.update({ where: { id: req.device!.id }, data: { fcmToken: b.fcmToken, platform: b.platform, appVersion: b.appVersion, model: b.model, osVersion: b.osVersion, lastSeenAt: new Date() } });
    if (!before.fcmToken) { await upsertDeviceEndpoint(req.device!.id); await audit(req, 'device_connected', 'devices', req.device!.id, undefined, { model: b.model, appVersion: b.appVersion }); }
    res.status(204).end();
  });

  // §6 : refus depuis la notification
  r.post('/calls/:callId/decline', requireDevice, async (req, res) => {
    const { reason } = z.object({ reason: z.enum(['busy', 'declined', 'voicemail']).default('declined') }).parse(req.body ?? {});
    const ok = await declineCall(req.params.callId, req.device!.extensionId, reason);
    if (!ok) throw notFound('Appel');
    res.status(204).end();
  });

  // ---------- §7 : self-service (jeton d'appareil, ou session console d'un utilisateur relié à une extension) ----------
  const me = Router();
  me.use(requireSelf);
  const ext = async (req: Parameters<typeof selfExtensionId>[0]) => prisma.extension.findUniqueOrThrow({ where: { id: selfExtensionId(req) } });

  me.get('/', async (req, res) => {
    const e = await ext(req);
    res.json({ extension: e.number, name: e.name, email: e.email, dnd: e.dnd, voicemail: e.voicemailEnabled ? await counts(e.number) : null });
  });
  me.get('/voicemail', async (req, res) => {
    const e = await ext(req);
    res.json((await listMessages(e.number)).map(({ audioFile, num, mailbox, ...m }) => { void audioFile; void num; void mailbox; return m; }));
  });
  me.get('/voicemail/:id/audio', async (req, res) => {
    const e = await ext(req);
    const m = await findMessage(e.number, req.params.id);
    if (!m) throw notFound('Message');
    res.type(m.audioFile.endsWith('.ogg') ? 'audio/ogg' : 'audio/wav');
    fs.createReadStream(m.audioFile).pipe(res);
  });
  me.patch('/voicemail/:id', async (req, res) => {
    const e = await ext(req);
    const { read } = z.object({ read: z.boolean() }).parse(req.body);
    const m = await findMessage(e.number, req.params.id);
    if (!m) throw notFound('Message');
    await markRead(m, read);
    const c = await counts(e.number); await ctx.pbx.notifyMwi(e.number, c.new, c.old);
    res.status(204).end();
  });
  me.delete('/voicemail/:id', async (req, res) => {
    const e = await ext(req);
    const m = await findMessage(e.number, req.params.id);
    if (!m) throw notFound('Message');
    await deleteMessage(m);
    const c = await counts(e.number); await ctx.pbx.notifyMwi(e.number, c.new, c.old);
    res.status(204).end();
  });

  me.get('/forwards', async (req, res) => res.json(forwardsSchema.parse((await ext(req)).forwards ?? {})));
  me.put('/forwards', async (req, res) => {
    const e = await ext(req);
    const f = forwardsSchema.parse(req.body);
    for (const [k, v] of Object.entries(f)) if (v.enabled && !v.destination) throw new HttpError(422, 'validation', `Destination manquante pour le renvoi ${k}`);
    await prisma.extension.update({ where: { id: e.id }, data: { forwards: f } });
    await syncExtensionAstDb(ctx.pbx, e.id);
    await audit(req, 'update_forwards', 'extensions', e.id, e.forwards, f);
    res.json(f);
  });
  me.get('/dnd', async (req, res) => res.json({ enabled: (await ext(req)).dnd }));
  me.put('/dnd', async (req, res) => {
    const e = await ext(req);
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    await prisma.extension.update({ where: { id: e.id }, data: { dnd: enabled } });
    await syncExtensionAstDb(ctx.pbx, e.id);
    await audit(req, 'update_dnd', 'extensions', e.id, { dnd: e.dnd }, { dnd: enabled });
    res.json({ enabled });
  });
  me.get('/cdr', async (req, res) => {
    const q = z.object({ since: z.string().datetime().optional(), limit: z.coerce.number().int().min(1).max(500).default(100) }).parse(req.query);
    res.json(await cdrForExtension((await ext(req)).number, q.since ? new Date(q.since) : undefined, q.limit));
  });
  me.get('/queues', async (req, res) => {
    const e = await prisma.extension.findUniqueOrThrow({ where: { id: selfExtensionId(req) }, include: { queueMembers: { include: { queue: true } } } });
    res.json(e.queueMembers.map((m) => {
      const live = ctx.pbx.live.queues.get(queueName(m.queue))?.members.find((x) => x.iface === `PJSIP/${e.number}`);
      return { id: queueName(m.queue), name: m.queue.name, number: m.queue.number, dynamic: m.dynamic, loggedIn: m.dynamic ? !!live || e.queueLoggedIn : true, paused: live?.paused ?? false };
    }));
  });
  me.put('/queues/:id', async (req, res) => {
    const { loggedIn } = z.object({ loggedIn: z.boolean() }).parse(req.body);
    const e = await prisma.extension.findUniqueOrThrow({ where: { id: selfExtensionId(req) }, include: { queueMembers: { include: { queue: true } } } });
    const m = e.queueMembers.find((x) => queueName(x.queue) === req.params.id || String(x.queueId) === req.params.id);
    if (!m) throw notFound('File');
    if (!m.dynamic) throw new HttpError(409, 'static_member', 'Membre statique : la connexion est permanente');
    await ctx.pbx.queueMember(queueName(m.queue), `PJSIP/${e.number}`, loggedIn, m.penalty);
    await prisma.extension.update({ where: { id: e.id }, data: { queueLoggedIn: loggedIn } });
    res.json({ id: queueName(m.queue), loggedIn });
  });
  me.get('/parking', (_req, res) => res.json([...ctx.pbx.live.parked.values()].map((p) => ({ slot: p.slot, caller: p.caller, callerName: p.callerName, since: new Date(p.since).toISOString() }))));
  // Portail : QR code de provisioning de son propre téléphone
  me.post('/provision', async (req, res) => {
    if (req.device) throw new HttpError(403, 'forbidden', 'Réservé au portail web');
    const p = await createProvisioning(selfExtensionId(req), 'Mon mobile');
    await upsertDeviceEndpoint(p.device.id);
    await audit(req, 'provision_self', 'devices', p.device.id);
    res.status(201).json({ endpoint: p.device.endpointId, link: p.link, qr: await QRCode.toDataURL(p.link, { margin: 1, width: 320 }), expiresAt: p.expiresAt });
  });
  r.use('/me', me);

  r.get('/directory', requireSelf, async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const like = q ? { contains: q, mode: 'insensitive' as const } : undefined;
    const [exts, groups, queues] = await Promise.all([
      prisma.extension.findMany({ where: like ? { OR: [{ name: like }, { number: { contains: q } }] } : {}, include: { department: true, devices: { where: { revokedAt: null, type: 'mobile' } } }, orderBy: { number: 'asc' }, take: 500 }),
      prisma.ringGroup.findMany({ where: like ? { OR: [{ name: like }, { number: { contains: q } }] } : {} }),
      prisma.queue.findMany({ where: like ? { OR: [{ name: like }, { number: { contains: q } }] } : {} }),
    ]);
    res.json([
      ...exts.map((e) => ({ extension: e.number, name: e.name, department: e.department?.name, type: 'user' as const, mobile: e.devices.length > 0 })),
      ...groups.map((g) => ({ extension: g.number, name: g.name, type: 'group' as const })),
      ...queues.map((x) => ({ extension: x.number, name: x.name, type: 'queue' as const })),
    ]);
  });

  return r;
}
