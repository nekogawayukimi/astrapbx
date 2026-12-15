import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { HttpError } from '../errors.js';
import { requirePerm } from '../auth/session.js';
import { audit } from '../audit.js';
import { resources } from '../services/system.js';
import { lastApplied, pendingChanges } from '../services/config.js';
import type { AppContext } from '../context.js';

/** Supervision temps réel (EF-01 à EF-04) et actions sur les appels actifs. */
export function liveRouter(ctx: AppContext) {
  const r = Router();
  const live = ctx.pbx.live;

  r.get('/calls', requirePerm('live', 'read'), (_req, res) => res.json([...live.calls.values()]));
  r.get('/state', requirePerm('live', 'read'), (_req, res) => res.json(live.snapshot()));

  const findCall = (cid: string) => { const c = live.calls.get(cid); if (!c) throw new HttpError(404, 'not_found', 'Appel terminé ou introuvable'); return c; };

  r.post('/calls/:id/hangup', requirePerm('live', 'update'), async (req, res) => {
    const c = findCall(req.params.id);
    await ctx.pbx.hangup(c.channel);
    await audit(req, 'hangup', 'live', c.id, undefined, { from: c.from.num, to: c.to.num });
    res.status(204).end();
  });
  r.post('/calls/:id/transfer', requirePerm('live', 'update'), async (req, res) => {
    const { to } = z.object({ to: z.string().regex(/^\+?[0-9*#]{2,20}$/) }).parse(req.body);
    const c = findCall(req.params.id);
    // On transfère le correspondant (l'appelant) vers la nouvelle destination
    await ctx.pbx.redirect(c.channel, to, to.length > 6 ? 'astrapbx-out-forward' : 'astrapbx-local');
    await audit(req, 'transfer', 'live', c.id, undefined, { to });
    res.status(204).end();
  });
  r.post('/calls/:id/spy', requirePerm('live', 'update'), async (req, res) => {
    if (!req.user!.permissions.live_spy) throw new HttpError(403, 'forbidden', "L'écoute n'est pas autorisée pour votre rôle");
    const { mode, from } = z.object({ mode: z.enum(['listen', 'whisper', 'barge']).default('listen'), from: z.string().regex(/^\d{2,6}$/).optional() }).parse(req.body);
    const c = findCall(req.params.id);
    const sup = from ?? (req.user!.extensionId ? (await prisma.extension.findUnique({ where: { id: req.user!.extensionId } }))?.number : undefined);
    if (!sup) throw new HttpError(422, 'no_extension', 'Indiquez le poste qui doit sonner pour écouter');
    await ctx.pbx.spy(sup, c.channel, mode);
    await audit(req, `spy_${mode}`, 'live', c.id, undefined, { supervisor: sup });
    res.status(204).end();
  });

  /** Indicateurs du tableau de bord et bandeau d'alertes. */
  r.get('/summary', requirePerm('dashboard', 'read'), async (_req, res) => {
    const [exts, devices, trunks, dids, pending, last, rs] = await Promise.all([
      prisma.extension.findMany({ select: { number: true } }), prisma.device.findMany({ where: { revokedAt: null }, select: { endpointId: true, type: true } }),
      prisma.trunk.findMany({ where: { enabled: true } }), prisma.did.count(), pendingChanges(), lastApplied(), resources(),
    ]);
    const reg = (ep: string) => (live.endpoints.get(ep)?.contacts.length ?? 0) > 0 || ['registered', 'inuse', 'ringing'].includes(live.endpoints.get(ep)?.status ?? '');
    const registered = exts.filter((e) => reg(e.number) || devices.some((d) => d.endpointId.startsWith(`${e.number}-`) && reg(d.endpointId))).length;
    const mobiles = devices.filter((d) => d.type === 'mobile' && reg(d.endpointId)).length;
    const trunkStates = trunks.map((t) => { const st = live.trunks.get(t.endpoint); return { id: t.id, name: t.name, endpoint: t.endpoint, status: st?.status ?? 'unknown', lastCode: st?.lastCode, since: st?.since ?? Date.now() }; });
    const online = trunkStates.filter((t) => ['registered', 'online'].includes(t.status)).length;
    const waiting = [...live.queues.values()].reduce((n, q) => n + q.waiting.length, 0);
    const longest = Math.max(0, ...[...live.queues.values()].flatMap((q) => q.waiting.map((w) => Date.now() - w.since)));
    const alerts: { level: 'warning' | 'error'; code: string; message: string; link?: string }[] = [];
    for (const t of trunkStates.filter((x) => ['rejected', 'unreachable'].includes(x.status))) {
      const min = Math.round((Date.now() - t.since) / 60000);
      alerts.push({ level: 'error', code: 'trunk_offline', message: `Trunk « ${t.name} » hors ligne depuis ${min} min${t.lastCode ? ` · dernière réponse SIP ${t.lastCode}` : ''}`, link: '/trunks' });
    }
    if (rs.diskPercent >= 90) alerts.push({ level: 'error', code: 'disk', message: `Disque plein à ${rs.diskPercent} %`, link: '/system' });
    if (pending.changes.length) alerts.push({ level: 'warning', code: 'pending', message: `${pending.changes.length} changement(s) de configuration non appliqué(s)`, link: '/system?tab=apply' });
    if (rs.tlsExpiresInDays !== null && rs.tlsExpiresInDays < 15) alerts.push({ level: 'warning', code: 'tls', message: `Le certificat TLS expire dans ${rs.tlsExpiresInDays} jours`, link: '/system' });
    if (ctx.pbx.mode === 'ami' && !ctx.pbx.isConnected()) alerts.push({ level: 'error', code: 'asterisk', message: "Asterisk ne répond pas sur l'AMI : supervision indisponible (les appels continuent)" });
    res.json({
      asterisk: { mode: ctx.pbx.mode, connected: ctx.pbx.isConnected() },
      calls: { active: live.calls.size, channels: live.channels.size },
      extensions: { registered, total: exts.length, mobiles },
      trunks: { online, total: trunks.length, dids, states: trunkStates },
      queues: { waiting, longestWaitSec: Math.round(longest / 1000) },
      pendingChanges: pending.changes.length, lastAppliedAt: last?.appliedAt ?? null, resources: rs, alerts,
    });
  });
  return r;
}
