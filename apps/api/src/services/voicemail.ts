import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../env.js';

export interface VoicemailMessage { id: string; mailbox: string; folder: 'INBOX' | 'Old'; num: string; from: string; fromName: string; receivedAt: string; durationSec: number; transcription?: string; audioFile: string }

const boxDir = (mailbox: string) => path.join(env.SPOOL_DIR, 'voicemail', 'default', mailbox.replace(/[^0-9]/g, ''));

function parseTxt(txt: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of txt.split('\n')) { const i = line.indexOf('='); if (i > 0 && !line.startsWith(';')) out[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
  return out;
}
function parseCallerId(cid: string) { const m = /^"?([^"<]*)"?\s*<([^>]*)>/.exec(cid); return m ? { name: m[1].trim(), num: m[2] } : { name: '', num: cid }; }

/** Lit les messages d'une boîte dans le spool d'Asterisk (fichiers msgNNNN.txt + audio). */
export async function listMessages(mailbox: string): Promise<VoicemailMessage[]> {
  const out: VoicemailMessage[] = [];
  for (const folder of ['INBOX', 'Old'] as const) {
    const dir = path.join(boxDir(mailbox), folder);
    const files = await fs.readdir(dir).catch(() => [] as string[]);
    for (const f of files.filter((x) => /^msg\d{4}\.txt$/.test(x))) {
      const num = f.slice(3, 7);
      const meta = parseTxt(await fs.readFile(path.join(dir, f), 'utf8'));
      const audio = files.find((x) => x.startsWith(`msg${num}.`) && /\.(wav|WAV|gsm|ogg)$/.test(x));
      if (!audio) continue;
      const cid = parseCallerId(meta.callerid ?? '');
      const transcription = await fs.readFile(path.join(dir, `msg${num}.transcription`), 'utf8').catch(() => undefined);
      out.push({ id: meta.msg_id || `${folder}-${num}`, mailbox, folder, num, from: cid.num, fromName: cid.name, receivedAt: new Date(Number(meta.origtime ?? 0) * 1000).toISOString(), durationSec: Number(meta.duration ?? 0), transcription: transcription?.trim(), audioFile: path.join(dir, audio) });
    }
  }
  return out.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
}

export async function findMessage(mailbox: string, id: string) {
  const m = (await listMessages(mailbox)).find((x) => x.id === id);
  return m ?? null;
}

async function filesOf(m: VoicemailMessage) {
  const dir = path.join(boxDir(m.mailbox), m.folder);
  return (await fs.readdir(dir)).filter((x) => x.startsWith(`msg${m.num}.`)).map((x) => path.join(dir, x));
}

export async function deleteMessage(m: VoicemailMessage) { for (const f of await filesOf(m)) await fs.rm(f, { force: true }); }

/** Marquer lu = déplacer dans Old (comme le fait VoiceMailMain). */
export async function markRead(m: VoicemailMessage, read: boolean) {
  const target = read ? 'Old' : 'INBOX';
  if (m.folder === target) return;
  const tdir = path.join(boxDir(m.mailbox), target);
  await fs.mkdir(tdir, { recursive: true });
  const existing = new Set((await fs.readdir(tdir)).filter((x) => /^msg\d{4}\./.test(x)).map((x) => x.slice(3, 7)));
  let n = 0; while (existing.has(String(n).padStart(4, '0'))) n++;
  const num = String(n).padStart(4, '0');
  for (const f of await filesOf(m)) await fs.rename(f, path.join(tdir, path.basename(f).replace(/^msg\d{4}/, `msg${num}`)));
}

export async function counts(mailbox: string) {
  const list = await listMessages(mailbox);
  return { new: list.filter((m) => m.folder === 'INBOX').length, old: list.filter((m) => m.folder === 'Old').length };
}

/** Annonces personnelles : unavail, busy, temp, greet (EF-90). */
export const greetingFile = (mailbox: string, kind: 'unavail' | 'busy' | 'temp' | 'greet') => path.join(boxDir(mailbox), `${kind}.wav`);
export { boxDir };
