import fs from 'node:fs/promises';
import path from 'node:path';
import { generateAll, modulesToReload, type GeneratedFiles, type ValidationIssue } from '@astrapbx/asterisk-gen';
import type { Prisma } from '@prisma/client';
import { prisma } from '../db.js';
import { env } from '../env.js';
import { logger } from '../logger.js';
import { HttpError } from '../errors.js';
import type { Pbx } from '../asterisk/pbx.js';
import { buildPbxSnapshot, diffRaw, dumpRaw, type Change, type RawSnapshot } from './snapshot.js';
import { buildRealtimeRows, writeRealtime } from './realtime.js';
import { syncAllAstDb } from './astdb.js';
import { invalidateSettings } from './settings.js';

let applying = false;

export async function lastApplied() {
  return prisma.configVersion.findFirst({ where: { status: 'applied' }, orderBy: { id: 'desc' } });
}

export async function pendingChanges(): Promise<{ changes: Change[]; baseVersion: number | null }> {
  const last = await lastApplied();
  return { changes: diffRaw((last?.snapshot as unknown as RawSnapshot) ?? null, await dumpRaw()), baseVersion: last?.id ?? null };
}

/** Prévisualise sans rien écrire : changements, fichiers et contrôles. */
export async function previewConfig() {
  const snap = await buildPbxSnapshot();
  const gen = generateAll(snap);
  const { changes, baseVersion } = await pendingChanges();
  const last = await lastApplied();
  const prevFiles = (last?.files as GeneratedFiles | undefined) ?? {};
  const changedFiles = Object.keys(gen.files).filter((f) => prevFiles[f] !== gen.files[f]);
  return { changes, baseVersion, issues: gen.issues, changedFiles, reload: modulesToReload([...changedFiles, ...(changes.length ? ['realtime'] : [])]) };
}

async function writeFilesAtomically(files: GeneratedFiles) {
  const root = env.ASTERISK_CONF_DIR;
  const live = path.join(root, 'astrapbx');
  const staging = path.join(root, '.astrapbx-staging');
  const prev = path.join(root, '.astrapbx-previous');
  await fs.rm(staging, { recursive: true, force: true });
  await fs.mkdir(staging, { recursive: true });
  // Fichiers lisibles par Asterisk : même propriétaire que le dossier de configuration (utile si la console tourne en root)
  const owner = await fs.stat(root);
  const asRoot = process.getuid?.() === 0;
  if (asRoot) await fs.chown(staging, owner.uid, owner.gid);
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(staging, path.basename(name));
    await fs.writeFile(target, content, { mode: 0o640 });
    if (asRoot) await fs.chown(target, owner.uid, owner.gid);
  }
  await fs.rm(prev, { recursive: true, force: true });
  await fs.rename(live, prev).catch(() => {});
  await fs.rename(staging, live);
  return { restore: async () => { await fs.rm(live, { recursive: true, force: true }); await fs.rename(prev, live).catch(() => {}); } };
}

async function syncMohLayout(layout: Record<string, string[]>) {
  for (const [dir, files] of Object.entries(layout)) {
    const target = path.join(env.MOH_DIR, path.basename(dir));
    await fs.mkdir(target, { recursive: true });
    const wanted = new Set(files.map((f) => path.basename(f)));
    for (const existing of await fs.readdir(target)) if (!wanted.has(existing)) await fs.rm(path.join(target, existing), { force: true });
    for (const f of files) await fs.copyFile(path.join(env.SOUNDS_DIR, f), path.join(target, path.basename(f))).catch((err) => logger.warn({ err: err.message, f }, 'Son de MOH absent'));
  }
}

const RELOAD_ERROR = /(unable|failed|error|not found|no such)/i;

/**
 * Application en deux temps (CDC §4.2) : génération + contrôles, bascule des fichiers, realtime,
 * rechargement des seuls modules concernés, retour automatique à l'état précédent en cas d'échec.
 */
export async function applyConfig(pbx: Pbx, authorId: number | null, comment?: string): Promise<{ version: number; issues: ValidationIssue[]; reloaded: string[] }> {
  if (applying) throw new HttpError(409, 'busy', 'Une application est déjà en cours');
  applying = true;
  try {
    const snap = await buildPbxSnapshot();
    const gen = generateAll(snap);
    const errors = gen.issues.filter((i) => i.level === 'error');
    if (errors.length) throw new HttpError(422, 'invalid_config', 'La configuration est invalide et n’a pas été appliquée', gen.issues);

    const raw = await dumpRaw();
    const last = await lastApplied();
    const diff = diffRaw((last?.snapshot as unknown as RawSnapshot) ?? null, raw);
    const prevFiles = (last?.files as GeneratedFiles | undefined) ?? {};
    const changedFiles = Object.keys(gen.files).filter((f) => prevFiles[f] !== gen.files[f]);
    const rows = await buildRealtimeRows(snap);
    const previousRows = await prisma.$transaction(async (tx) => ({
      endpoints: await tx.psEndpoint.findMany(), auths: await tx.psAuth.findMany(), aors: await tx.psAor.findMany(),
      registrations: await tx.psRegistration.findMany(), identifies: await tx.psEndpointIdIp.findMany(),
    }));

    const files = await writeFilesAtomically(gen.files);
    await prisma.$transaction((tx) => writeRealtime(rows, tx), { timeout: 60_000 });
    await syncMohLayout(gen.mohLayout);

    const reloads = modulesToReload([...changedFiles, 'realtime']);
    const outputs: string[] = [];
    try {
      for (const cmd of reloads) {
        const out = await pbx.command(cmd);
        outputs.push(out);
        if (cmd === 'dialplan reload' && RELOAD_ERROR.test(out) && !/Dialplan reloaded/i.test(out)) throw new Error(`Rechargement refusé : ${out.slice(0, 300)}`);
      }
    } catch (err) {
      logger.error({ err }, 'Rechargement en échec, retour à la configuration précédente');
      await files.restore();
      await prisma.$transaction((tx) => writeRealtime(previousRows as never, tx), { timeout: 60_000 });
      for (const cmd of reloads) await pbx.command(cmd).catch(() => {});
      await prisma.configVersion.create({ data: { authorId, snapshot: raw as unknown as Prisma.InputJsonValue, files: gen.files, diff: diff as unknown as Prisma.InputJsonValue, status: 'failed', comment: (err as Error).message } });
      throw new HttpError(502, 'reload_failed', `Asterisk a refusé la configuration, l'état précédent est restauré : ${(err as Error).message}`);
    }
    await syncAllAstDb(pbx);
    const v = await prisma.configVersion.create({ data: { authorId, snapshot: raw as unknown as Prisma.InputJsonValue, files: gen.files, diff: diff as unknown as Prisma.InputJsonValue, status: 'applied', comment, appliedAt: new Date() } });
    invalidateSettings();
    return { version: v.id, issues: gen.issues, reloaded: reloads };
  } finally { applying = false; }
}

type Tx = Prisma.TransactionClient;
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const dates = (r: R) => { const c = { ...r }; for (const k of ['createdAt', 'updatedAt']) if (typeof c[k] === 'string') c[k] = new Date(c[k]); return c; };

async function syncTable(tx: Tx, model: string, rows: R[], key = 'id') {
  const delegate = (tx as unknown as Record<string, { deleteMany: (a: unknown) => Promise<unknown>; upsert: (a: unknown) => Promise<unknown> }>)[model];
  await delegate.deleteMany({ where: { [key]: { notIn: rows.map((r) => r[key]) } } });
  for (const r of rows) { const d = dates(r); await delegate.upsert({ where: { [key]: r[key] }, create: d, update: d }); }
}

/** Restaure en base l'instantané d'une version (les appareils et états d'exécution sont conservés). */
export async function restoreRaw(raw: RawSnapshot) {
  await prisma.$transaction(async (tx) => {
    await tx.ivrOption.deleteMany(); await tx.queueMember.deleteMany(); await tx.ringGroupMember.deleteMany(); await tx.did.deleteMany();
    await syncTable(tx, 'featureCode', raw.featureCodes, 'key');
    await syncTable(tx, 'mohClass', raw.mohClasses);
    await syncTable(tx, 'conferenceRoom', raw.conferenceRooms);
    await syncTable(tx, 'timeCalendar', raw.calendars.map((c) => { const x = { ...c }; delete x.force; return x; }));
    await syncTable(tx, 'trunk', raw.trunks);
    await syncTable(tx, 'inboundRoute', raw.inboundRoutes);
    await syncTable(tx, 'outboundRoute', raw.outboundRoutes);
    await syncTable(tx, 'ivrMenu', raw.ivrMenus);
    await syncTable(tx, 'queue', raw.queues);
    await syncTable(tx, 'ringGroup', raw.ringGroups);
    await syncTable(tx, 'extension', raw.extensions);
    await syncTable(tx, 'voicemailBox', raw.voicemailBoxes);
    for (const d of raw.dids) await tx.did.create({ data: d as Prisma.DidUncheckedCreateInput });
    for (const o of raw.ivrOptions) await tx.ivrOption.create({ data: o as Prisma.IvrOptionUncheckedCreateInput });
    for (const m of raw.queueMembers) await tx.queueMember.create({ data: m as Prisma.QueueMemberUncheckedCreateInput });
    for (const m of raw.ringGroupMembers) await tx.ringGroupMember.create({ data: m as Prisma.RingGroupMemberUncheckedCreateInput });
    await tx.setting.upsert({ where: { key: 'general' }, create: { key: 'general', value: raw.settings as Prisma.InputJsonValue }, update: { value: raw.settings as Prisma.InputJsonValue } });
    // Réaligne les séquences d'identifiants après insertion d'identifiants explicites
    for (const t of ['extensions', 'trunks', 'dids', 'inbound_routes', 'outbound_routes', 'time_calendars', 'ivr_menus', 'ivr_options', 'queues', 'ring_groups', 'ring_group_members', 'voicemail_boxes', 'moh_classes', 'conference_rooms']) {
      await tx.$executeRawUnsafe(`SELECT setval(pg_get_serial_sequence('${t}', 'id'), COALESCE((SELECT MAX(id) FROM ${t}), 0) + 1, false)`);
    }
  }, { timeout: 120_000 });
  invalidateSettings();
}

/** Retour arrière (EF-140) : restaure la version demandée puis l'applique comme une nouvelle version. */
export async function rollbackTo(pbx: Pbx, versionId: number, authorId: number | null) {
  const v = await prisma.configVersion.findUnique({ where: { id: versionId } });
  if (!v) throw new HttpError(404, 'not_found', 'Version introuvable');
  const backup = await dumpRaw();
  await restoreRaw(v.snapshot as unknown as RawSnapshot);
  try {
    const r = await applyConfig(pbx, authorId, `Retour à la version ${versionId}`);
    await prisma.configVersion.updateMany({ where: { id: { gt: versionId, lt: r.version }, status: 'applied' }, data: { status: 'rolled_back' } });
    return r;
  } catch (e) {
    await restoreRaw(backup);
    throw e;
  }
}

/** Abandonne les brouillons : remet la base dans l'état de la dernière version appliquée. */
export async function discardPending() {
  const last = await lastApplied();
  if (!last) throw new HttpError(409, 'no_version', 'Aucune version appliquée à restaurer');
  await restoreRaw(last.snapshot as unknown as RawSnapshot);
}
