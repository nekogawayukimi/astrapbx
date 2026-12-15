import { describe, it, expect } from 'vitest';
import { generateAll, simulateOutbound, patternToRegex, buildRealtime, md5Cred, modulesToReload } from '../src/index.js';
import { fixture } from './fixture.js';

describe('générateur', () => {
  it('génère une configuration valide sans erreur', () => {
    const r = generateAll(fixture());
    expect(r.issues.filter((i) => i.level === 'error')).toEqual([]);
    const dp = r.files['astrapbx/extensions.conf'];
    expect(dp).toContain('[astrapbx-local]');
    expect(dp).toContain('exten => 207,1,NoOp(Poste 207 - Karim Haddad)');
    expect(dp).toContain('Gosub(astrapbx-sub-dial-ext,s,1(207,207-mob-1,1))');
    expect(dp).toContain('Stasis(pushgw');
    expect(dp).toContain('exten => *97,1,Answer()');
    expect(dp).toContain('exten => +33184602100,1');
    expect(dp).toContain('exten => 0184602100,1');
    expect(dp).toContain('GotoIfTime(09:00-12:30,mon,*,*,Europe/Paris?open)');
    expect(dp).toContain('GotoIf($["${TODAY}" = "2026-12-24"]?holiday)');
    expect(dp).toContain('include => astrapbx-route-3');
    expect(dp).toMatchSnapshot();
  });
  it('les urgences sont incluses dans toutes les classes, même interne', () => {
    const dp = generateAll(fixture()).files['astrapbx/extensions.conf'];
    const internal = dp.split('[astrapbx-from-ext-internal]')[1].split('\n\n')[0];
    expect(internal).toContain('include => astrapbx-emergency');
    expect(internal).not.toContain('astrapbx-out-');
    expect(dp).toMatch(/exten => 112,1,NoOp\(Appel d'urgence 112\)\n same => n,Gosub\(astrapbx-sub-out,s,1\(112,trunk-ovh&trunk-orange,urgence,1\)\)/);
  });
  it('le trunk de secours suit le principal (EF-24)', () => {
    const dp = generateAll(fixture()).files['astrapbx/extensions.conf'];
    expect(dp).toContain('Gosub(astrapbx-sub-out,s,1(${EXTEN},trunk-orange&trunk-ovh,1,0))');
  });
  it('refuse une configuration avec un numéro en double', () => {
    const s = fixture();
    s.queues[0].number = '207';
    const r = generateAll(s);
    expect(r.issues.some((i) => i.level === 'error' && i.message.includes('207'))).toBe(true);
  });
  it('refuse un code étoile en conflit', () => {
    const s = fixture();
    s.featureCodes.find((c) => c.key === 'echo_test')!.code = '201';
    expect(generateAll(s).issues.some((i) => i.level === 'error')).toBe(true);
  });
  it('génère files, messagerie, MOH et RBT', () => {
    const r = generateAll(fixture());
    expect(r.files['astrapbx/queues.conf']).toContain('member => PJSIP/201,0,Accueil,PJSIP/201');
    expect(r.files['astrapbx/queues.conf']).not.toContain('PJSIP/207,');
    expect(r.files['astrapbx/voicemail.conf']).toContain('201 => 1234,Accueil,accueil@exemple.fr');
    expect(r.files['astrapbx/musiconhold.conf']).toContain('[astrapbx-rbt-2]');
    expect(r.mohLayout['/var/lib/asterisk/moh/astrapbx/jazz']).toEqual(['rbt.wav']);
    expect(r.files['astrapbx/features.conf']).toContain('blindxfer = ##');
    expect(r.files['astrapbx/res_parking.conf']).toContain('parkpos = 701-720');
  });
  it('modules à recharger', () => {
    expect(modulesToReload(['astrapbx/queues.conf', 'realtime'])).toEqual(['module reload app_queue.so', 'module reload res_pjsip_outbound_registration.so', 'module reload res_pjsip_endpoint_identifier_ip.so']);
  });
});

describe('testeur de route (EF-42)', () => {
  it('motifs', () => {
    expect(patternToRegex('_0[67]XXXXXXXX').test('0612345678')).toBe(true);
    expect(patternToRegex('_00Z.').test('0044207')).toBe(true);
    expect(patternToRegex('_00Z.').test('0004')).toBe(false);
  });
  it('choisit la bonne route et applique la classe', () => {
    const s = fixture();
    expect(simulateOutbound(s, '0612345678', '207').route?.name).toBe('Mobiles');
    const r = simulateOutbound(s, '0612345678', '201');
    expect(r.allowed).toBe(false);
    expect(simulateOutbound(s, '0144556677', '201').allowed).toBe(true);
    expect(simulateOutbound(s, '112', '201').allowed).toBe(true);
    expect(simulateOutbound(s, '0044207946', '207').trunks.map((t) => t.name)).toEqual(['Orange Business', 'OVH Secours']);
  });
});

describe('realtime PJSIP', () => {
  it('un appareil mobile = un endpoint dédié, mot de passe jamais en clair', () => {
    const rows = buildRealtime([{ number: '207', name: 'Karim', callClass: 'national', codecs: ['opus', 'alaw'], transport: 'tls', srtp: true, maxContacts: 5, cli: '0184602105', cliHidden: false, callPin: null, mohClass: null, pickupGroup: 1, mailbox: '207', sipPassword: 'secret', devices: [{ endpoint: '207-mob-1', password: 'mob', transport: 'tls', srtp: true }] }],
      [{ endpoint: 'trunk-orange', type: 'registration', host: 'sip.orange.fr', port: 5060, transport: 'udp', username: 'u', password: 'p', fromUser: null, fromDomain: null, codecs: ['alaw'], dtmf: 'rfc4733', enabled: true }]);
    expect(rows.endpoints.map((e) => e.id)).toEqual(['207', '207-mob-1', 'trunk-orange']);
    expect(rows.auths[0].md5_cred).toBe(md5Cred('207', 'secret'));
    expect(rows.auths[0].password).toBeNull();
    expect(rows.endpoints[0].set_var).toBe('ASTRAPBX_EXT=207;ASTRAPBX_CLI=0184602105');
    expect(rows.endpoints[1].media_encryption).toBe('sdes');
    expect(rows.registrations).toHaveLength(1);
  });
});
