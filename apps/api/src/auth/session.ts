import type { NextFunction, Request, Response } from 'express';
import argon2 from 'argon2';
import { can, type Action, type Module, type Permissions } from '@astrapbx/shared';
import { prisma } from '../db.js';
import { HttpError } from '../errors.js';
import { randomToken, sha256 } from '../crypto.js';
import { getSettings } from '../services/settings.js';

export const COOKIE = 'astrapbx_sid';

export interface AuthUser {
  id: number; email: string; name: string; roleKey: string; permissions: Permissions;
  extensionId: number | null; departmentIds: number[]; totpEnabled: boolean; sessionId: string;
}
export interface AuthDevice { id: number; publicId: string; extensionId: number; endpointId: string }

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Request { user?: AuthUser; device?: AuthDevice } }
}

/** Argon2id (CDC §5). */
export const hashPassword = (p: string) => argon2.hash(p, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
export const verifyPassword = (hash: string, p: string) => argon2.verify(hash, p).catch(() => false);

export async function createSession(userId: number, ip: string | undefined, ua: string | undefined, totpOk: boolean) {
  const raw = randomToken(32);
  await prisma.session.create({ data: { id: sha256(raw), userId, ip, userAgent: ua?.slice(0, 250), totpOk } });
  return raw;
}

async function loadSession(raw: string): Promise<{ user: AuthUser; totpOk: boolean } | null> {
  const id = sha256(raw);
  const s = await prisma.session.findUnique({ where: { id }, include: { user: { include: { role: true, departments: true } } } });
  if (!s || !s.user.active) return null;
  const idle = (await getSettings()).sessionIdleMinutes;
  if (Date.now() - s.lastSeenAt.getTime() > idle * 60_000) { await prisma.session.delete({ where: { id } }).catch(() => {}); return null; }
  if (Date.now() - s.lastSeenAt.getTime() > 30_000) await prisma.session.update({ where: { id }, data: { lastSeenAt: new Date() } }).catch(() => {});
  const u = s.user;
  return {
    totpOk: s.totpOk,
    user: { id: u.id, email: u.email, name: u.name, roleKey: u.role.key, permissions: u.role.permissions as Permissions, extensionId: u.extensionId, departmentIds: u.departments.map((d) => d.departmentId), totpEnabled: u.totpEnabled, sessionId: id },
  };
}

/** Exige une session valide (et la double authentification si elle est activée). */
export function requireAuth(opts: { allowPendingTotp?: boolean } = {}) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const raw = req.cookies?.[COOKIE];
    if (!raw) return next(new HttpError(401, 'unauthenticated', 'Connexion requise'));
    const s = await loadSession(raw);
    if (!s) return next(new HttpError(401, 'session_expired', 'Session expirée'));
    if (s.user.totpEnabled && !s.totpOk && !opts.allowPendingTotp) return next(new HttpError(401, 'totp_required', 'Double authentification requise'));
    req.user = s.user;
    next();
  };
}

export function requirePerm(module: Module, action: Action) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(new HttpError(401, 'unauthenticated', 'Connexion requise'));
    if (!can(req.user.permissions, module, action)) return next(new HttpError(403, 'forbidden', 'Droits insuffisants'));
    next();
  };
}

/** Périmètre d'un superviseur : ses départements seulement (CDC §2). null = pas de restriction. */
export function departmentScope(req: Request): number[] | null {
  return req.user?.permissions.scoped ? req.user.departmentIds : null;
}

/** Protection CSRF : les écritures depuis le navigateur doivent porter l'en-tête X-AstraPBX. */
export function csrfGuard(req: Request, _res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.headers.authorization?.startsWith('Bearer ')) return next();
  if (!req.cookies?.[COOKIE]) return next();
  if (req.headers['x-astrapbx'] !== '1') return next(new HttpError(403, 'csrf', 'En-tête X-AstraPBX manquant'));
  next();
}

/** Authentification de l'app mobile par jeton d'appareil (contrat §3). */
export async function requireDevice(req: Request, _res: Response, next: NextFunction) {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) return next(new HttpError(401, 'unauthenticated', "Jeton d'appareil requis"));
  const d = await prisma.device.findUnique({ where: { tokenHash: sha256(h.slice(7).trim()) } });
  if (!d) return next(new HttpError(401, 'invalid_token', "Jeton d'appareil inconnu"));
  if (d.revokedAt) return next(new HttpError(410, 'revoked', 'Appareil révoqué'));
  req.device = { id: d.id, publicId: d.publicId, extensionId: d.extensionId, endpointId: d.endpointId };
  if (!d.lastSeenAt || Date.now() - d.lastSeenAt.getTime() > 60_000) await prisma.device.update({ where: { id: d.id }, data: { lastSeenAt: new Date() } }).catch(() => {});
  next();
}

/** Portail self-service : l'utilisateur de la console relié à une extension, ou l'appareil mobile. */
export async function requireSelf(req: Request, res: Response, next: NextFunction) {
  if (req.headers.authorization?.startsWith('Bearer ')) return requireDevice(req, res, next);
  return requireAuth()(req, res, (err?: unknown) => {
    if (err) return next(err);
    if (!req.user?.extensionId) return next(new HttpError(403, 'no_extension', "Aucune extension n'est associée à ce compte"));
    next();
  });
}
export const selfExtensionId = (req: Request) => (req.device?.extensionId ?? req.user?.extensionId)!;
