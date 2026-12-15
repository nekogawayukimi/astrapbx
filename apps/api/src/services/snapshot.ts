import path from 'node:path';
import { env } from '../env.js';
import { forwardsSchema, settingsSchema, defaultFeatureCodes, type Destination } from '@astrapbx/shared';
import type { PbxSnapshot } from '@astrapbx/asterisk-gen';
import { prisma } from '../db.js';
import { decrypt } from '../crypto.js';
import type { Prisma } from '@prisma/client';

/**
 * Instantané brut de la configuration versionnée (lignes des tables métier, secrets restant chiffrés).
 * Les états d'exécution (DND, renvois, connexion aux files, appareils) n'en font pas partie : ils s'appliquent immédiatement.
 */
export interface RawSnapshot {
  extensions: Record<string, unknown>[]; trunks: Record<string, unknown>[]; dids: Record<string, unknown>[];
  inboundRoutes: Record<string, unknown>[]; outboundRoutes: Record<string, unknown>[]; calendars: Record<string, unknown>[];
  ivrMenus: Record<string, unknown>[]; ivrOptions: Record<string, unknown>[]; queues: Record<string, unknown>[];
  queueMembers: Record<string, unknown>[]; ringGroups: Record<string, unknown>[]; ringGroupMembers: Record<string, unknown>[];
  voicemailBoxes: Record<string, unknown>[]; mohClasses: Record<string, unknown>[]; conferenceRooms: Record<string, unknown>[];
  featureCodes: Record<string, unknown>[]; settings: Record<string, unknown>;
}

export const RUNTIME_EXTENSION_FIELDS = ['dnd', 'forwards', 'queueLoggedIn', 'updatedAt', 'createdAt'] as const;

const plain = <T>(rows: T[]) => JSON.parse(JSON.stringify(rows)) as Record<string, unknown>[];

export async function dumpRaw(tx: Prisma.TransactionClient = prisma): Promise<RawSnapshot> {
  const [extensions, trunks, dids, inboundRoutes, outboundRoutes, calendars, ivrMenus, ivrOptions, queues, queueMembers, ringGroups, ringGroupMembers, voicemailBoxes, mohClasses, conferenceRooms, featureCodes, settings] = await Promise.all([
    tx.extension.findMany({ orderBy: { id: 'asc' } }), tx.trunk.findMany({ orderBy: { id: 'asc' } }), tx.did.findMany({ orderBy: { id: 'asc' } }),
    tx.inboundRoute.findMany({ orderBy: { id: 'asc' } }), tx.outboundRoute.findMany({ orderBy: { id: 'asc' } }), tx.timeCalendar.findMany({ orderBy: { id: 'asc' } }),
    tx.ivrMenu.findMany({ orderBy: { id: 'asc' } }), tx.ivrOption.findMany({ orderBy: { id: 'asc' } }), tx.queue.findMany({ orderBy: { id: 'asc' } }),
    tx.queueMember.findMany({ orderBy: [{ queueId: 'asc' }, { extensionId: 'asc' }] }), tx.ringGroup.findMany({ orderBy: { id: 'asc' } }), tx.ringGroupMember.findMany({ orderBy: { id: 'asc' } }),
    tx.voicemailBox.findMany({ orderBy: { id: 'asc' } }), tx.mohClass.findMany({ orderBy: { id: 'asc' } }), tx.conferenceRoom.findMany({ orderBy: { id: 'asc' } }),
    tx.featureCode.findMany({ orderBy: { key: 'asc' } }), tx.setting.findUnique({ where: { key: 'general' } }),
  ]);
  return {
    extensions: plain(extensions).map((e) => { const c = { ...e }; for (const f of RUNTIME_EXTENSION_FIELDS) delete c[f]; return c; }),
    trunks: plain(trunks).map((t) => { const c = { ...t }; delete c.createdAt; return c; }), dids: plain(dids),
    inboundRoutes: plain(inboundRoutes), outboundRoutes: plain(outboundRoutes), calendars: plain(calendars).map((c) => { const x = { ...c }; delete x.force; return x; }), ivrMenus: plain(ivrMenus),
    ivrOptions: plain(ivrOptions), queues: plain(queues), queueMembers: plain(queueMembers), ringGroups: plain(ringGroups),
    ringGroupMembers: plain(ringGroupMembers), voicemailBoxes: plain(voicemailBoxes), mohClasses: plain(mohClasses),
    conferenceRooms: plain(conferenceRooms), featureCodes: plain(featureCodes), settings: (settings?.value as Record<string, unknown>) ?? {},
  };
}

/** Construit l'entrée du générateur à partir de la base (secrets déchiffrés en mémoire seulement). */
export async function buildPbxSnapshot(): Promise<PbxSnapshot> {
  const [raw, extensions, devices, sounds] = await Promise.all([
    dumpRaw(),
    prisma.extension.findMany({ select: { id: true, dnd: true, forwards: true } }),
    prisma.device.findMany({ where: { revokedAt: null }, select: { extensionId: true, endpointId: true, fcmToken: true, type: true } }),
    prisma.sound.findMany(),
  ]);
  const rt = new Map(extensions.map((e) => [e.id, e]));
  const fc = new Map(raw.featureCodes.map((c) => [c.key as string, c]));
  type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  return {
    settings: settingsSchema.parse(raw.settings),
    paths: { mohDir: path.resolve(env.MOH_DIR), keysDir: env.ASTERISK_KEYS_DIR },
    extensions: (raw.extensions as R[]).map((e) => ({
      id: e.id, number: e.number, name: e.name, callClass: e.callClass, callPin: e.callPin ?? null, cli: e.cli ?? null, cliHidden: e.cliHidden,
      dnd: rt.get(e.id)?.dnd ?? false, callWaiting: e.callWaiting, recording: e.recording, forwards: forwardsSchema.parse(rt.get(e.id)?.forwards ?? {}),
      voicemailEnabled: e.voicemailEnabled, mohClassId: e.mohClassId, rbtSoundId: e.rbtSoundId, departmentId: e.departmentId, pickupGroup: e.pickupGroup,
      devices: devices.filter((d) => d.extensionId === e.id).map((d) => ({ endpoint: d.endpointId, push: d.type === 'mobile' && !!d.fcmToken })),
    })),
    trunks: (raw.trunks as R[]).map((t) => ({ id: t.id, name: t.name, endpoint: t.endpoint, host: t.host, port: t.port, transport: t.transport, maxCalls: t.maxCalls, numberFormat: t.numberFormat, backupTrunkId: t.backupTrunkId, enabled: t.enabled })),
    dids: (raw.dids as R[]).map((d) => ({ id: d.id, number: d.number, trunkId: d.trunkId, inboundRouteId: d.inboundRouteId })),
    inboundRoutes: (raw.inboundRoutes as R[]).map((r) => ({ ...r, destOpen: r.destOpen as Destination, destClosed: r.destClosed as Destination | null, destHoliday: r.destHoliday as Destination | null })) as PbxSnapshot['inboundRoutes'],
    outboundRoutes: (raw.outboundRoutes as R[]).map((r) => ({ id: r.id, name: r.name, patterns: r.patterns, callClass: r.callClass, priority: r.priority, trunkIds: r.trunkIds, emergency: r.emergency })),
    calendars: (raw.calendars as R[]).map((c) => ({ id: c.id, name: c.name, slots: c.slots, useFrenchHolidays: c.useFrenchHolidays, closures: c.closures, force: c.force })),
    ivrMenus: (raw.ivrMenus as R[]).map((m) => ({ id: m.id, name: m.name, number: m.number, announcementSoundId: m.announcementSoundId, timeoutSec: m.timeoutSec, repeats: m.repeats, directDial: m.directDial, parentId: m.parentId, options: (raw.ivrOptions as R[]).filter((o) => o.menuId === m.id).map((o) => ({ key: o.key, destination: o.destination })) })),
    queues: (raw.queues as R[]).map((q) => ({ id: q.id, name: q.name, number: q.number, strategy: q.strategy, maxWaitSec: q.maxWaitSec, overflow: q.overflow, announcePosition: q.announcePosition, announceHoldtime: q.announceHoldtime, mohClassId: q.mohClassId, wrapupSec: q.wrapupSec, serviceLevelSec: q.serviceLevelSec, members: (raw.queueMembers as R[]).filter((m) => m.queueId === q.id).map((m) => ({ extensionId: m.extensionId, penalty: m.penalty, dynamic: m.dynamic })) })),
    ringGroups: (raw.ringGroups as R[]).map((g) => ({ id: g.id, name: g.name, number: g.number, mode: g.mode, memberRingSec: g.memberRingSec, totalRingSec: g.totalRingSec, noAnswer: g.noAnswer, confirmExternal: g.confirmExternal, rbtSoundId: g.rbtSoundId, pickupGroup: g.pickupGroup, members: (raw.ringGroupMembers as R[]).filter((m) => m.ringGroupId === g.id).sort((a, b) => a.position - b.position).map((m) => ({ extensionId: m.extensionId ?? undefined, external: m.external ?? undefined })) })),
    voicemailBoxes: (raw.voicemailBoxes as R[]).map((b) => ({ id: b.id, mailbox: b.mailbox, name: b.name, pin: safeDecrypt(b.pinEnc), email: b.email, attachAudio: b.attachAudio, deleteAfterEmail: b.deleteAfterEmail, maxMessages: b.maxMessages, maxMessageSec: b.maxMessageSec })),
    sounds: sounds.map((s) => ({ id: s.id, name: s.name, file: s.file, type: s.type })),
    mohClasses: (raw.mohClasses as R[]).map((m) => ({ id: m.id, name: m.name, mode: m.mode, sort: m.sort, streamUrl: m.streamUrl, soundIds: m.soundIds, usage: m.usage })),
    featureCodes: defaultFeatureCodes.map((d) => ({ key: d.key, code: (fc.get(d.key)?.code as string) ?? d.code, enabled: (fc.get(d.key)?.enabled as boolean) ?? true })),
    conferenceRooms: (raw.conferenceRooms as R[]).map((c) => ({ id: c.id, number: c.number, name: c.name, pin: c.pin, adminPin: c.adminPin, maxMembers: c.maxMembers })),
  };
}

function safeDecrypt(v: string) { try { return decrypt(v); } catch { return '0000'; } }

export interface Change { module: keyof RawSnapshot; id: string; label: string; kind: 'added' | 'modified' | 'removed'; fields?: string[] }

const labels: Record<string, string> = {
  extensions: 'Extension', trunks: 'Trunk', dids: 'SDA', inboundRoutes: 'Route entrante', outboundRoutes: 'Route sortante', calendars: 'Calendrier',
  ivrMenus: 'SVI', ivrOptions: 'Choix de SVI', queues: 'File', queueMembers: 'Membre de file', ringGroups: "Groupe d'appel", ringGroupMembers: 'Membre de groupe',
  voicemailBoxes: 'Messagerie', mohClasses: "Musique d'attente", conferenceRooms: 'Conférence', featureCodes: 'Code étoile', settings: 'Paramètres',
};
export const moduleLabel = (m: string) => labels[m] ?? m;

function rowId(module: string, r: Record<string, unknown>): string {
  if (module === 'queueMembers') return `${r.queueId}:${r.extensionId}`;
  if (module === 'featureCodes') return String(r.key);
  return String(r.id);
}
function rowLabel(r: Record<string, unknown>): string {
  return [r.number ?? r.mailbox ?? r.code, r.name ?? r.label].filter(Boolean).join(' · ') || String(r.id ?? r.key ?? '');
}

/** Différences entre deux instantanés (aperçu des changements en attente, EF-140). */
export function diffRaw(before: RawSnapshot | null, after: RawSnapshot): Change[] {
  const out: Change[] = [];
  for (const module of Object.keys(after) as (keyof RawSnapshot)[]) {
    if (module === 'settings') {
      const b = JSON.stringify(before?.settings ?? {}), a = JSON.stringify(after.settings);
      if (b !== a) out.push({ module, id: 'general', label: 'Paramètres généraux', kind: before ? 'modified' : 'added' });
      continue;
    }
    const b = new Map(((before?.[module] ?? []) as Record<string, unknown>[]).map((r) => [rowId(module, r), r]));
    const a = new Map((after[module] as Record<string, unknown>[]).map((r) => [rowId(module, r), r]));
    for (const [id, r] of a) {
      const prev = b.get(id);
      if (!prev) out.push({ module, id, label: rowLabel(r), kind: 'added' });
      else {
        const fields = Object.keys(r).filter((k) => JSON.stringify(r[k]) !== JSON.stringify(prev[k]));
        if (fields.length) out.push({ module, id, label: rowLabel(r), kind: 'modified', fields });
      }
    }
    for (const [id, r] of b) if (!a.has(id)) out.push({ module, id, label: rowLabel(r), kind: 'removed' });
  }
  return out;
}
