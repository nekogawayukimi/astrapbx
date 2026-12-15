import { prisma } from '../db.js';
import type { Pbx } from '../asterisk/pbx.js';
import { counts } from './voicemail.js';
import { pushToExtension } from './push.js';

/** Codes étoile composés sur les postes (UserEvent AstraPBX) → base de la console, pour rester synchronisée. */
export function startRuntimeEvents(pbx: Pbx) {
  pbx.on('ami', async (e: Record<string, string>) => {
    if (e.Event === 'UserEvent' && e.UserEvent === 'AstraPBX') {
      const ext = e.ext ? await prisma.extension.findUnique({ where: { number: e.ext } }) : null;
      if (e.type === 'dnd' && ext) await prisma.extension.update({ where: { id: ext.id }, data: { dnd: e.value === '1' } });
      if (e.type === 'cfim' && ext) {
        const f = (ext.forwards ?? {}) as Record<string, unknown>;
        await prisma.extension.update({ where: { id: ext.id }, data: { forwards: { ...f, immediate: { enabled: !!e.value, destination: e.value || '' } } } });
      }
      if (e.type === 'queue_login' && ext) await prisma.extension.update({ where: { id: ext.id }, data: { queueLoggedIn: e.value === '1' } });
      if (e.type === 'calendar_force' && e.calendar) await prisma.timeCalendar.update({ where: { id: Number(e.calendar) }, data: { force: e.value } }).catch(() => {});
    }
    // Voyant de message (MWI) sur l'app mobile : push « mwi »
    if (e.Event === 'MessageWaiting' && e.Mailbox) {
      const box = e.Mailbox.split('@')[0];
      const ext = await prisma.extension.findUnique({ where: { number: box } });
      if (ext) await pushToExtension(ext.id, { type: 'mwi', new: Number(e.New ?? (await counts(box)).new) });
    }
  });
}
