import { builtinRoles, defaultFeatureCodes } from '@astrapbx/shared';
import { prisma } from './db.js';
import { getSettings, saveSettings } from './services/settings.js';

/** Données de référence idempotentes : rôles prédéfinis, codes étoile, paramètres, classe de MOH par défaut. */
export async function ensureReferenceData() {
  for (const r of builtinRoles) {
    await prisma.role.upsert({ where: { key: r.key }, create: { key: r.key, name: r.name, permissions: r.permissions, builtin: true }, update: { name: r.name, permissions: r.permissions, builtin: true } });
  }
  for (const c of defaultFeatureCodes) {
    await prisma.featureCode.upsert({ where: { key: c.key }, create: { key: c.key, code: c.code, label: c.label }, update: { label: c.label } });
  }
  if (!(await prisma.setting.findUnique({ where: { key: 'general' } }))) await saveSettings(await getSettings());
  if (!(await prisma.mohClass.findUnique({ where: { name: 'default' } }))) await prisma.mohClass.create({ data: { name: 'default', mode: 'files', sort: 'random', soundIds: [] } });
}
