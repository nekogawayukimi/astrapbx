import { Router } from 'express';
import { z } from 'zod';
import QRCode from 'qrcode';
import { extensionRangeSchema, extensionSchema, forwardsSchema } from '@astrapbx/shared';
import type { Prisma } from '@prisma/client';
import { prisma } from '../db.js';
import { HttpError, notFound } from '../errors.js';
import { departmentScope, requirePerm } from '../auth/session.js';
import { audit } from '../audit.js';
import { decrypt, encrypt, generatePin, generateSipPassword } from '../crypto.js';
import { parseCsv, toCsv } from '../csv.js';
import { createProvisioning } from '../services/provisioning.js';
import { upsertDeviceEndpoint } from '../services/realtime.js';
import { syncExtensionAstDb } from '../services/astdb.js';
import { pushToExtension, sendPush } from '../services/push.js';
import { sendMail } from '../services/mail.js';
import { getSettings } from '../services/settings.js';
import type { AppContext } from '../context.js';

const id = (v: unknown) => z.coerce.number().int().positive().parse(v);

export function liveStatus(ctx: AppContext, endpoint: string) {
  const st = ctx.pbx.live.endpoints.get(endpoint);
  const inCall = [...ctx.pbx.live.calls.values()].find((c) => c.channels.some((ch) => ch.startsWith(`PJSIP/${endpoint}-`)));
  return {
    status: inCall ? 'in_call' : st?.status === 'inuse' ? 'in_call' : st?.contacts.length ? 'registered' : st?.status === 'registered' ? 'registered' : 'offline',
    contacts: st?.contacts ?? [], call: inCall ? { id: inCall.id, peer: inCall.from.num === endpoint ? inCall.to : inCall.from, since: inCall.answeredAt ?? inCall.startedAt } : null,
  };
}

function toDb(input: z.infer<typeof extensionSchema>) {
  const { voicemailEnabled, forwards, callPin, email, ...rest } = input;
  return { ...rest, voicemailEnabled, forwards: forwards as Prisma.InputJsonValue, callPin: callPin || null, email: email || null };
}

function present(ctx: AppContext, e: Prisma.ExtensionGetPayload<{ include: { devices: true; department: true; voicemailBox: true } }>) {
  const { sipSecretEnc, devices, voicemailBox, ...rest } = e;
  void sipSecretEnc;
  return {
    ...rest, forwards: forwardsSchema.parse(e.forwards ?? {}), live: liveStatus(ctx, e.number),
    devices: devices.filter((d) => !d.revokedAt).map((d) => ({ id: d.id, publicId: d.publicId, type: d.type, label: d.label, endpoint: d.endpointId, model: d.model, appVersion: d.appVersion, osVersion: d.osVersion, lastSeenAt: d.lastSeenAt, pushReady: !!d.fcmToken, provisioned: !!d.tokenHash, live: liveStatus(ctx, d.endpointId) })),
    voicemail: voicemailBox ? { id: voicemailBox.id, mailbox: voicemailBox.mailbox, email: voicemailBox.email } : null,
  };
}

async function createExtension(input: z.infer<typeof extensionSchema>) {
  const s = await getSettings();
  const n = Number(input.number);
  if (n < s.extensionRange.from || n > s.extensionRange.to) throw new HttpError(422, 'out_of_range', `Le numéro doit être dans la plage ${s.extensionRange.from}–${s.extensionRange.to}`);
  const pin = generatePin(4);
  return prisma.extension.create({
    data: {
      ...toDb(input), sipSecretEnc: encrypt(generateSipPassword()),
      ...(input.voicemailEnabled ? { voicemailBox: { create: { mailbox: input.number, name: input.name, pinEnc: encrypt(pin), email: input.email || null } } } : {}),
    },
    include: { devices: true, department: true, voicemailBox: true },
  });
}

export function extensionsRouter(ctx: AppContext) {
  const r = Router();
  const inc = { devices: true, department: true, voicemailBox: true } as const;

  r.get('/', requirePerm('extensions', 'read'), async (req, res) => {
    const scope = departmentScope(req);
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const rows = await prisma.extension.findMany({
      where: { ...(scope ? { departmentId: { in: scope } } : {}), ...(q ? { OR: [{ number: { contains: q } }, { name: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }] } : {}) },
      include: inc, orderBy: { number: 'asc' },
    });
    let list = rows.map((e) => present(ctx, e));
    const f = req.query.filter;
    if (f === 'registered') list = list.filter((e) => e.live.status !== 'offline');
    if (f === 'offline') list = list.filter((e) => e.live.status === 'offline');
    if (f === 'mobile') list = list.filter((e) => e.devices.some((d) => d.type === 'mobile'));
    res.json(list);
  });

  r.get('/export.csv', requirePerm('extensions', 'read'), async (_req, res) => {
    const rows = await prisma.extension.findMany({ include: { department: true }, orderBy: { number: 'asc' } });
    res.type('text/csv').attachment('extensions.csv').send(toCsv(rows.map((e) => ({ numero: e.number, nom: e.name, email: e.email, departement: e.department?.name, classe_appel: e.callClass, transport: e.transport, codecs: e.codecs, cli: e.cli })), ['numero', 'nom', 'email', 'departement', 'classe_appel', 'transport', 'codecs', 'cli']));
  });

  r.get('/:id', requirePerm('extensions', 'read'), async (req, res) => {
    const e = await prisma.extension.findUnique({ where: { id: id(req.params.id) }, include: { ...inc, queueMembers: { include: { queue: true } }, ringGroupMembers: { include: { ringGroup: true } } } });
    if (!e) throw notFound('Extension');
    const scope = departmentScope(req);
    if (scope && (!e.departmentId || !scope.includes(e.departmentId))) throw new HttpError(403, 'forbidden', 'Hors de votre périmètre');
    const history = await prisma.auditLog.findMany({ where: { object: 'extensions', objectId: String(e.id) }, orderBy: { createdAt: 'desc' }, take: 20 });
    res.json({ ...present(ctx, e), memberships: { queues: e.queueMembers.map((m) => ({ id: m.queueId, name: m.queue.name, number: m.queue.number, penalty: m.penalty, dynamic: m.dynamic })), ringGroups: e.ringGroupMembers.map((m) => ({ id: m.ringGroupId, name: m.ringGroup.name, number: m.ringGroup.number, mode: m.ringGroup.mode })) }, history });
  });

  r.post('/', requirePerm('extensions', 'create'), async (req, res) => {
    const input = extensionSchema.parse(req.body);
    const e = await createExtension(input);
    await audit(req, 'create', 'extensions', e.id, undefined, input);
    res.status(201).json(present(ctx, e));
  });

  /** EF-17 : création par plage (ex. 200 à 249). */
  r.post('/range', requirePerm('extensions', 'create'), async (req, res) => {
    const { from, to, namePattern, departmentId } = extensionRangeSchema.parse(req.body);
    const existing = new Set((await prisma.extension.findMany({ select: { number: true } })).map((e) => e.number));
    const created: string[] = [], skipped: string[] = [];
    for (let n = from; n <= to; n++) {
      const number = String(n);
      if (existing.has(number)) { skipped.push(number); continue; }
      await createExtension(extensionSchema.parse({ number, name: namePattern.replace('{n}', number), departmentId }));
      created.push(number);
    }
    await audit(req, 'create_range', 'extensions', null, undefined, { from, to, created: created.length });
    res.status(201).json({ created, skipped });
  });

  /** EF-17 : import CSV (colonnes numero;nom;email;departement;classe_appel). */
  r.post('/import', requirePerm('extensions', 'create'), async (req, res) => {
    const text = typeof req.body === 'string' ? req.body : z.object({ csv: z.string() }).parse(req.body).csv;
    const rows = parseCsv(text);
    const depts = new Map((await prisma.department.findMany()).map((d) => [d.name.toLowerCase(), d.id]));
    const results: { line: number; number?: string; ok: boolean; error?: string }[] = [];
    for (const [i, row] of rows.entries()) {
      try {
        let departmentId: number | null = null;
        const dn = row.departement ?? row.department;
        if (dn) { departmentId = depts.get(dn.toLowerCase()) ?? (await prisma.department.create({ data: { name: dn } })).id; depts.set(dn.toLowerCase(), departmentId); }
        const input = extensionSchema.parse({ number: row.numero ?? row.number, name: row.nom ?? row.name, email: row.email || undefined, departmentId, callClass: row.classe_appel || undefined });
        await createExtension(input);
        results.push({ line: i + 2, number: input.number, ok: true });
      } catch (e) {
        results.push({ line: i + 2, number: row.numero ?? row.number, ok: false, error: e instanceof z.ZodError ? e.issues.map((x) => `${x.path.join('.')} : ${x.message}`).join(', ') : (e as Error).message.includes('Unique') ? 'Numéro déjà utilisé' : (e as Error).message });
      }
    }
    await audit(req, 'import', 'extensions', null, undefined, { total: rows.length, ok: results.filter((x) => x.ok).length });
    res.json({ results });
  });

  r.patch('/:id', requirePerm('extensions', 'update'), async (req, res) => {
    const before = await prisma.extension.findUnique({ where: { id: id(req.params.id) } });
    if (!before) throw notFound('Extension');
    const input = extensionSchema.partial().parse(req.body);
    if (input.number && input.number !== before.number) throw new HttpError(422, 'immutable', 'Le numéro d’une extension ne se modifie pas : créez-en une nouvelle');
    const data = toDb({ ...extensionSchema.parse({ ...before, ...stripNulls(before), forwards: before.forwards, ...input }) });
    const e = await prisma.extension.update({ where: { id: before.id }, data, include: inc });
    if (input.email !== undefined && e.voicemailBox) await prisma.voicemailBox.update({ where: { id: e.voicemailBox.id }, data: { email: input.email || null } });
    // DND, renvois, attente d'appel et enregistrement s'appliquent tout de suite (états d'exécution)
    if (['dnd', 'forwards', 'callWaiting', 'recording'].some((k) => k in input)) await syncExtensionAstDb(ctx.pbx, e.id);
    await audit(req, 'update', 'extensions', e.id, before, input);
    res.json(present(ctx, e));
  });

  r.post('/:id/sip-password', requirePerm('extensions', 'update'), async (req, res) => {
    const e = await prisma.extension.findUnique({ where: { id: id(req.params.id) } });
    if (!e) throw notFound('Extension');
    const { regenerate } = z.object({ regenerate: z.boolean().default(false) }).parse(req.body ?? {});
    let secret = decrypt(e.sipSecretEnc);
    if (regenerate) { secret = generateSipPassword(); await prisma.extension.update({ where: { id: e.id }, data: { sipSecretEnc: encrypt(secret) } }); }
    await audit(req, regenerate ? 'regenerate_secret' : 'reveal_secret', 'extensions', e.id);
    res.json({ username: e.number, password: secret, pending: regenerate });
  });

  r.delete('/:id', requirePerm('extensions', 'delete'), async (req, res) => {
    const e = await prisma.extension.findUnique({ where: { id: id(req.params.id) }, include: { devices: true } });
    if (!e) throw notFound('Extension');
    await prisma.extension.delete({ where: { id: e.id } });
    for (const d of e.devices) {
      await prisma.psEndpoint.deleteMany({ where: { id: d.endpointId } }); await prisma.psAuth.deleteMany({ where: { id: d.endpointId } }); await prisma.psAor.deleteMany({ where: { id: d.endpointId } });
      await ctx.pbx.unregister(d.endpointId).catch(() => {});
    }
    await audit(req, 'delete', 'extensions', e.id, e);
    res.status(204).end();
  });

  // ---------- Appareils et provisioning (EF-130 à EF-133) ----------
  r.get('/:id/devices', requirePerm('devices', 'read'), async (req, res) => {
    const list = await prisma.device.findMany({ where: { extensionId: id(req.params.id) }, orderBy: { createdAt: 'desc' } });
    res.json(list.map((d) => ({ id: d.id, publicId: d.publicId, type: d.type, label: d.label, endpoint: d.endpointId, model: d.model, osVersion: d.osVersion, appVersion: d.appVersion, platform: d.platform, lastSeenAt: d.lastSeenAt, revokedAt: d.revokedAt, pushReady: !!d.fcmToken, provisioned: !!d.tokenHash, live: liveStatus(ctx, d.endpointId), createdAt: d.createdAt })));
  });

  r.post('/:id/devices/provision', requirePerm('devices', 'create'), async (req, res) => {
    const { label, sendEmail } = z.object({ label: z.string().max(40).optional(), sendEmail: z.boolean().default(false) }).parse(req.body ?? {});
    const p = await createProvisioning(id(req.params.id), label);
    await upsertDeviceEndpoint(p.device.id);
    const ext = await prisma.extension.findUniqueOrThrow({ where: { id: p.device.extensionId } });
    let emailed = false;
    if (sendEmail) {
      if (!ext.email) throw new HttpError(422, 'no_email', "L'extension n'a pas d'adresse email");
      emailed = await sendMail(ext.email, 'Configurer AsterPhone sur votre téléphone', `Bonjour ${ext.name},\n\nOuvrez ce lien depuis votre téléphone Android pour configurer votre poste ${ext.number} dans AsterPhone (valable 15 minutes, usage unique) :\n${p.webLink}\n`);
    }
    await audit(req, 'provision', 'devices', p.device.id, undefined, { extension: ext.number, endpoint: p.device.endpointId, emailed });
    res.status(201).json({ deviceId: p.device.id, endpoint: p.device.endpointId, link: p.link, webLink: p.webLink, qr: await QRCode.toDataURL(p.link, { margin: 1, width: 320 }), expiresAt: p.expiresAt, emailed });
  });

  return r;
}

function stripNulls(o: Record<string, unknown>) { return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === null ? undefined : v])); }

export function devicesRouter(ctx: AppContext) {
  const r = Router();
  /** EF-133 : révocation immédiate (endpoint supprimé, contact désenregistré, push « revoked »). */
  r.delete('/:id', requirePerm('devices', 'delete'), async (req, res) => {
    const d = await prisma.device.findUnique({ where: { id: id(req.params.id) } });
    if (!d) throw notFound('Appareil');
    await prisma.device.update({ where: { id: d.id }, data: { revokedAt: new Date(), tokenHash: null } });
    await prisma.provisioningToken.updateMany({ where: { deviceId: d.id, usedAt: null }, data: { usedAt: new Date() } });
    await upsertDeviceEndpoint(d.id);
    await ctx.pbx.unregister(d.endpointId).catch(() => {});
    if (d.fcmToken) await sendPush(d.fcmToken, { type: 'revoked' });
    await audit(req, 'revoke', 'devices', d.id, { endpoint: d.endpointId });
    res.status(204).end();
  });
  /** Demande aux mobiles d'un poste de relire leur profil. */
  r.post('/notify/:extensionId', requirePerm('devices', 'update'), async (req, res) => {
    await pushToExtension(id(req.params.extensionId), { type: 'profile_changed' });
    res.status(204).end();
  });
  return r;
}
