import type { Destination, Forwards, Settings } from '@astrapbx/shared';

/** Instantané complet de la configuration métier, entrée unique du générateur. */
export interface PbxSnapshot {
  settings: Settings;
  /** Chemins vus par Asterisk (diffèrent entre Docker et l'installation native) */
  paths?: { mohDir?: string; keysDir?: string };
  extensions: SnapExtension[];
  trunks: SnapTrunk[];
  dids: { id: number; number: string; trunkId: number; inboundRouteId: number | null }[];
  inboundRoutes: SnapInboundRoute[];
  outboundRoutes: SnapOutboundRoute[];
  calendars: SnapCalendar[];
  ivrMenus: SnapIvr[];
  queues: SnapQueue[];
  ringGroups: SnapRingGroup[];
  voicemailBoxes: SnapVoicemail[];
  sounds: { id: number; name: string; file: string; type: string }[];
  mohClasses: { id: number; name: string; mode: 'files' | 'stream'; sort: 'alpha' | 'random'; streamUrl: string | null; soundIds: number[]; usage: string }[];
  featureCodes: { key: string; code: string; enabled: boolean }[];
  conferenceRooms: { id: number; number: string; name: string; pin: string | null; adminPin: string | null; maxMembers: number }[];
}

export interface SnapExtension {
  id: number; number: string; name: string; callClass: string; callPin: string | null;
  cli: string | null; cliHidden: boolean; dnd: boolean; callWaiting: boolean; recording: 'never' | 'always' | 'on_demand';
  forwards: Forwards; voicemailEnabled: boolean; mohClassId: number | null; rbtSoundId: number | null;
  departmentId: number | null; pickupGroup?: number | null;
  /** Endpoints supplémentaires (mobiles, softphones) : nom d'endpoint et push activé */
  devices: { endpoint: string; push: boolean }[];
}
export interface SnapTrunk {
  id: number; name: string; endpoint: string; host: string; port: number; transport: string;
  maxCalls: number; numberFormat: 'e164' | 'national'; backupTrunkId: number | null; enabled: boolean;
}
export interface SnapInboundRoute {
  id: number; name: string; callerPattern: string | null; calendarId: number | null;
  destOpen: Destination; destClosed: Destination | null; destHoliday: Destination | null;
  callerNamePrefix: string | null; rbtSoundId: number | null; mohClassId: number | null;
  rejectAnonymous: boolean; blacklist: string[]; whitelist: string[]; recordingNoticeSoundId: number | null; priority: number;
}
export interface SnapOutboundRoute {
  id: number; name: string; patterns: { match: string; strip: number; prepend: string }[];
  callClass: string; priority: number; trunkIds: number[]; emergency: boolean;
}
export interface SnapCalendar {
  id: number; name: string; slots: { day: number; start: string; end: string }[];
  useFrenchHolidays: boolean; closures: { date: string; name: string }[]; force: 'none' | 'open' | 'closed';
}
export interface SnapIvr {
  id: number; name: string; number: string | null; announcementSoundId: number | null; timeoutSec: number; repeats: number;
  directDial: boolean; parentId: number | null; options: { key: string; destination: Destination }[];
}
export interface SnapQueue {
  id: number; name: string; number: string; strategy: string; maxWaitSec: number; overflow: Destination | null;
  announcePosition: boolean; announceHoldtime: boolean; mohClassId: number | null; wrapupSec: number; serviceLevelSec: number;
  members: { extensionId: number; penalty: number; dynamic: boolean }[];
}
export interface SnapRingGroup {
  id: number; name: string; number: string; mode: 'simultaneous' | 'cascade' | 'circular'; memberRingSec: number; totalRingSec: number;
  noAnswer: Destination | null; confirmExternal: boolean; rbtSoundId: number | null; pickupGroup: number | null;
  members: { extensionId?: number; external?: string }[];
}
export interface SnapVoicemail {
  id: number; mailbox: string; name: string; pin: string; email: string | null; attachAudio: boolean; deleteAfterEmail: boolean;
  maxMessages: number; maxMessageSec: number;
}

export type GeneratedFiles = Record<string, string>;
