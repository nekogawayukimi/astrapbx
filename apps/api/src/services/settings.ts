import { settingsSchema, type Settings } from '@astrapbx/shared';
import { prisma } from '../db.js';

let cache: { at: number; value: Settings } | null = null;

export async function getSettings(): Promise<Settings> {
  if (cache && Date.now() - cache.at < 5000) return cache.value;
  const row = await prisma.setting.findUnique({ where: { key: 'general' } });
  const value = settingsSchema.parse(row?.value ?? {});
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
