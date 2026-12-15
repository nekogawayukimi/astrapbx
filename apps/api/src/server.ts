import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Server as IoServer } from 'socket.io';
import { parse as parseCookie } from 'cookie';
import { env } from './env.js';
import { logger } from './logger.js';
import { prisma } from './db.js';
import { createApp } from './app.js';
import { createPbx } from './asterisk/pbx.js';
import { startSimulator } from './asterisk/simulator.js';
import { ensureReferenceData } from './bootstrap.js';
import { startPushGateway } from './services/push.js';
import { startFirewall } from './services/firewall.js';
import { startRuntimeEvents } from './services/runtimeEvents.js';
import { getSettings } from './services/settings.js';
import { sha256 } from './crypto.js';
import { COOKIE } from './auth/session.js';
import { queueName } from '@astrapbx/asterisk-gen';
import type { AppContext } from './context.js';

async function refreshNames(ctx: AppContext) {
  const [exts, queues, ivrs, groups, trunks] = await Promise.all([prisma.extension.findMany({ select: { number: true, name: true } }), prisma.queue.findMany(), prisma.ivrMenu.findMany(), prisma.ringGroup.findMany(), prisma.trunk.findMany()]);
  for (const e of exts) ctx.pbx.live.names.set(e.number, e.name);
  for (const q of queues) { ctx.pbx.live.names.set(q.number, q.name); ctx.pbx.live.serviceLevels.set(queueName(q), q.serviceLevelSec); }
  for (const g of groups) ctx.pbx.live.names.set(g.number, g.name);
  for (const m of ivrs) if (m.number) ctx.pbx.live.names.set(m.number, `SVI ${m.name}`);
  for (const t of trunks) ctx.pbx.live.trunkEndpoints.add(t.endpoint);
}

/** Purge RGPD (CDC §5) : CDR, enregistrements et messages au-delà de la durée de conservation. */
async function retentionJob() {
  const r = (await getSettings()).retention;
  const before = (days: number) => new Date(Date.now() - days * 86400_000);
  const { count } = await prisma.cdr.deleteMany({ where: { calldate: { lt: before(r.cdrDays) } } });
  await prisma.cel.deleteMany({ where: { eventtime: { lt: before(r.cdrDays) } } });
  const dir = path.join(env.SPOOL_DIR, 'monitor');
  let files = 0;
  for (const f of await fs.readdir(dir).catch(() => [] as string[])) {
    const st = await fs.stat(path.join(dir, f)).catch(() => null);
    if (st && st.mtime < before(r.recordingsDays)) { await fs.rm(path.join(dir, f), { force: true }); files++; }
  }
  await prisma.session.deleteMany({ where: { lastSeenAt: { lt: before(1) } } });
  await prisma.provisioningToken.deleteMany({ where: { expiresAt: { lt: before(7) } } });
  if (count || files) logger.info({ cdr: count, recordings: files }, 'Purge de conservation effectuée');
}

async function main() {
  await ensureReferenceData();
  const pbx = createPbx(env);
  const ctx: AppContext = { pbx };
  const app = createApp(ctx);
  const server = http.createServer(app);
  const io = new IoServer(server, { path: '/live', serveClient: false });
  ctx.io = io;

  // Socket.IO : mêmes sessions que l'API (cookie), flux temps réel < 1 s (CDC §5)
  io.use(async (socket, next) => {
    const raw = parseCookie(socket.handshake.headers.cookie ?? '')[COOKIE];
    const s = raw ? await prisma.session.findUnique({ where: { id: sha256(raw) }, include: { user: { include: { role: true } } } }) : null;
    if (!s || !s.user.active) return next(new Error('unauthenticated'));
    const perms = s.user.role.permissions as Record<string, string[]>;
    if (!perms.live?.includes('read') && !perms.dashboard?.includes('read')) return next(new Error('forbidden'));
    next();
  });
  io.on('connection', (socket) => socket.emit('state', pbx.live.snapshot()));
  pbx.live.on('changed', (kinds: string[]) => {
    const snap = pbx.live.snapshot();
    io.emit('update', Object.fromEntries(kinds.map((k) => [k, (snap as Record<string, unknown>)[k]])));
  });

  await refreshNames(ctx);
  setInterval(() => void refreshNames(ctx).catch(() => {}), 60_000).unref();
  startPushGateway(pbx);
  startFirewall(pbx);
  startRuntimeEvents(pbx);
  if (pbx.mode === 'mock') await startSimulator(pbx);
  setInterval(() => void retentionJob().catch((err) => logger.warn({ err }, 'Purge en échec')), 6 * 3600_000).unref();

  server.listen(env.PORT, env.HOST, () => logger.info({ port: env.PORT, asterisk: pbx.mode }, 'API AstraPBX démarrée'));
  const stop = () => { logger.info('Arrêt'); pbx.close(); io.close(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 5000).unref(); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}

main().catch((err) => { logger.fatal({ err }, 'Démarrage impossible'); process.exit(1); });
