import { Router } from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import multer from 'multer';
import { z } from 'zod';
import { prisma } from '../db.js';
import { env } from '../env.js';
import { HttpError, notFound } from '../errors.js';
import { requirePerm } from '../auth/session.js';
import { audit } from '../audit.js';
import { convertSound, removeSoundFiles, slug, synthesize } from '../services/sounds.js';
import { counts, deleteMessage, findMessage, greetingFile, listMessages } from '../services/voicemail.js';
import type { AppContext } from '../context.js';

const upload = multer({ dest: os.tmpdir(), limits: { fileSize: 50 * 1024 * 1024 }, fileFilter: (_req, f, cb) => cb(null, /^audio\//.test(f.mimetype) || /\.(wav|mp3|ogg|m4a|flac)$/i.test(f.originalname)) });
const id = (v: unknown) => z.coerce.number().int().positive().parse(v);

export function mediaRouter(ctx: AppContext) {
  const r = Router();

  // ---------- Bibliothèque de sons (EF-100) ----------
  r.get('/sounds', requirePerm('sounds', 'read'), async (_req, res) => {
    const [sounds, ivrs, routes, moh, groups, exts, queues] = await Promise.all([
      prisma.sound.findMany({ orderBy: { name: 'asc' } }), prisma.ivrMenu.findMany(), prisma.inboundRoute.findMany(), prisma.mohClass.findMany(),
      prisma.ringGroup.findMany(), prisma.extension.findMany({ where: { rbtSoundId: { not: null } } }), prisma.queue.findMany(),
    ]);
    void queues;
    res.json(sounds.map((s) => ({
      ...s,
      usage: [
        ...ivrs.filter((m) => m.announcementSoundId === s.id).map((m) => `SVI ${m.name}`),
        ...routes.filter((x) => x.rbtSoundId === s.id || x.recordingNoticeSoundId === s.id).map((x) => `Route ${x.name}`),
        ...moh.filter((m) => m.soundIds.includes(s.id)).map((m) => `MOH ${m.name}`),
        ...groups.filter((g) => g.rbtSoundId === s.id).map((g) => `Groupe ${g.name}`),
        ...exts.filter((e) => e.rbtSoundId === s.id).map((e) => `Extension ${e.number}`),
      ],
    })));
  });
  r.post('/sounds', requirePerm('sounds', 'create'), upload.single('file'), async (req, res) => {
    if (!req.file) throw new HttpError(400, 'no_file', 'Fichier audio manquant (WAV, MP3, OGG)');
    const meta = z.object({ name: z.string().min(1).max(80), type: z.enum(['announcement', 'moh', 'rbt']).default('announcement'), language: z.string().max(5).default('fr') }).parse(req.body);
    try {
      const base = `${slug(meta.name)}-${Date.now().toString(36)}`;
      const { file, durationSec } = await convertSound(req.file.path, base);
      const s = await prisma.sound.create({ data: { ...meta, file, durationSec, source: 'upload' } });
      await audit(req, 'create', 'sounds', s.id, undefined, meta);
      res.status(201).json(s);
    } finally { fs.rm(req.file.path, () => {}); }
  });
  r.post('/sounds/tts', requirePerm('sounds', 'create'), async (req, res) => {
    const b = z.object({ name: z.string().min(1).max(80), text: z.string().min(1).max(1000), type: z.enum(['announcement', 'moh', 'rbt']).default('announcement') }).parse(req.body);
    const { file, durationSec } = await synthesize(b.text, `${slug(b.name)}-${Date.now().toString(36)}`);
    const s = await prisma.sound.create({ data: { name: b.name, type: b.type, file, durationSec, source: 'tts', ttsText: b.text } });
    await audit(req, 'create', 'sounds', s.id, undefined, b);
    res.status(201).json(s);
  });
  r.get('/sounds/:id/audio', requirePerm('sounds', 'read'), async (req, res) => {
    const s = await prisma.sound.findUnique({ where: { id: id(req.params.id) } });
    if (!s) throw notFound('Son');
    const f = path.join(env.SOUNDS_DIR, path.basename(s.file));
    if (!fs.existsSync(f)) throw notFound('Fichier audio');
    res.type('audio/wav'); fs.createReadStream(f).pipe(res);
  });
  r.patch('/sounds/:id', requirePerm('sounds', 'update'), async (req, res) => {
    const b = z.object({ name: z.string().min(1).max(80).optional(), type: z.enum(['announcement', 'moh', 'rbt']).optional(), language: z.string().max(5).optional() }).parse(req.body);
    res.json(await prisma.sound.update({ where: { id: id(req.params.id) }, data: b }));
  });
  r.delete('/sounds/:id', requirePerm('sounds', 'delete'), async (req, res) => {
    const s = await prisma.sound.findUnique({ where: { id: id(req.params.id) } });
    if (!s) throw notFound('Son');
    const used = await prisma.ivrMenu.count({ where: { announcementSoundId: s.id } }) + await prisma.mohClass.count({ where: { soundIds: { has: s.id } } }) + await prisma.inboundRoute.count({ where: { OR: [{ rbtSoundId: s.id }, { recordingNoticeSoundId: s.id }] } });
    if (used) throw new HttpError(409, 'in_use', 'Ce son est encore utilisé');
    await prisma.sound.delete({ where: { id: s.id } });
    await removeSoundFiles(s.file);
    await audit(req, 'delete', 'sounds', s.id, s);
    res.status(204).end();
  });
  /** Importe une annonce enregistrée depuis un poste avec le code étoile (fichier astrapbx/recorded/...). */
  r.post('/sounds/import-recorded', requirePerm('sounds', 'create'), async (req, res) => {
    const b = z.object({ file: z.string().regex(/^[0-9]+-[0-9]+\.wav$/), name: z.string().min(1).max(80) }).parse(req.body);
    const src = path.join(env.SOUNDS_DIR, 'recorded', b.file);
    if (!fs.existsSync(src)) throw notFound('Enregistrement');
    const { file, durationSec } = await convertSound(src, `${slug(b.name)}-${Date.now().toString(36)}`);
    res.status(201).json(await prisma.sound.create({ data: { name: b.name, file, durationSec, source: 'phone' } }));
  });
  r.get('/sounds/recorded', requirePerm('sounds', 'read'), async (_req, res) => {
    const dir = path.join(env.SOUNDS_DIR, 'recorded');
    res.json((await fs.promises.readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith('.wav')).map((f) => ({ file: f, extension: f.split('-')[0], at: new Date(Number(f.split('-')[1]?.replace('.wav', '')) * 1000) })));
  });

  // ---------- Messages vocaux côté console (EF-92) ----------
  r.get('/voicemail/:mailbox/messages', requirePerm('voicemail', 'read'), async (req, res) => {
    const list = await listMessages(z.string().regex(/^\d{2,6}$/).parse(req.params.mailbox));
    res.json(list.map(({ audioFile, ...m }) => { void audioFile; return m; }));
  });
  r.get('/voicemail/:mailbox/messages/:msg/audio', requirePerm('voicemail', 'read'), async (req, res) => {
    const m = await findMessage(req.params.mailbox, req.params.msg);
    if (!m) throw notFound('Message');
    await audit(req, 'listen', 'voicemail', req.params.mailbox, undefined, { message: m.id });
    res.type('audio/wav'); fs.createReadStream(m.audioFile).pipe(res);
  });
  r.delete('/voicemail/:mailbox/messages/:msg', requirePerm('voicemail', 'delete'), async (req, res) => {
    const m = await findMessage(req.params.mailbox, req.params.msg);
    if (!m) throw notFound('Message');
    await deleteMessage(m);
    const c = await counts(req.params.mailbox); await ctx.pbx.notifyMwi(req.params.mailbox, c.new, c.old);
    await audit(req, 'delete', 'voicemail', req.params.mailbox, { message: m.id });
    res.status(204).end();
  });
  r.post('/voicemail/:mailbox/greetings/:kind', requirePerm('voicemail', 'update'), upload.single('file'), async (req, res) => {
    const kind = z.enum(['unavail', 'busy', 'temp', 'greet']).parse(req.params.kind);
    if (!req.file) throw new HttpError(400, 'no_file', 'Fichier audio manquant');
    const target = greetingFile(z.string().regex(/^\d{2,6}$/).parse(req.params.mailbox), kind);
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    const { execFile } = await import('node:child_process');
    await new Promise<void>((ok, ko) => execFile('ffmpeg', ['-y', '-loglevel', 'error', '-i', req.file!.path, '-ac', '1', '-ar', '8000', target], (e) => (e ? ko(new HttpError(422, 'conversion_failed', 'Conversion impossible')) : ok())));
    fs.rm(req.file.path, () => {});
    res.status(204).end();
  });
  r.get('/voicemail/:mailbox/greetings', requirePerm('voicemail', 'read'), async (req, res) => {
    res.json(Object.fromEntries((['unavail', 'busy', 'temp', 'greet'] as const).map((k) => [k, fs.existsSync(greetingFile(req.params.mailbox, k))])));
  });
  return r;
}
