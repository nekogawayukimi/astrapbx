import { settingsSchema, type Settings } from '@astrapbx/shared';
import { prisma } from '../db.js';
import { env } from '../env.js';

/** Valeurs initiales venant de l'installation (ports réellement libres sur ce serveur). */
const installDefaults = () => {
  const sip = Object.fromEntries(Object.entries({ udpPort: env.SIP_PORT, tlsPort: env.SIP_TLS_PORT, rtpStart: env.RTP_START, rtpEnd: env.RTP_END }).filter(([, v]) => v !== undefined));
  return { ...(env.PUBLIC_HOST ? { publicHost: env.PUBLIC_HOST } : {}), ...(Object.keys(sip).length ? { sip } : {}) };
};

let cache: { at: number; value: Settings } | null = null;

export async function getSettings(): Promise<Settings> {
  if (cache && Date.now() - cache.at < 5000) return cache.value;
  const row = await prisma.setting.findUnique({ where: { key: 'general' } });
  const value = settingsSchema.parse(row?.value ?? installDefaults());
  cache = { at: Date.now(), value };
  return value;
}
export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const merged = settingsSchema.parse({ ...(await getSettings()), ...patch });
  await prisma.setting.upsert({ where: { key: 'general' }, create: { key: 'general', value: merged as object }, update: { value: merged as object } });
  cache = null;
  return merged;
}
export const invalidateSettings = () => { cache = null; };
