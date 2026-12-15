import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import { z } from 'zod';
import { env } from './env.js';
import { logger } from './logger.js';
import { errorHandler, HttpError } from './errors.js';
import { csrfGuard, requireAuth, hashPassword, createSession, COOKIE } from './auth/session.js';
import { authRouter, passwordSchema, loginLimiter } from './routes/auth.js';
import { extensionsRouter, devicesRouter } from './routes/extensions.js';
import { mobileRouter } from './routes/mobile.js';
import { telephonyRouter } from './routes/telephony.js';
import { mediaRouter } from './routes/media.js';
import { cdrRouter } from './routes/cdr.js';
import { liveRouter } from './routes/live.js';
import { systemRouter } from './routes/system.js';
import { metricsRegistry } from './services/metrics.js';
import { prisma } from './db.js';
import { saveSettings } from './services/settings.js';
import { audit } from './audit.js';
import { openapi } from './openapi.js';
import type { AppContext } from './context.js';

export function createApp(ctx: AppContext) {
  const app = express();
  app.set('trust proxy', env.TRUST_PROXY);
  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:'], mediaSrc: ["'self'", 'blob:'], connectSrc: ["'self'", 'ws:', 'wss:'], styleSrc: ["'self'", "'unsafe-inline'"], scriptSrc: ["'self'"] } },
    hsts: env.COOKIE_SECURE ? { maxAge: 31536000, includeSubDomains: true } : false,
  }));
  if (env.NODE_ENV !== 'test') app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/healthz' } }));
  app.use(cookieParser());
  app.use(express.json({ limit: '2mb' }));
  app.use(express.text({ type: 'text/csv', limit: '5mb' }));

  app.get('/healthz', (_req, res) => res.json({ ok: true, asterisk: ctx.pbx.isConnected() }));
  const metrics = metricsRegistry(ctx.pbx);
  app.get('/metrics', async (_req, res) => { res.type(metrics.contentType).send(await metrics.metrics()); });

  const api = express.Router();
  api.use(csrfGuard);
  api.get('/openapi.json', (_req, res) => res.json(openapi));
  api.use('/auth', authRouter());

  // EF-150 : assistant de première configuration, disponible tant qu'aucun compte n'existe
  api.post('/setup', loginLimiter, async (req, res) => {
    if (await prisma.user.count()) throw new HttpError(409, 'already_setup', 'La console est déjà configurée');
    const b = z.object({
      admin: z.object({ email: z.string().email(), name: z.string().min(1), password: passwordSchema }),
      extensionRange: z.object({ from: z.number().int().min(10), to: z.number().int().max(999999) }).optional(),
      publicHost: z.string().optional(), timezone: z.string().optional(),
    }).parse(req.body);
    const role = await prisma.role.findUniqueOrThrow({ where: { key: 'superadmin' } });
    const u = await prisma.user.create({ data: { email: b.admin.email.toLowerCase(), name: b.admin.name, passwordHash: await hashPassword(b.admin.password), roleId: role.id } });
    await saveSettings({ ...(b.extensionRange ? { extensionRange: b.extensionRange } : {}), ...(b.publicHost ? { publicHost: b.publicHost } : {}), ...(b.timezone ? { timezone: b.timezone } : {}) });
    const sid = await createSession(u.id, req.ip, req.headers['user-agent'], false);
    res.cookie(COOKIE, sid, { httpOnly: true, sameSite: 'strict', secure: env.COOKIE_SECURE, path: '/' });
    await audit({ ...req, user: { id: u.id, name: u.name } } as never, 'setup', 'system', u.id);
    res.status(201).json({ ok: true, totpEnrollmentRequired: true });
  });
  api.get('/setup/status', async (_req, res) => res.json({ needsSetup: (await prisma.user.count()) === 0 }));

  // Contrat mobile : routes publiques (jeton) et « appareil » (Bearer), plus /me et /directory
  api.use(mobileRouter(ctx));

  // Console : session obligatoire
  api.use(requireAuth());
  api.use('/extensions', extensionsRouter(ctx));
  api.use('/devices', devicesRouter(ctx));
  api.use('/cdr', cdrRouter());
  api.use('/live', liveRouter(ctx));
  api.use(telephonyRouter(ctx));
  api.use(mediaRouter(ctx));
  api.use(systemRouter(ctx));
  api.use((_req, _res, next) => next(new HttpError(404, 'not_found', 'Route inconnue')));
  app.use('/api/v1', api);

  // Lien de provisioning envoyé par email : ouvre AsterPhone (le jeton reste dans le fragment #, jamais envoyé au serveur)
  app.get('/provision.js', (_req, res) => res.type('application/javascript').send(
    "var q=location.hash.slice(1);var a=document.getElementById('open');if(q){a.href='asterphone://provision?'+q;location.href=a.href;}else{a.textContent='Lien incomplet';}"));
  app.get('/provision', (_req, res) => res.type('html').send(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Configurer AsterPhone</title>
<style>body{font-family:system-ui,sans-serif;max-width:28rem;margin:3rem auto;padding:0 1rem;color:#0f172a}a.b{display:block;margin-top:1.5rem;padding:1rem;border-radius:.75rem;background:#2563eb;color:#fff;text-align:center;text-decoration:none;font-weight:600}</style></head>
<body><h1>Configurer AsterPhone</h1><p>Ce lien configure votre poste dans l'application AsterPhone. Il ne sert qu'une fois et expire au bout de 15 minutes.</p>
<a id="open" class="b" href="#">Ouvrir AsterPhone</a><p>Si rien ne se passe, installez d'abord AsterPhone, puis rouvrez ce lien depuis votre téléphone.</p><script src="/provision.js"></script></body></html>`));

  // Application React (production)
  if (env.WEB_DIST && fs.existsSync(env.WEB_DIST)) {
    app.use(express.static(env.WEB_DIST, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(env.WEB_DIST!, 'index.html')));
  }
  app.use(errorHandler);
  return app;
}
