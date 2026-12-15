import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { env } from '../env.js';
import { HttpError } from '../errors.js';

const run = promisify(execFile);

export const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'son';

/**
 * Conversion automatique (EF-63, EF-100) : WAV 8 kHz mono (compatible tous codecs) + SLN16 16 kHz pour G.722/Opus.
 * Renvoie le nom de fichier principal (relatif à SOUNDS_DIR) et la durée.
 */
export async function convertSound(input: string, baseName: string): Promise<{ file: string; durationSec: number }> {
  await fs.mkdir(env.SOUNDS_DIR, { recursive: true });
  const file = `${baseName}.wav`;
  try {
    await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', input, '-ac', '1', '-ar', '8000', '-acodec', 'pcm_s16le', path.join(env.SOUNDS_DIR, file)]);
    await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', input, '-ac', '1', '-ar', '16000', '-f', 's16le', path.join(env.SOUNDS_DIR, `${baseName}.sln16`)]);
  } catch (e) { throw new HttpError(422, 'conversion_failed', `Conversion audio impossible : ${(e as Error).message.split('\n')[0]}`); }
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path.join(env.SOUNDS_DIR, file)]).catch(() => ({ stdout: '0' }));
  return { file, durationSec: Math.round(Number(stdout) * 10) / 10 };
}

/** Synthèse vocale (EF-63) via la commande configurée, ex. « espeak-ng -v fr -w {out} {text} » ou « pico2wave -l fr-FR -w {out} {text} ». */
export async function synthesize(text: string, baseName: string) {
  const cmd = env.TTS_COMMAND;
  if (!cmd) throw new HttpError(501, 'tts_unavailable', 'Aucun moteur de synthèse vocale configuré (TTS_COMMAND)');
  const tmp = path.join(env.DATA_DIR, `tts-${Date.now()}.wav`);
  const [bin, ...args] = cmd.split(' ');
  await run(bin, args.map((a) => a.replace('{out}', tmp).replace('{text}', text)), { timeout: 30_000 }).catch((e) => { throw new HttpError(502, 'tts_failed', `Synthèse impossible : ${e.message}`); });
  try { return await convertSound(tmp, baseName); } finally { await fs.rm(tmp, { force: true }); }
}

export async function removeSoundFiles(file: string) {
  const base = file.replace(/\.wav$/, '');
  for (const ext of ['.wav', '.sln16']) await fs.rm(path.join(env.SOUNDS_DIR, base + ext), { force: true });
}
