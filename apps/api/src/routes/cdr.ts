import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import ExcelJS from 'exceljs';
import type { Prisma } from '@prisma/client';
import { prisma } from '../db.js';
import { env } from '../env.js';
import { HttpError, notFound } from '../errors.js';
import { departmentScope, requirePerm } from '../auth/session.js';
import { toCsv } from '../csv.js';

export const statusOf = (disposition: string) => ({ ANSWERED: 'answered', 'NO ANSWER': 'missed', BUSY: 'busy', FAILED: 'failed', CONGESTION: 'failed' } as Record<string, string>)[disposition] ?? 'failed';
const dispositionOf: Record<string, string[]> = { answered: ['ANSWERED'], missed: ['NO ANSWER'], busy: ['BUSY'], failed: ['FAILED', 'CONGESTION'] };
const epOf = (ch: string) => /^PJSIP\/(.+)-[0-9a-f]+$/.exec(ch)?.[1] ?? '';

const filterSchema = z.object({
  from: z.string().datetime({ offset: true }).optional().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
  to: z.string().datetime({ offset: true }).optional().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
  number: z.string().max(40).optional(), extension: z.string().max(10).optional(), trunk: z.string().max(80).optional(),
  status: z.enum(['answered', 'missed', 'busy', 'failed']).optional(), minDuration: z.coerce.number().int().optional(), maxDuration: z.coerce.number().int().optional(),
  page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(500).default(50),
});

async function where(req: Parameters<typeof departmentScope>[0], f: z.infer<typeof filterSchema>): Promise<Prisma.CdrWhereInput> {
  const and: Prisma.CdrWhereInput[] = [];
  if (f.from) and.push({ calldate: { gte: new Date(f.from) } });
  if (f.to) and.push({ calldate: { lte: f.to.length === 10 ? new Date(`${f.to}T23:59:59.999Z`) : new Date(f.to) } });
  if (f.number) { const n = f.number.replace(/\s/g, ''); and.push({ OR: [{ src: { contains: n } }, { dst: { contains: n } }, { clid: { contains: f.number, mode: 'insensitive' } }] }); }
  if (f.extension) and.push({ OR: [{ src: f.extension }, { dst: f.extension }, { channel: { startsWith: `PJSIP/${f.extension}-` } }, { dstchannel: { startsWith: `PJSIP/${f.extension}-` } }] });
  if (f.trunk) and.push({ OR: [{ channel: { startsWith: `PJSIP/${f.trunk}-` } }, { dstchannel: { startsWith: `PJSIP/${f.trunk}-` } }] });
  if (f.status) and.push({ disposition: { in: dispositionOf[f.status] } });
  if (f.minDuration !== undefined) and.push({ billsec: { gte: f.minDuration } });
  if (f.maxDuration !== undefined) and.push({ billsec: { lte: f.maxDuration } });
  const scope = departmentScope(req);
  if (scope) {
    const nums = (await prisma.extension.findMany({ where: { departmentId: { in: scope } }, select: { number: true } })).map((e) => e.number);
    and.push({ OR: [{ src: { in: nums } }, { dst: { in: nums } }] });
  }
  return { AND: and };
}

const present = (c: Prisma.CdrGetPayload<object>, trunks: Set<string>) => {
  const a = epOf(c.channel), b = epOf(c.dstchannel);
  const trunk = [a, b].find((x) => trunks.has(x)) ?? null;
  return {
    id: c.id.toString(), date: c.calldate, clid: c.clid, src: c.src, dst: c.dst, duration: c.duration, billsec: c.billsec,
    status: statusOf(c.disposition), disposition: c.disposition, trunk, direction: trunks.has(a) ? 'in' : trunks.has(b) ? 'out' : 'internal',
    uniqueid: c.uniqueid, linkedid: c.linkedid, userfield: c.userfield, hasRecording: fs.existsSync(path.join(env.SPOOL_DIR, 'monitor', `${c.uniqueid}.wav`)),
  };
};

export function cdrRouter() {
  const r = Router();
  const trunkSet = async () => new Set((await prisma.trunk.findMany({ select: { endpoint: true } })).map((t) => t.endpoint));

  r.get('/', requirePerm('cdr', 'read'), async (req, res) => {
    const f = filterSchema.parse(req.query);
    const w = await where(req, f);
    const [total, rows, trunks] = await Promise.all([prisma.cdr.count({ where: w }), prisma.cdr.findMany({ where: w, orderBy: { calldate: 'desc' }, skip: (f.page - 1) * f.pageSize, take: f.pageSize }), trunkSet()]);
    res.json({ total, page: f.page, pageSize: f.pageSize, rows: rows.map((c) => present(c, trunks)) });
  });

  r.get('/stats', requirePerm('dashboard', 'read'), async (req, res) => {
    const { period } = z.object({ period: z.enum(['24h', '7d']).default('24h') }).parse(req.query);
    const since = new Date(Date.now() - (period === '24h' ? 24 : 24 * 7) * 3600_000);
    const unit = period === '24h' ? 'hour' : 'day';
    const rows = await prisma.$queryRawUnsafe<{ bucket: Date; total: bigint; missed: bigint }[]>(
      `SELECT date_trunc('${unit}', calldate) AS bucket, COUNT(DISTINCT linkedid) AS total, COUNT(DISTINCT linkedid) FILTER (WHERE disposition <> 'ANSWERED') AS missed FROM cdr WHERE calldate >= $1 GROUP BY 1 ORDER BY 1`, since);
    const startOfDay = new Date(); startOfDay.setHours(0, 0, 0, 0);
    const trunks = [...(await trunkSet())];
    const today = await prisma.$queryRawUnsafe<{ total: bigint; missed: bigint; inbound: bigint; outbound: bigint }[]>(
      `SELECT COUNT(DISTINCT linkedid) AS total, COUNT(DISTINCT linkedid) FILTER (WHERE disposition <> 'ANSWERED') AS missed,
        COUNT(DISTINCT linkedid) FILTER (WHERE split_part(split_part(channel, '/', 2), '-', 1) = ANY($2) OR channel LIKE ANY($3)) AS inbound,
        COUNT(DISTINCT linkedid) FILTER (WHERE dstchannel LIKE ANY($3)) AS outbound
       FROM cdr WHERE calldate >= $1`, startOfDay, trunks, trunks.map((t) => `PJSIP/${t}-%`));
    const t = today[0];
    res.json({ period, buckets: rows.map((x) => ({ at: x.bucket, total: Number(x.total), missed: Number(x.missed) })), today: { total: Number(t?.total ?? 0), missed: Number(t?.missed ?? 0), inbound: Number(t?.inbound ?? 0), outbound: Number(t?.outbound ?? 0) } });
  });

  r.get('/export', requirePerm('cdr', 'read'), async (req, res) => {
    const f = filterSchema.extend({ format: z.enum(['csv', 'xlsx']).default('csv') }).parse(req.query);
    const [rows, trunks] = await Promise.all([prisma.cdr.findMany({ where: await where(req, f), orderBy: { calldate: 'desc' }, take: 100_000 }), trunkSet()]);
    const data = rows.map((c) => present(c, trunks)).map((c) => ({ date: c.date.toISOString(), appelant: c.clid, source: c.src, destination: c.dst, duree: c.duration, duree_facturee: c.billsec, statut: c.status, trunk: c.trunk ?? '', sens: c.direction }));
    if (f.format === 'csv') return res.type('text/csv').attachment('historique-appels.csv').send(toCsv(data));
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Appels');
    ws.columns = Object.keys(data[0] ?? { date: 1 }).map((k) => ({ header: k, key: k, width: 20 }));
    ws.addRows(data);
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').attachment('historique-appels.xlsx');
    await wb.xlsx.write(res);
    res.end();
  });

  /** EF-121 : chronologie complète (CDR du même appel + événements CEL). */
  r.get('/:id', requirePerm('cdr', 'read'), async (req, res) => {
    const c = await prisma.cdr.findUnique({ where: { id: BigInt(z.coerce.number().int().parse(req.params.id)) } });
    if (!c) throw notFound('Appel');
    const [legs, cel, trunks] = await Promise.all([
      prisma.cdr.findMany({ where: { linkedid: c.linkedid }, orderBy: { calldate: 'asc' } }),
      prisma.cel.findMany({ where: { linkedid: c.linkedid }, orderBy: { eventtime: 'asc' }, take: 500 }),
      trunkSet(),
    ]);
    const timeline = cel.length ? cel.map((e) => ({ at: e.eventtime, type: e.eventtype, channel: e.channame, app: e.appname, data: e.appdata, exten: e.exten, context: e.context, peer: e.peer }))
      : legs.flatMap((l) => [{ at: l.calldate, type: 'CHAN_START', channel: l.channel, app: l.lastapp, data: l.lastdata, exten: l.dst, context: l.dcontext, peer: l.dstchannel }]);
    res.json({ ...present(c, trunks), legs: legs.map((l) => present(l, trunks)), timeline, path: c.userfield.split(';').filter(Boolean) });
  });

  r.get('/:id/recording', requirePerm('recordings', 'read'), async (req, res) => {
    const c = await prisma.cdr.findUnique({ where: { id: BigInt(z.coerce.number().int().parse(req.params.id)) } });
    if (!c) throw notFound('Appel');
    const file = path.join(env.SPOOL_DIR, 'monitor', `${c.uniqueid.replace(/[^0-9.]/g, '')}.wav`);
    if (!fs.existsSync(file)) throw new HttpError(404, 'no_recording', 'Aucun enregistrement pour cet appel');
    res.type('audio/wav');
    fs.createReadStream(file).pipe(res);
  });
  return r;
}

/** Historique d'un poste pour l'app mobile (contrat §7 /me/cdr). */
export async function cdrForExtension(number: string, since: Date | undefined, limit: number) {
  const rows = await prisma.cdr.findMany({
    where: { AND: [since ? { calldate: { gte: since } } : {}, { OR: [{ src: number }, { dst: number }, { channel: { startsWith: `PJSIP/${number}` } }, { dstchannel: { startsWith: `PJSIP/${number}` } }] }] },
    orderBy: { calldate: 'desc' }, take: limit * 3,
  });
  const byCall = new Map<string, typeof rows>();
  for (const r of rows) byCall.set(r.linkedid || r.uniqueid, [...(byCall.get(r.linkedid || r.uniqueid) ?? []), r]);
  const names = new Map((await prisma.extension.findMany({ select: { number: true, name: true } })).map((e) => [e.number, e.name]));
  return [...byCall.values()].slice(0, limit).map((legs) => {
    const first = legs[legs.length - 1];
    const out = first.src === number || epOf(first.channel).startsWith(number);
    const mine = legs.filter((l) => epOf(l.dstchannel).replace(/-mob-\d+$/, '') === number || epOf(l.channel).replace(/-mob-\d+$/, '') === number);
    const answeredByMe = mine.some((l) => l.disposition === 'ANSWERED');
    const answeredOther = legs.find((l) => l.disposition === 'ANSWERED' && !mine.includes(l));
    const status = out ? (legs.some((l) => l.disposition === 'ANSWERED') ? 'answered' : 'missed') : answeredByMe ? (first.lastapp === 'Transfer' ? 'transferred' : 'answered') : answeredOther ? 'answered_elsewhere' : 'missed';
    const peer = out ? first.dst : first.src;
    const cid = /^"?([^"<]*)"?\s*</.exec(first.clid)?.[1]?.trim();
    return {
      id: first.id.toString(), direction: out ? 'out' : 'in', status, peer, peerName: names.get(peer) ?? (out ? '' : cid ?? ''), startedAt: first.calldate.toISOString(),
      durationSec: Math.max(...legs.map((l) => l.billsec)), answeredBy: answeredOther ? epOf(answeredOther.dstchannel) || undefined : undefined,
    };
  });
}
