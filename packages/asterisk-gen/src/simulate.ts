import type { PbxSnapshot } from './types.js';
import { callClassRank, EMERGENCY_NUMBERS } from './dialplan.js';

/** Convertit un motif Asterisk (_0[1-9]XXXXXXXX) en expression régulière. */
export function patternToRegex(pattern: string): RegExp {
  if (!pattern.startsWith('_')) return new RegExp(`^${pattern.replace(/[+*#]/g, (c) => `\\${c}`)}$`);
  let re = '';
  const p = pattern.slice(1);
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === 'X') re += '[0-9]';
    else if (c === 'Z') re += '[1-9]';
    else if (c === 'N') re += '[2-9]';
    else if (c === '.') re += '.+';
    else if (c === '!') re += '.*';
    else if (c === '[') { const end = p.indexOf(']', i); re += `[${p.slice(i + 1, end)}]`; i = end; }
    else re += c.replace(/[+*#]/g, (x) => `\\${x}`);
  }
  return new RegExp(`^${re}$`);
}

export interface RouteSimulation {
  allowed: boolean; reason: string; route?: { id: number; name: string }; pattern?: string;
  dialedNumber?: string; trunks: { id: number; name: string; enabled: boolean }[];
}

/** Testeur de route (EF-42) : quelle route et quel trunk seraient utilisés. */
export function simulateOutbound(snap: PbxSnapshot, number: string, extensionNumber: string): RouteSimulation {
  const ext = snap.extensions.find((e) => e.number === extensionNumber);
  if (!ext) return { allowed: false, reason: `Extension ${extensionNumber} introuvable`, trunks: [] };
  const n = number.replace(/[\s.-]/g, '');
  if (EMERGENCY_NUMBERS.includes(n)) {
    const em = snap.outboundRoutes.find((r) => r.emergency);
    const trunks = (em?.trunkIds ?? snap.trunks.filter((t) => t.enabled).map((t) => t.id)).map((id) => snap.trunks.find((t) => t.id === id)).filter(Boolean).map((t) => ({ id: t!.id, name: t!.name, enabled: t!.enabled }));
    return { allowed: true, reason: "Numéro d'urgence : toujours autorisé", route: em ? { id: em.id, name: em.name } : undefined, dialedNumber: n, trunks };
  }
  const internal = [...snap.extensions.map((e) => e.number), ...snap.queues.map((q) => q.number), ...snap.ringGroups.map((g) => g.number), ...snap.ivrMenus.map((m) => m.number), ...snap.conferenceRooms.map((c) => c.number)];
  if (internal.includes(n)) return { allowed: true, reason: 'Numéro interne', dialedNumber: n, trunks: [] };
  const routes = snap.outboundRoutes.filter((r) => !r.emergency).sort((a, b) => a.priority - b.priority || a.id - b.id);
  for (const r of routes) {
    const p = r.patterns.find((x) => patternToRegex(x.match).test(n));
    if (!p) continue;
    const trunks = r.trunkIds.map((id) => snap.trunks.find((t) => t.id === id)).filter(Boolean).map((t) => ({ id: t!.id, name: t!.name, enabled: t!.enabled }));
    const dialed = p.prepend + n.slice(p.strip);
    if (callClassRank[r.callClass] > callClassRank[ext.callClass]) {
      return { allowed: false, reason: `Refusé : la route « ${r.name} » demande la classe ${r.callClass}, l'extension a la classe ${ext.callClass}`, route: { id: r.id, name: r.name }, pattern: p.match, dialedNumber: dialed, trunks };
    }
    return { allowed: true, reason: 'Autorisé', route: { id: r.id, name: r.name }, pattern: p.match, dialedNumber: dialed, trunks };
  }
  return { allowed: false, reason: 'Aucune route sortante ne correspond à ce numéro', trunks: [] };
}
