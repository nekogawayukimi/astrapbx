import { settingsSchema, defaultFeatureCodes } from '@astrapbx/shared';
import type { PbxSnapshot } from '../src/types.js';

export function fixture(): PbxSnapshot {
  const fw = { immediate: { enabled: false }, busy: { enabled: false }, noAnswer: { enabled: false, delaySec: 20 }, unreachable: { enabled: false } };
  return {
    settings: settingsSchema.parse({}),
    extensions: [
      { id: 1, number: '201', name: 'Accueil', callClass: 'national', callPin: null, cli: null, cliHidden: false, dnd: false, callWaiting: true, recording: 'never', forwards: fw, voicemailEnabled: true, mohClassId: null, rbtSoundId: null, departmentId: null, devices: [] },
      { id: 2, number: '207', name: 'Karim Haddad', callClass: 'international', callPin: null, cli: '0184602105', cliHidden: false, dnd: false, callWaiting: true, recording: 'on_demand', forwards: fw, voicemailEnabled: true, mohClassId: 1, rbtSoundId: null, departmentId: null, devices: [{ endpoint: '207-mob-1', push: true }] },
    ],
    trunks: [
      { id: 1, name: 'Orange Business', endpoint: 'trunk-orange', host: 'sip.orange.fr', port: 5060, transport: 'udp', maxCalls: 30, numberFormat: 'e164', backupTrunkId: 2, enabled: true },
      { id: 2, name: 'OVH Secours', endpoint: 'trunk-ovh', host: 'sip.ovh.net', port: 5060, transport: 'udp', maxCalls: 10, numberFormat: 'national', backupTrunkId: null, enabled: true },
    ],
    dids: [{ id: 1, number: '+33184602100', trunkId: 1, inboundRouteId: 1 }],
    inboundRoutes: [{ id: 1, name: 'Standard', callerPattern: null, calendarId: 1, destOpen: { type: 'ivr', id: 1 }, destClosed: { type: 'voicemail', id: 1 }, destHoliday: null, callerNamePrefix: '[Standard]', rbtSoundId: 2, mohClassId: 1, rejectAnonymous: true, blacklist: ['0899999999'], whitelist: [], recordingNoticeSoundId: null, priority: 10 }],
    outboundRoutes: [
      { id: 1, name: 'France fixes', patterns: [{ match: '_0[1-59]XXXXXXXX', strip: 0, prepend: '' }], callClass: 'national', priority: 10, trunkIds: [1], emergency: false },
      { id: 2, name: 'Mobiles', patterns: [{ match: '_0[67]XXXXXXXX', strip: 0, prepend: '' }], callClass: 'mobile', priority: 20, trunkIds: [1], emergency: false },
      { id: 3, name: 'International', patterns: [{ match: '_00Z.', strip: 0, prepend: '' }], callClass: 'international', priority: 30, trunkIds: [1, 2], emergency: false },
      { id: 4, name: 'Urgences', patterns: [{ match: '112', strip: 0, prepend: '' }], callClass: 'internal', priority: 1, trunkIds: [2, 1], emergency: true },
    ],
    calendars: [{ id: 1, name: 'Accueil', slots: [{ day: 1, start: '09:00', end: '12:30' }, { day: 1, start: '14:00', end: '18:00' }], useFrenchHolidays: true, closures: [{ date: '2026-12-24', name: 'Pont' }], force: 'none' }],
    ivrMenus: [
      { id: 1, name: 'Principal', number: '599', announcementSoundId: 1, timeoutSec: 5, repeats: 2, directDial: true, parentId: null, options: [{ key: '1', destination: { type: 'queue', id: 1 } }, { key: '2', destination: { type: 'ivr', id: 2 } }, { key: 'timeout', destination: { type: 'extension', id: 1 } }] },
      { id: 2, name: 'Sous-menu', number: null, announcementSoundId: null, timeoutSec: 5, repeats: 1, directDial: false, parentId: 1, options: [{ key: '9', destination: { type: 'ivr_back' } }, { key: '1', destination: { type: 'ring_group', id: 1 } }] },
    ],
    queues: [{ id: 1, name: 'Support technique', number: '600', strategy: 'rrmemory', maxWaitSec: 300, overflow: { type: 'voicemail', id: 1 }, announcePosition: true, announceHoldtime: true, mohClassId: 1, wrapupSec: 10, serviceLevelSec: 20, members: [{ extensionId: 1, penalty: 0, dynamic: false }, { extensionId: 2, penalty: 1, dynamic: true }] }],
    ringGroups: [{ id: 1, name: 'Commercial', number: '500', mode: 'circular', memberRingSec: 15, totalRingSec: 60, noAnswer: { type: 'voicemail', id: 1 }, confirmExternal: true, rbtSoundId: null, pickupGroup: 1, members: [{ extensionId: 1 }, { extensionId: 2 }, { external: '0612345678' }] }],
    voicemailBoxes: [{ id: 1, mailbox: '201', name: 'Accueil', pin: '1234', email: 'accueil@exemple.fr', attachAudio: true, deleteAfterEmail: false, maxMessages: 100, maxMessageSec: 180 }],
    sounds: [{ id: 1, name: 'Accueil', file: 'accueil.wav', type: 'announcement' }, { id: 2, name: 'RBT', file: 'rbt.wav', type: 'rbt' }],
    mohClasses: [{ id: 1, name: 'jazz', mode: 'files', sort: 'random', streamUrl: null, soundIds: [2], usage: 'hold' }],
    featureCodes: defaultFeatureCodes.map((c) => ({ key: c.key, code: c.code, enabled: true })),
    conferenceRooms: [{ id: 1, number: '800', name: 'Salle équipe', pin: '4321', adminPin: null, maxMembers: 20 }],
  };
}
