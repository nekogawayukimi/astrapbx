/** Profil de provisioning mobile, contrat v1 (asterphone/docs/contrat-api-console-app.md). */
export interface ProvisioningProfile {
  schema: 1;
  issuedAt: string;
  server: { name: string; apiBaseUrl: string };
  device: { id: string; token: string; endpoint: string };
  account: {
    displayName: string; extension: string; label?: string; color?: string;
    username: string; authUsername: string; password: string; domain: string;
    outboundProxy: string; transport: 'tls' | 'tcp' | 'udp'; port: number; registerExpires: number;
    tlsPinSha256?: string[]; clir: boolean;
  };
  media: { codecs: string[]; srtp: 'mandatory' | 'optional' | 'disabled'; stun: string[]; turn: { uri: string; username: string; credential: string }[]; ice: boolean };
  featureCodes: Record<string, string | number>;
  directory: { url: string; blf: { extension: string; name: string }[]; conferenceRooms: { number: string; name: string }[]; queues: { id: string; name: string; number: string }[] };
  policy: { conference: boolean; externalTransfer: boolean; chat: boolean; blockInternational: boolean; blockPremium: boolean; lockedSettings: string[]; minAppVersion: string; recording: 'none' | 'server' };
  push: { relayId: string; provider: 'fcm' };
}

export const codecProfileNames: Record<string, string> = {
  opus: 'opus/48000', g722: 'G722/16000', alaw: 'PCMA/8000', ulaw: 'PCMU/8000', g729: 'G729/8000',
};
