import request from 'supertest';
import { createApp } from '../src/app.js';
import { createPbx } from '../src/asterisk/pbx.js';
import { env } from '../src/env.js';
import { prisma } from '../src/db.js';
import { ensureReferenceData } from '../src/bootstrap.js';
import { hashPassword } from '../src/auth/session.js';
import { invalidateSettings } from '../src/services/settings.js';

export const PASSWORD = 'Mot-de-passe-solide-42';

export async function resetDb() {
  const tables = await prisma.$queryRawUnsafe<{ tablename: string }[]>(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`);
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  invalidateSettings();
  await ensureReferenceData();
}

export function makeApp() {
  const pbx = createPbx(env);
  const app = createApp({ pbx });
  return { app, pbx };
}

export async function createUser(roleKey = 'admin_telephonie', email = `${roleKey}@test.fr`, extra: Record<string, unknown> = {}) {
  const role = await prisma.role.findUniqueOrThrow({ where: { key: roleKey } });
  return prisma.user.create({ data: { email, name: roleKey, passwordHash: await hashPassword(PASSWORD), roleId: role.id, ...extra } });
}

/** Agent connecté (cookie + en-tête CSRF). */
export async function login(app: Parameters<typeof request.agent>[0], email: string) {
  const agent = request.agent(app);
  const r = await agent.post('/api/v1/auth/login').send({ email, password: PASSWORD });
  if (r.status !== 200) throw new Error(`login ${r.status} ${JSON.stringify(r.body)}`);
  const wrap = (m: 'post' | 'patch' | 'put' | 'delete') => (url: string) => agent[m](url).set('X-AstraPBX', '1');
  return { agent, get: (u: string) => agent.get(u), post: wrap('post'), patch: wrap('patch'), put: wrap('put'), del: wrap('delete') };
}
