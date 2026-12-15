import { useState } from 'react';
import { codecs } from '@astrapbx/shared';
import { api } from '../lib/api';
import { useApi, useAction } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { useLive } from '../lib/live';
import { fmtPhone, relTime } from '../lib/format';
import { CrudSection, EditModal, type FieldSpec } from '../components/Form';
import { Badge, Button, Card, Dot, Empty, PageHeader, Select, Spinner, statusLabel, statusTone } from '../components/ui';

type Trunk = { id: number; name: string; provider: string | null; type: string; host: string; port: number; transport: string; username: string | null; fromUser: string | null; fromDomain: string | null; codecs: string[]; maxCalls: number; numberFormat: string; dtmf: string; backupTrunkId: number | null; enabled: boolean; endpoint: string; hasPassword: boolean; dids: { id: number }[]; live: { status: string; lastCode?: string; since: number } };
type Template = { provider: string; label: string } & Record<string, unknown>;
type Did = { id: number; number: string; label: string | null; trunkId: number; inboundRouteId: number | null; trunk: { name: string }; inboundRoute: { name: string } | null };

export const trunkFields = (editing: boolean): FieldSpec[] => [
  { key: 'name', label: 'Nom', type: 'text' },
  { key: 'provider', label: 'Opérateur', type: 'text', nullable: true },
  { key: 'type', label: 'Type', type: 'select', options: [{ value: 'registration', label: 'Enregistrement (identifiant / mot de passe)' }, { value: 'ip', label: 'Authentification par IP' }] },
  { key: 'host', label: 'Serveur SIP', type: 'text', mono: true },
  { key: 'port', label: 'Port', type: 'number', min: 1, max: 65535 },
  { key: 'transport', label: 'Transport', type: 'select', options: ['udp', 'tcp', 'tls'].map((v) => ({ value: v, label: v.toUpperCase() })) },
  { key: 'username', label: 'Identifiant', type: 'text', nullable: true, mono: true },
  { key: 'password', label: 'Mot de passe', type: 'password', nullable: true, hint: editing ? 'Laisser vide pour conserver le mot de passe actuel' : undefined },
  { key: 'fromUser', label: 'From user', type: 'text', nullable: true, mono: true },
  { key: 'fromDomain', label: 'From domain', type: 'text', nullable: true, mono: true },
  { key: 'codecs', label: 'Codecs', type: 'multi', options: codecs.map((c) => ({ value: c, label: c.toUpperCase() })) },
  { key: 'maxCalls', label: 'Appels simultanés max.', type: 'number', min: 1 },
  { key: 'numberFormat', label: 'Format des numéros envoyés', type: 'select', options: [{ value: 'national', label: 'National (0…)' }, { value: 'e164', label: 'International E.164 (+33…)' }] },
  { key: 'dtmf', label: 'DTMF', type: 'select', options: [{ value: 'rfc4733', label: 'RFC 4733' }, { value: 'info', label: 'SIP INFO' }, { value: 'inband', label: 'Dans le flux audio' }] },
  { key: 'backupTrunkId', label: 'Trunk de secours', type: 'ref', url: '/trunks', queryKey: 'trunks' },
  { key: 'enabled', label: 'Trunk actif', type: 'bool' },
];
const trunkDefaults = { type: 'registration', port: 5060, transport: 'udp', codecs: ['alaw', 'ulaw'], maxCalls: 30, numberFormat: 'national', dtmf: 'rfc4733', enabled: true, backupTrunkId: null };

export default function Trunks() {
  const { can } = useAuth();
  const { state } = useLive();
  const q = useApi<Trunk[]>(['trunks'], '/trunks', { refetchInterval: 30_000 });
  const templates = useApi<Template[]>(['trunk-templates'], '/trunk-templates');
  const [edit, setEdit] = useState<{ id: number | null; initial: Record<string, unknown> } | null>(null);
  const [tpl, setTpl] = useState('');
  const [testRes, setTestRes] = useState<Record<number, string>>({});
  const test = useAction((t: Trunk) => api.post<{ ok: boolean; rttMs?: number; detail: string }>(`/trunks/${t.id}/test`), {});
  const del = useAction((id: number) => api.del(`/trunks/${id}`), { success: 'Trunk supprimé (à appliquer)', invalidate: [['trunks']] });

  return (
    <div className="space-y-6">
      <PageHeader title="Trunks et numéros" subtitle="Liaisons avec les opérateurs et numéros (SDA) reçus."
        actions={can('trunks', 'create') && <div className="flex gap-2">
          <Select aria-label="Modèle d'opérateur" value={tpl} onChange={(e) => setTpl(e.target.value)} className="w-64"><option value="">Partir d'un modèle…</option>{templates.data?.map((t) => <option key={t.provider} value={t.provider}>{t.label}</option>)}</Select>
          <Button variant="primary" onClick={() => { const t = templates.data?.find((x) => x.provider === tpl); const { label, ...rest } = t ?? ({} as Template); setEdit({ id: null, initial: { ...trunkDefaults, ...rest, name: t && t.provider !== 'custom' ? label : '' } }); }}>Ajouter un trunk</Button>
        </div>} />
      {q.isLoading ? <Spinner /> : !q.data?.length ? <Empty>Aucun trunk. Ajoutez la liaison de votre opérateur pour passer des appels externes.</Empty> : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {q.data.map((t) => {
            const live = state.trunks[t.endpoint] ?? t.live;
            const active = state.calls.filter((c) => c.via === t.endpoint).length;
            return (
              <Card key={t.id} title={<span className="flex items-center gap-2"><Dot tone={t.enabled ? statusTone(live.status) : 'gray'} />{t.name}</span>}
                actions={<Badge tone={t.enabled ? statusTone(live.status) : 'gray'}>{t.enabled ? statusLabel(live.status) : 'Désactivé'}</Badge>}>
                <dl className="grid grid-cols-[150px_1fr] gap-y-1 text-[15px]">
                  <dt className="text-slate-500">Serveur</dt><dd className="font-mono">{t.host}:{t.port} · {t.transport.toUpperCase()}</dd>
                  <dt className="text-slate-500">Type</dt><dd>{t.type === 'ip' ? 'Par IP' : `Enregistrement${t.username ? ` (${t.username})` : ''}`}</dd>
                  <dt className="text-slate-500">Canaux</dt><dd>{active} / {t.maxCalls}</dd>
                  <dt className="text-slate-500">Codecs</dt><dd>{t.codecs.join(', ')}</dd>
                  <dt className="text-slate-500">Numéros</dt><dd>{t.dids.length}</dd>
                  <dt className="text-slate-500">État depuis</dt><dd>{relTime(new Date(live.since))}{live.lastCode && ` · ${live.lastCode}`}</dd>
                  {t.backupTrunkId && <><dt className="text-slate-500">Secours</dt><dd>{q.data.find((x) => x.id === t.backupTrunkId)?.name}</dd></>}
                </dl>
                {testRes[t.id] && <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-[14px] dark:bg-slate-800">{testRes[t.id]}</p>}
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button size="sm" loading={test.isPending && test.variables?.id === t.id} onClick={() => test.mutate(t, { onSuccess: (r) => setTestRes({ ...testRes, [t.id]: `${r.ok ? 'Joignable' : 'Échec'}${r.rttMs != null ? ` en ${r.rttMs} ms` : ''} · ${r.detail}` }) })}>Tester la connexion</Button>
                  {can('trunks', 'update') && <Button size="sm" variant="ghost" onClick={() => setEdit({ id: t.id, initial: { ...t } })}>Modifier</Button>}
                  {can('trunks', 'delete') && <Button size="sm" variant="ghost" className="text-red-600" onClick={() => confirm(`Supprimer le trunk ${t.name} ?`) && del.mutate(t.id)}>Supprimer</Button>}
                </div>
              </Card>
            );
          })}
        </div>
      )}
      <CrudSection<Did> title="Numéros (SDA)" url="/dids" queryKey="dids" module="trunks"
        columns={[{ label: 'Numéro', render: (d) => fmtPhone(d.number), mono: true }, { label: 'Libellé', render: (d) => d.label ?? '—' }, { label: 'Trunk', render: (d) => d.trunk.name }, { label: 'Route entrante', render: (d) => d.inboundRoute?.name ?? <Badge tone="amber">Non routé</Badge> }]}
        fields={[{ key: 'number', label: 'Numéro', type: 'text', mono: true, placeholder: '+33140000000' }, { key: 'label', label: 'Libellé', type: 'text', nullable: true }, { key: 'trunkId', label: 'Trunk', type: 'ref', url: '/trunks', queryKey: 'trunks', nullable: false }, { key: 'inboundRouteId', label: 'Route entrante', type: 'ref', url: '/inbound-routes', queryKey: 'inbound-routes' }]}
        defaults={{ inboundRouteId: null }} />
      <EditModal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Modifier le trunk' : 'Nouveau trunk'} fields={trunkFields(!!edit?.id)} initial={edit?.initial ?? trunkDefaults} url="/trunks" id={edit?.id} invalidate={['trunks']} wide />
    </div>
  );
}
