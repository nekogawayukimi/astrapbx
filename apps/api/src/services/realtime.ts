import { buildRealtime, mohName, type RtExtension, type RtTrunk, type RealtimeRows, type PbxSnapshot } from '@astrapbx/asterisk-gen';
import { prisma } from '../db.js';
import { decrypt } from '../crypto.js';
import type { Prisma } from '@prisma/client';

/** Construit les lignes realtime PJSIP à partir de la base (extensions, appareils non révoqués, trunks). */
export async function buildRealtimeRows(snap: PbxSnapshot): Promise<RealtimeRows> {
  const [exts, devices, trunks] = await Promise.all([
    prisma.extension.findMany({ select: { id: true, number: true, codecs: true, transport: true, srtp: true, maxContacts: true, sipSecretEnc: true, voicemailEnabled: true } }),
    prisma.device.findMany({ where: { revokedAt: null } }),
    prisma.trunk.findMany(),
  ]);
  const extRows = new Map(exts.map((e) => [e.id, e]));
  const rtExt: RtExtension[] = snap.extensions.map((e) => {
    const row = extRows.get(e.id)!;
    return {
      number: e.number, name: e.name, callClass: e.callClass, codecs: row?.codecs ?? ['opus', 'alaw'], transport: row?.transport ?? 'tls', srtp: row?.srtp ?? true,
      maxContacts: row?.maxContacts ?? 5, cli: e.cli, cliHidden: e.cliHidden, callPin: e.callPin, mohClass: mohName(snap, e.mohClassId), pickupGroup: e.pickupGroup ?? null,
      mailbox: e.voicemailEnabled ? e.number : null, sipPassword: row ? decrypt(row.sipSecretEnc) : '',
      devices: devices.filter((d) => d.extensionId === e.id).map((d) => ({ endpoint: d.endpointId, password: decrypt(d.sipSecretEnc), transport: d.type === 'mobile' ? 'tls' : row?.transport ?? 'tls', srtp: d.type === 'mobile' ? true : row?.srtp ?? true })),
    };
  });
  const snapTrunkIds = new Set(snap.trunks.map((t) => t.id));
  const rtTrunks: RtTrunk[] = trunks.filter((t) => snapTrunkIds.has(t.id)).map((t) => ({
    endpoint: t.endpoint, type: t.type as 'registration' | 'ip', host: t.host, port: t.port, transport: t.transport, username: t.username,
    password: t.passwordEnc ? decrypt(t.passwordEnc) : null, fromUser: t.fromUser, fromDomain: t.fromDomain, codecs: t.codecs, dtmf: t.dtmf, enabled: t.enabled,
  }));
  return buildRealtime(rtExt, rtTrunks);
}

type Row = Record<string, string | number | null>;
const fixEndpoint = (r: Row) => { const { ['100rel']: rel, ...rest } = r; return { ...rest, rel100: rel as string | null }; };

/** Remplace le contenu des tables realtime (toutes appartiennent à AstraPBX dans sa base dédiée). */
export async function writeRealtime(rows: RealtimeRows, tx: Prisma.TransactionClient) {
  const ids = (list: Row[]) => list.map((r) => String(r.id));
  await tx.psEndpoint.deleteMany({ where: { id: { notIn: ids(rows.endpoints) } } });
  await tx.psAuth.deleteMany({ where: { id: { notIn: ids(rows.auths) } } });
  await tx.psAor.deleteMany({ where: { id: { notIn: ids(rows.aors) } } });
  await tx.psRegistration.deleteMany({ where: { id: { notIn: ids(rows.registrations) } } });
  await tx.psEndpointIdIp.deleteMany({ where: { id: { notIn: ids(rows.identifies) } } });
  for (const r of rows.endpoints) { const d = fixEndpoint(r) as Prisma.PsEndpointCreateInput; await tx.psEndpoint.upsert({ where: { id: d.id }, create: d, update: d }); }
  for (const r of rows.auths) { const d = r as unknown as Prisma.PsAuthCreateInput; await tx.psAuth.upsert({ where: { id: d.id }, create: d, update: d }); }
  for (const r of rows.aors) { const d = r as unknown as Prisma.PsAorCreateInput; await tx.psAor.upsert({ where: { id: d.id }, create: d, update: d }); }
  for (const r of rows.registrations) { const d = r as unknown as Prisma.PsRegistrationCreateInput; await tx.psRegistration.upsert({ where: { id: d.id }, create: d, update: d }); }
  for (const r of rows.identifies) { const d = r as unknown as Prisma.PsEndpointIdIpCreateInput; await tx.psEndpointIdIp.upsert({ where: { id: d.id }, create: d, update: d }); }
}

/** Ajoute ou retire immédiatement l'endpoint d'un appareil (provisioning et révocation n'attendent pas « Appliquer »). */
export async function upsertDeviceEndpoint(deviceId: number) {
  const d = await prisma.device.findUniqueOrThrow({ where: { id: deviceId }, include: { extension: true } });
  const e = d.extension;
  if (d.revokedAt) {
    await prisma.$transaction([
      prisma.psEndpoint.deleteMany({ where: { id: d.endpointId } }), prisma.psAuth.deleteMany({ where: { id: d.endpointId } }),
      prisma.psAor.deleteMany({ where: { id: d.endpointId } }), prisma.psContact.deleteMany({ where: { endpoint: d.endpointId } }),
    ]);
    return;
  }
  const rows = buildRealtime([{
    number: e.number, name: e.name, callClass: e.callClass, codecs: e.codecs, transport: e.transport, srtp: e.srtp, maxContacts: e.maxContacts, cli: e.cli, cliHidden: e.cliHidden,
    callPin: e.callPin, mohClass: null, pickupGroup: e.pickupGroup, mailbox: e.voicemailEnabled ? e.number : null, sipPassword: decrypt(e.sipSecretEnc),
    devices: [{ endpoint: d.endpointId, password: decrypt(d.sipSecretEnc), transport: 'tls', srtp: true }],
  }], []);
  await prisma.$transaction(async (tx) => {
    const ep = fixEndpoint(rows.endpoints[1]) as Prisma.PsEndpointCreateInput;
    // Le mobile hérite de la classe de musique déjà appliquée sur le poste
    const parent = await tx.psEndpoint.findUnique({ where: { id: e.number } });
    if (parent?.moh_suggest) ep.moh_suggest = parent.moh_suggest;
    await tx.psEndpoint.upsert({ where: { id: ep.id }, create: ep, update: ep });
    const au = rows.auths[1] as unknown as Prisma.PsAuthCreateInput; await tx.psAuth.upsert({ where: { id: au.id }, create: au, update: au });
    const ao = rows.aors[1] as unknown as Prisma.PsAorCreateInput; await tx.psAor.upsert({ where: { id: ao.id }, create: ao, update: ao });
  });
}
