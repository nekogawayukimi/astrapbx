import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { resetDb, makeApp, createUser, login } from './helpers.js';
import { prisma } from '../src/db.js';
import { env } from '../src/env.js';
import { md5Cred } from '@astrapbx/asterisk-gen';
import { decrypt } from '../src/crypto.js';
import type { OffPbx } from '../src/asterisk/pbx.js';

const { app, pbx } = makeApp();
let s: Awaited<ReturnType<typeof login>>;

describe('extensions, routage et application de la configuration', () => {
  beforeEach(async () => { await resetDb(); await createUser(); s = await login(app, 'admin_telephonie@test.fr'); });

  it('crée une extension avec mot de passe SIP de 20 caractères chiffré et boîte vocale', async () => {
    const r = await s.post('/api/v1/extensions').send({ number: '207', name: 'Karim Haddad', email: 'k@exemple.fr' });
    expect(r.status).toBe(201);
    expect(r.body.sipSecretEnc).toBeUndefined();
    const row = await prisma.extension.findUniqueOrThrow({ where: { number: '207' }, include: { voicemailBox: true } });
    expect(row.sipSecretEnc.startsWith('v1.')).toBe(true);
    expect(decrypt(row.sipSecretEnc)).toHaveLength(20);
    expect(row.voicemailBox?.mailbox).toBe('207');
    expect(await prisma.auditLog.count({ where: { object: 'extensions', action: 'create' } })).toBe(1);
  });

  it('refuse un numéro hors plage et un doublon', async () => {
    expect((await s.post('/api/v1/extensions').send({ number: '99', name: 'X' })).status).toBe(422);
    await s.post('/api/v1/extensions').send({ number: '210', name: 'A' });
    expect((await s.post('/api/v1/extensions').send({ number: '210', name: 'B' })).status).toBe(409);
  });

  it('création par plage et import CSV', async () => {
    const r = await s.post('/api/v1/extensions/range').send({ from: 230, to: 239 });
    expect(r.body.created).toHaveLength(10);
    const csv = 'numero;nom;email;departement\n240;Alice;alice@exemple.fr;Support\n241;;bob@exemple.fr;Support\n230;Doublon;;\n';
    const imp = await s.post('/api/v1/extensions/import').set('Content-Type', 'text/csv').send(csv);
    expect(imp.body.results.map((x: { ok: boolean }) => x.ok)).toEqual([true, false, false]);
    expect(await prisma.department.count({ where: { name: 'Support' } })).toBe(1);
  });

  it('les modifications restent en brouillon jusqu’à « Appliquer », puis realtime et fichiers sont écrits', async () => {
    await s.post('/api/v1/extensions').send({ number: '201', name: 'Accueil' });
    const t = await s.post('/api/v1/trunks').send({ name: 'Orange Business', type: 'registration', host: 'sip.orange.fr', username: 'u1', password: 'p1' });
    expect(t.status).toBe(201);
    expect(t.body.endpoint).toBe('trunk-orange-business');
    expect(t.body.passwordEnc).toBeUndefined();
    expect(await prisma.psEndpoint.count()).toBe(0);
    const pending = await s.get('/api/v1/config/pending');
    expect(pending.body.changes.some((c: { module: string; kind: string }) => c.module === 'extensions' && c.kind === 'added')).toBe(true);
    const a = await s.post('/api/v1/config/apply').send({ comment: 'initiale' });
    expect(a.status).toBe(200);
    expect(a.body.reloaded).toContain('dialplan reload');
    const auth = await prisma.psAuth.findUniqueOrThrow({ where: { id: '201' } });
    const ext = await prisma.extension.findUniqueOrThrow({ where: { number: '201' } });
    expect(auth.md5_cred).toBe(md5Cred('201', decrypt(ext.sipSecretEnc)));
    expect(auth.password).toBeNull();
    expect(await prisma.psRegistration.count()).toBe(1);
    const dp = fs.readFileSync(path.join(env.ASTERISK_CONF_DIR, 'astrapbx', 'extensions.conf'), 'utf8');
    expect(dp).toContain('exten => 201,1,NoOp(Poste 201 - Accueil)');
    expect((pbx as OffPbx).commands).toContain('dialplan reload');
    expect((await s.get('/api/v1/config/pending')).body.changes).toHaveLength(0);
  });

  it('refuse une configuration invalide avant application', async () => {
    await s.post('/api/v1/extensions').send({ number: '600', name: 'Poste' });
    await s.post('/api/v1/queues').send({ name: 'Support', number: '601' });
    await prisma.$executeRawUnsafe(`UPDATE queues SET numero = '600'`);
    const f = path.join(env.ASTERISK_CONF_DIR, 'astrapbx', 'extensions.conf');
    const before = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
    const r = await s.post('/api/v1/config/apply');
    expect(r.status).toBe(422);
    expect(r.body.error.details.some((i: { message: string }) => i.message.includes('600'))).toBe(true);
    expect(fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null).toBe(before);
    expect(await prisma.configVersion.count()).toBe(0);
  });

  it('retour arrière vers une version précédente en moins de 10 s', async () => {
    await s.post('/api/v1/extensions').send({ number: '201', name: 'Accueil' });
    const v1 = (await s.post('/api/v1/config/apply')).body.version;
    const e = await prisma.extension.findUniqueOrThrow({ where: { number: '201' } });
    await s.patch(`/api/v1/extensions/${e.id}`).send({ name: 'Accueil modifié' });
    await s.post('/api/v1/extensions').send({ number: '202', name: 'Nouveau' });
    await s.post('/api/v1/config/apply');
    const t0 = Date.now();
    const r = await s.post(`/api/v1/config/rollback/${v1}`);
    expect(r.status).toBe(200);
    expect(Date.now() - t0).toBeLessThan(10_000);
    expect((await prisma.extension.findUniqueOrThrow({ where: { number: '201' } })).name).toBe('Accueil');
    expect(await prisma.extension.count({ where: { number: '202' } })).toBe(0);
    expect(await prisma.psEndpoint.count({ where: { id: '202' } })).toBe(0);
    const versions = (await s.get('/api/v1/config/versions')).body;
    expect(versions[0].comment).toBe(`Retour à la version ${v1}`);
    expect(versions.some((v: { status: string }) => v.status === 'rolled_back')).toBe(true);
  });

  it('DND et renvois s’appliquent immédiatement dans AstDB', async () => {
    const e = (await s.post('/api/v1/extensions').send({ number: '205', name: 'Camille' })).body;
    await s.patch(`/api/v1/extensions/${e.id}`).send({ dnd: true, forwards: { busy: { enabled: true, destination: '0612345678' } } });
    const db = (pbx as OffPbx).db;
    expect(db.get('ASTRAPBX/ext/205/dnd')).toBe('1');
    expect(db.get('ASTRAPBX/ext/205/cfb')).toBe('0612345678');
    expect((await s.get('/api/v1/config/pending')).body.changes.filter((c: { fields?: string[] }) => c.fields?.includes('dnd'))).toHaveLength(0);
  });

  it('testeur de route et codes étoile en conflit', async () => {
    await s.post('/api/v1/extensions').send({ number: '207', name: 'Karim', callClass: 'national' });
    const t = (await s.post('/api/v1/trunks').send({ name: 'Orange', type: 'ip', host: '1.2.3.4' })).body;
    await s.post('/api/v1/outbound-routes').send({ name: 'Mobiles', patterns: [{ match: '_0[67]XXXXXXXX' }], callClass: 'mobile', trunkIds: [t.id] });
    const sim = await s.post('/api/v1/outbound-routes/simulate').send({ number: '06 12 34 56 78', extension: '207' });
    expect(sim.body.allowed).toBe(false);
    expect(sim.body.route.name).toBe('Mobiles');
    expect((await s.post('/api/v1/outbound-routes/simulate').send({ number: '112', extension: '207' })).body.allowed).toBe(true);
    const c = await s.put('/api/v1/feature-codes/echo_test').send({ code: '207' });
    expect(c.status).toBe(409);
    expect((await s.put('/api/v1/feature-codes/echo_test').send({ code: '*44' })).status).toBe(200);
  });

  it('bascule manuelle d’un calendrier immédiate', async () => {
    const c = (await s.post('/api/v1/calendars').send({ name: 'Accueil', slots: [{ day: 1, start: '09:00', end: '18:00' }] })).body;
    await s.post(`/api/v1/calendars/${c.id}/force`).send({ force: 'closed' });
    expect((pbx as OffPbx).db.get(`ASTRAPBX/calendar/${c.id}/force`)).toBe('closed');
    expect((await s.get(`/api/v1/calendars/${c.id}/state`)).body.state).toBe('closed');
  });

  it('SVI, file et groupe d’appel', async () => {
    const e1 = (await s.post('/api/v1/extensions').send({ number: '203', name: 'Thomas' })).body;
    const q = (await s.post('/api/v1/queues').send({ name: 'Support technique', number: '600', members: [{ extensionId: e1.id }] })).body;
    expect(q.members).toHaveLength(1);
    const g = (await s.post('/api/v1/ring-groups').send({ name: 'Ventes', number: '500', members: [{ extensionId: e1.id }, { external: '0612345678' }] })).body;
    expect(g.members).toHaveLength(2);
    const m = await s.post('/api/v1/ivr-menus').send({ name: 'Principal', number: '599', options: [{ key: '1', destination: { type: 'queue', id: q.id } }, { key: '2', destination: { type: 'ring_group', id: g.id } }] });
    expect(m.status).toBe(201);
    expect((await s.post('/api/v1/ivr-menus').send({ name: 'Cassé', options: [{ key: '1', destination: { type: 'queue' } }] })).status).toBe(400);
    expect((await s.post('/api/v1/config/apply')).status).toBe(200);
    const dp = fs.readFileSync(path.join(env.ASTERISK_CONF_DIR, 'astrapbx', 'extensions.conf'), 'utf8');
    expect(dp).toContain(`[astrapbx-ivr-${m.body.id}]`);
    expect(fs.readFileSync(path.join(env.ASTERISK_CONF_DIR, 'astrapbx', 'queues.conf'), 'utf8')).toContain('member => PJSIP/203');
  });
});
