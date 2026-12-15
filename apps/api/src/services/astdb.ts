import { forwardsSchema } from '@astrapbx/shared';
import { prisma } from '../db.js';
import type { Pbx } from '../asterisk/pbx.js';
import { queueName } from '@astrapbx/asterisk-gen';

/**
 * États d'exécution d'un poste dans AstDB (famille ASTRAPBX/ext/N), lus par le plan de numérotation :
 * DND, renvois, attente d'appel, enregistrement, files dynamiques. Modifiables sans rechargement.
 */
export async function syncExtensionAstDb(pbx: Pbx, extensionId: number) {
  const e = await prisma.extension.findUnique({ where: { id: extensionId }, include: { queueMembers: { include: { queue: true } } } });
  if (!e) return;
  const fam = `ASTRAPBX/ext/${e.number}`;
  const f = forwardsSchema.parse(e.forwards ?? {});
  const set = async (k: string, v: string | null | undefined) => (v ? pbx.dbPut(fam, k, v) : pbx.dbDel(fam, k)).catch(() => {});
  await set('dnd', e.dnd ? '1' : '0');
  await set('cfim', f.immediate.enabled ? f.immediate.destination : null);
  await set('cfb', f.busy.enabled ? f.busy.destination : null);
  await set('cfna', f.noAnswer.enabled ? f.noAnswer.destination : null);
  await set('cfna_delay', String(f.noAnswer.delaySec));
  await set('cfu', f.unreachable.enabled ? f.unreachable.destination : null);
  await set('cw', e.callWaiting ? '1' : '0');
  await set('rec', e.recording);
  await set('queues', e.queueMembers.filter((m) => m.dynamic).map((m) => queueName(m.queue)).join('&') || null);
  await set('qlogged', e.queueLoggedIn ? '1' : '0');
}

export async function syncAllAstDb(pbx: Pbx) {
  for (const e of await prisma.extension.findMany({ select: { id: true } })) await syncExtensionAstDb(pbx, e.id);
  for (const c of await prisma.timeCalendar.findMany()) await pbx.dbPut(`ASTRAPBX/calendar/${c.id}`, 'force', c.force).catch(() => {});
}
