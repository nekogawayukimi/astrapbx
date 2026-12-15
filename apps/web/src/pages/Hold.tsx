import { useEffect, useState } from 'react';
import type { Settings } from '@astrapbx/shared';
import { api } from '../lib/api';
import { useApi, useAction } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { fmtDate } from '../lib/format';
import { CrudSection, FormFields, type FieldSpec } from '../components/Form';
import { Badge, Button, Card, Empty, Input, Modal, PageHeader, Select, Table, Tabs, Td, Textarea } from '../components/ui';

type Sound = { id: number; name: string; type: 'announcement' | 'moh' | 'rbt'; language: string; durationSec: number | null; source: string | null; createdAt: string; usage: string[] };
type Moh = { id: number; name: string; mode: string; sort: string; usage: string; soundIds: number[]; streamUrl: string | null };
type Code = { key: string; label: string; code: string; enabled: boolean; default: string; inProfile: boolean };
type Room = { id: number; number: string; name: string; pin: string | null; maxMembers: number };
type Tab = 'sounds' | 'moh' | 'transfer' | 'codes' | 'rooms';
const typeLabel = { announcement: 'Annonce', moh: "Musique d'attente", rbt: 'Sonnerie de retour' };

function Sounds() {
  const { can } = useAuth();
  const q = useApi<Sound[]>(['sounds'], '/sounds');
  const recorded = useApi<{ file: string; extension: string; at: string }[]>(['sounds-recorded'], '/sounds/recorded');
  const [mode, setMode] = useState<null | 'upload' | 'tts'>(null);
  const [form, setForm] = useState<{ name: string; type: string; text: string; file: File | null }>({ name: '', type: 'announcement', text: '', file: null });
  const [play, setPlay] = useState<number | null>(null);
  const upload = useAction(() => { const f = new FormData(); f.append('file', form.file!); f.append('name', form.name); f.append('type', form.type); return api.upload('/sounds', f); }, { success: 'Son importé et converti', invalidate: [['sounds']], onSuccess: () => setMode(null) });
  const tts = useAction(() => api.post('/sounds/tts', { name: form.name, text: form.text, type: form.type }), { success: 'Annonce générée', invalidate: [['sounds']], onSuccess: () => setMode(null) });
  const imp = useAction((r: { file: string; name: string }) => api.post('/sounds/import-recorded', r), { success: 'Enregistrement ajouté à la bibliothèque', invalidate: [['sounds'], ['sounds-recorded']] });
  const del = useAction((id: number) => api.del(`/sounds/${id}`), { success: 'Son supprimé', invalidate: [['sounds']] });
  const open = (m: 'upload' | 'tts') => { setForm({ name: '', type: 'announcement', text: '', file: null }); setMode(m); };
  return (
    <div className="space-y-4">
      <Card title="Bibliothèque de sons" padded={false} actions={can('sounds', 'create') && <><Button onClick={() => open('tts')}>Synthèse vocale</Button><Button variant="primary" onClick={() => open('upload')}>Importer un fichier</Button></>}>
        <Table head={['Nom', 'Type', 'Durée', 'Utilisé par', 'Ajouté', '']} empty={!q.data?.length && <Empty>Aucun son. Importez un MP3/WAV ou générez une annonce.</Empty>}>
          {q.data?.map((s) => (
            <tr key={s.id} className="border-t border-slate-100 dark:border-slate-800">
              <Td><b>{s.name}</b><div className="text-[13px] text-slate-500">{s.source ?? ''}</div></Td>
              <Td><Badge tone={s.type === 'moh' ? 'violet' : s.type === 'rbt' ? 'blue' : 'gray'}>{typeLabel[s.type]}</Badge></Td>
              <Td mono>{s.durationSec != null ? `${Math.round(s.durationSec)} s` : '—'}</Td>
              <Td className="text-[14px]">{s.usage.join(', ') || <span className="text-slate-500">Inutilisé</span>}</Td>
              <Td>{fmtDate(s.createdAt)}</Td>
              <Td className="whitespace-nowrap text-right">{play === s.id ? <audio controls autoPlay src={`/api/v1/sounds/${s.id}/audio`} className="inline h-9" /> : <Button size="sm" onClick={() => setPlay(s.id)}>Écouter</Button>}
                {can('sounds', 'delete') && <Button size="sm" variant="ghost" className="text-red-600" disabled={s.usage.length > 0} title={s.usage.length ? 'Utilisé : retirez-le d’abord' : undefined} onClick={() => confirm(`Supprimer ${s.name} ?`) && del.mutate(s.id)}>Supprimer</Button>}</Td>
            </tr>
          ))}
        </Table>
      </Card>
      {!!recorded.data?.length && <Card title="Annonces enregistrées depuis un poste (*77)">
        <ul className="space-y-2">{recorded.data.map((r) => <li key={r.file} className="flex items-center justify-between"><span>Poste <span className="font-mono">{r.extension}</span> · {fmtDate(r.at)}</span>{can('sounds', 'create') && <Button size="sm" onClick={() => { const name = prompt('Nom de l’annonce'); if (name) imp.mutate({ file: r.file, name }); }}>Ajouter à la bibliothèque</Button>}</li>)}</ul>
      </Card>}
      <Modal open={!!mode} onClose={() => setMode(null)} title={mode === 'tts' ? 'Générer une annonce' : 'Importer un son'}
        footer={<><Button onClick={() => setMode(null)}>Annuler</Button><Button variant="primary" loading={upload.isPending || tts.isPending} disabled={!form.name || (mode === 'upload' ? !form.file : !form.text)} onClick={() => (mode === 'tts' ? tts.mutate(undefined) : upload.mutate(undefined))}>{mode === 'tts' ? 'Générer' : 'Importer'}</Button></>}>
        <div className="space-y-3">
          <label className="block text-[14px] font-medium">Nom<Input className="mt-1" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label className="block text-[14px] font-medium">Usage<Select className="mt-1" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>{Object.entries(typeLabel).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></label>
          {mode === 'upload' ? <label className="block text-[14px] font-medium">Fichier (MP3, WAV, OGG…)<input type="file" accept="audio/*" className="mt-1 block" onChange={(e) => setForm({ ...form, file: e.target.files?.[0] ?? null })} /><span className="mt-1 block font-normal text-slate-500">Converti automatiquement au format Asterisk (8 et 16 kHz).</span></label>
            : <label className="block text-[14px] font-medium">Texte<Textarea className="mt-1" value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} placeholder="Bonjour, vous êtes bien chez…" /></label>}
        </div>
      </Modal>
    </div>
  );
}

const mohFields: FieldSpec[] = [
  { key: 'name', label: 'Nom technique', type: 'text', mono: true, hint: 'minuscules, chiffres, - et _' },
  { key: 'usage', label: 'Usage', type: 'select', options: [{ value: 'hold', label: 'Mise en attente' }, { value: 'transfer', label: 'Transfert' }, { value: 'parking', label: 'Parking' }] },
  { key: 'mode', label: 'Source', type: 'select', options: [{ value: 'files', label: 'Fichiers de la bibliothèque' }, { value: 'stream', label: 'Flux audio (URL)' }] },
  { key: 'sort', label: 'Ordre', type: 'select', options: [{ value: 'alpha', label: 'Dans l’ordre' }, { value: 'random', label: 'Aléatoire' }] },
  { key: 'streamUrl', label: 'URL du flux', type: 'text', nullable: true, mono: true },
  { key: 'soundIds', label: 'Morceaux', type: 'refs', url: '/sounds', queryKey: 'sounds' },
];

function TransferSettings() {
  const { can } = useAuth();
  const q = useApi<Settings>(['settings'], can('system') ? '/settings' : null);
  const [v, setV] = useState<Record<string, unknown>>({});
  useEffect(() => { if (q.data) setV({ parking: q.data.parking, transfer: q.data.transfer }); }, [q.data]);
  const save = useAction((b: Record<string, unknown>) => api.put('/settings', b), { success: 'Réglages enregistrés (à appliquer)', invalidate: [['settings']] });
  if (!can('system')) return <Empty>Réglages réservés aux administrateurs système.</Empty>;
  const fields: FieldSpec[] = [
    { key: 'parking.lot', label: 'Numéro du parking', type: 'text', mono: true, hint: 'Transférer un appel vers ce numéro le « gare »' },
    { key: 'parking.first', label: 'Première place', type: 'number' }, { key: 'parking.last', label: 'Dernière place', type: 'number' },
    { key: 'parking.timeoutSec', label: 'Retour vers le poste après (s)', type: 'number' },
    { key: 'parking.mohClassId', label: "Musique pendant le parking", type: 'ref', url: '/moh-classes', queryKey: 'moh-classes' },
    { key: 'transfer.mohClassId', label: 'Musique pendant un transfert', type: 'ref', url: '/moh-classes', queryKey: 'moh-classes' },
    { key: 'transfer.attendedTimeoutSec', label: 'Délai du transfert supervisé (s)', type: 'number' },
  ];
  return <Card title="Transferts et parking"><FormFields fields={fields} value={v} onChange={setV} />{can('system', 'update') && <div className="mt-4 flex justify-end"><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(v)}>Enregistrer</Button></div>}</Card>;
}

function FeatureCodes() {
  const { can } = useAuth();
  const q = useApi<Code[]>(['feature-codes'], '/feature-codes');
  const [edits, setEdits] = useState<Record<string, { code: string; enabled: boolean }>>({});
  const save = useAction(({ key, ...b }: { key: string; code: string; enabled: boolean }) => api.put(`/feature-codes/${key}`, b), { success: 'Code enregistré (à appliquer)', invalidate: [['feature-codes']], onSuccess: () => setEdits({}) });
  return (
    <Card title="Codes de service" padded={false}>
      <Table head={['Fonction', 'Code', 'Actif', '']}>
        {q.data?.map((c) => { const e = edits[c.key] ?? { code: c.code, enabled: c.enabled }; const dirty = e.code !== c.code || e.enabled !== c.enabled; return (
          <tr key={c.key} className="border-t border-slate-100 dark:border-slate-800">
            <Td>{c.label}{c.inProfile && <Badge tone="blue" className="ml-2">AsterPhone</Badge>}<div className="text-[13px] text-slate-500">par défaut {c.default}</div></Td>
            <Td><Input aria-label={`Code ${c.label}`} className="w-28 font-mono" value={e.code} disabled={!can('feature_codes', 'update')} onChange={(ev) => setEdits({ ...edits, [c.key]: { ...e, code: ev.target.value } })} /></Td>
            <Td><input type="checkbox" aria-label={`Activer ${c.label}`} className="h-5 w-5" checked={e.enabled} disabled={!can('feature_codes', 'update')} onChange={(ev) => setEdits({ ...edits, [c.key]: { ...e, enabled: ev.target.checked } })} /></Td>
            <Td className="text-right">{dirty && <Button size="sm" variant="primary" loading={save.isPending} onClick={() => save.mutate({ key: c.key, ...e })}>Enregistrer</Button>}</Td>
          </tr>); })}
      </Table>
      <p className="px-5 py-3 text-[14px] text-slate-500">Un code en conflit avec une extension, une file ou un autre code est refusé. Les codes marqués AsterPhone sont envoyés à l'application mobile.</p>
    </Card>
  );
}

export default function Hold() {
  const [tab, setTab] = useState<Tab>('sounds');
  return (
    <div className="space-y-4">
      <PageHeader title="Attente et transferts" subtitle="Sons, musiques d'attente, sonneries de retour, parking, codes étoile et salles de conférence." />
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[{ key: 'sounds', label: 'Sons et annonces' }, { key: 'moh', label: "Musiques d'attente" }, { key: 'transfer', label: 'Transferts et parking' }, { key: 'codes', label: 'Codes étoile' }, { key: 'rooms', label: 'Conférences' }]} />
      {tab === 'sounds' && <Sounds />}
      {tab === 'moh' && <CrudSection<Moh> title="Classes de musique d'attente" url="/moh-classes" queryKey="moh-classes" module="moh"
        columns={[{ label: 'Nom', render: (m) => m.name, mono: true }, { label: 'Usage', render: (m) => ({ hold: 'Attente', transfer: 'Transfert', parking: 'Parking' } as Record<string, string>)[m.usage] }, { label: 'Source', render: (m) => (m.mode === 'stream' ? m.streamUrl : `${m.soundIds.length} morceau(x)`) }]}
        fields={mohFields} defaults={{ mode: 'files', sort: 'alpha', usage: 'hold', soundIds: [] }} wide />}
      {tab === 'transfer' && <TransferSettings />}
      {tab === 'codes' && <FeatureCodes />}
      {tab === 'rooms' && <CrudSection<Room> title="Salles de conférence" url="/conference-rooms" queryKey="conference-rooms" module="feature_codes"
        columns={[{ label: 'Numéro', render: (r) => r.number, mono: true }, { label: 'Nom', render: (r) => <b>{r.name}</b> }, { label: 'PIN', render: (r) => (r.pin ? 'Oui' : 'Non') }, { label: 'Participants max.', render: (r) => r.maxMembers }]}
        fields={[{ key: 'number', label: 'Numéro', type: 'text', mono: true }, { key: 'name', label: 'Nom', type: 'text' }, { key: 'pin', label: 'PIN participant', type: 'text', nullable: true, mono: true }, { key: 'adminPin', label: 'PIN animateur', type: 'text', nullable: true, mono: true }, { key: 'maxMembers', label: 'Participants max.', type: 'number', min: 2 }]}
        defaults={{ maxMembers: 20 }} />}
    </div>
  );
}
