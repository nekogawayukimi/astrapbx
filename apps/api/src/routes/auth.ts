import { Router } from 'express';
import { z } from 'zod';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import { rateLimit } from 'express-rate-limit';
import { prisma } from '../db.js';
import { HttpError } from '../errors.js';
import { COOKIE, createSession, hashPassword, requireAuth, verifyPassword } from '../auth/session.js';
import { audit } from '../audit.js';
import { env } from '../env.js';
import { encrypt, decrypt } from '../crypto.js';

/** 10 essais par minute et par IP (CDC §5). */
export const loginLimiter = rateLimit({ windowMs: 60_000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: { code: 'rate_limited', message: 'Trop de tentatives, réessayez dans une minute' } }, skip: () => env.NODE_ENV === 'test' && !process.env.TEST_RATE_LIMIT });

export const passwordSchema = z.string().min(12, '12 caractères minimum').max(200);

const cookieOpts = () => ({ httpOnly: true, sameSite: 'strict' as const, secure: env.COOKIE_SECURE, path: '/' });

export function authRouter() {
  const r = Router();

  r.post('/login', loginLimiter, async (req, res) => {
    const { email, password } = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
    const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() }, include: { role: true } });
    if (!user || !user.active || !(await verifyPassword(user.passwordHash, password))) {
      await audit(req, 'login_failed', 'auth', null, undefined, { email });
      throw new HttpError(401, 'bad_credentials', 'Identifiant ou mot de passe incorrect');
    }
    const sid = await createSession(user.id, req.ip, req.headers['user-agent'], false);
    res.cookie(COOKIE, sid, cookieOpts());
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const mustEnroll = user.role.key === 'superadmin' && !user.totpEnabled;
    await audit({ ...req, user: { id: user.id, name: user.name } } as never, 'login', 'auth', user.id);
    res.json({ totpRequired: user.totpEnabled, totpEnrollmentRequired: mustEnroll });
  });

  r.post('/totp', loginLimiter, requireAuth({ allowPendingTotp: true }), async (req, res) => {
    const { code } = z.object({ code: z.string().regex(/^\d{6}$/) }).parse(req.body);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
    if (!u.totpSecret || !authenticator.check(code, decrypt(u.totpSecret))) throw new HttpError(401, 'bad_totp', 'Code incorrect');
    if (!u.totpEnabled) await prisma.user.update({ where: { id: u.id }, data: { totpEnabled: true } });
    await prisma.session.update({ where: { id: req.user!.sessionId }, data: { totpOk: true } });
    res.json({ ok: true });
  });

  /** Enrôlement TOTP (obligatoire pour les super-administrateurs). */
  r.post('/totp/setup', requireAuth({ allowPendingTotp: true }), async (req, res) => {
    const u = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
    if (u.totpEnabled) throw new HttpError(409, 'already_enabled', 'La double authentification est déjà active');
    const secret = authenticator.generateSecret();
    await prisma.user.update({ where: { id: u.id }, data: { totpSecret: encrypt(secret) } });
    const uri = authenticator.keyuri(u.email, 'AstraPBX', secret);
    res.json({ secret, otpauth: uri, qr: await QRCode.toDataURL(uri) });
  });

  r.post('/logout', requireAuth({ allowPendingTotp: true }), async (req, res) => {
    await prisma.session.delete({ where: { id: req.user!.sessionId } }).catch(() => {});
    res.clearCookie(COOKIE, cookieOpts());
    res.status(204).end();
  });

  r.get('/me', requireAuth({ allowPendingTotp: true }), async (req, res) => {
    const u = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id }, include: { role: true, extension: { select: { id: true, number: true, name: true } } } });
    const s = await prisma.session.findUnique({ where: { id: req.user!.sessionId } });
    res.json({
      id: u.id, email: u.email, name: u.name, role: { key: u.role.key, name: u.role.name }, permissions: u.role.permissions, extension: u.extension,
      totpEnabled: u.totpEnabled, totpPending: u.totpEnabled && !s?.totpOk, totpEnrollmentRequired: u.role.key === 'superadmin' && !u.totpEnabled,
    });
  });

  r.post('/password', requireAuth(), async (req, res) => {
    const { current, next } = z.object({ current: z.string(), next: passwordSchema }).parse(req.body);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
    if (!(await verifyPassword(u.passwordHash, current))) throw new HttpError(401, 'bad_credentials', 'Mot de passe actuel incorrect');
    await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(next) } });
    await prisma.session.deleteMany({ where: { userId: u.id, id: { not: req.user!.sessionId } } });
    await audit(req, 'password_change', 'users', u.id);
    res.status(204).end();
  });

  return r;
}
