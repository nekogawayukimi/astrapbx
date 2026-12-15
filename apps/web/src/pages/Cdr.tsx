import { useState } from 'react';
import { useApi } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { fmtDate, fmtDuration, fmtPhone } from '../lib/format';
import { Badge, Button, Card, Empty, Input, Modal, PageHeader, Select, Spinner, Table, Td, statusLabel, statusTone } from '../components/ui';

type Row = { id: string; date: string; clid: string; src: string; dst: string; duration: number; billsec: number; status: string; trunk: string | null; direction: 'in' | 'out' | 'internal'; hasRecording: boolean; userfield: string };
type Detail = Row & { legs: Row[]; timeline: { at: string; type: string; channel: string; app: string; data: string; exten: string; context: string; peer: string }[]; path: string[] };
const dirLabel = { in: 'Entrant', out: 'Sortant', internal: 'Interne' };
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const celLabel: Record<string, string> = { CHAN_START: 'Début du canal', ANSWER: 'Décroché', BRIDGE_ENTER: 'Mise en relation', BRIDGE_EXIT: 'Fin de relation', HANGUP: 'Raccroché', CHAN_END: 'Fin du canal', BLINDTRANSFER: 'Transfert aveugle', ATTENDEDTRANSFER: 'Transfert supervisé', PARK_START: 'Mis au parking', PARK_END: 'Repris du parking', APP_START: 'Application', APP_END: 'Fin application', PICKUP: 'Interception' };

/** Historique des appels (CDC §7.8) : filtres, liste paginée, chronologie et enregistrement. */
export default function Cdr() {
  const { can } = useAuth();
  const [f, setF] = useState({ from: daysAgo(7), to: today(), number: '', extension: '', status: '', page: 1 });
  const [applied, setApplied] = useState(f);
  const params = new URLSearchParams(Object.entries({ ...applied, pageSize: 50 }).filter(([, v]) => v !== '' && v != null).map(([k, v]) => [k, String(v)]));
  const q = useApi<{ total: number; page: number; pageSize: number; rows: Row[] }>(['cdr', params.toString()], `/cdr?${params}`);
  const [sel, setSel] = useState<string | null>(null);
  const exportUrl = (format: string) => { const p = new URLSearchParams(params); p.delete('page'); p.delete('pageSize'); p.set('format', format); return `/api/v1/cdr/export?${p}`; };
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.pageSize)) : 1;
  const go = (page: number) => { const n = { ...applied, page }; setF(n); setApplied(n); };
  return (
    <div className="space-y-4">
      <PageHeader title="Historique des appels" subtitle={q.data ? `${q.data.total.toLocaleString('fr-FR')} appel(s)` : undefined}
        actions={<><a className="inline-flex h-10 items-center rounded-lg border border-slate-300 px-4 font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800" href={exportUrl('csv')}>Export CSV</a><a className="inline-flex h-10 items-center rounded-lg border border-slate-300 px-4 font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800" href={exportUrl('xlsx')}>Export Excel</a></>} />
      <Card>
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); const n = { ...f, page: 1 }; setF(n); setApplied(n); }}>
          <label className="text-[14px] font-medium">Du<Input type="date" className="mt-1 w-40" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
          <label className="text-[14px] font-medium">Au<Input type="date" className="mt-1 w-40" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
          <label className="text-[14px] font-medium">Numéro ou nom<Input className="mt-1 w-48" value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} /></label>
          <label className="text-[14px] font-medium">Extension<Input className="mt-1 w-28 font-mono" value={f.extension} onChange={(e) => setF({ ...f, extension: e.target.value })} /></label>
          <label className="text-[14px] font-medium">Statut<Select className="mt-1 w-40" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">Tous</option><option value="answered">Répondus</option><option value="missed">Manqués</option><option value="busy">Occupés</option><option value="failed">Échecs</option></Select></label>
          <Button variant="primary" type="submit">Filtrer</Button>
        </form>
      </Card>
      <Card padded={false}>
        {q.isLoading ? <Spinner /> : (
          <Table head={['Date', 'Sens', 'De', 'Vers', 'Durée', 'Statut', 'Trunk', '']} empty={!q.data?.rows.length && <Empty>Aucun appel pour ces filtres.</Empty>}>
            {q.data?.rows.map((r) => (
              <tr key={r.id} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50" onClick={() => setSel(r.id)}>
                <Td>{fmtDate(r.date)}</Td><Td>{dirLabel[r.direction]}</Td>
                <Td><span className="font-mono">{fmtPhone(r.src)}</span><div className="text-[13px] text-slate-500">{r.clid.replace(/<.*>/, '').replace(/"/g, '').trim()}</div></Td>
                <Td mono>{fmtPhone(r.dst)}</Td><Td mono>{fmtDuration(r.billsec)}</Td>
                <Td><Badge tone={statusTone(r.status)}>{statusLabel(r.status)}</Badge></Td><Td>{r.trunk ?? '—'}</Td>
                <Td>{r.hasRecording && <Badge tone="violet">Enregistré</Badge>}</Td>
              </tr>
            ))}
          </Table>
        )}
        {pages > 1 && <div className="flex items-center justify-end gap-2 px-5 py-3"><Button size="sm" disabled={applied.page <= 1} onClick={() => go(applied.page - 1)}>Précédent</Button><span className="text-[14px]">Page {applied.page} / {pages}</span><Button size="sm" disabled={applied.page >= pages} onClick={() => go(applied.page + 1)}>Suivant</Button></div>}
      </Card>
      <DetailModal id={sel} onClose={() => setSel(null)} canListen={can('recordings')} />
    </div>
  );
}

function DetailModal({ id, onClose, canListen }: { id: string | null; onClose: () => void; canListen: boolean }) {
  const q = useApi<Detail>(['cdr-detail', id], id ? `/cdr/${id}` : null);
  const d = q.data;
  return (
    <Modal open={!!id} onClose={onClose} title="Détail de l'appel" wide footer={<Button variant="primary" onClick={onClose}>Fermer</Button>}>
      {!d ? <Spinner /> : <div className="space-y-4">
        <dl className="grid grid-cols-[160px_1fr] gap-y-1">
          <dt className="text-slate-500">Date</dt><dd>{fmtDate(d.date)}</dd>
          <dt className="text-slate-500">De → Vers</dt><dd className="font-mono">{fmtPhone(d.src)} → {fmtPhone(d.dst)}</dd>
          <dt className="text-slate-500">Statut</dt><dd><Badge tone={statusTone(d.status)}>{statusLabel(d.status)}</Badge> · {fmtDuration(d.billsec)} en ligne sur {fmtDuration(d.duration)}</dd>
          {d.trunk && <><dt className="text-slate-500">Trunk</dt><dd>{d.trunk}</dd></>}
          {d.path.length > 0 && <><dt className="text-slate-500">Parcours</dt><dd>{d.path.join(' → ')}</dd></>}
        </dl>
        {d.hasRecording && canListen && <audio controls src={`/api/v1/cdr/${d.id}/recording`} className="w-full" />}
        <div><h3 className="mb-2 font-semibold">Chronologie</h3>
          <ol className="relative space-y-2 border-l border-slate-200 pl-4 dark:border-slate-700">
            {d.timeline.map((t, i) => <li key={i}><span className="font-mono text-[13px] text-slate-500">{new Date(t.at).toLocaleTimeString('fr-FR')}</span> <b>{celLabel[t.type] ?? t.type}</b> <span className="text-[14px] text-slate-500">{t.channel}{t.app && ` · ${t.app}(${t.data ?? ''})`}{t.peer && ` ↔ ${t.peer}`}</span></li>)}
          </ol>
        </div>
        {d.legs.length > 1 && <div><h3 className="mb-2 font-semibold">Tronçons ({d.legs.length})</h3><ul className="space-y-1 text-[14px]">{d.legs.map((l) => <li key={l.id} className="font-mono">{fmtPhone(l.src)} → {fmtPhone(l.dst)} · {statusLabel(l.status)} · {fmtDuration(l.billsec)}</li>)}</ul></div>}
      </div>}
    </Modal>
  );
}
