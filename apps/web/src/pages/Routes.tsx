import { useState } from 'react';
import { callClasses, callClassLabels, type Destination } from '@astrapbx/shared';
import { api } from '../lib/api';
import { useApi, useAction } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { CrudSection, EditModal, type FieldSpec } from '../components/Form';
import { useDestinationLabel } from '../components/DestinationPicker';
import { Alert, Badge, Button, Card, Input, PageHeader, Segmented, Spinner, Tabs, cx } from '../components/ui';

type Inbound = { id: number; name: string; priority: number; callerPattern: string | null; calendarId: number | null; calendar: { name: string } | null; destOpen: Destination; destClosed: Destination | null; destHoliday: Destination | null; dids: { number: string }[]; rejectAnonymous: boolean; blacklist: string[]; whitelist: string[] };
type Outbound = { id: number; name: string; priority: number; patterns: { match: string; strip: number; prepend: string }[]; callClass: string; trunkIds: number[]; emergency: boolean };
type Calendar = { id: number; name: string; slots: { day: number; start: string; end: string }[]; useFrenchHolidays: boolean; closures: { date: string; name: string }[]; force: 'none' | 'open' | 'closed' };
type Tab = 'inbound' | 'outbound' | 'calendars';

const inboundFields: FieldSpec[] = [
  { key: 'name', label: 'Nom', type: 'text' },
  { key: 'priority', label: 'Priorité (plus petit = d’abord)', type: 'number' },
  { key: 'callerPattern', label: 'Filtre sur l’appelant', type: 'text', nullable: true, mono: true, hint: 'Motif Asterisk, ex. _06XXXXXXXX (facultatif)' },
  { key: 'calendarId', label: 'Calendrier', type: 'ref', url: '/calendars', queryKey: 'calendars' },
  { key: 'destOpen', label: 'Destination (ouvert)', type: 'destination' },
  { key: 'destClosed', label: 'Destination (fermé)', type: 'destination', hint: 'Utilisée en dehors des plages du calendrier' },
  { key: 'destHoliday', label: 'Destination (jour férié ou fermeture)', type: 'destination' },
  { key: 'callerNamePrefix', label: 'Préfixe du nom affiché', type: 'text', nullable: true, placeholder: '[Support] ' },
  { key: 'rbtSoundId', label: 'Sonnerie de retour', type: 'ref', url: '/sounds', queryKey: 'sounds' },
  { key: 'mohClassId', label: "Musique d'attente", type: 'ref', url: '/moh-classes', queryKey: 'moh-classes' },
  { key: 'recordingNoticeSoundId', label: "Annonce « appel enregistré »", type: 'ref', url: '/sounds', queryKey: 'sounds' },
  { key: 'rejectAnonymous', label: 'Refuser les appels masqués', type: 'bool' },
  { key: 'blacklist', label: 'Liste noire (numéros refusés)', type: 'list' },
  { key: 'whitelist', label: 'Liste blanche (seuls ces numéros passent, si renseignée)', type: 'list' },
];

function PatternsEditor({ value, onChange }: { value: Outbound['patterns']; onChange: (v: Outbound['patterns']) => void }) {
  const list = value ?? [];
  const set = (i: number, p: Partial<Outbound['patterns'][number]>) => onChange(list.map((x, j) => (j === i ? { ...x, ...p } : x)));
  return (
    <div className="space-y-2">
      {list.map((p, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          <Input aria-label="Motif" className="w-48 font-mono" value={p.match} placeholder="_0[1-59]XXXXXXXX" onChange={(e) => set(i, { match: e.target.value })} />
          <label className="flex items-center gap-1 text-[14px]">retirer <Input type="number" className="w-16" min={0} value={p.strip} onChange={(e) => set(i, { strip: Number(e.target.value) })} /></label>
          <label className="flex items-center gap-1 text-[14px]">ajouter <Input className="w-24 font-mono" value={p.prepend} onChange={(e) => set(i, { prepend: e.target.value })} /></label>
          <Button size="sm" variant="ghost" onClick={() => onChange(list.filter((_, j) => j !== i))}>Retirer</Button>
        </div>
      ))}
      <Button size="sm" onClick={() => onChange([...list, { match: '', strip: 0, prepend: '' }])}>Ajouter un motif</Button>
      <p className="text-[13px] text-slate-500">X = 0-9, Z = 1-9, N = 2-9, [1-5] = plage, . = un ou plusieurs chiffres.</p>
    </div>
  );
}

const outboundFields: FieldSpec[] = [
  { key: 'name', label: 'Nom', type: 'text' },
  { key: 'priority', label: 'Priorité', type: 'number' },
  { key: 'callClass', label: "Classe d'appel requise", type: 'select', options: callClasses.map((c) => ({ value: c, label: callClassLabels[c] })) },
  { key: 'emergency', label: "Numéros d'urgence (toujours autorisés, même sans droits)", type: 'bool' },
  { key: 'patterns', label: 'Motifs composés', type: 'custom', wide: true, render: (v, set) => <PatternsEditor value={v as Outbound['patterns']} onChange={set} /> },
  { key: 'trunkIds', label: 'Trunks (dans l’ordre d’essai)', type: 'refs', url: '/trunks', queryKey: 'trunks' },
];

function RouteTester() {
  const [number, setNumber] = useState('0612345678');
  const [extension, setExtension] = useState('207');
  const sim = useAction((b: { number: string; extension: string }) => api.post<{ allowed: boolean; reason: string; route?: { name: string }; pattern?: string; dialedNumber?: string; trunks: { id: number; name: string; enabled: boolean }[] }>('/outbound-routes/simulate', b));
  const r = sim.data;
  return (
    <Card title="Tester une route sortante">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-[14px] font-medium">Numéro composé<Input className="mt-1 w-48 font-mono" value={number} onChange={(e) => setNumber(e.target.value)} /></label>
        <label className="text-[14px] font-medium">Depuis l'extension<Input className="mt-1 w-28 font-mono" value={extension} onChange={(e) => setExtension(e.target.value)} /></label>
        <Button variant="primary" loading={sim.isPending} onClick={() => sim.mutate({ number, extension })}>Simuler</Button>
      </div>
      {r && <div className="mt-4">
        <Alert tone={r.allowed ? 'green' : 'red'}>{r.reason}{r.route && ` · route « ${r.route.name} »`}{r.pattern && <> · motif <span className="font-mono">{r.pattern}</span></>}{r.dialedNumber && <> · numéro envoyé <span className="font-mono">{r.dialedNumber}</span></>}</Alert>
        {r.trunks.length > 0 && <ol className="mt-3 list-decimal space-y-1 pl-6">{r.trunks.map((t) => <li key={t.id}>{t.name}{!t.enabled && <Badge className="ml-2">désactivé</Badge>}</li>)}</ol>}
      </div>}
    </Card>
  );
}

const days = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
const dayIndex = [1, 2, 3, 4, 5, 6, 0]; // 0 = dimanche (comme Asterisk/JS)
const hours = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const fromMin = (m: number) => (m >= 1440 ? '24:00' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);

/** Grille hebdomadaire par demi-heure : clic pour ouvrir/fermer, conversion en plages. */
function WeekGrid({ slots, onChange }: { slots: Calendar['slots']; onChange: (s: Calendar['slots']) => void }) {
  const isOpen = (day: number, m: number) => slots.some((s) => s.day === day && toMin(s.start) <= m && m < toMin(s.end));
  const [drag, setDrag] = useState<boolean | null>(null);
  const toggle = (day: number, m: number, open: boolean) => {
    const cells = new Set<number>();
    for (const s of slots.filter((x) => x.day === day)) for (let t = toMin(s.start); t < toMin(s.end); t += 15) cells.add(t);
    for (let t = m; t < m + 30; t += 15) (open ? cells.add(t) : cells.delete(t));
    const sorted = [...cells].sort((a, b) => a - b);
    const ranges: Calendar['slots'] = [];
    for (const t of sorted) { const last = ranges[ranges.length - 1]; if (last && toMin(last.end) === t) last.end = fromMin(t + 15); else ranges.push({ day, start: fromMin(t), end: fromMin(t + 15) }); }
    onChange([...slots.filter((x) => x.day !== day), ...ranges]);
  };
  return (
    <div className="overflow-x-auto" onMouseUp={() => setDrag(null)} onMouseLeave={() => setDrag(null)}>
      <table className="select-none text-[12px]">
        <thead><tr><th />{hours.map((h, i) => <th key={h} className="w-4 px-0 font-normal text-slate-500">{i % 4 === 0 ? h.slice(0, 2) : ''}</th>)}</tr></thead>
        <tbody>
          {dayIndex.map((d, di) => (
            <tr key={d}><th className="pr-2 text-left text-[14px] font-medium">{days[di]}</th>
              {hours.map((h) => { const m = toMin(h); const on = isOpen(d, m); return (
                <td key={h} className="p-0"><button type="button" aria-label={`${days[di]} ${h} ${on ? 'ouvert' : 'fermé'}`} className={cx('block h-7 w-4 border-r border-white dark:border-slate-900', on ? 'bg-emerald-500' : 'bg-slate-200 dark:bg-slate-700')}
                  onMouseDown={() => { setDrag(!on); toggle(d, m, !on); }} onMouseEnter={() => drag !== null && toggle(d, m, drag)} /></td>); })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-[13px] text-slate-500">Cliquez ou glissez pour ouvrir ou fermer des demi-heures. Plages : {dayIndex.map((d, i) => { const s = slots.filter((x) => x.day === d).sort((a, b) => a.start.localeCompare(b.start)); return s.length ? `${days[i]} ${s.map((x) => `${x.start}-${x.end}`).join(', ')}` : null; }).filter(Boolean).join(' · ') || 'aucune (toujours fermé)'}</p>
    </div>
  );
}

function ClosuresEditor({ value, onChange }: { value: Calendar['closures']; onChange: (v: Calendar['closures']) => void }) {
  const list = value ?? [];
  return (
    <div className="space-y-2">
      {list.map((c, i) => <div key={i} className="flex gap-2"><Input type="date" aria-label="Date" className="w-44" value={c.date} onChange={(e) => onChange(list.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)))} /><Input aria-label="Motif" value={c.name} placeholder="Pont, inventaire…" onChange={(e) => onChange(list.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} /><Button size="sm" variant="ghost" onClick={() => onChange(list.filter((_, j) => j !== i))}>Retirer</Button></div>)}
      <Button size="sm" onClick={() => onChange([...list, { date: new Date().toISOString().slice(0, 10), name: '' }])}>Ajouter une fermeture</Button>
    </div>
  );
}

const calendarFields: FieldSpec[] = [
  { key: 'name', label: 'Nom', type: 'text' },
  { key: 'useFrenchHolidays', label: 'Fermé les jours fériés français (calculés automatiquement)', type: 'bool' },
  { key: 'slots', label: "Plages d'ouverture", type: 'custom', wide: true, render: (v, set) => <WeekGrid slots={(v as Calendar['slots']) ?? []} onChange={set} /> },
  { key: 'closures', label: 'Fermetures exceptionnelles', type: 'custom', wide: true, render: (v, set) => <ClosuresEditor value={v as Calendar['closures']} onChange={set} /> },
];

function Calendars() {
  const { can } = useAuth();
  const q = useApi<Calendar[]>(['calendars'], '/calendars');
  const holidays = useApi<{ date: string; name: string }[]>(['holidays', new Date().getFullYear()], `/calendars/holidays/${new Date().getFullYear()}`);
  const [edit, setEdit] = useState<{ id: number | null; initial: Record<string, unknown> } | null>(null);
  const force = useAction(({ id, force }: { id: number; force: string }) => api.post(`/calendars/${id}/force`, { force }), { success: 'Bascule appliquée immédiatement', invalidate: [['calendars'], ['calendar-state']] });
  const del = useAction((id: number) => api.del(`/calendars/${id}`), { success: 'Calendrier supprimé (à appliquer)', invalidate: [['calendars']] });
  const defaults = { name: '', useFrenchHolidays: true, closures: [], slots: [1, 2, 3, 4, 5].flatMap((day) => [{ day, start: '09:00', end: '12:30' }, { day, start: '13:30', end: '18:00' }]) };
  if (q.isLoading) return <Spinner />;
  return (
    <div className="space-y-4">
      <div className="flex justify-end">{can('calendars', 'create') && <Button variant="primary" onClick={() => setEdit({ id: null, initial: defaults })}>Nouveau calendrier</Button>}</div>
      {q.data?.map((c) => <CalendarCard key={c.id} c={c} onEdit={() => setEdit({ id: c.id, initial: c })} onForce={(f) => force.mutate({ id: c.id, force: f })} onDelete={() => confirm(`Supprimer ${c.name} ?`) && del.mutate(c.id)} />)}
      <Card title={`Jours fériés ${new Date().getFullYear()}`}>
        <ul className="grid grid-cols-1 gap-1 text-[15px] md:grid-cols-3">{holidays.data?.map((h) => <li key={h.date}><span className="font-mono text-slate-500">{new Date(h.date).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })}</span> {h.name}</li>)}</ul>
      </Card>
      <EditModal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Modifier le calendrier' : 'Nouveau calendrier'} fields={calendarFields} initial={edit?.initial ?? defaults} url="/calendars" id={edit?.id} invalidate={['calendars']} wide />
    </div>
  );
}

function CalendarCard({ c, onEdit, onForce, onDelete }: { c: Calendar; onEdit: () => void; onForce: (f: string) => void; onDelete: () => void }) {
  const { can } = useAuth();
  const st = useApi<{ state: string }>(['calendar-state', c.id], `/calendars/${c.id}/state`, { refetchInterval: 60_000 });
  const tone = st.data?.state === 'open' ? 'green' : st.data?.state === 'holiday' ? 'amber' : 'gray';
  return (
    <Card title={<span className="flex items-center gap-3">{c.name}<Badge tone={tone}>{({ open: 'Ouvert maintenant', closed: 'Fermé maintenant', holiday: 'Férié / fermeture' } as Record<string, string>)[st.data?.state ?? ''] ?? '…'}</Badge>{c.force !== 'none' && <Badge tone="violet">Forcé {c.force === 'open' ? 'ouvert' : 'fermé'}</Badge>}</span>}
      actions={<>{can('calendars', 'update') && <Segmented options={[{ key: 'none', label: 'Automatique' }, { key: 'open', label: 'Forcer ouvert' }, { key: 'closed', label: 'Forcer fermé' }]} value={c.force} onChange={onForce} />}{can('calendars', 'update') && <Button size="sm" variant="ghost" onClick={onEdit}>Modifier</Button>}{can('calendars', 'delete') && <Button size="sm" variant="ghost" className="text-red-600" onClick={onDelete}>Supprimer</Button>}</>}>
      <WeekGrid slots={c.slots} onChange={() => {}} />
      <p className="mt-2 text-[14px] text-slate-500">{c.useFrenchHolidays ? 'Jours fériés français fermés.' : 'Jours fériés ignorés.'}{c.closures.length > 0 && ` Fermetures : ${c.closures.map((x) => `${new Date(x.date).toLocaleDateString('fr-FR')}${x.name ? ` (${x.name})` : ''}`).join(', ')}.`} La bascule manuelle (aussi par *28) est immédiate.</p>
    </Card>
  );
}

export default function Routes() {
  const [tab, setTab] = useState<Tab>('inbound');
  const label = useDestinationLabel();
  const trunks = useApi<{ id: number; name: string }[]>(['trunks'], '/trunks');
  return (
    <div className="space-y-4">
      <PageHeader title="Routes et horaires" subtitle="Où vont les appels reçus, par où sortent les appels émis, et quand le standard est ouvert." />
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[{ key: 'inbound', label: 'Routes entrantes' }, { key: 'outbound', label: 'Routes sortantes' }, { key: 'calendars', label: 'Calendriers' }]} />
      {tab === 'inbound' && <CrudSection<Inbound> title="Routes entrantes" url="/inbound-routes" queryKey="inbound-routes" module="routes" wide
        columns={[{ label: 'Prio.', render: (r) => r.priority, mono: true }, { label: 'Nom', render: (r) => <b>{r.name}</b> }, { label: 'Numéros', render: (r) => r.dids.map((d) => d.number).join(', ') || '—', mono: true }, { label: 'Calendrier', render: (r) => r.calendar?.name ?? 'Toujours ouvert' }, { label: 'Ouvert → fermé', render: (r) => <span>{label(r.destOpen)}{r.calendarId && <> → {label(r.destClosed)}</>}</span> }]}
        fields={inboundFields} defaults={{ priority: 100, destOpen: { type: 'hangup' }, rejectAnonymous: false, blacklist: [], whitelist: [] }} />}
      {tab === 'outbound' && <div className="space-y-4">
        <RouteTester />
        <CrudSection<Outbound> title="Routes sortantes" url="/outbound-routes" queryKey="outbound-routes" module="routes" wide
          columns={[{ label: 'Prio.', render: (r) => r.priority, mono: true }, { label: 'Nom', render: (r) => <span><b>{r.name}</b>{r.emergency && <Badge tone="red" className="ml-2">Urgence</Badge>}</span> }, { label: 'Motifs', render: (r) => r.patterns.map((p) => p.match).join(' '), mono: true }, { label: 'Classe', render: (r) => callClassLabels[r.callClass as keyof typeof callClassLabels] }, { label: 'Trunks', render: (r) => r.trunkIds.map((id) => trunks.data?.find((t) => t.id === id)?.name ?? id).join(' → ') }]}
          fields={outboundFields} defaults={{ priority: 100, callClass: 'national', patterns: [{ match: '', strip: 0, prepend: '' }], trunkIds: [], emergency: false }} />
      </div>}
      {tab === 'calendars' && <Calendars />}
    </div>
  );
}
