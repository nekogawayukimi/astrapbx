import { useState } from 'react';
import type { Destination } from '@astrapbx/shared';
import { api } from '../lib/api';
import { useApi, useAction, useExtensions } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { fmtDuration, fmtPhone } from '../lib/format';
import { useTick } from '../lib/live';
import { CrudSection, type FieldSpec } from '../components/Form';
import { useDestinationLabel } from '../components/DestinationPicker';
import { Badge, Button, Card, Check, Empty, Input, PageHeader, Select, Spinner, Stat, Tabs, statusLabel, statusTone, cx } from '../components/ui';

type LiveQueue = { id: number; name: string; number: string; serviceLevelSec: number; serviceLevelTarget: number; waiting: { caller: string; name: string; waitSec: number }[]; members: { extensionId: number; number: string; name: string; penalty: number; dynamic: boolean; status: string; paused: boolean; pausedReason?: string; callsTaken: number; loggedIn: boolean }[]; stats: { answered: number; abandoned: number; answerRate: number; avgWaitSec: number; serviceLevel: number } };
type Queue = { id: number; name: string; number: string; strategy: string; maxWaitSec: number; members: { extensionId: number; penalty: number; dynamic: boolean; extension: { number: string; name: string } }[]; overflow: Destination | null } & Record<string, unknown>;
type RingGroup = { id: number; name: string; number: string; mode: string; members: { extensionId: number | null; external: string | null; extension: { number: string; name: string } | null }[]; noAnswer: Destination | null } & Record<string, unknown>;
type Tab = 'wall' | 'queues' | 'groups';

const strategies = [{ value: 'rrmemory', label: 'Tour de rôle (mémorisé)' }, { value: 'ringall', label: 'Tous en même temps' }, { value: 'linear', label: "Dans l'ordre" }, { value: 'leastrecent', label: 'Le moins récemment appelé' }, { value: 'fewestcalls', label: "Le moins d'appels pris" }, { value: 'random', label: 'Au hasard' }];

function QueueMembersEditor({ value, onChange }: { value: { extensionId: number; penalty: number; dynamic: boolean }[]; onChange: (v: unknown) => void }) {
  const ext = useExtensions();
  const list = value ?? [];
  const [add, setAdd] = useState('');
  return (
    <div className="space-y-2">
      {list.map((m, i) => { const e = ext.data?.find((x) => x.id === m.extensionId); return (
        <div key={m.extensionId} className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700">
          <span className="w-56"><span className="font-mono">{e?.number}</span> {e?.name}</span>
          <label className="flex items-center gap-1 text-[14px]">pénalité <Input type="number" min={0} max={10} className="w-16" value={m.penalty} onChange={(ev) => onChange(list.map((x, j) => (j === i ? { ...x, penalty: Number(ev.target.value) } : x)))} /></label>
          <Check label="Agent dynamique (se connecte par *45)" checked={m.dynamic} onChange={(d) => onChange(list.map((x, j) => (j === i ? { ...x, dynamic: d } : x)))} />
          <Button size="sm" variant="ghost" onClick={() => onChange(list.filter((_, j) => j !== i))}>Retirer</Button>
        </div>); })}
      <div className="flex gap-2"><Select aria-label="Ajouter un agent" value={add} onChange={(e) => setAdd(e.target.value)} className="w-72"><option value="">Ajouter un agent…</option>{ext.data?.filter((e) => !list.some((m) => m.extensionId === e.id)).map((e) => <option key={e.id} value={e.id}>{e.number} · {e.name}</option>)}</Select><Button size="sm" disabled={!add} onClick={() => { onChange([...list, { extensionId: Number(add), penalty: 0, dynamic: false }]); setAdd(''); }}>Ajouter</Button></div>
    </div>
  );
}

function RingMembersEditor({ value, onChange }: { value: { extensionId?: number; external?: string }[]; onChange: (v: unknown) => void }) {
  const ext = useExtensions();
  const list = value ?? [];
  const [add, setAdd] = useState('');
  const [externalNum, setExternal] = useState('');
  const move = (i: number, d: number) => { const l = [...list]; const [x] = l.splice(i, 1); l.splice(i + d, 0, x!); onChange(l); };
  return (
    <div className="space-y-2">
      {list.map((m, i) => { const e = ext.data?.find((x) => x.id === m.extensionId); return (
        <div key={i} className="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700">
          <span className="w-6 text-slate-500">{i + 1}.</span>
          <span className="flex-1">{m.external ? <><span className="font-mono">{fmtPhone(m.external)}</span> <Badge>externe</Badge></> : <><span className="font-mono">{e?.number}</span> {e?.name}</>}</span>
          <Button size="sm" variant="ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Monter">↑</Button>
          <Button size="sm" variant="ghost" disabled={i === list.length - 1} onClick={() => move(i, 1)} aria-label="Descendre">↓</Button>
          <Button size="sm" variant="ghost" onClick={() => onChange(list.filter((_, j) => j !== i))}>Retirer</Button>
        </div>); })}
      <div className="flex flex-wrap gap-2">
        <Select aria-label="Ajouter une extension" value={add} onChange={(e) => setAdd(e.target.value)} className="w-64"><option value="">Ajouter une extension…</option>{ext.data?.filter((e) => !list.some((m) => m.extensionId === e.id)).map((e) => <option key={e.id} value={e.id}>{e.number} · {e.name}</option>)}</Select>
        <Button size="sm" disabled={!add} onClick={() => { onChange([...list, { extensionId: Number(add) }]); setAdd(''); }}>Ajouter</Button>
        <Input aria-label="Numéro externe" className="w-44 font-mono" placeholder="06…" value={externalNum} onChange={(e) => setExternal(e.target.value.replace(/\s/g, ''))} />
        <Button size="sm" disabled={!externalNum} onClick={() => { onChange([...list, { external: externalNum }]); setExternal(''); }}>Ajouter un externe</Button>
      </div>
    </div>
  );
}

const queueFields: FieldSpec[] = [
  { key: 'name', label: 'Nom', type: 'text' }, { key: 'number', label: 'Numéro', type: 'text', mono: true },
  { key: 'strategy', label: 'Distribution', type: 'select', options: strategies },
  { key: 'maxWaitSec', label: 'Attente maximale (s)', type: 'number', min: 0 },
  { key: 'wrapupSec', label: 'Temps de pause après appel (s)', type: 'number', min: 0 },
  { key: 'mohClassId', label: "Musique d'attente", type: 'ref', url: '/moh-classes', queryKey: 'moh-classes' },
  { key: 'serviceLevelSec', label: 'Niveau de service : décroché en (s)', type: 'number', min: 5 },
  { key: 'serviceLevelTarget', label: 'Objectif (%)', type: 'number', min: 1, max: 100 },
  { key: 'departmentId', label: 'Service', type: 'ref', url: '/departments', queryKey: 'departments' },
  { key: 'announcePosition', label: 'Annoncer la position dans la file', type: 'bool' },
  { key: 'announceHoldtime', label: "Annoncer le temps d'attente estimé", type: 'bool' },
  { key: 'overflow', label: 'Débordement (attente dépassée ou personne)', type: 'destination' },
  { key: 'members', label: 'Agents', type: 'custom', wide: true, render: (v, set) => <QueueMembersEditor value={v as never} onChange={set} /> },
];
const groupFields: FieldSpec[] = [
  { key: 'name', label: 'Nom', type: 'text' }, { key: 'number', label: 'Numéro', type: 'text', mono: true },
  { key: 'mode', label: 'Sonnerie', type: 'select', options: [{ value: 'simultaneous', label: 'Tous en même temps' }, { value: 'cascade', label: 'En cascade (dans l’ordre)' }, { value: 'circular', label: 'Circulaire (tour de rôle)' }] },
  { key: 'memberRingSec', label: 'Durée par membre (s)', type: 'number', min: 5 },
  { key: 'totalRingSec', label: 'Durée totale (s)', type: 'number', min: 5 },
  { key: 'pickupGroup', label: "Groupe d'interception (*8)", type: 'number', min: 1, max: 63, nullable: true },
  { key: 'rbtSoundId', label: 'Sonnerie de retour', type: 'ref', url: '/sounds', queryKey: 'sounds' },
  { key: 'confirmExternal', label: 'Les numéros externes confirment par la touche 1 (évite leur messagerie)', type: 'bool' },
  { key: 'noAnswer', label: 'Si personne ne répond', type: 'destination' },
  { key: 'members', label: 'Membres', type: 'custom', wide: true, render: (v, set) => <RingMembersEditor value={v as never} onChange={set} /> },
];

function Wall() {
  useTick();
  const { can } = useAuth();
  const q = useApi<LiveQueue[]>(['queues-live'], '/queues/live', { refetchInterval: 5000 });
  const pause = useAction(({ q, m, paused }: { q: number; m: number; paused: boolean }) => api.post(`/queues/${q}/members/${m}/pause`, { paused, reason: paused ? 'Pause' : undefined }), { invalidate: [['queues-live']] });
  const login = useAction(({ q, m, loggedIn }: { q: number; m: number; loggedIn: boolean }) => api.post(`/queues/${q}/members/${m}/login`, { loggedIn }), { invalidate: [['queues-live']] });
  if (q.isLoading) return <Spinner />;
  if (!q.data?.length) return <Empty>Aucune file d'attente.</Empty>;
  return (
    <div className="space-y-6">
      {q.data.map((f) => (
        <Card key={f.id} title={<span>File <span className="font-mono">{f.number}</span> · {f.name}</span>} actions={<Badge tone={f.waiting.length ? 'amber' : 'green'}>{f.waiting.length} en attente</Badge>}>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Répondus" value={f.stats.answered} /><Stat label="Abandonnés" value={f.stats.abandoned} tone={f.stats.abandoned ? 'amber' : undefined} />
            <Stat label="Attente moyenne" value={fmtDuration(f.stats.avgWaitSec)} /><Stat label={`Niveau de service (${f.serviceLevelSec} s)`} value={`${f.stats.serviceLevel} %`} tone={f.stats.serviceLevel < f.serviceLevelTarget ? 'red' : undefined} sub={`objectif ${f.serviceLevelTarget} %`} />
          </div>
          {f.waiting.length > 0 && <div className="mt-4"><h3 className="mb-2 font-semibold">Appelants en attente</h3><ol className="space-y-1">{f.waiting.map((w, i) => <li key={i} className="flex justify-between rounded-lg bg-amber-50 px-3 py-2 dark:bg-amber-950/40"><span>{i + 1}. {w.name || fmtPhone(w.caller)} <span className="font-mono text-slate-500">{fmtPhone(w.caller)}</span></span><span className="font-mono">{fmtDuration(w.waitSec)}</span></li>)}</ol></div>}
          <div className="mt-4 grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
            {f.members.map((m) => (
              <div key={m.extensionId} className={cx('rounded-lg border px-3 py-2', m.paused ? 'border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30' : 'border-slate-200 dark:border-slate-700')}>
                <div className="flex items-center justify-between"><span><span className="font-mono">{m.number}</span> {m.name}</span><Badge tone={m.loggedIn ? (m.paused ? 'amber' : statusTone(m.status)) : 'gray'}>{!m.loggedIn ? 'Déconnecté' : m.paused ? `Pause${m.pausedReason ? ` · ${m.pausedReason}` : ''}` : statusLabel(m.status)}</Badge></div>
                <div className="mt-1 flex items-center justify-between text-[13px] text-slate-500"><span>{m.callsTaken} appel(s){m.dynamic && ' · dynamique'}</span>
                  {can('queues', 'update') && <span className="flex gap-1">
                    {m.loggedIn && <Button size="sm" variant="ghost" onClick={() => pause.mutate({ q: f.id, m: m.extensionId, paused: !m.paused })}>{m.paused ? 'Reprendre' : 'Pause'}</Button>}
                    {m.dynamic && <Button size="sm" variant="ghost" onClick={() => login.mutate({ q: f.id, m: m.extensionId, loggedIn: !m.loggedIn })}>{m.loggedIn ? 'Déconnecter' : 'Connecter'}</Button>}
                  </span>}
                </div>
              </div>
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
}

export default function Queues() {
  const [tab, setTab] = useState<Tab>('wall');
  const label = useDestinationLabel();
  const modes: Record<string, string> = { simultaneous: 'Simultané', cascade: 'Cascade', circular: 'Circulaire' };
  return (
    <div className="space-y-4">
      <PageHeader title="Files et groupes" subtitle="Files d'attente avec agents, et groupes d'appel qui font sonner plusieurs postes." />
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[{ key: 'wall', label: 'Supervision des files' }, { key: 'queues', label: "Files d'attente" }, { key: 'groups', label: "Groupes d'appel" }]} />
      {tab === 'wall' && <Wall />}
      {tab === 'queues' && <CrudSection<Queue> title="Files d'attente" url="/queues" queryKey="queues" module="queues" wide
        columns={[{ label: 'Numéro', render: (x) => x.number, mono: true }, { label: 'Nom', render: (x) => <b>{x.name}</b> }, { label: 'Distribution', render: (x) => strategies.find((s) => s.value === x.strategy)?.label }, { label: 'Agents', render: (x) => x.members.map((m) => m.extension.number).join(', ') || '—' }, { label: 'Débordement', render: (x) => label(x.overflow) }]}
        toForm={(x) => ({ ...x, members: x.members.map(({ extensionId, penalty, dynamic }) => ({ extensionId, penalty, dynamic })) })}
        fields={queueFields} defaults={{ strategy: 'rrmemory', maxWaitSec: 300, wrapupSec: 10, serviceLevelSec: 20, serviceLevelTarget: 80, announcePosition: true, announceHoldtime: true, members: [] }} />}
      {tab === 'groups' && <CrudSection<RingGroup> title="Groupes d'appel" url="/ring-groups" queryKey="ring-groups" module="ring_groups" wide
        columns={[{ label: 'Numéro', render: (x) => x.number, mono: true }, { label: 'Nom', render: (x) => <b>{x.name}</b> }, { label: 'Sonnerie', render: (x) => modes[x.mode] }, { label: 'Membres', render: (x) => x.members.map((m) => m.extension?.number ?? fmtPhone(m.external)).join(', ') || '—' }, { label: 'Sans réponse', render: (x) => label(x.noAnswer) }]}
        toForm={(x) => ({ ...x, members: x.members.map((m) => (m.extensionId ? { extensionId: m.extensionId } : { external: m.external ?? undefined })) })}
        fields={groupFields} defaults={{ mode: 'simultaneous', memberRingSec: 20, totalRingSec: 60, confirmExternal: true, members: [] }} />}
    </div>
  );
}
