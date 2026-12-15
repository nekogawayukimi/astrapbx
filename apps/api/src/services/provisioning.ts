import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, createPublicKey, generateKeyPairSync, type KeyObject, createPrivateKey } from 'node:crypto';
import { CompactSign } from 'jose';
import { codecProfileNames, defaultFeatureCodes, type ProvisioningProfile } from '@astrapbx/shared';
import { queueName } from '@astrapbx/asterisk-gen';
import { prisma } from '../db.js';
import { env } from '../env.js';
import { decrypt, encrypt, generateSipPassword, randomToken, sha256 } from '../crypto.js';
import { HttpError } from '../errors.js';
import { getSettings } from './settings.js';

export const TOKEN_TTL_MS = 15 * 60_000;
let keys: { privateKey: KeyObject; publicKey: KeyObject; spkiB64: string; fingerprint: string; kid: string } | null = null;

/** Clé ES256 de signature des profils (contrat §2), créée au premier démarrage dans DATA_DIR/keys. */
export async function signingKeys() {
  if (keys) return keys;
  const dir = path.join(env.DATA_DIR, 'keys');
  const file = path.join(dir, 'profile-signing.pem');
  let pem: string;
  try { pem = await fs.readFile(file, 'utf8'); }
  catch {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    await fs.writeFile(file, pem, { mode: 0o600 });
  }
  const privateKey = createPrivateKey(pem);
  const publicKey = createPublicKey(privateKey);
  const der = publicKey.export({ type: 'spki', format: 'der' });
  const digest = createHash('sha256').update(der).digest('base64url');
  keys = { privateKey, publicKey, spkiB64: der.toString('base64'), fingerprint: `sha256:${digest}`, kid: digest.slice(0, 16) };
  return keys;
}

export async function signProfile(profile: ProvisioningProfile) {
  const k = await signingKeys();
  const jws = await new CompactSign(new TextEncoder().encode(JSON.stringify(profile)))
    .setProtectedHeader({ alg: 'ES256', kid: k.kid, typ: 'asterphone-profile+jwt' })
    .sign(k.privateKey);
  return { jws, publicKey: k.spkiB64 };
}

/** Lien du QR code : asterphone://provision?url=…&token=…&fp=… (contrat §1). */
export async function provisioningLink(token: string) {
  const k = await signingKeys();
  const q = new URLSearchParams({ url: env.PUBLIC_URL, token, fp: k.fingerprint });
  return { link: `asterphone://provision?${q.toString()}`, webLink: `${env.PUBLIC_URL}/provision#${q.toString()}` };
}

/** EF-130 : crée l'appareil (endpoint dédié 207-mob-N) et un jeton à usage unique de 15 min. */
export async function createProvisioning(extensionId: number, label?: string) {
  const ext = await prisma.extension.findUnique({ where: { id: extensionId }, include: { devices: true } });
  if (!ext) throw new HttpError(404, 'not_found', 'Extension introuvable');
  const used = new Set(ext.devices.map((d) => d.endpointId));
  let n = 1; while (used.has(`${ext.number}-mob-${n}`)) n++;
  const token = randomToken(24); // 192 bits
  const device = await prisma.device.create({
    data: {
      publicId: `dev_${randomToken(6)}`, extensionId, type: 'mobile', label: label ?? 'Mobile', endpointId: `${ext.number}-mob-${n}`,
      sipSecretEnc: encrypt(generateSipPassword()),
      tokens: { create: { tokenHash: sha256(token), expiresAt: new Date(Date.now() + TOKEN_TTL_MS) } },
    },
  });
  return { device, token, expiresAt: new Date(Date.now() + TOKEN_TTL_MS), ...(await provisioningLink(token)) };
}

/** EF-131 : échange du jeton contre le profil signé. Second appel = 410. */
export async function redeemToken(token: string) {
  const t = await prisma.provisioningToken.findUnique({ where: { tokenHash: sha256(token) }, include: { device: true } });
  if (!t) throw new HttpError(404, 'unknown_token', 'Jeton inconnu');
  if (t.usedAt || t.expiresAt < new Date() || t.device.revokedAt) throw new HttpError(410, 'expired_token', 'Jeton expiré ou déjà utilisé');
  const claimed = await prisma.provisioningToken.updateMany({ where: { id: t.id, usedAt: null }, data: { usedAt: new Date() } });
  if (!claimed.count) throw new HttpError(410, 'expired_token', 'Jeton déjà utilisé');
  const deviceToken = randomToken(32);
  await prisma.device.update({ where: { id: t.deviceId }, data: { tokenHash: sha256(deviceToken), lastSeenAt: new Date() } });
  return { deviceId: t.deviceId, profile: await buildProfile(t.deviceId, deviceToken) };
}

const hostOf = (url: string) => { try { return new URL(url).hostname; } catch { return url; } };

/**
 * Profil v1. Le jeton d'appareil n'est connu qu'au moment de l'émission : à la relecture (GET /devices/me/profile),
 * on renvoie le jeton présenté par l'app.
 */
export async function buildProfile(deviceId: number, deviceToken: string): Promise<ProvisioningProfile> {
  const d = await prisma.device.findUniqueOrThrow({ where: { id: deviceId }, include: { extension: { include: { queueMembers: { include: { queue: true } } } } } });
  const e = d.extension;
  const [settings, codes, blfExt, rooms] = await Promise.all([
    getSettings(), prisma.featureCode.findMany(),
    prisma.extension.findMany({ where: { id: { not: e.id }, ...(e.departmentId ? { departmentId: e.departmentId } : {}) }, take: 12, orderBy: { number: 'asc' }, select: { number: true, name: true } }),
    prisma.conferenceRoom.findMany({ orderBy: { number: 'asc' } }),
  ]);
  const code = (k: string) => codes.find((c) => c.key === k && c.enabled)?.code ?? defaultFeatureCodes.find((c) => c.key === k)!.code;
  const host = hostOf(env.PUBLIC_URL);
  const p = settings.parking;
  return {
    schema: 1,
    issuedAt: new Date().toISOString(),
    server: { name: host, apiBaseUrl: env.PUBLIC_URL },
    device: { id: d.publicId, token: deviceToken, endpoint: d.endpointId },
    account: {
      displayName: e.name, extension: e.number, label: d.label ?? undefined, color: '#1E5BB8',
      username: d.endpointId, authUsername: d.endpointId, password: decrypt(d.sipSecretEnc), domain: host,
      outboundProxy: `sip:${host}:${settings.sip.tlsPort};transport=tls`, transport: 'tls', port: settings.sip.tlsPort, registerExpires: 300,
      clir: e.cliHidden,
    },
    media: { codecs: e.codecs.map((c) => codecProfileNames[c]).filter(Boolean), srtp: 'mandatory', stun: settings.stun, turn: settings.turn, ice: true },
    featureCodes: {
      voicemail: code('voicemail'), voicemailTransferPrefix: code('voicemail_transfer_prefix'), park: code('park'),
      parkedCallsBase: String(p.first), parkingSlots: p.last - p.first + 1, groupPickup: code('group_pickup'),
      directedPickupPrefix: code('directed_pickup_prefix'), dndToggle: code('dnd_toggle'), forwardImmediateOn: code('forward_immediate_on'),
      forwardImmediateOff: code('forward_immediate_off'), queueLogin: code('queue_login'), attendedTransfer: code('attended_transfer'), blindTransfer: code('blind_transfer'),
    },
    directory: {
      url: `${env.PUBLIC_URL}/api/v1/directory`,
      blf: blfExt.map((x) => ({ extension: x.number, name: x.name })),
      conferenceRooms: rooms.map((r) => ({ number: r.number, name: r.name })),
      queues: e.queueMembers.map((m) => ({ id: queueName(m.queue), name: m.queue.name, number: m.queue.number })),
    },
    policy: {
      conference: settings.mobilePolicy.conference, externalTransfer: settings.mobilePolicy.externalTransfer, chat: settings.mobilePolicy.chat,
      blockInternational: !['international', 'premium'].includes(e.callClass), blockPremium: e.callClass !== 'premium',
      lockedSettings: settings.mobilePolicy.lockedSettings, minAppVersion: settings.mobilePolicy.minAppVersion,
      recording: e.recording === 'never' ? 'none' : 'server',
    },
    push: { relayId: 'pushgw-1', provider: 'fcm' },
  };
}
