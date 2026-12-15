import { z } from 'zod';

/** Destination typée partagée entre l'interface, l'API et le générateur (CDC §7.1). */
export const destinationTypes = [
  'extension', 'ring_group', 'queue', 'ivr', 'voicemail', 'announcement',
  'external', 'conference', 'hangup', 'ivr_back',
] as const;
export type DestinationType = (typeof destinationTypes)[number];

export const destinationSchema = z.object({
  type: z.enum(destinationTypes),
  /** Identifiant de l'objet cible (extension, file, SVI, son…) */
  id: z.number().int().positive().optional(),
  /** Numéro externe pour type=external */
  number: z.string().regex(/^\+?[0-9*#]{2,20}$/).optional(),
}).superRefine((d, ctx) => {
  const needsId = ['extension', 'ring_group', 'queue', 'ivr', 'voicemail', 'announcement', 'conference'];
  if (needsId.includes(d.type) && d.id === undefined) ctx.addIssue({ code: 'custom', message: 'Destination incomplète : cible manquante', path: ['id'] });
  if (d.type === 'external' && !d.number) ctx.addIssue({ code: 'custom', message: 'Numéro externe manquant', path: ['number'] });
});
export type Destination = z.infer<typeof destinationSchema>;

export const destinationLabels: Record<DestinationType, string> = {
  extension: 'Extension', ring_group: "Groupe d'appel", queue: "File d'attente", ivr: 'SVI',
  voicemail: 'Messagerie', announcement: 'Annonce', external: 'Numéro externe',
  conference: 'Salle de conférence', hangup: 'Raccrocher', ivr_back: 'Retour au menu précédent',
};
