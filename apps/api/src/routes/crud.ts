import { Router, type Request } from 'express';
import { z, type ZodTypeAny } from 'zod';
import type { Module } from '@astrapbx/shared';
import { prisma } from '../db.js';
import { notFound } from '../errors.js';
import { requirePerm } from '../auth/session.js';
import { audit } from '../audit.js';
import { toCsv } from '../csv.js';

type Delegate = {
  findMany: (a?: unknown) => Promise<Record<string, unknown>[]>;
  findUnique: (a: unknown) => Promise<Record<string, unknown> | null>;
  create: (a: unknown) => Promise<Record<string, unknown>>;
  update: (a: unknown) => Promise<Record<string, unknown>>;
  delete: (a: unknown) => Promise<unknown>;
};

export interface CrudOptions<S extends ZodTypeAny> {
  model: keyof typeof prisma & string;
  module: Module;
  object: string;
  schema: S;
  include?: Record<string, unknown>;
  orderBy?: Record<string, unknown>;
  /** Transforme l'entrée validée en données Prisma (création ou modification). */
  toDb?: (input: z.infer<S>, req: Request, existing?: Record<string, unknown>) => Promise<Record<string, unknown>> | Record<string, unknown>;
  present?: (row: Record<string, unknown>) => unknown;
  afterWrite?: (row: Record<string, unknown>, req: Request) => Promise<void>;
  csvColumns?: string[];
}

/** Routes CRUD standard d'un module (liste, export CSV, fiche, création, modification, suppression, audit). */
export function crudRouter<S extends ZodTypeAny>(o: CrudOptions<S>) {
  const r = Router();
  const db = () => (prisma as unknown as Record<string, Delegate>)[o.model];
  const present = o.present ?? ((x) => x);
  const id = (v: unknown) => z.coerce.number().int().positive().parse(v);
  const toDb = o.toDb ?? ((x) => x as Record<string, unknown>);

  r.get('/', requirePerm(o.module, 'read'), async (_req, res) => {
    res.json((await db().findMany({ include: o.include, orderBy: o.orderBy ?? { id: 'asc' } })).map(present));
  });
  r.get('/export.csv', requirePerm(o.module, 'read'), async (_req, res) => {
    const rows = (await db().findMany({ orderBy: o.orderBy ?? { id: 'asc' } })) as Record<string, unknown>[];
    res.type('text/csv').attachment(`${o.object}.csv`).send(toCsv(rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !/enc$|hash/i.test(k)))), o.csvColumns));
  });
  r.get('/:id', requirePerm(o.module, 'read'), async (req, res) => {
    const row = await db().findUnique({ where: { id: id(req.params.id) }, include: o.include });
    if (!row) throw notFound();
    res.json(present(row));
  });
  r.post('/', requirePerm(o.module, 'create'), async (req, res) => {
    const input = o.schema.parse(req.body);
    const row = await db().create({ data: await toDb(input, req), include: o.include });
    await o.afterWrite?.(row, req);
    await audit(req, 'create', o.object, row.id as number, undefined, input);
    res.status(201).json(present(row));
  });
  r.patch('/:id', requirePerm(o.module, 'update'), async (req, res) => {
    const before = await db().findUnique({ where: { id: id(req.params.id) }, include: o.include });
    if (!before) throw notFound();
    const partial = (o.schema as unknown as z.AnyZodObject).partial ? (o.schema as unknown as z.AnyZodObject).partial() : o.schema;
    const input = partial.parse(req.body);
    const row = await db().update({ where: { id: before.id }, data: await toDb(input, req, before), include: o.include });
    await o.afterWrite?.(row, req);
    await audit(req, 'update', o.object, row.id as number, before, input);
    res.json(present(row));
  });
  r.delete('/:id', requirePerm(o.module, 'delete'), async (req, res) => {
    const before = await db().findUnique({ where: { id: id(req.params.id) } });
    if (!before) throw notFound();
    await db().delete({ where: { id: before.id } });
    await audit(req, 'delete', o.object, before.id as number, before);
    res.status(204).end();
  });
  return r;
}
