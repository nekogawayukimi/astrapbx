import { z } from 'zod';
import { destinationSchema } from './destinations.js';

export const codecs = ['opus', 'g722', 'alaw', 'ulaw', 'g729'] as const;
export const transports = ['udp', 'tcp', 'tls', 'wss'] as const;
export const callClasses = ['internal', 'national', 'mobile', 'international', 'premium'] as const;
export const callClassLabels: Record<(typeof callClasses)[number], string> = {
  internal: 'Interne seul', national: 'National', mobile: 'Mobiles', international: 'International', premium: 'Numéros surtaxés',
};

const forward = z.object({
  enabled: z.boolean().default(false),
  destination: z.string().regex(/^(\+?[0-9]{2,20}|vm)$/, 'Numéro ou « vm »').optional().or(z.literal('')),
});
export const forwardsSchema = z.object({
  immediate: forward.default({ enabled: false }),
  busy: forward.default({ enabled: false }),
  noAnswer: forward.extend({ delaySec: z.number().int().min(5).max(120).default(20) }).default({ enabled: false, delaySec: 20 }),
  unreachable: forward.default({ enabled: false }),
});
export type Forwards = z.infer<typeof forwardsSchema>;

export const extensionSchema = z.object({
  number: z.string().regex(/^[0-9]{2,6}$/, 'De 2 à 6 chiffres'),
  name: z.string().min(1).max(80),
  email: z.string().email().optional().or(z.literal('')).nullable(),
  departmentId: z.number().int().nullable().optional(),
  cli: z.string().max(20).optional().nullable(),
  cliHidden: z.boolean().default(false),
  callClass: z.enum(callClasses).default('national'),
  callPin: z.string().regex(/^[0-9]{4,8}$/).optional().nullable().or(z.literal('')),
  codecs: z.array(z.enum(codecs)).min(1).default(['opus', 'g722', 'alaw']),
  transport: z.enum(transports).default('tls'),
  srtp: z.boolean().default(true),
  maxContacts: z.number().int().min(1).max(10).default(5),
  dnd: z.boolean().default(false),
  callWaiting: z.boolean().default(true),
  ringAllDevices: z.boolean().default(true),
  recording: z.enum(['never', 'always', 'on_demand']).default('on_demand'),
  forwards: forwardsSchema.default({}),
  voicemailEnabled: z.boolean().default(true),
  mohClassId: z.number().int().nullable().optional(),
  rbtSoundId: z.number().int().nullable().optional(),
});
export type ExtensionInput = z.infer<typeof extensionSchema>;

export const extensionRangeSchema = z.object({
  from: z.number().int().min(10).max(999999),
  to: z.number().int().min(10).max(999999),
  namePattern: z.string().default('Poste {n}'),
  departmentId: z.number().int().nullable().optional(),
}).refine((r) => r.to >= r.from && r.to - r.from < 500, 'Plage invalide (500 au plus)');

export const trunkSchema = z.object({
  name: z.string().min(1).max(60).regex(/^[\p{L}0-9 _.-]+$/u),
  provider: z.string().max(40).optional().nullable(),
  type: z.enum(['registration', 'ip']),
  host: z.string().min(1).max(255),
  port: z.number().int().min(1).max(65535).default(5060),
  transport: z.enum(['udp', 'tcp', 'tls']).default('udp'),
  username: z.string().max(80).optional().nullable(),
  password: z.string().max(120).optional().nullable(),
  fromUser: z.string().max(80).optional().nullable(),
  fromDomain: z.string().max(255).optional().nullable(),
  codecs: z.array(z.enum(codecs)).min(1).default(['alaw', 'ulaw']),
  maxCalls: z.number().int().min(1).max(10000).default(30),
  numberFormat: z.enum(['e164', 'national']).default('national'),
  dtmf: z.enum(['rfc4733', 'info', 'inband']).default('rfc4733'),
  backupTrunkId: z.number().int().nullable().optional(),
  enabled: z.boolean().default(true),
});
export type TrunkInput = z.infer<typeof trunkSchema>;

export const didSchema = z.object({
  number: z.string().regex(/^\+?[0-9]{4,20}$/),
  label: z.string().max(80).optional().nullable(),
  trunkId: z.number().int(),
  inboundRouteId: z.number().int().nullable().optional(),
});

export const inboundRouteSchema = z.object({
  name: z.string().min(1).max(80),
  callerPattern: z.string().max(40).optional().nullable(),
  calendarId: z.number().int().nullable().optional(),
  destOpen: destinationSchema,
  destClosed: destinationSchema.nullable().optional(),
  destHoliday: destinationSchema.nullable().optional(),
  callerNamePrefix: z.string().max(30).optional().nullable(),
  rbtSoundId: z.number().int().nullable().optional(),
  mohClassId: z.number().int().nullable().optional(),
  rejectAnonymous: z.boolean().default(false),
  blacklist: z.array(z.string().regex(/^\+?[0-9]{2,20}$/)).default([]),
  whitelist: z.array(z.string().regex(/^\+?[0-9]{2,20}$/)).default([]),
  recordingNoticeSoundId: z.number().int().nullable().optional(),
  priority: z.number().int().default(100),
});

export const outboundRouteSchema = z.object({
  name: z.string().min(1).max(80),
  patterns: z.array(z.object({
    match: z.string().regex(/^_?[0-9XZN.!\[\]\-+*#]+$/, 'Motif Asterisk invalide'),
    strip: z.number().int().min(0).max(20).default(0),
    prepend: z.string().regex(/^\+?[0-9]*$/).default(''),
  })).min(1),
  callClass: z.enum(callClasses).default('national'),
  priority: z.number().int().default(100),
  trunkIds: z.array(z.number().int()).min(1),
  emergency: z.boolean().default(false),
});

const slot = z.object({ day: z.number().int().min(0).max(6), start: z.string().regex(/^([01]\d|2[0-3]):(00|15|30|45)$/), end: z.string().regex(/^(([01]\d|2[0-3]):(00|15|30|45)|24:00)$/) });
export const calendarSchema = z.object({
  name: z.string().min(1).max(60),
  slots: z.array(slot).default([]),
  useFrenchHolidays: z.boolean().default(true),
  closures: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), name: z.string().max(80) })).default([]),
  force: z.enum(['none', 'open', 'closed']).default('none'),
});
export type CalendarInput = z.infer<typeof calendarSchema>;

export const ivrOptionSchema = z.object({ key: z.string().regex(/^([0-9*#]|timeout|invalid)$/), destination: destinationSchema });
export const ivrMenuSchema = z.object({
  name: z.string().min(1).max(60),
  number: z.string().regex(/^[0-9]{2,6}$/).optional().nullable(),
  announcementSoundId: z.number().int().nullable().optional(),
  announcementText: z.string().max(1000).optional().nullable(),
  timeoutSec: z.number().int().min(1).max(60).default(5),
  repeats: z.number().int().min(0).max(5).default(2),
  directDial: z.boolean().default(false),
  parentId: z.number().int().nullable().optional(),
  options: z.array(ivrOptionSchema).default([]),
});

export const queueSchema = z.object({
  name: z.string().min(1).max(60),
  number: z.string().regex(/^[0-9]{2,6}$/),
  strategy: z.enum(['ringall', 'linear', 'leastrecent', 'fewestcalls', 'random', 'rrmemory']).default('rrmemory'),
  maxWaitSec: z.number().int().min(0).max(7200).default(300),
  overflow: destinationSchema.nullable().optional(),
  announcePosition: z.boolean().default(true),
  announceHoldtime: z.boolean().default(true),
  callbackOffer: z.boolean().default(false),
  mohClassId: z.number().int().nullable().optional(),
  wrapupSec: z.number().int().min(0).max(600).default(10),
  serviceLevelSec: z.number().int().min(5).max(600).default(20),
  serviceLevelTarget: z.number().int().min(1).max(100).default(80),
  departmentId: z.number().int().nullable().optional(),
  members: z.array(z.object({ extensionId: z.number().int(), penalty: z.number().int().min(0).max(10).default(0), dynamic: z.boolean().default(false) })).default([]),
});

export const ringGroupSchema = z.object({
  name: z.string().min(1).max(60),
  number: z.string().regex(/^[0-9]{2,6}$/),
  mode: z.enum(['simultaneous', 'cascade', 'circular']).default('simultaneous'),
  memberRingSec: z.number().int().min(5).max(120).default(20),
  totalRingSec: z.number().int().min(5).max(600).default(60),
  noAnswer: destinationSchema.nullable().optional(),
  pickupGroup: z.number().int().min(1).max(63).nullable().optional(),
  confirmExternal: z.boolean().default(true),
  rbtSoundId: z.number().int().nullable().optional(),
  members: z.array(z.object({ extensionId: z.number().int().optional(), external: z.string().regex(/^\+?[0-9]{2,20}$/).optional() })).default([]),
});

export const voicemailBoxSchema = z.object({
  mailbox: z.string().regex(/^[0-9]{2,6}$/),
  name: z.string().min(1).max(80),
  extensionId: z.number().int().nullable().optional(),
  pin: z.string().regex(/^[0-9]{4,10}$/).optional(),
  email: z.string().email().optional().nullable().or(z.literal('')),
  attachAudio: z.boolean().default(true),
  deleteAfterEmail: z.boolean().default(false),
  transcription: z.boolean().default(false),
  maxMessages: z.number().int().min(1).max(9999).default(100),
  maxMessageSec: z.number().int().min(10).max(3600).default(180),
  purgeDays: z.number().int().min(0).max(3650).default(90),
  shared: z.boolean().default(false),
});

export const mohClassSchema = z.object({
  name: z.string().min(1).max(40).regex(/^[a-z0-9_-]+$/, 'minuscules, chiffres, - et _'),
  mode: z.enum(['files', 'stream']).default('files'),
  sort: z.enum(['alpha', 'random']).default('alpha'),
  streamUrl: z.string().url().optional().nullable(),
  soundIds: z.array(z.number().int()).default([]),
  usage: z.enum(['hold', 'transfer', 'parking']).default('hold'),
});

export const conferenceRoomSchema = z.object({
  number: z.string().regex(/^[0-9]{2,6}$/),
  name: z.string().min(1).max(60),
  pin: z.string().regex(/^[0-9]{0,10}$/).optional().nullable(),
  adminPin: z.string().regex(/^[0-9]{0,10}$/).optional().nullable(),
  maxMembers: z.number().int().min(2).max(200).default(20),
});

export const settingsSchema = z.object({
  serverName: z.string().default('asterisk-01'),
  publicHost: z.string().default('pbx.exemple.fr'),
  language: z.enum(['fr', 'en']).default('fr'),
  timezone: z.string().default('Europe/Paris'),
  extensionRange: z.object({ from: z.number().int(), to: z.number().int() }).default({ from: 200, to: 699 }),
  parking: z.object({ lot: z.string().default('700'), first: z.number().int().default(701), last: z.number().int().default(720), timeoutSec: z.number().int().default(45), mohClassId: z.number().int().nullable().default(null) }).default({}),
  transfer: z.object({ mohClassId: z.number().int().nullable().default(null), attendedTimeoutSec: z.number().int().default(15) }).default({}),
  smtp: z.object({ host: z.string().default(''), port: z.number().int().default(587), user: z.string().default(''), from: z.string().default('pbx@exemple.fr') }).default({}),
  sip: z.object({ udpPort: z.number().int().default(5060), tlsPort: z.number().int().default(5061), rtpStart: z.number().int().default(10000), rtpEnd: z.number().int().default(20000), externalIp: z.string().default('') }).default({}),
  stun: z.array(z.string()).default([]),
  turn: z.array(z.object({ uri: z.string(), username: z.string(), credential: z.string() })).default([]),
  firewall: z.object({ banAfterFailures: z.number().int().default(5), windowSec: z.number().int().default(60), allowList: z.array(z.string()).default([]) }).default({}),
  retention: z.object({ cdrDays: z.number().int().default(365), recordingsDays: z.number().int().default(365), voicemailDays: z.number().int().default(365) }).default({}),
  mobilePolicy: z.object({
    conference: z.boolean().default(true), externalTransfer: z.boolean().default(true), chat: z.boolean().default(false),
    lockedSettings: z.array(z.string()).default(['transport', 'srtp', 'codecs']), minAppVersion: z.string().default('1.0.0'),
  }).default({}),
  sessionIdleMinutes: z.number().int().min(5).max(480).default(30),
});
export type Settings = z.infer<typeof settingsSchema>;
