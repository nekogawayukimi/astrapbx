import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { env } from '../env.js';
import { HttpError } from '../errors.js';

const run = promisify(execFile);
export const backupDir = () => path.join(env.DATA_DIR, 'backups');

/** Sauvegarde locale (EF-141) : base (pg_dump) + sons + messageries + configuration générée, dans une archive tar.gz. */
export async function createBackup() {
  await fs.mkdir(backupDir(), { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const work = path.join(backupDir(), `.work-${stamp}`);
  await fs.mkdir(work, { recursive: true });
  try {
    await run('pg_dump', ['--no-owner', '--format=custom', '--file', path.join(work, 'astrapbx.dump'), env.DATABASE_URL], { timeout: 600_000 })
      .catch((e) => { throw new HttpError(500, 'backup_failed', `pg_dump impossible : ${e.message.split('\n')[0]}`); });
    const name = `astrapbx-${stamp}.tar.gz`;
    const dirs = [env.SOUNDS_DIR, path.join(env.SPOOL_DIR, 'voicemail'), path.join(env.ASTERISK_CONF_DIR, 'astrapbx')].filter((d) => existsSync(d));
    await run('tar', ['-czf', path.join(backupDir(), name), '-C', work, 'astrapbx.dump', ...dirs.flatMap((d) => ['-C', path.dirname(path.resolve(d)), path.basename(d)])], { timeout: 600_000 });
    const st = await fs.stat(path.join(backupDir(), name));
    return { name, sizeBytes: st.size, createdAt: st.mtime };
  } finally { await fs.rm(work, { recursive: true, force: true }); }
}

export async function listBackups() {
  const files = (await fs.readdir(backupDir()).catch(() => [] as string[])).filter((f) => f.endsWith('.tar.gz'));
  const out = [];
  for (const f of files) { const st = await fs.stat(path.join(backupDir(), f)); out.push({ name: f, sizeBytes: st.size, createdAt: st.mtime }); }
  return out.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}
