import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { createHash, createPublicKey } from 'node:crypto';
import { compactVerify, decodeProtectedHeader } from 'jose';
import { resetDb, makeApp, createUser, login } from './helpers.js';
import { prisma } from '../src/db.js';
import { env } from '../src/env.js';
import { sentPushes } from '../src/services/push.js';
import type { OffPbx } from '../src/asterisk/pbx.js';

const { app, pbx } = makeApp();

async function provision() {
  await createUser();
  const s = await login(app, 'admin_telephonie@test.fr');
  const e = (await s.post('/api/v1/extensions').send({ number: '204', name: 'Yann Morel', email: 'yann@exemple.fr' })).body;
  await s.post('/api/v1/extensions').send({ number: '201', name: 'Accueil' });
  const p = await s.post(`/api/v1/extensions/${e.id}/devices/provision`).send({ label: 'Pixel 8' });
  return { s, e, p: p.body };
}

describe('contrat console ↔ AsterPhone v1', () => {
  beforeEach(resetDb);

  it('QR code : lien asterphone:// avec url, token et empreinte fp', async () => {
    const { p } = await provision();
    expect(p.endpoint).toBe('204-mob-1');
    const u = new URL(p.link);
    expect(u.protocol).toBe('asterphone:');
    expect(u.searchParams.get('url')).toBe('https://pbx.test.local');
    expect(u.searchParams.get('token')!.length).toBeGreaterThanOrEqual(22);
    expect(u.searchParams.get('fp')).toMatch(/^sha256:[A-Za-z0-9_-]{43}$/);
    expect(p.qr).toMatch(/^data:image\/png;base64,/);
    expect(new Date(p.expiresAt).getTime() - Date.now()).toBeGreaterThan(14 * 60_000);
    // L'endpoint dédié existe tout de suite, sans « Appliquer »
    expect(await prisma.psEndpoint.findUnique({ where: { id: '204-mob-1' } })).not.toBeNull();
  });

  it('profil signé ES256, épinglable, usage unique (410 au second appel)', async () => {
    const { p } = await provision();
    const u = new URL(p.link);
    const r = await request(app).get(`/api/v1/provisioning/${u.searchParams.get('token')}`);
    expect(r.status).toBe(200);
    const header = decodeProtectedHeader(r.body.jws);
    expect(header).toMatchObject({ alg: 'ES256', typ: 'asterphone-profile+jwt' });
    const der = Buffer.from(r.body.publicKey, 'base64');
    expect(`sha256:${createHash('sha256').update(der).digest('base64url')}`).toBe(u.searchParams.get('fp'));
    const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
    const { payload } = await compactVerify(r.body.jws, key);
    const profile = JSON.parse(new TextDecoder().decode(payload));
    expect(profile.schema).toBe(1);
    expect(profile.device.endpoint).toBe('204-mob-1');
    expect(profile.account).toMatchObject({ extension: '204', username: '204-mob-1', authUsername: '204-mob-1', transport: 'tls', port: 5061, domain: 'pbx.test.local' });
    expect(profile.account.password).toHaveLength(20);
    expect(profile.media.srtp).toBe('mandatory');
    expect(profile.media.codecs[0]).toBe('opus/48000');
    expect(profile.featureCodes).toMatchObject({ voicemail: '*97', groupPickup: '*8', forwardImmediateOn: '*72', forwardImmediateOff: '#72', blindTransfer: '##', attendedTransfer: '*2' });
    expect(profile.directory.blf.map((b: { extension: string }) => b.extension)).toContain('201');
    expect(profile.push).toEqual({ relayId: 'pushgw-1', provider: 'fcm' });
    expect((await request(app).get(`/api/v1/provisioning/${u.searchParams.get('token')}`)).status).toBe(410);
    expect((await request(app).get('/api/v1/provisioning/inconnu')).status).toBe(404);
    // Relecture avec le jeton d'appareil
    const again = await request(app).get('/api/v1/devices/me/profile').set('Authorization', `Bearer ${profile.device.token}`);
    expect(again.status).toBe(200);
    expect(decodeProtectedHeader(again.body.jws).kid).toBe(header.kid);
  });

  it('jeton expiré : 410', async () => {
    const { p } = await provision();
    await prisma.provisioningToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await request(app).get(`/api/v1/provisioning/${new URL(p.link).searchParams.get('token')}`)).status).toBe(410);
  });

  async function provisionedDevice() {
    const ctx = await provision();
    const r = await request(app).get(`/api/v1/provisioning/${new URL(ctx.p.link).searchParams.get('token')}`);
    const { payload } = await compactVerify(r.body.jws, createPublicKey({ key: Buffer.from(r.body.publicKey, 'base64'), format: 'der', type: 'spki' }));
    const profile = JSON.parse(new TextDecoder().decode(payload));
    const bearer = (req: request.Test) => req.set('Authorization', `Bearer ${profile.device.token}`);
    return { ...ctx, profile, bearer };
  }

  it('POST /devices : jeton FCM → « Mobile connecté »', async () => {
    const { bearer, s, e } = await provisionedDevice();
    const r = await bearer(request(app).post('/api/v1/devices')).send({ fcmToken: 'fcm-token-de-test-123', platform: 'android', appVersion: '1.0.0', model: 'Pixel 8', osVersion: '16' });
    expect(r.status).toBe(204);
    const devices = (await s.get(`/api/v1/extensions/${e.id}/devices`)).body;
    expect(devices[0]).toMatchObject({ model: 'Pixel 8', appVersion: '1.0.0', pushReady: true, provisioned: true });
  });

  it('révocation : 410 sur le profil, endpoint supprimé, push « revoked »', async () => {
    const { bearer, s, e } = await provisionedDevice();
    await bearer(request(app).post('/api/v1/devices')).send({ fcmToken: 'fcm-token-de-test-456' });
    const d = (await s.get(`/api/v1/extensions/${e.id}/devices`)).body[0];
    expect((await s.del(`/api/v1/devices/${d.id}`)).status).toBe(204);
    expect((await bearer(request(app).get('/api/v1/devices/me/profile'))).status).toBe(401);
    expect(await prisma.psEndpoint.findUnique({ where: { id: '204-mob-1' } })).toBeNull();
    expect(sentPushes.at(-1)?.data).toEqual({ type: 'revoked' });
  });

  it('refus d’appel depuis la notification', async () => {
    const { bearer, e } = await provisionedDevice();
    await prisma.pushCall.create({ data: { id: '1734256800.42', extensionId: e.id, caller: '0612345678' } });
    expect((await bearer(request(app).post('/api/v1/calls/1734256800.42/decline')).send({ reason: 'busy' })).status).toBe(204);
    expect((await prisma.pushCall.findUniqueOrThrow({ where: { id: '1734256800.42' } })).status).toBe('declined');
    expect((await bearer(request(app).post('/api/v1/calls/inconnu/decline')).send({})).status).toBe(404);
  });

  it('self-service : renvois, DND, messagerie visuelle, CDR, annuaire', async () => {
    const { bearer } = await provisionedDevice();
    const fw = { immediate: { enabled: true, destination: '0612345678' }, busy: { enabled: false }, noAnswer: { enabled: true, destination: 'vm', delaySec: 15 }, unreachable: { enabled: false } };
    expect((await bearer(request(app).put('/api/v1/me/forwards')).send(fw)).status).toBe(200);
    expect((pbx as OffPbx).db.get('ASTRAPBX/ext/204/cfim')).toBe('0612345678');
    expect((await bearer(request(app).get('/api/v1/me/forwards'))).body.noAnswer.delaySec).toBe(15);
    expect((await bearer(request(app).put('/api/v1/me/dnd')).send({ enabled: true })).body).toEqual({ enabled: true });
    expect((pbx as OffPbx).db.get('ASTRAPBX/ext/204/dnd')).toBe('1');

    const inbox = path.join(env.SPOOL_DIR, 'voicemail', 'default', '204', 'INBOX');
    fs.mkdirSync(inbox, { recursive: true });
    fs.writeFileSync(path.join(inbox, 'msg0000.txt'), '[message]\ncallerid="Claire Durand" <0612345678>\norigtime=1765800000\nduration=23\nmsg_id=1765800000-00000001\n');
    fs.writeFileSync(path.join(inbox, 'msg0000.wav'), Buffer.alloc(64));
    const vm = (await bearer(request(app).get('/api/v1/me/voicemail'))).body;
    expect(vm[0]).toMatchObject({ id: '1765800000-00000001', folder: 'INBOX', from: '0612345678', fromName: 'Claire Durand', durationSec: 23 });
    expect((await bearer(request(app).get(`/api/v1/me/voicemail/${vm[0].id}/audio`))).headers['content-type']).toContain('audio/wav');
    expect((await bearer(request(app).patch(`/api/v1/me/voicemail/${vm[0].id}`)).send({ read: true })).status).toBe(204);
    expect((await bearer(request(app).get('/api/v1/me/voicemail'))).body[0].folder).toBe('Old');
    expect((await bearer(request(app).delete(`/api/v1/me/voicemail/${vm[0].id}`))).status).toBe(204);
    expect((await bearer(request(app).get('/api/v1/me/voicemail'))).body).toHaveLength(0);

    await prisma.cdr.create({ data: { clid: '"Claire" <0612345678>', src: '0612345678', dst: '204', channel: 'PJSIP/trunk-orange-0001', dstchannel: 'PJSIP/204-mob-1-0002', disposition: 'ANSWERED', billsec: 42, uniqueid: '1.1', linkedid: '1.1' } });
    const cdr = (await bearer(request(app).get('/api/v1/me/cdr?limit=10'))).body;
    expect(cdr[0]).toMatchObject({ direction: 'in', status: 'answered', peer: '0612345678', durationSec: 42 });
    const dir = (await bearer(request(app).get('/api/v1/directory?q=accueil'))).body;
    expect(dir).toEqual([{ extension: '201', name: 'Accueil', type: 'user', mobile: false }]);
    expect((await request(app).get('/api/v1/me/dnd')).status).toBe(401);
  });
});
