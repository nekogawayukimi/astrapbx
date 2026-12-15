import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { Prisma } from '@prisma/client';
import { logger } from './logger.js';

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}
export const notFound = (what = 'Ressource') => new HttpError(404, 'not_found', `${what} introuvable`);

/** Format d'erreur commun : { error: { code, message } } (contrat mobile). */
export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  if (err instanceof ZodError) return res.status(400).json({ error: { code: 'validation', message: 'Données invalides', details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) } });
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') return res.status(409).json({ error: { code: 'conflict', message: `Valeur déjà utilisée : ${(err.meta?.target as string[] | undefined)?.join(', ') ?? ''}` } });
    if (err.code === 'P2025') return res.status(404).json({ error: { code: 'not_found', message: 'Ressource introuvable' } });
    if (err.code === 'P2003') return res.status(409).json({ error: { code: 'in_use', message: 'Objet encore référencé ailleurs' } });
  }
  if ((err as { type?: string })?.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'bad_json', message: 'JSON invalide' } });
  logger.error({ err }, 'Erreur non gérée');
  res.status(500).json({ error: { code: 'internal', message: 'Erreur interne' } });
}
