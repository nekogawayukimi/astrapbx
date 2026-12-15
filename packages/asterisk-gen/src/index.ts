import { generateDialplan } from './dialplan.js';
import { generateConfbridge, generateFeatures, generateMoh, generateParking, generatePjsipTransports, generateQueues, generateRtp, generateVoicemail, mohFileLayout } from './conf.js';
import { validateSnapshot, type ValidationIssue } from './validate.js';
import type { GeneratedFiles, PbxSnapshot } from './types.js';

export * from './types.js';
export * from './dialplan.js';
export * from './conf.js';
export * from './realtime.js';
export * from './validate.js';
export * from './simulate.js';

export interface GenerationResult { files: GeneratedFiles; issues: ValidationIssue[]; mohLayout: Record<string, string[]> }

/** Génère tous les fichiers du dossier astrapbx/ inclus par les fichiers principaux d'Asterisk. */
export function generateAll(snap: PbxSnapshot): GenerationResult {
  const issues: ValidationIssue[] = [];
  let dialplan = '';
  try {
    const { text, dp } = generateDialplan(snap);
    dialplan = text;
    issues.push(...validateSnapshot(snap, dp));
  } catch (e) {
    issues.push({ level: 'error', message: `Génération du plan de numérotation impossible : ${(e as Error).message}` });
    issues.push(...validateSnapshot(snap));
  }
  const files: GeneratedFiles = {
    'astrapbx/extensions.conf': dialplan,
    'astrapbx/queues.conf': generateQueues(snap),
    'astrapbx/voicemail.conf': generateVoicemail(snap),
    'astrapbx/musiconhold.conf': generateMoh(snap),
    'astrapbx/features.conf': generateFeatures(snap),
    'astrapbx/res_parking.conf': generateParking(snap),
    'astrapbx/confbridge.conf': generateConfbridge(snap),
    'astrapbx/pjsip.conf': generatePjsipTransports(snap),
    'astrapbx/rtp.conf': generateRtp(snap),
  };
  return { files, issues, mohLayout: mohFileLayout(snap) };
}

/** Modules Asterisk à recharger selon les fichiers modifiés (rechargement à chaud, sans couper les appels). */
export function modulesToReload(changed: string[]): string[] {
  const map: Record<string, string | string[]> = {
    'astrapbx/extensions.conf': 'dialplan reload', 'astrapbx/queues.conf': 'module reload app_queue.so',
    'astrapbx/voicemail.conf': 'module reload app_voicemail.so', 'astrapbx/musiconhold.conf': 'module reload res_musiconhold.so',
    'astrapbx/features.conf': 'module reload features', 'astrapbx/res_parking.conf': 'module reload res_parking.so',
    'astrapbx/confbridge.conf': 'module reload app_confbridge.so', 'astrapbx/pjsip.conf': 'module reload res_pjsip.so',
    'astrapbx/rtp.conf': 'module reload res_rtp_asterisk.so',
    // Objets PJSIP en temps réel : lus à la demande ; seuls les enregistrements sortants et l'identification par IP sont rechargés
    realtime: ['module reload res_pjsip_outbound_registration.so', 'module reload res_pjsip_endpoint_identifier_ip.so'],
  };
  return [...new Set(changed.flatMap((f) => map[f] ?? []))];
}
