import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { settingsSchema, builtinRoles, modules, actions } from '@astrapbx/shared';
import { prisma } from '../db.js';
import { env } from '../env.js';
import { HttpError, notFound } from '../errors.js';
import { hashPassword, requirePerm } from '../auth/session.js';
import { audit } from '../audit.js';
import { passwordSchema } from './auth.js';
import { applyConfig, discardPending, previewConfig, rollbackTo } from '../services/config.js';
import { getSettings, saveSettings } from '../services/settings.js';
import { installReport, resources } from '../services/system.js';
import { createBackup, listBackups, backupDir } from '../services/backup.js';
import { pushConfigured, sentPushes } from '../services/push.js';
import { moduleLabel } from '../services/snapshot.js';
import type { AppContext } from '../context.js';

const id = (v: unknown) => z.coerce.number().int().positive().parse(v);

export function systemRouter(ctx: AppContext) {
  const r = Router();

  // ---------- Application de la configuration (EF-140) ----------
  r.get('/config/pending', requirePerm('config', 'read'), async (_req, res) => {
    const p = await previewConfig();
    res.json({ ...p, changes: p.changes.map((c) => ({ ...c, moduleLabel: moduleLabel(c.module) })) });
  });
  r.post('/config/apply', requirePerm('config', 'update'), async (req, res) => {
    const { comment } = z.object({ comment: z.string().max(200).optional() }).parse(req.body ?? {});
    const result = await applyConfig(ctx.pbx, req.user!.id, comment);
    await audit(req, 'apply', 'config', result.version, undefined, { reloaded: result.reloaded });
    ctx.io?.emit('config', { applied: result.version });
    res.json(result);
  });
  r.post('/config/discard', requirePerm('config', 'update'), async (req, res) => {
    await discardPending();
    await audit(req, 'discard', 'config', null);
    res.status(204).end();
  });
  r.post('/config/rollback/:version', requirePerm('config', 'update'), async (req, res) => {
    const result = await rollbackTo(ctx.pbx, id(req.params.version), req.user!.id);
    await audit(req, 'rollback', 'config', req.params.version, undefined, { newVersion: result.version });
    res.json(result);
  });
  r.get('/config/versions', requirePerm('config', 'read'), async (_req, res) => {
    const versions = await prisma.configVersion.findMany({ orderBy: { id: 'desc' }, take: 50, select: { id: true, createdAt: true, status: true, comment: true, diff: true, authorId: true } });
    const users = new Map((await prisma.user.findMany({ select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    res.json(versions.map((v) => ({ ...v, author: v.authorId ? users.get(v.authorId) : 'système', changes: (v.diff as unknown[]).length, diff: undefined })));
  });
  r.get('/config/versions/:id/files', requirePerm('config', 'read'), async (req, res) => {
    const v = await prisma.configVersion.findUnique({ where: { id: id(req.params.id) } });
    if (!v) throw notFound('Version');
    const files = v.files as Record<string, string>;
    // Les PIN de messagerie n'apparaissent pas dans la console
    if (files['astrapbx/voicemail.conf']) files['astrapbx/voicemail.conf'] = files['astrapbx/voicemail.conf'].replace(/=> \d+,/g, '=> ••••,');
    res.json({ id: v.id, files, diff: v.diff });
  });

  // ---------- Paramètres généraux (EF-143) ----------
  r.get('/settings', requirePerm('system', 'read'), async (_req, res) => res.json(await getSettings()));
  r.put('/settings', requirePerm('system', 'update'), async (req, res) => {
    const before = await getSettings();
    const next = await saveSettings(settingsSchema.partial().parse(req.body));
    await audit(req, 'update', 'settings', 'general', before, next);
    res.json(next);
  });

  // ---------- Ressources, installation, push ----------
  r.get('/system/resources', requirePerm('dashboard', 'read'), async (_req, res) => res.json(await resources()));
  r.get('/system/install', requirePerm('system', 'read'), async (_req, res) => res.json({ report: await installReport(), installDir: env.INSTALL_DIR, asterisk: { mode: ctx.pbx.mode, connected: ctx.pbx.isConnected(), version: ctx.pbx.isConnected() && ctx.pbx.mode === 'ami' ? (await ctx.pbx.command('core show version').catch(() => '')).trim() : null } }));
  r.get('/system/push', requirePerm('system', 'read'), (_req, res) => res.json({ configured: pushConfigured(), recent: sentPushes.slice(-20).reverse().map((p) => ({ ...p, token: p.token.slice(0, 8) + '…' })) }));

  // ---------- Sauvegardes (EF-141) ----------
  r.get('/backups', requirePerm('backups', 'read'), async (_req, res) => res.json(await listBackups()));
  r.post('/backups', requirePerm('backups', 'create'), async (req, res) => {
    const b = await createBackup();
    await audit(req, 'create', 'backups', b.name);
    res.status(201).json(b);
  });
  r.get('/backups/:name', requirePerm('backups', 'read'), (req, res) => {
    const f = path.join(backupDir(), path.basename(req.params.name));
    if (!fs.existsSync(f)) throw notFound('Sauvegarde');
    res.download(f);
  });

  // ---------- Pare-feu applicatif (EF-142) ----------
  r.get('/firewall/bans', requirePerm('system', 'read'), async (_req, res) => res.json(await prisma.firewallBan.findMany({ orderBy: { bannedAt: 'desc' } })));
  r.delete('/firewall/bans/:ip', requirePerm('system', 'update'), async (req, res) => {
    await prisma.firewallBan.delete({ where: { ip: req.params.ip } });
    await audit(req, 'unban', 'firewall', req.params.ip);
    res.status(204).end();
  });

  // ---------- Utilisateurs et rôles de la console ----------
  r.get('/roles', requirePerm('users', 'read'), async (_req, res) => res.json({ roles: await prisma.role.findMany({ orderBy: { id: 'asc' } }), modules, actions }));
  r.post('/roles', requirePerm('users', 'create'), async (req, res) => {
    const b = z.object({ key: z.string().regex(/^[a-z0-9_]{3,30}$/), name: z.string().min(1).max(60), permissions: z.record(z.any()) }).parse(req.body);
    const role = await prisma.role.create({ data: { ...b, builtin: false } });
    await audit(req, 'create', 'roles', role.id, undefined, b);
    res.status(201).json(role);
  });
  r.patch('/roles/:id', requirePerm('users', 'update'), async (req, res) => {
    const role = await prisma.role.findUnique({ where: { id: id(req.params.id) } });
    if (!role) throw notFound('Rôle');
    if (role.builtin && role.key === 'superadmin') throw new HttpError(409, 'builtin', 'Le rôle super-administrateur ne se modifie pas');
    const b = z.object({ name: z.string().min(1).max(60).optional(), permissions: z.record(z.any()).optional() }).parse(req.body);
    const updated = await prisma.role.update({ where: { id: role.id }, data: b });
    await audit(req, 'update', 'roles', role.id, role, b);
    res.json(updated);
  });

  const userPresent = (u: { id: number; email: string; name: string; active: boolean; totpEnabled: boolean; lastLoginAt: Date | null; role: { key: string; name: string }; extension: { number: string } | null; departments: { departmentId: number }[] }) =>
    ({ id: u.id, email: u.email, name: u.name, active: u.active, totpEnabled: u.totpEnabled, lastLoginAt: u.lastLoginAt, role: u.role, extension: u.extension?.number ?? null, departmentIds: u.departments.map((d) => d.departmentId) });
  const userInc = { role: true, extension: { select: { number: true } }, departments: true } as const;
  r.get('/users', requirePerm('users', 'read'), async (_req, res) => res.json((await prisma.user.findMany({ include: userInc, orderBy: { name: 'asc' } })).map(userPresent)));
  const userSchema = z.object({ email: z.string().email(), name: z.string().min(1).max(80), password: passwordSchema, roleKey: z.string(), extensionNumber: z.string().regex(/^\d{2,6}$/).nullable().optional(), departmentIds: z.array(z.number().int()).default([]), active: z.boolean().default(true) });
  r.post('/users', requirePerm('users', 'create'), async (req, res) => {
    const b = userSchema.parse(req.body);
    const role = await prisma.role.findUnique({ where: { key: b.roleKey } });
    if (!role) throw new HttpError(422, 'validation', 'Rôle inconnu');
    const ext = b.extensionNumber ? await prisma.extension.findUnique({ where: { number: b.extensionNumber } }) : null;
    const u = await prisma.user.create({ data: { email: b.email.toLowerCase(), name: b.name, passwordHash: await hashPassword(b.password), roleId: role.id, extensionId: ext?.id ?? null, active: b.active, departments: { create: b.departmentIds.map((departmentId) => ({ departmentId })) } }, include: userInc });
    await audit(req, 'create', 'users', u.id, undefined, { ...b, password: undefined });
    res.status(201).json(userPresent(u));
  });
  r.patch('/users/:id', requirePerm('users', 'update'), async (req, res) => {
    const before = await prisma.user.findUnique({ where: { id: id(req.params.id) }, include: userInc });
    if (!before) throw notFound('Utilisateur');
    const b = userSchema.partial().extend({ resetTotp: z.boolean().optional() }).parse(req.body);
    const role = b.roleKey ? await prisma.role.findUnique({ where: { key: b.roleKey } }) : null;
    const ext = b.extensionNumber ? await prisma.extension.findUnique({ where: { number: b.extensionNumber } }) : null;
    if (before.id === req.user!.id && b.active === false) throw new HttpError(409, 'self', 'Vous ne pouvez pas désactiver votre propre compte');
    const u = await prisma.user.update({
      where: { id: before.id }, include: userInc,
      data: {
        ...(b.email ? { email: b.email.toLowerCase() } : {}), ...(b.name ? { name: b.name } : {}), ...(b.password ? { passwordHash: await hashPassword(b.password) } : {}),
        ...(role ? { roleId: role.id } : {}), ...(b.extensionNumber !== undefined ? { extensionId: ext?.id ?? null } : {}), ...(b.active !== undefined ? { active: b.active } : {}),
        ...(b.resetTotp ? { totpEnabled: false, totpSecret: null } : {}),
        ...(b.departmentIds ? { departments: { deleteMany: {}, create: b.departmentIds.map((departmentId) => ({ departmentId })) } } : {}),
      },
    });
    if (b.active === false || b.password || b.resetTotp) await prisma.session.deleteMany({ where: { userId: u.id } });
    await audit(req, 'update', 'users', u.id, userPresent(before), { ...b, password: b.password ? '••••' : undefined });
    res.json(userPresent(u));
  });
  r.delete('/users/:id', requirePerm('users', 'delete'), async (req, res) => {
    if (id(req.params.id) === req.user!.id) throw new HttpError(409, 'self', 'Vous ne pouvez pas supprimer votre propre compte');
    await prisma.user.delete({ where: { id: id(req.params.id) } });
    await audit(req, 'delete', 'users', req.params.id);
    res.status(204).end();
  });

  // ---------- Journal d'audit ----------
  r.get('/audit', requirePerm('audit', 'read'), async (req, res) => {
    const q = z.object({ object: z.string().optional(), userId: z.coerce.number().optional(), page: z.coerce.number().int().min(1).default(1) }).parse(req.query);
    const where = { ...(q.object ? { object: q.object } : {}), ...(q.userId ? { userId: q.userId } : {}) };
    const [total, rows] = await Promise.all([prisma.auditLog.count({ where }), prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * 50, take: 50 })]);
    res.json({ total, rows });
  });

  // ---------- Assistant de première configuration (EF-150) ----------
  r.get('/setup/status', async (_req, res) => res.json({ needsSetup: (await prisma.user.count()) === 0 }));

  void builtinRoles;
  return r;
}
