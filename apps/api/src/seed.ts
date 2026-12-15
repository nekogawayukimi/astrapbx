/**
 * Données initiales. `pnpm db:seed` : rôles, codes étoile, paramètres.
 * `pnpm db:seed -- --demo` : jeu de démonstration (postes, trunks, routes, SVI, files…) et compte admin@exemple.fr.
 */
import { prisma } from './db.js';
import { ensureReferenceData } from './bootstrap.js';
import { encrypt, generatePin, generateSipPassword } from './crypto.js';
import { hashPassword } from './auth/session.js';
import { saveSettings } from './services/settings.js';

const fw = { immediate: { enabled: false, destination: '' }, busy: { enabled: false, destination: '' }, noAnswer: { enabled: true, destination: 'vm', delaySec: 20 }, unreachable: { enabled: false, destination: '' } };

export async function seedDemo(opts: { adminPassword?: string } = {}) {
  await ensureReferenceData();
  if (await prisma.extension.count()) { console.log('Des extensions existent déjà : démonstration non chargée.'); return; }
  await saveSettings({ serverName: 'asterisk-01', publicHost: 'pbx.exemple.fr', stun: ['stun:pbx.exemple.fr:3478'] });
  const depts = Object.fromEntries(await Promise.all(['Accueil', 'Support', 'Commercial', 'Direction', 'Comptabilité'].map(async (n) => [n, (await prisma.department.create({ data: { name: n } })).id])));
  const people: [string, string, string, string?][] = [
    ['201', 'Accueil principal', 'Accueil'], ['202', 'Nadia Benali', 'Accueil'], ['203', 'Thomas Girard', 'Support'], ['204', 'Yann Morel', 'Support'],
    ['205', 'Camille Petit', 'Support'], ['206', 'Inès Lefèvre', 'Support'], ['207', 'Karim Haddad', 'Commercial', 'international'], ['208', 'Julie Robert', 'Commercial'],
    ['209', 'Marc Dubois', 'Commercial'], ['210', 'Élodie Fontaine', 'Direction', 'international'], ['211', 'Paul Mercier', 'Comptabilité'], ['214', 'Léa Moreau', 'Support'],
    ['220', 'Sophie Laurent', 'Direction'], ['231', 'Hugo Bernard', 'Commercial'],
  ];
  const ext: Record<string, number> = {};
  for (const [number, name, dept, cls] of people) {
    const email = `${name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '')}@exemple.fr`;
    const e = await prisma.extension.create({
      data: {
        number, name, email, departmentId: depts[dept], callClass: cls ?? 'mobile', sipSecretEnc: encrypt(generateSipPassword()), forwards: fw,
        cli: dept === 'Commercial' ? '0184602105' : '0184602100', recording: dept === 'Support' ? 'always' : 'on_demand', pickupGroup: dept === 'Commercial' ? 1 : null,
        voicemailBox: { create: { mailbox: number, name, pinEnc: encrypt(generatePin(4)), email } },
      },
    });
    ext[number] = e.id;
  }
  // Boîte partagée de l'accueil
  const vmAccueil = await prisma.voicemailBox.findUniqueOrThrow({ where: { mailbox: '201' } });

  const orange = await prisma.trunk.create({ data: { name: 'Orange Business', endpoint: 'trunk-orange-business', provider: 'orange-business', type: 'ip', host: 'btip.orange-business.com', port: 5060, transport: 'udp', codecs: ['alaw'], maxCalls: 60, numberFormat: 'e164' } });
  const ovh = await prisma.trunk.create({ data: { name: 'OVH Secours', endpoint: 'trunk-ovh-secours', provider: 'ovh', type: 'registration', host: 'sip3.ovh.fr', port: 5060, transport: 'udp', username: '0033184602199', passwordEnc: encrypt('demo-ovh-secret'), codecs: ['alaw', 'g722'], maxCalls: 10, numberFormat: 'e164' } });
  await prisma.trunk.update({ where: { id: orange.id }, data: { backupTrunkId: ovh.id } });

  const cal = await prisma.timeCalendar.create({ data: { name: 'Accueil', slots: [1, 2, 3, 4, 5].flatMap((d) => [{ day: d, start: '08:30', end: '12:30' }, { day: d, start: '13:30', end: '18:00' }]), closures: [{ date: '2026-12-24', name: 'Pont de Noël' }] } });
  const calSupport = await prisma.timeCalendar.create({ data: { name: 'Support', slots: [1, 2, 3, 4, 5].map((d) => ({ day: d, start: '08:00', end: '19:00' })).concat([{ day: 6, start: '09:00', end: '12:00' }]) } });

  const moh = await prisma.mohClass.create({ data: { name: 'jazz-doux', mode: 'files', sort: 'random', soundIds: [] } });
  await prisma.mohClass.create({ data: { name: 'transfert', mode: 'files', sort: 'alpha', soundIds: [], usage: 'transfer' } });

  const support = await prisma.queue.create({ data: { name: 'Support technique', number: '600', strategy: 'rrmemory', maxWaitSec: 600, mohClassId: moh.id, departmentId: depts.Support, overflow: { type: 'voicemail', id: vmAccueil.id }, members: { create: ['203', '204', '205', '206', '214'].map((n, i) => ({ extensionId: ext[n], penalty: i > 2 ? 1 : 0, dynamic: n === '214' })) } } });
  const accueilQ = await prisma.queue.create({ data: { name: 'Accueil', number: '601', strategy: 'ringall', maxWaitSec: 120, departmentId: depts.Accueil, overflow: { type: 'voicemail', id: vmAccueil.id }, members: { create: [{ extensionId: ext['201'] }, { extensionId: ext['202'] }] } } });
  await prisma.queue.create({ data: { name: 'Commercial', number: '610', strategy: 'leastrecent', maxWaitSec: 300, departmentId: depts.Commercial, members: { create: ['207', '208', '209', '231'].map((n) => ({ extensionId: ext[n] })) } } });
  const ventes = await prisma.ringGroup.create({ data: { name: 'Ventes', number: '500', mode: 'simultaneous', totalRingSec: 30, pickupGroup: 1, noAnswer: { type: 'queue', id: accueilQ.id }, members: { create: [{ extensionId: ext['207'], position: 0 }, { extensionId: ext['208'], position: 1 }, { extensionId: ext['209'], position: 2 }, { external: '0612345678', position: 3 }] } } });

  const sub = await prisma.ivrMenu.create({ data: { name: 'Sous-menu commercial', announcementText: 'Pour un devis, tapez 1. Pour le suivi d’une commande, tapez 2. Pour revenir au menu précédent, tapez étoile.', timeoutSec: 5, repeats: 1 } });
  const main = await prisma.ivrMenu.create({
    data: {
      name: 'SVI principal', number: '599', announcementText: 'Bienvenue chez Exemple. Pour le support technique, tapez 1. Pour le service commercial, tapez 2. Pour la comptabilité, tapez 3. Pour joindre l’accueil, tapez 0.',
      timeoutSec: 5, repeats: 2, directDial: true,
      options: { create: [
        { key: '1', destination: { type: 'queue', id: support.id } }, { key: '2', destination: { type: 'ivr', id: sub.id } },
        { key: '3', destination: { type: 'extension', id: ext['211'] } }, { key: '0', destination: { type: 'queue', id: accueilQ.id } },
        { key: 'timeout', destination: { type: 'queue', id: accueilQ.id } }, { key: 'invalid', destination: { type: 'queue', id: accueilQ.id } },
      ] },
    },
  });
  await prisma.ivrMenu.update({ where: { id: sub.id }, data: { parentId: main.id, options: { create: [{ key: '1', destination: { type: 'ring_group', id: ventes.id } }, { key: '2', destination: { type: 'extension', id: ext['208'] } }, { key: '*', destination: { type: 'ivr_back' } }] } } });

  const standard = await prisma.inboundRoute.create({ data: { name: 'Standard', calendarId: cal.id, destOpen: { type: 'ivr', id: main.id }, destClosed: { type: 'voicemail', id: vmAccueil.id }, destHoliday: { type: 'voicemail', id: vmAccueil.id }, mohClassId: moh.id, rejectAnonymous: false, priority: 10 } });
  const supportRoute = await prisma.inboundRoute.create({ data: { name: 'Ligne support', calendarId: calSupport.id, destOpen: { type: 'queue', id: support.id }, destClosed: { type: 'voicemail', id: vmAccueil.id }, callerNamePrefix: '[Support]', priority: 20 } });
  const commercial = await prisma.inboundRoute.create({ data: { name: 'Ligne commerciale', calendarId: cal.id, destOpen: { type: 'ring_group', id: ventes.id }, destClosed: { type: 'voicemail', id: vmAccueil.id }, callerNamePrefix: '[Ventes]', priority: 30 } });
  await prisma.did.createMany({ data: [
    { number: '+33184602100', label: 'Standard', trunkId: orange.id, inboundRouteId: standard.id },
    { number: '+33184602101', label: 'Support', trunkId: orange.id, inboundRouteId: supportRoute.id },
    { number: '+33184602105', label: 'Commercial', trunkId: orange.id, inboundRouteId: commercial.id },
    { number: '+33184602110', label: 'Direction', trunkId: orange.id, inboundRouteId: standard.id },
    { number: '+33184602199', label: 'Secours', trunkId: ovh.id, inboundRouteId: standard.id },
  ] });
  await prisma.outboundRoute.createMany({ data: [
    { name: 'Urgences', patterns: [{ match: '112', strip: 0, prepend: '' }], callClass: 'internal', priority: 1, trunkIds: [orange.id, ovh.id], emergency: true },
    { name: 'France fixes', patterns: [{ match: '_0[1-59]XXXXXXXX', strip: 0, prepend: '' }], callClass: 'national', priority: 10, trunkIds: [orange.id] },
    { name: 'France mobiles', patterns: [{ match: '_0[67]XXXXXXXX', strip: 0, prepend: '' }], callClass: 'mobile', priority: 20, trunkIds: [orange.id] },
    { name: 'Numéros spéciaux', patterns: [{ match: '_08XXXXXXXX', strip: 0, prepend: '' }, { match: '_3XXX', strip: 0, prepend: '' }], callClass: 'premium', priority: 30, trunkIds: [orange.id] },
    { name: 'International', patterns: [{ match: '_00Z.', strip: 0, prepend: '' }], callClass: 'international', priority: 40, trunkIds: [orange.id, ovh.id] },
  ] });
  await prisma.conferenceRoom.createMany({ data: [{ number: '800', name: 'Salle équipe', pin: '4321' }, { number: '801', name: 'Salle direction', pin: '9876' }] });

  const role = await prisma.role.findUniqueOrThrow({ where: { key: 'superadmin' } });
  await prisma.user.upsert({ where: { email: 'admin@exemple.fr' }, create: { email: 'admin@exemple.fr', name: 'Admin principal', passwordHash: await hashPassword(opts.adminPassword ?? 'AstraPBX-demo-2026'), roleId: role.id }, update: {} });
  const sup = await prisma.role.findUniqueOrThrow({ where: { key: 'superviseur' } });
  await prisma.user.upsert({ where: { email: 'superviseur@exemple.fr' }, create: { email: 'superviseur@exemple.fr', name: 'Superviseur support', passwordHash: await hashPassword(opts.adminPassword ?? 'AstraPBX-demo-2026'), roleId: sup.id, departments: { create: [{ departmentId: depts.Support }] } }, update: {} });
  const usr = await prisma.role.findUniqueOrThrow({ where: { key: 'utilisateur' } });
  await prisma.user.upsert({ where: { email: 'karim.haddad@exemple.fr' }, create: { email: 'karim.haddad@exemple.fr', name: 'Karim Haddad', passwordHash: await hashPassword(opts.adminPassword ?? 'AstraPBX-demo-2026'), roleId: usr.id, extensionId: ext['207'] }, update: {} });

  // Historique de démonstration : 7 jours d'appels
  const rows = [];
  const now = Date.now();
  const nums = Object.keys(ext);
  for (let i = 0; i < 1400; i++) {
    const at = new Date(now - Math.random() * 7 * 86400_000);
    const h = at.getHours();
    if ((h < 8 || h > 19) && Math.random() < 0.85) continue;
    const inbound = Math.random() < 0.6;
    const a = nums[Math.floor(Math.random() * nums.length)];
    const ext2 = nums[Math.floor(Math.random() * nums.length)];
    const disp = Math.random() < 0.82 ? 'ANSWERED' : Math.random() < 0.7 ? 'NO ANSWER' : 'BUSY';
    const dur = 5 + Math.floor(Math.random() * 600);
    const id = `${Math.floor(at.getTime() / 1000)}.${i}`;
    const ext3 = `+3361${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
    rows.push(inbound
      ? { calldate: at, clid: `"Client" <${ext3}>`, src: ext3, dst: ext2, dcontext: 'astrapbx-from-trunk', channel: `PJSIP/trunk-orange-business-${i.toString(16).padStart(8, '0')}`, dstchannel: `PJSIP/${ext2}-${(i + 1).toString(16).padStart(8, '0')}`, lastapp: 'Dial', duration: dur + 8, billsec: disp === 'ANSWERED' ? dur : 0, disposition: disp, uniqueid: id, linkedid: id, userfield: Math.random() < 0.5 ? `did:+33184602100;route:1;ivr:2:1;queue:1` : 'did:+33184602105;route:3;rg:1' }
      : { calldate: at, clid: `"${a}" <${a}>`, src: a, dst: Math.random() < 0.3 ? ext2 : `06${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`, dcontext: 'astrapbx-from-ext-mobile', channel: `PJSIP/${a}-${i.toString(16).padStart(8, '0')}`, dstchannel: `PJSIP/trunk-orange-business-${(i + 1).toString(16).padStart(8, '0')}`, lastapp: 'Dial', duration: dur + 5, billsec: disp === 'ANSWERED' ? dur : 0, disposition: disp, uniqueid: id, linkedid: id, userfield: 'outroute:3' });
  }
  await prisma.cdr.createMany({ data: rows });
  console.log(`Démonstration chargée : ${people.length} extensions, 2 trunks, ${rows.length} appels. Compte : admin@exemple.fr`);
}

const isMain = process.argv[1]?.endsWith('seed.ts') || process.argv[1]?.endsWith('seed.js');
if (isMain) {
  (async () => {
    await ensureReferenceData();
    if (process.argv.includes('--demo')) await seedDemo({ adminPassword: process.env.DEMO_PASSWORD });
    else console.log('Données de référence en place. Créez le premier compte via l’assistant web.');
    await prisma.$disconnect();
  })().catch((e) => { console.error(e); process.exit(1); });
}
