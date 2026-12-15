/** Codes étoile par défaut (CDC web EF-114, contrat mobile §2 featureCodes). Éditables en base (table feature_codes). */
export interface FeatureCodeDef { key: string; code: string; label: string; profileKey?: string }

export const defaultFeatureCodes: FeatureCodeDef[] = [
  { key: 'voicemail', code: '*97', label: 'Consulter sa messagerie', profileKey: 'voicemail' },
  { key: 'voicemail_other', code: '*98', label: "Consulter la messagerie d'un autre poste" },
  { key: 'voicemail_transfer_prefix', code: '*', label: 'Préfixe de transfert direct vers la messagerie', profileKey: 'voicemailTransferPrefix' },
  { key: 'forward_immediate_on', code: '*72', label: 'Activer le renvoi inconditionnel', profileKey: 'forwardImmediateOn' },
  { key: 'forward_immediate_off', code: '#72', label: 'Désactiver le renvoi inconditionnel', profileKey: 'forwardImmediateOff' },
  { key: 'dnd_toggle', code: '*76', label: 'Ne pas déranger (bascule)', profileKey: 'dndToggle' },
  { key: 'group_pickup', code: '*8', label: "Interception de groupe", profileKey: 'groupPickup' },
  { key: 'directed_pickup_prefix', code: '**', label: 'Interception directe (préfixe + poste)', profileKey: 'directedPickupPrefix' },
  { key: 'blind_transfer', code: '##', label: 'Transfert aveugle', profileKey: 'blindTransfer' },
  { key: 'attended_transfer', code: '*2', label: 'Transfert supervisé', profileKey: 'attendedTransfer' },
  { key: 'record_on_demand', code: '*1', label: "Enregistrement à la demande" },
  { key: 'queue_login', code: '*45', label: 'Connexion / déconnexion aux files', profileKey: 'queueLogin' },
  { key: 'park', code: '700', label: "Parking d'appel (transfert vers)", profileKey: 'park' },
  { key: 'calendar_toggle', code: '*28', label: 'Forcer ouvert / fermé (calendrier)' },
  { key: 'record_announcement', code: '*77', label: 'Enregistrer une annonce depuis un poste' },
  { key: 'echo_test', code: '*43', label: "Test d'écho" },
  { key: 'intercom_prefix', code: '*80', label: 'Interphone (préfixe + poste)' },
];

/** Détection des conflits entre codes et numéros d'extension (EF-114). */
export function findFeatureCodeConflicts(
  codes: { key: string; code: string; enabled?: boolean }[],
  numbers: string[],
): { key: string; code: string; conflictsWith: string; reason: string }[] {
  const out: { key: string; code: string; conflictsWith: string; reason: string }[] = [];
  const active = codes.filter((c) => c.enabled !== false);
  const prefixKeys = new Set(['directed_pickup_prefix', 'voicemail_transfer_prefix', 'intercom_prefix']);
  for (const c of active) {
    for (const n of numbers) {
      if (c.code === n) out.push({ key: c.key, code: c.code, conflictsWith: n, reason: 'Identique à un numéro existant' });
      else if (prefixKeys.has(c.key) && n.startsWith(c.code) && /^[0-9]/.test(c.code)) out.push({ key: c.key, code: c.code, conflictsWith: n, reason: 'Préfixe masquant un numéro' });
    }
    for (const o of active) {
      if (o.key !== c.key && o.code === c.code && c.key < o.key) out.push({ key: c.key, code: c.code, conflictsWith: o.key, reason: 'Code utilisé deux fois' });
    }
  }
  return out;
}
