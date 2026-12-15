import fs from 'node:fs';
import { prisma } from '../db.js';
import { env } from '../env.js';
import { logger } from '../logger.js';
import type { Pbx } from '../asterisk/pbx.js';

export type PushPayload =
  | { type: 'incoming_call'; callId: string; from: string; fromName: string; account: string; queue?: string; sentAt: string }
  | { type: 'call_cancelled'; callId: string } | { type: 'mwi'; new: number } | { type: 'revoked' } | { type: 'profile_changed' };

interface Sender { send(token: string, data: Record<string, string>, ttlSec: number): Promise<void> }

/** Messages envoyés (journal en mémoire pour le diagnostic push et les tests). */
export const sentPushes: { token: string; data: Record<string, string>; at: number }[] = [];
let sender: Sender | null = null;

async function getSender(): Promise<Sender> {
  if (sender) return sender;
  if (env.FCM_CREDENTIALS && fs.existsSync(env.FCM_CREDENTIALS)) {
    const admin = await import('firebase-admin');
    const app = admin.default.initializeApp({ credential: admin.default.credential.cert(JSON.parse(fs.readFileSync(env.FCM_CREDENTIALS, 'utf8'))) });
    const messaging = app.messaging();
    sender = { async send(token, data, ttl) { await messaging.send({ token, data, android: { priority: 'high', ttl: ttl * 1000 } }); } };
    logger.info('FCM configuré');
  } else {
    sender = { async send(token, data) { logger.info({ token: token.slice(0, 8) + '…', data }, 'Push FCM (non configuré : simulé)'); } };
  }
  return sender;
}
export const pushConfigured = () => !!env.FCM_CREDENTIALS && fs.existsSync(env.FCM_CREDENTIALS);

/** Message data seulement, priorité haute, TTL 30 s (contrat §5). */
export async function sendPush(fcmToken: string, payload: PushPayload, ttlSec = 30) {
  const data = Object.fromEntries(Object.entries(payload).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));
  sentPushes.push({ token: fcmToken, data, at: Date.now() });
  if (sentPushes.length > 200) sentPushes.shift();
  try { await (await getSender()).send(fcmToken, data, ttlSec); return true; }
  catch (err) { logger.warn({ err: (err as Error).message }, 'Échec d’envoi FCM'); return false; }
}

export async function pushToExtension(extensionId: number, payload: PushPayload) {
  const devices = await prisma.device.findMany({ where: { extensionId, revokedAt: null, fcmToken: { not: null } } });
  await Promise.all(devices.map((d) => sendPush(d.fcmToken!, payload)));
}

const pending = new Map<string, { resolve: (r: 'contact' | 'declined' | 'timeout' | 'gone') => void }>();

/** Refus depuis la notification (contrat §6) : la passerelle renvoie l'appel vers la messagerie. */
export async function declineCall(callId: string, extensionId: number, reason: string) {
  const call = await prisma.pushCall.findUnique({ where: { id: callId } });
  if (!call || call.extensionId !== extensionId) return false;
  await prisma.pushCall.update({ where: { id: callId }, data: { status: 'declined', reason } });
  pending.get(callId)?.resolve('declined');
  return true;
}

/**
 * Passerelle push ARI (EF-134) : le dialplan place l'appel dans Stasis(pushgw,poste,num,nom).
 * On envoie le push, on attend un ContactStatus d'un mobile (5 s max) ou un refus, puis on rend la main au dialplan.
 */
export function startPushGateway(pbx: Pbx) {
  const ari = pbx.ari;
  if (!ari) return;
  ari.on('StasisStart', async (e: { channel: { id: string; caller: { number: string; name: string } }; args: string[] }) => {
    const [ext, num, name] = e.args;
    const chan = e.channel.id;
    const finish = async (declined: boolean) => {
      await ari.setVar(chan, 'PUSHGW_DONE', '1').catch(() => {});
      if (declined) await ari.setVar(chan, 'PUSHGW_DECLINED', '1').catch(() => {});
      await ari.continueChannel(chan).catch((err) => logger.warn({ err: err.message }, 'pushgw : continue impossible'));
    };
    try {
      const extension = await prisma.extension.findUnique({ where: { number: ext } });
      const devices = extension ? await prisma.device.findMany({ where: { extensionId: extension.id, revokedAt: null, fcmToken: { not: null } } }) : [];
      if (!extension || !devices.length) return finish(false);
      await ari.ring(chan).catch(() => {});
      await prisma.pushCall.create({ data: { id: chan, extensionId: extension.id, caller: num, callerName: name } });
      const endpoints = new Set(devices.map((d) => d.endpointId));
      const result = await new Promise<'contact' | 'declined' | 'timeout' | 'gone'>((resolve) => {
        const timer = setTimeout(() => done('timeout'), 5000);
        const onContact = (c: { endpoint: string; status: string }) => { if (endpoints.has(c.endpoint) && ['Created', 'Reachable', 'Updated'].includes(c.status)) done('contact'); };
        const onEnd = (x: { channel: { id: string } }) => { if (x.channel.id === chan) done('gone'); };
        function done(r: 'contact' | 'declined' | 'timeout' | 'gone') { clearTimeout(timer); pbx.live.off('contact', onContact); ari!.off('StasisEnd', onEnd); pending.delete(chan); resolve(r); }
        pending.set(chan, { resolve: done });
        pbx.live.on('contact', onContact);
        ari.on('StasisEnd', onEnd);
        for (const d of devices) void sendPush(d.fcmToken!, { type: 'incoming_call', callId: chan, from: num ?? '', fromName: name ?? '', account: d.endpointId, sentAt: new Date().toISOString() });
      });
      logger.info({ chan, ext, result }, 'pushgw : fin de l’attente');
      if (result === 'gone') {
        await prisma.pushCall.update({ where: { id: chan }, data: { status: 'cancelled' } });
        for (const d of devices) void sendPush(d.fcmToken!, { type: 'call_cancelled', callId: chan });
        return;
      }
      await finish(result === 'declined');
    } catch (err) {
      logger.error({ err }, 'pushgw : erreur');
      await finish(false);
    }
  });
  // Appel terminé ou décroché ailleurs : on arrête la sonnerie des mobiles
  pbx.on('ami', async (e: Record<string, string>) => {
    if (e.Event !== 'Hangup') return;
    const call = await prisma.pushCall.findUnique({ where: { id: e.Uniqueid } }).catch(() => null);
    if (call && call.status === 'ringing') {
      await prisma.pushCall.update({ where: { id: call.id }, data: { status: 'cancelled' } });
      await pushToExtension(call.extensionId, { type: 'call_cancelled', callId: call.id });
    }
  });
}
