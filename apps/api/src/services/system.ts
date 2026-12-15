import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { X509Certificate } from 'node:crypto';
import { env } from '../env.js';

let lastCpu = os.cpus().map((c) => c.times);

/** Ressources du serveur (EF-03) et alertes (EF-04). */
export async function resources() {
  const cpus = os.cpus().map((c) => c.times);
  let idle = 0, total = 0;
  cpus.forEach((t, i) => {
    const p = lastCpu[i] ?? t;
    const d = { user: t.user - p.user, nice: t.nice - p.nice, sys: t.sys - p.sys, idle: t.idle - p.idle, irq: t.irq - p.irq };
    idle += d.idle; total += d.user + d.nice + d.sys + d.idle + d.irq;
  });
  lastCpu = cpus;
  const st = await fs.statfs(env.SPOOL_DIR).catch(() => fs.statfs('/'));
  const disk = 1 - st.bavail / st.blocks;
  let tlsExpiresInDays: number | null = null;
  try {
    const crt = new X509Certificate(await fs.readFile(path.join(env.ASTERISK_CONF_DIR, 'keys', 'astrapbx.crt')));
    tlsExpiresInDays = Math.floor((new Date(crt.validTo).getTime() - Date.now()) / 86400000);
  } catch { /* pas de certificat lisible */ }
  return {
    cpuPercent: total ? Math.round((1 - idle / total) * 100) : 0,
    memory: { usedBytes: os.totalmem() - os.freemem(), totalBytes: os.totalmem() },
    diskPercent: Math.round(disk * 100),
    tlsExpiresInDays, uptimeSec: Math.round(os.uptime()), load: os.loadavg(),
  };
}

/** Rapport de diagnostic écrit par l'installateur (EF-153), s'il existe. */
export async function installReport() {
  try { return JSON.parse(await fs.readFile(path.join(env.INSTALL_DIR, 'install-report.json'), 'utf8')); } catch { return null; }
}
