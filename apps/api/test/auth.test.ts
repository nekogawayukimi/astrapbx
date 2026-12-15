import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { authenticator } from 'otplib';
import { resetDb, makeApp, createUser, login, PASSWORD } from './helpers.js';
import { prisma } from '../src/db.js';

const { app } = makeApp();

describe('authentification et droits', () => {
  beforeEach(resetDb);

  it('assistant de première configuration puis refus d’un second passage', async () => {
    expect((await request(app).get('/api/v1/setup/status')).body.needsSetup).toBe(true);
    const r = await request(app).post('/api/v1/setup').send({ admin: { email: 'root@test.fr', name: 'Root', password: PASSWORD }, extensionRange: { from: 200, to: 299 } });
    expect(r.status).toBe(201);
    expect((await request(app).post('/api/v1/setup').send({ admin: { email: 'x@test.fr', name: 'X', password: PASSWORD } })).status).toBe(409);
  });

  it('refuse un mot de passe de moins de 12 caractères', async () => {
    const r = await request(app).post('/api/v1/setup').send({ admin: { email: 'root@test.fr', name: 'Root', password: 'court' } });
    expect(r.status).toBe(400);
  });

  it('mauvais mot de passe = 401 et audit', async () => {
    await createUser();
    const r = await request(app).post('/api/v1/auth/login').send({ email: 'admin_telephonie@test.fr', password: 'faux-mot-de-passe' });
    expect(r.status).toBe(401);
    expect(await prisma.auditLog.count({ where: { action: 'login_failed' } })).toBe(1);
  });

  it('écriture sans en-tête CSRF refusée', async () => {
    await createUser();
    const { agent } = await login(app, 'admin_telephonie@test.fr');
    expect((await agent.post('/api/v1/extensions').send({ number: '201', name: 'A' })).status).toBe(403);
  });

  it('TOTP : enrôlement, puis code exigé à la connexion suivante', async () => {
    await createUser('superadmin', 'root@test.fr');
    const s = await login(app, 'root@test.fr');
    expect((await s.get('/api/v1/auth/me')).body.totpEnrollmentRequired).toBe(true);
    const setup = await s.post('/api/v1/auth/totp/setup');
    expect((await s.post('/api/v1/auth/totp').send({ code: authenticator.generate(setup.body.secret) })).status).toBe(200);
    const s2 = await login(app, 'root@test.fr');
    expect((await s2.get('/api/v1/extensions')).status).toBe(401);
    expect((await s2.get('/api/v1/extensions')).body.error.code).toBe('totp_required');
    await s2.post('/api/v1/auth/totp').send({ code: authenticator.generate(setup.body.secret) });
    expect((await s2.get('/api/v1/extensions')).status).toBe(200);
  });

  it('un superviseur ne modifie pas les trunks', async () => {
    await createUser('superviseur', 'sup@test.fr');
    const s = await login(app, 'sup@test.fr');
    expect((await s.post('/api/v1/trunks').send({ name: 'X', type: 'ip', host: 'h' })).status).toBe(403);
    expect((await s.get('/api/v1/queues/live')).status).toBe(200);
  });

  it('session expirée après inactivité', async () => {
    await createUser();
    const s = await login(app, 'admin_telephonie@test.fr');
    await prisma.session.updateMany({ data: { lastSeenAt: new Date(Date.now() - 31 * 60_000) } });
    const r = await s.get('/api/v1/extensions');
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('session_expired');
  });
});
