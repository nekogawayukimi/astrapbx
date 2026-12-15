import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useAction, useApi, useExtensions, type ExtensionRow } from '../lib/hooks';
import { fmtPhone } from '../lib/format';
import { Badge, Button, Card, Dot, Field, Input, Modal, PageHeader, Select, Spinner, Table, Td, Textarea, cx, statusTone } from '../components/ui';

const stateLabel = (e: ExtensionRow) => (e.dnd ? ['amber', 'Ne pas déranger'] : e.live.status === 'in_call' ? ['blue', 'En communication'] : e.live.status === 'registered' ? ['green', 'Disponible'] : ['gray', 'Hors ligne'])) as ['amber' | 'blue' | 'green' | 'gray', string];

export function forwardSummary(f: ExtensionRow['forwards']) {
  const d = (x?: string) => (x === 'vm' ? 'messagerie' : fmtPhone(x));
  if (f.immediate.enabled) return `Tous → ${d(f.immediate.destination)}`;
  const parts = [];
  if (f.busy.enabled) parts.push(`Occupé → ${d(f.busy.destination)}`);
  if (f.noAnswer.enabled && f.noAnswer.destination !== 'vm') parts.push(`Non-réponse ${f.noAnswer.delaySec} s → ${d(f.noAnswer.destination)}`);
  if (f.unreachable.enabled) parts.push(`Injoignable → ${d(f.unreachable.destination)}`);
  return parts.join(' · ') || 'Aucun';
}
const deviceLabel = (d: ExtensionRow['devices'][number]) => (d.type === 'mobile' ? 'Android' : d.type === 'softphone' ? 'Softphone' : 'Poste fixe');

export default function Extensions() {
  const { can } = useAuth();
  const nav = useNavigate();
  const list = useExtensions();
  const depts = useApi<{ id: number; name: string }[]>(['departments'], '/departments');
  const [filter, setFilter] = useState<'all' | 'registered' | 'offline' | 'mobile'>('all');
  const [q, setQ] = useState('');
  const [modal, setModal] = useState<'new' | 'range' | 'csv' | null>(null);
  const rows = useMemo(() => (list.data ?? []).filter((e) => {
    if (filter === 'registered' && e.live.status === 'offline') return false;
    if (filter === 'offline' && e.live.status !== 'offline') return false;
    if (filter === 'mobile' && !e.devices.some((d) => d.type === 'mobile')) return false;
    const s = q.toLowerCase();
    return !s || e.number.includes(s) || e.name.toLowerCase().includes(s) || e.department?.name.toLowerCase().includes(s) || e.email?.toLowerCase().includes(s);
  }), [list.data, filter, q]);
  const all = list.data ?? [];
  const counts = { all: all.length, registered: all.filter((e) => e.live.status !== 'offline').length, offline: all.filter((e) => e.live.status === 'offline').length, mobile: all.filter((e) => e.devices.some((d) => d.type === 'mobile')).length };
  const mobiles = all.reduce((n, e) => n + e.devices.filter((d) => d.type === 'mobile').length, 0);
  return (
    <>
      <PageHeader title="Extensions" subtitle={`${all.length} numéros internes · ${mobiles} appareils mobiles provisionnés`}
        actions={can('extensions', 'create') && <><Button onClick={() => setModal('csv')}>Importer un CSV</Button><a href="/api/v1/extensions/export.csv" className="rounded-lg border border-slate-300 bg-white px-4 py-2 font-medium hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800">Exporter</a><Button onClick={() => setModal('range')}>Créer une plage</Button><Button variant="primary" onClick={() => setModal('new')}>+ Nouvelle extension</Button></>} />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filtres rapides">
          {([['all', 'Toutes'], ['registered', 'Enregistrées'], ['offline', 'Hors ligne'], ['mobile', 'Avec mobile']] as const).map(([k, l]) => (
            <button key={k} onClick={() => setFilter(k)} aria-pressed={filter === k} className={cx('rounded-full border px-4 py-1.5 text-[15px]', filter === k ? 'border-ink-950 bg-ink-950 text-white' : 'border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900')}>{l} · {counts[k]}</button>
          ))}
        </div>
        <Input className="max-w-sm" placeholder="Filtrer par numéro, nom, département" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filtrer" />
      </div>
      <Card padded={false}>
        {list.isLoading ? <Spinner /> : (
          <Table head={['Numéro', 'Nom', 'Département', 'Terminaux', 'État', 'Renvoi', 'Messagerie']} empty="Aucune extension ne correspond">
            {rows.map((e) => {
              const [tone, label] = stateLabel(e);
              return (
                <tr key={e.id} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50" onClick={() => nav(`/extensions/${e.id}`)}>
                  <Td mono>{e.number}</Td>
                  <Td><Link to={`/extensions/${e.id}`} className="font-medium text-brand-700 hover:underline dark:text-brand-100" onClick={(ev) => ev.stopPropagation()}>{e.name}</Link><div className="text-[13px] text-slate-500">{e.email ?? '—'}</div></Td>
                  <Td>{e.department?.name ?? '—'}</Td>
                  <Td><div className="flex flex-wrap gap-1">{e.live.contacts.length > 0 && <Badge>{/softphone|zoiper|linphone|bria|microsip/i.test(e.live.contacts[0].userAgent ?? '') ? 'Softphone' : 'Poste fixe'}</Badge>}{e.devices.map((d) => <Badge key={d.id} tone={d.live.status === 'registered' ? 'green' : 'gray'}>{deviceLabel(d)}</Badge>)}{!e.live.contacts.length && !e.devices.length && <span className="text-slate-400">—</span>}</div></Td>
                  <Td><span className="flex items-center gap-2"><Dot tone={tone} />{label}</span></Td>
                  <Td className="text-[14px]">{forwardSummary(e.forwards)}</Td>
                  <Td>{e.voicemail ? 'Active' : <span className="text-slate-400">Désactivée</span>}</Td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>
      <p className="mt-3 text-[14px] text-slate-500">{rows.length} extensions affichées sur {all.length} · cliquez sur une ligne pour ouvrir la fiche</p>
      <NewExtension open={modal === 'new'} onClose={() => setModal(null)} depts={depts.data ?? []} />
      <RangeModal open={modal === 'range'} onClose={() => setModal(null)} depts={depts.data ?? []} />
      <CsvModal open={modal === 'csv'} onClose={() => setModal(null)} />
    </>
  );
}

function NewExtension({ open, onClose, depts }: { open: boolean; onClose: () => void; depts: { id: number; name: string }[] }) {
  const nav = useNavigate();
  const [f, setF] = useState({ number: '', name: '', email: '', departmentId: '' });
  const m = useAction(() => api.post<{ id: number }>('/extensions', { number: f.number, name: f.name, email: f.email || undefined, departmentId: f.departmentId ? Number(f.departmentId) : null }), { success: 'Extension créée (à appliquer)', invalidate: [['extensions']], onSuccess: (r) => { onClose(); nav(`/extensions/${r.id}`); } });
  return (
    <Modal open={open} onClose={onClose} title="Nouvelle extension" footer={<><Button onClick={onClose}>Annuler</Button><Button variant="primary" loading={m.isPending} onClick={() => m.mutate(undefined)}>Créer</Button></>}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Numéro interne" hint="2 à 6 chiffres">{(id) => <Input id={id} value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} inputMode="numeric" />}</Field>
        <Field label="Nom affiché">{(id) => <Input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label="Email" hint="Messagerie et provisioning">{(id) => <Input id={id} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />}</Field>
        <Field label="Département">{(id) => <Select id={id} value={f.departmentId} onChange={(e) => setF({ ...f, departmentId: e.target.value })}><option value="">—</option>{depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>}</Field>
      </div>
      <p className="mt-4 text-[14px] text-slate-500">Le mot de passe SIP (20 caractères) et la boîte vocale sont générés automatiquement. Codecs Opus, G.722 et G.711 a-law, transport TLS + SRTP par défaut.</p>
    </Modal>
  );
}

function RangeModal({ open, onClose, depts }: { open: boolean; onClose: () => void; depts: { id: number; name: string }[] }) {
  const [f, setF] = useState({ from: '', to: '', namePattern: 'Poste {n}', departmentId: '' });
  const m = useAction(() => api.post<{ created: string[]; skipped: string[] }>('/extensions/range', { from: Number(f.from), to: Number(f.to), namePattern: f.namePattern, departmentId: f.departmentId ? Number(f.departmentId) : null }), { success: (r) => `${r.created.length} extensions créées${r.skipped.length ? `, ${r.skipped.length} déjà existantes` : ''}`, invalidate: [['extensions']], onSuccess: onClose });
  return (
    <Modal open={open} onClose={onClose} title="Créer une plage d'extensions" footer={<><Button onClick={onClose}>Annuler</Button><Button variant="primary" loading={m.isPending} onClick={() => m.mutate(undefined)}>Créer la plage</Button></>}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="De">{(id) => <Input id={id} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} placeholder="200" />}</Field>
        <Field label="À">{(id) => <Input id={id} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} placeholder="249" />}</Field>
        <Field label="Nom" hint="{n} est remplacé par le numéro">{(id) => <Input id={id} value={f.namePattern} onChange={(e) => setF({ ...f, namePattern: e.target.value })} />}</Field>
        <Field label="Département">{(id) => <Select id={id} value={f.departmentId} onChange={(e) => setF({ ...f, departmentId: e.target.value })}><option value="">—</option>{depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>}</Field>
      </div>
    </Modal>
  );
}

function CsvModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [csv, setCsv] = useState('numero;nom;email;departement;classe_appel\n');
  const [results, setResults] = useState<{ line: number; number?: string; ok: boolean; error?: string }[] | null>(null);
  const m = useAction(() => api.post<{ results: NonNullable<typeof results> }>('/extensions/import', csv), { invalidate: [['extensions'], ['departments']], onSuccess: (r) => setResults(r.results) });
  return (
    <Modal open={open} onClose={() => { setResults(null); onClose(); }} title="Importer des extensions (CSV)" wide footer={<><Button onClick={onClose}>Fermer</Button><Button variant="primary" loading={m.isPending} onClick={() => m.mutate(undefined)}>Importer</Button></>}>
      <p className="mb-2 text-[14px] text-slate-600">Colonnes : <code>numero;nom;email;departement;classe_appel</code> (séparateur « ; » ou « , »). Les départements inconnus sont créés.</p>
      <input type="file" accept=".csv,text/csv" className="mb-2 text-sm" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setCsv(await f.text()); }} aria-label="Fichier CSV" />
      <Textarea rows={8} className="font-mono text-[13px]" value={csv} onChange={(e) => setCsv(e.target.value)} aria-label="Contenu CSV" />
      {results && <ul className="mt-3 max-h-48 overflow-y-auto text-[14px]">{results.map((r) => <li key={r.line} className={r.ok ? 'text-emerald-700' : 'text-red-700'}>Ligne {r.line} {r.number ? `(${r.number})` : ''} : {r.ok ? 'créée' : r.error}</li>)}</ul>}
    </Modal>
  );
}

void statusTone;
