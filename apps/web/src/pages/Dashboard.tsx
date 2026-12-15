import { useState } from 'react';
import { Link } from 'react-router';
import { Bar, BarChart, LabelList, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useAction, useApi } from '../lib/hooks';
import { useLive, useTick, type LiveCall } from '../lib/live';
import { fmtDuration, fmtPhone } from '../lib/format';
import { Alert, Badge, Button, Card, Dot, Input, Modal, PageHeader, Segmented, Stat, Table, Td, statusLabel, statusTone } from '../components/ui';

interface Summary {
  asterisk: { mode: string; connected: boolean }; calls: { active: number }; extensions: { registered: number; total: number; mobiles: number };
  trunks: { online: number; total: number; dids: number; states: { id: number; name: string; endpoint: string; status: string }[] }; queues: { waiting: number; longestWaitSec: number };
  pendingChanges: number; lastAppliedAt: string | null; resources: { cpuPercent: number; memory: { usedBytes: number; totalBytes: number }; diskPercent: number; tlsExpiresInDays: number | null };
  alerts: { level: string; message: string; link?: string }[];
}
interface Stats { buckets: { at: string; total: number; missed: number }[]; today: { total: number; missed: number; inbound: number; outbound: number } }
interface QueueLive { id: number; name: string; waiting: unknown[]; members: { status: string; loggedIn: boolean }[]; stats: { serviceLevel: number }; serviceLevelTarget: number }

function viaLabel(via: string, trunks: Summary['trunks']['states'] | undefined) {
  if (!via.startsWith('trunk:')) return via;
  return trunks?.find((t) => t.endpoint === via.slice(6))?.name ?? via.slice(6);
}

export default function Dashboard() {
  useTick();
  const { can, me } = useAuth();
  const { state, connected } = useLive();
  const [period, setPeriod] = useState<'24h' | '7d'>('24h');
  const [transfer, setTransfer] = useState<LiveCall | null>(null);
  const [target, setTarget] = useState('');
  const summary = useApi<Summary>(['summary'], '/live/summary', { refetchInterval: 15_000 });
  const stats = useApi<Stats>(['cdr-stats', period], `/cdr/stats?period=${period}`, { refetchInterval: 60_000 });
  const queues = useApi<QueueLive[]>(['queues-live'], can('queues') ? '/queues/live' : null, { refetchInterval: 10_000 });
  const hangup = useAction((id: string) => api.post(`/live/calls/${encodeURIComponent(id)}/hangup`), { success: 'Appel raccroché' });
  const spy = useAction((v: { id: string; mode: string }) => api.post(`/live/calls/${encodeURIComponent(v.id)}/spy`, { mode: v.mode }), { success: 'Votre poste va sonner pour l’écoute' });
  const xfer = useAction((v: { id: string; to: string }) => api.post(`/live/calls/${encodeURIComponent(v.id)}/transfer`, { to: v.to }), { success: 'Appel transféré', onSuccess: () => setTransfer(null) });
  const s = summary.data;
  const calls = [...state.calls].sort((a, b) => a.startedAt - b.startedAt);
  const data = (stats.data?.buckets ?? []).map((b) => ({ label: period === '24h' ? `${new Date(b.at).getHours()}h` : new Date(b.at).toLocaleDateString('fr-FR', { weekday: 'short' }), total: b.total }));
  if (period === '24h') {
    const byHour = new Map(data.map((d) => [d.label, d.total]));
    data.splice(0, data.length, ...Array.from({ length: 24 }, (_, h) => ({ label: `${h}h`, total: byHour.get(`${h}h`) ?? 0 })));
  }
  const today = stats.data?.today;
  return (
    <>
      <PageHeader title="Tableau de bord" subtitle={<>{s ? `${s.asterisk.mode === 'mock' ? 'Mode démonstration' : s.asterisk.connected ? 'Asterisk connecté' : 'Asterisk déconnecté'} · ${s.lastAppliedAt ? `dernière application de la configuration ${new Date(s.lastAppliedAt).toLocaleString('fr-FR')}` : 'configuration jamais appliquée'}` : '…'}</>} />
      {s?.alerts.map((a, i) => <Alert key={i} tone={a.level === 'error' ? 'red' : 'amber'} action={a.link && <Link to={a.link} className="font-medium underline">Voir</Link>}>{a.message}</Alert>)}
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Stat label="Appels en cours" value={state.calls.length} sub={`${s?.calls.active ?? 0} suivis par la console`} />
        <Stat label="Postes enregistrés" value={<>{s?.extensions.registered ?? '–'}<span className="text-xl font-medium text-slate-400"> / {s?.extensions.total ?? '–'}</span></>} sub={`dont ${s?.extensions.mobiles ?? 0} mobiles Android`} />
        <Stat label="Trunks en ligne" tone={s && s.trunks.online < s.trunks.total ? 'amber' : undefined} value={<>{s?.trunks.online ?? '–'}<span className="text-xl font-medium text-slate-400"> / {s?.trunks.total ?? '–'}</span></>} sub={`${s?.trunks.dids ?? 0} SDA actives`} />
        <Stat label="En attente dans les files" value={s?.queues.waiting ?? '–'} sub={s?.queues.waiting ? `attente la plus longue ${fmtDuration(s.queues.longestWaitSec)}` : 'aucun appelant en attente'} />
        <Stat label="Appels aujourd'hui" value={(today?.total ?? 0).toLocaleString('fr-FR')} sub={`dont ${today?.missed ?? 0} manqués (${today?.total ? ((today.missed / today.total) * 100).toFixed(1).replace('.', ',') : '0'} %)`} />
      </div>
      <div className="mb-6 grid gap-6 xl:grid-cols-[1fr_320px]">
        <Card title="Appels actifs" actions={<span className="flex items-center gap-2 text-sm text-emerald-700"><Dot tone={connected ? 'green' : 'gray'} />{connected ? 'Temps réel' : 'Hors ligne'}</span>} padded={false}>
          <Table head={['Appelant', 'Appelé', 'Via', 'Durée', 'État', can('live', 'update') ? 'Actions' : '']} empty="Aucun appel en cours">
            {calls.map((c) => (
              <tr key={c.id}>
                <Td><div className="font-medium">{c.from.name || fmtPhone(c.from.num)}</div><div className="font-mono text-[13px] text-slate-500">{fmtPhone(c.from.num)}</div></Td>
                <Td><div className="font-medium">{c.to.name || fmtPhone(c.to.num)}</div><div className="font-mono text-[13px] text-slate-500">{c.queue ? `File ${c.to.num}` : fmtPhone(c.to.num)}</div></Td>
                <Td>{viaLabel(c.via, s?.trunks.states)}</Td>
                <Td mono>{fmtDuration((Date.now() - (c.answeredAt ?? c.startedAt)) / 1000)}</Td>
                <Td><Badge tone={statusTone(c.state)}>{statusLabel(c.state)}</Badge></Td>
                <Td>{can('live', 'update') && <div className="flex flex-wrap gap-1.5">
                  {me?.permissions.live_spy && <Button size="sm" onClick={() => spy.mutate({ id: c.id, mode: 'listen' })}>Écouter</Button>}
                  <Button size="sm" onClick={() => { setTransfer(c); setTarget(''); }}>Transférer</Button>
                  <Button size="sm" variant="danger" onClick={() => hangup.mutate(c.id)}>Raccrocher</Button>
                </div>}</Td>
              </tr>
            ))}
          </Table>
        </Card>
        <div className="space-y-6">
          {can('queues') && <Card title="Files d'attente" actions={<Link to="/queues" className="text-sm text-brand-700 underline">Superviser</Link>}>
            <div className="space-y-4">
              {queues.data?.map((q) => {
                const sl = q.stats.serviceLevel;
                return (
                  <div key={q.id}>
                    <div className="flex justify-between text-[15px]"><span className="font-semibold">{q.name}</span><span>{q.waiting.length} en attente</span></div>
                    <div className="my-1 h-2 rounded-full bg-slate-100 dark:bg-slate-800"><div className={`h-2 rounded-full ${sl >= q.serviceLevelTarget ? 'bg-brand-600' : 'bg-amber-600'}`} style={{ width: `${sl}%` }} /></div>
                    <div className="text-[13px] text-slate-500">Niveau de service {sl} % · {q.members.filter((m) => m.loggedIn).length} agents sur {q.members.length} connectés</div>
                  </div>
                );
              })}
              {!queues.data?.length && <p className="text-slate-500">Aucune file.</p>}
            </div>
          </Card>}
          <Card title="Ressources du serveur">
            {s && <dl className="grid grid-cols-2 gap-4 text-[14px]">
              <div><dt className="text-slate-500">Processeur</dt><dd className="text-lg font-semibold">{s.resources.cpuPercent} %</dd></div>
              <div><dt className="text-slate-500">Mémoire</dt><dd className="text-lg font-semibold">{(s.resources.memory.usedBytes / 1e9).toFixed(1).replace('.', ',')} / {Math.round(s.resources.memory.totalBytes / 1e9)} Go</dd></div>
              <div><dt className="text-slate-500">Disque (enregistrements)</dt><dd className={`text-lg font-semibold ${s.resources.diskPercent >= 90 ? 'text-red-600' : ''}`}>{s.resources.diskPercent} %</dd></div>
              <div><dt className="text-slate-500">Certificat TLS</dt><dd className="text-lg font-semibold">{s.resources.tlsExpiresInDays === null ? 'non trouvé' : `expire dans ${s.resources.tlsExpiresInDays} j`}</dd></div>
            </dl>}
          </Card>
        </div>
      </div>
      <Card title={period === '24h' ? "Volume d'appels · dernières 24 heures" : "Volume d'appels · 7 derniers jours"} actions={<Segmented options={[{ key: '24h', label: '24 heures' }, { key: '7d', label: '7 jours' }]} value={period} onChange={setPeriod} />}>
        <div className="h-64">
          <ResponsiveContainer>
            <BarChart data={data} margin={{ top: 20, right: 0, left: 0, bottom: 0 }}>
              <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={12} />
              <Tooltip formatter={(v) => [`${v} appels`, 'Volume']} cursor={{ fill: 'rgba(37,99,235,.06)' }} />
              <Bar dataKey="total" fill="#2563eb" radius={[4, 4, 0, 0]}><LabelList dataKey="total" position="top" fontSize={11} fill="#64748b" /></Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
      <Modal open={!!transfer} onClose={() => setTransfer(null)} title="Transférer l'appel" footer={<><Button onClick={() => setTransfer(null)}>Annuler</Button><Button variant="primary" loading={xfer.isPending} disabled={!target} onClick={() => transfer && xfer.mutate({ id: transfer.id, to: target })}>Transférer</Button></>}>
        <p className="mb-3 text-[15px]">Transfert aveugle de <b>{transfer?.from.name || transfer?.from.num}</b> vers :</p>
        <Input autoFocus placeholder="Extension, file, groupe ou numéro externe" value={target} onChange={(e) => setTarget(e.target.value.replace(/\s/g, ''))} aria-label="Destination du transfert" />
      </Modal>
    </>
  );
}
