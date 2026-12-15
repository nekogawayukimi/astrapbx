import { prisma } from '../db.js';
import { logger } from '../logger.js';
import { getSettings } from './settings.js';
import type { Pbx } from '../asterisk/pbx.js';

const failures = new Map<string, number[]>();

/**
 * Pare-feu applicatif (EF-142) : 5 échecs d'enregistrement SIP en 60 s (par défaut) = bannissement.
 * La console enregistre le bannissement ; le service hôte astrapbx-firewall l'applique dans la chaîne ASTRAPBX.
 */
export function startFirewall(pbx: Pbx) {
  pbx.on('ami', async (e: Record<string, string>) => {
    if (!['InvalidPassword', 'ChallengeResponseFailed', 'InvalidAccountID', 'FailedACL'].includes(e.Event)) return;
    const ip = /IPV[46]\/(?:UDP|TCP|TLS|WS|WSS)\/([^/]+)\//i.exec(e.RemoteAddress ?? '')?.[1];
    if (!ip) return;
    const s = (await getSettings()).firewall;
    if (s.allowList.includes(ip)) return;
    const now = Date.now();
    const list = (failures.get(ip) ?? []).filter((t) => now - t < s.windowSec * 1000);
    list.push(now);
    failures.set(ip, list);
    if (list.length >= s.banAfterFailures) {
      failures.delete(ip);
      await prisma.firewallBan.upsert({ where: { ip }, create: { ip, reason: `${list.length} échecs SIP en ${s.windowSec} s (${e.AccountID ?? '?'})`, failures: list.length, expiresAt: new Date(now + 24 * 3600_000) }, update: { failures: { increment: list.length }, bannedAt: new Date(), expiresAt: new Date(now + 24 * 3600_000) } });
      logger.warn({ ip }, 'Adresse IP bannie');
      pbx.emit('ban', ip);
    }
  });
}
