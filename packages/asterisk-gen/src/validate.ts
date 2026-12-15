import type { Dialplan } from './dialplan.js';
import type { PbxSnapshot } from './types.js';

export interface ValidationIssue { level: 'error' | 'warning'; message: string }

/** Contrôles de cohérence avant application (EF-140) : une configuration invalide est refusée. */
export function validateSnapshot(snap: PbxSnapshot, dp?: Dialplan): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const numbers = new Map<string, string>();
  const claim = (n: string | null | undefined, what: string) => {
    if (!n) return;
    const prev = numbers.get(n);
    if (prev) issues.push({ level: 'error', message: `Le numéro ${n} est utilisé deux fois (${prev} et ${what})` });
    else numbers.set(n, what);
  };
  snap.extensions.forEach((e) => claim(e.number, `extension ${e.name}`));
  snap.ringGroups.forEach((g) => claim(g.number, `groupe ${g.name}`));
  snap.queues.forEach((q) => claim(q.number, `file ${q.name}`));
  snap.ivrMenus.forEach((m) => claim(m.number, `SVI ${m.name}`));
  snap.conferenceRooms.forEach((c) => claim(c.number, `conférence ${c.name}`));
  const p = snap.settings.parking;
  claim(p.lot, 'parking');
  for (let i = p.first; i <= p.last; i++) if (numbers.has(String(i)) && numbers.get(String(i)) !== 'parking') issues.push({ level: 'error', message: `La place de parking ${i} est aussi ${numbers.get(String(i))}` });

  for (const c of snap.featureCodes.filter((x) => x.enabled)) {
    if (c.key === 'park' && c.code === p.lot) continue; // le code de parking est le numéro du parc
    if (numbers.has(c.code)) issues.push({ level: 'error', message: `Le code ${c.code} (${c.key}) est en conflit avec ${numbers.get(c.code)}` });
  }
  const dup = new Map<string, string>();
  for (const c of snap.featureCodes.filter((x) => x.enabled)) {
    if (dup.has(c.code)) issues.push({ level: 'error', message: `Le code ${c.code} est utilisé par ${dup.get(c.code)} et ${c.key}` });
    dup.set(c.code, c.key);
  }
  for (const d of snap.dids) {
    if (!d.inboundRouteId) issues.push({ level: 'warning', message: `La SDA ${d.number} n'est rattachée à aucune route entrante` });
  }
  for (const r of snap.outboundRoutes) {
    if (!r.trunkIds.some((id) => snap.trunks.find((t) => t.id === id)?.enabled)) issues.push({ level: r.emergency ? 'error' : 'warning', message: `La route sortante « ${r.name} » n'a aucun trunk actif` });
  }
  if (!snap.trunks.some((t) => t.enabled)) issues.push({ level: 'warning', message: "Aucun trunk actif : les numéros d'urgence ne pourront pas sortir" });
  for (const m of snap.ivrMenus) {
    if (m.parentId && !snap.ivrMenus.some((x) => x.id === m.parentId)) issues.push({ level: 'error', message: `Le SVI « ${m.name} » a un menu parent introuvable` });
  }
  for (const b of snap.voicemailBoxes) if (!/^[0-9]{4,10}$/.test(b.pin)) issues.push({ level: 'error', message: `La boîte ${b.mailbox} a un code PIN invalide` });

  if (dp) {
    for (const t of dp.gotoTargets) {
      if (!dp.contexts.has(t.context)) issues.push({ level: 'error', message: `Le contexte ${t.context} (référencé depuis ${t.from}) n'existe pas` });
    }
  }
  return issues;
}
