import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { callClasses, callClassLabels, codecs, transports, type Forwards } from '@astrapbx/shared';
import { api } from '../lib/api';
import { useApi, useAction, type ExtensionRow } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { fmtDate, relTime, since } from '../lib/format';
import { useTick } from '../lib/live';
import { FormFields, type FieldSpec } from '../components/Form';
import { Alert, Badge, Button, Card, Check, Dot, Input, Modal, PageHeader, Spinner, Table, Tabs, Td, statusLabel, statusTone } from '../components/ui';

type Detail = ExtensionRow & {
  memberships: { queues: { id: number; name: string; number: string; penalty: number; dynamic: boolean }[]; ringGroups: { id: number; name: string; number: string; mode: string }[] };
  history: { id: number; action: string; createdAt: string; userName: string | null }[];
};
type Device = { id: number; type: string; label: string | null; endpoint: string; model: string | null; osVersion: string | null; appVersion: string | null; platform: string | null; lastSeenAt: string | null; revokedAt: string | null; pushReady: boolean; provisioned: boolean; live: { status: string }; createdAt: string };
type Tab = 'general' | 'devices' | 'forwards' | 'voicemail' | 'rights';

const opt = <T extends string>(l: readonly T[], labels?: Record<string, string>) => l.map((v) => ({ value: v, label: labels?.[v] ?? v.toUpperCase() }));

const generalFields: FieldSpec[] = [
  { key: 'number', label: 'Numéro', type: 'text', mono: true },
  { key: 'name', label: 'Nom affiché', type: 'text' },
  { key: 'email', label: 'Email', type: 'email', nullable: true, hint: 'Pour la messagerie et l’envoi du QR code' },
  { key: 'departmentId', label: 'Service', type: 'ref', url: '/departments', queryKey: 'departments' },
  { key: 'transport', label: 'Transport', type: 'select', options: opt(transports) },
  { key: 'maxContacts', label: 'Contacts simultanés', type: 'number', min: 1, max: 10 },
  { key: 'codecs', label: 'Codecs (par ordre de préférence)', type: 'multi', options: opt(codecs) },
  { key: 'srtp', label: 'Chiffrement des médias (SRTP)', type: 'bool' },
  { key: 'callWaiting', label: "Signal d'appel", type: 'bool' },
  { key: 'ringAllDevices', label: 'Faire sonner tous les appareils (poste et mobiles)', type: 'bool' },
  { key: 'dnd', label: 'Ne pas déranger', type: 'bool' },
  { key: 'recording', label: 'Enregistrement', type: 'select', options: [{ value: 'never', label: 'Jamais' }, { value: 'on_demand', label: 'À la demande (*1)' }, { value: 'always', label: 'Toujours' }] },
  { key: 'mohClassId', label: "Musique d'attente", type: 'ref', url: '/moh-classes', queryKey: 'moh-classes' },
  { key: 'rbtSoundId', label: 'Sonnerie de retour (RBT)', type: 'ref', url: '/sounds', queryKey: 'sounds' },
];
const rightsFields: FieldSpec[] = [
  { key: 'callClass', label: "Classe d'appel", type: 'select', options: opt(callClasses, callClassLabels), hint: 'Les numéros d’urgence restent toujours joignables' },
  { key: 'callPin', label: 'Code PIN de déblocage', type: 'text', nullable: true, mono: true, hint: '4 à 8 chiffres, facultatif' },
  { key: 'cli', label: 'Numéro présenté', type: 'text', nullable: true, mono: true, placeholder: 'Numéro principal' },
  { key: 'cliHidden', label: 'Masquer le numéro (appel anonyme)', type: 'bool' },
];

function pick(e: ExtensionRow, keys: FieldSpec[]) { return Object.fromEntries(keys.map((f) => [f.key, (e as unknown as Record<string, unknown>)[f.key]])); }

export default function ExtensionDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { can } = useAuth();
  const q = useApi<Detail>(['extension', id], `/extensions/${id}`);
  const [tab, setTab] = useState<Tab>('general');
  const [form, setForm] = useState<Record<string, unknown>>({});
  useTick();
  useEffect(() => { if (q.data) setForm({ ...pick(q.data, [...generalFields, ...rightsFields]), forwards: q.data.forwards, voicemailEnabled: q.data.voicemailEnabled }); }, [q.data]);
  const save = useAction((b: Record<string, unknown>) => api.patch(`/extensions/${id}`, b), { success: 'Extension enregistrée (à appliquer)', invalidate: [['extension', id], ['extensions']] });
  const del = useAction(() => api.del(`/extensions/${id}`), { success: 'Extension supprimée', invalidate: [['extensions']], onSuccess: () => nav('/extensions') });
  const [secret, setSecret] = useState<{ username: string; password: string } | null>(null);
  const reveal = useAction((regenerate: boolean) => api.post<{ username: string; password: string }>(`/extensions/${id}/sip-password`, { regenerate }), { onSuccess: setSecret });

  if (q.isLoading || !q.data) return <Spinner />;
  const e = q.data;
  const editable = can('extensions', 'update');
  const saveBar = editable && <div className="mt-4 flex justify-end"><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(form)}>Enregistrer</Button></div>;

  return (
    <div>
      <PageHeader breadcrumb={<Link to="/extensions" className="hover:underline">Extensions</Link>} title={<span><span className="font-mono">{e.number}</span> · {e.name}</span>}
        subtitle={<span className="flex items-center gap-2"><Dot tone={statusTone(e.live.status)} />{statusLabel(e.live.status)}{e.department && <> · {e.department.name}</>}</span>}
        actions={<>
          {editable && <Button onClick={() => reveal.mutate(false)}>Identifiants SIP</Button>}
          {can('extensions', 'delete') && <Button variant="ghost" className="text-red-600" onClick={() => confirm(`Supprimer l'extension ${e.number} et ses appareils ?`) && del.mutate()}>Supprimer</Button>}
        </>} />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_340px]">
        <div>
          <Tabs<Tab> value={tab} onChange={setTab} tabs={[{ key: 'general', label: 'Général' }, { key: 'devices', label: `Terminaux et mobiles (${e.devices.length})` }, { key: 'forwards', label: 'Renvois' }, { key: 'voicemail', label: 'Messagerie' }, { key: 'rights', label: "Droits d'appel" }]} />
          <div className="mt-4">
            {tab === 'general' && <Card><FormFields fields={generalFields} value={form} onChange={setForm} />{saveBar}</Card>}
            {tab === 'rights' && <Card><FormFields fields={rightsFields} value={form} onChange={setForm} />{saveBar}</Card>}
            {tab === 'forwards' && <Card><ForwardsEditor value={form.forwards as Forwards} onChange={(f) => setForm({ ...form, forwards: f })} /><p className="mt-3 text-[14px] text-slate-500">Les renvois s'appliquent immédiatement, sans passer par « Appliquer ». L'utilisateur peut aussi les changer par *72 / #72 ou depuis AsterPhone.</p>{saveBar}</Card>}
            {tab === 'voicemail' && <VoicemailTab e={e} form={form} setForm={setForm} saveBar={saveBar} />}
            {tab === 'devices' && <DevicesTab ext={e} />}
          </div>
        </div>
        <div className="space-y-4">
          <Card title="En direct">
            {e.live.call ? <div><Badge tone="blue">En communication</Badge><p className="mt-2">avec <b>{e.live.call.peer.name || e.live.call.peer.num}</b> <span className="font-mono text-slate-500">{e.live.call.peer.num}</span></p><p className="font-mono text-slate-500">{since(e.live.call.since)}</p></div> : <p className="text-slate-500">Aucun appel en cours.</p>}
            <div className="mt-3 space-y-1 text-[14px]">
              {e.live.contacts.map((c, i) => <div key={i} className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60"><div className="font-mono break-all">{c.uri}</div><div className="text-slate-500">{c.userAgent ?? '—'}{c.rttMs != null && ` · ${c.rttMs} ms`}</div></div>)}
              {!e.live.contacts.length && <p className="text-slate-500">Aucun terminal enregistré.</p>}
            </div>
          </Card>
          <Card title="Appartenances">
            {[...e.memberships.queues.map((m) => <div key={`q${m.id}`}><Link className="text-brand-700 hover:underline dark:text-brand-100" to="/queues">File {m.number} · {m.name}</Link>{m.dynamic && <Badge className="ml-2">dynamique</Badge>}</div>),
              ...e.memberships.ringGroups.map((m) => <div key={`g${m.id}`}><Link className="text-brand-700 hover:underline dark:text-brand-100" to="/queues">Groupe {m.number} · {m.name}</Link></div>)]}
            {!e.memberships.queues.length && !e.memberships.ringGroups.length && <p className="text-slate-500">Membre d'aucune file ni groupe.</p>}
          </Card>
          <Card title="Historique des modifications">
            <ul className="space-y-2 text-[14px]">{e.history.map((h) => <li key={h.id}><b>{h.action}</b> · {fmtDate(h.createdAt)}<div className="text-slate-500">{h.userName ?? 'système'}</div></li>)}</ul>
            {!e.history.length && <p className="text-slate-500">Rien pour l'instant.</p>}
          </Card>
        </div>
      </div>
      <Modal open={!!secret} onClose={() => setSecret(null)} title="Identifiants SIP" footer={<><Button onClick={() => confirm('Générer un nouveau mot de passe ? Les terminaux actuels devront être reconfigurés.') && reveal.mutate(true)}>Régénérer</Button><Button variant="primary" onClick={() => setSecret(null)}>Fermer</Button></>}>
        <dl className="grid grid-cols-[140px_1fr] gap-2"><dt className="text-slate-500">Utilisateur</dt><dd className="font-mono">{secret?.username}</dd><dt className="text-slate-500">Mot de passe</dt><dd className="font-mono break-all">{secret?.password}</dd><dt className="text-slate-500">Domaine</dt><dd className="font-mono">{location.hostname}</dd></dl>
        <p className="mt-3 text-[14px] text-slate-500">Consultation enregistrée dans le journal d'audit.</p>
      </Modal>
    </div>
  );
}

export function ForwardsEditor({ value, onChange }: { value: Forwards; onChange: (f: Forwards) => void }) {
  const f = value ?? ({ immediate: { enabled: false }, busy: { enabled: false }, noAnswer: { enabled: false, delaySec: 20 }, unreachable: { enabled: false } } as Forwards);
  const rows: { key: keyof Forwards; label: string }[] = [{ key: 'immediate', label: 'Immédiat (tous les appels)' }, { key: 'busy', label: 'Sur occupation' }, { key: 'noAnswer', label: 'Sur non-réponse' }, { key: 'unreachable', label: 'Si injoignable' }];
  return (
    <div className="space-y-3">
      {rows.map((r) => {
        const v = f[r.key] as { enabled: boolean; destination?: string; delaySec?: number };
        const set = (patch: Partial<typeof v>) => onChange({ ...f, [r.key]: { ...v, ...patch } });
        return (
          <div key={r.key} className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 px-4 py-3 dark:border-slate-700">
            <div className="w-64"><Check label={r.label} checked={v.enabled} onChange={(enabled) => set({ enabled })} /></div>
            <Input aria-label={`Destination ${r.label}`} className="w-56 font-mono" placeholder="Numéro ou vm" value={v.destination ?? ''} disabled={!v.enabled} onChange={(e) => set({ destination: e.target.value.replace(/\s/g, '') })} />
            {r.key === 'noAnswer' && <label className="flex items-center gap-2 text-[14px]">après <Input type="number" className="w-20" min={5} max={120} value={v.delaySec ?? 20} disabled={!v.enabled} onChange={(e) => set({ delaySec: Number(e.target.value) })} /> s</label>}
          </div>
        );
      })}
    </div>
  );
}

function VoicemailTab({ e, form, setForm, saveBar }: { e: Detail; form: Record<string, unknown>; setForm: (f: Record<string, unknown>) => void; saveBar: React.ReactNode }) {
  return (
    <Card>
      <Check label="Messagerie vocale activée" checked={!!form.voicemailEnabled} onChange={(v) => setForm({ ...form, voicemailEnabled: v })} />
      {e.voicemail ? <p className="mt-3">Boîte <span className="font-mono">{e.voicemail.mailbox}</span>{e.voicemail.email && <> · notification à {e.voicemail.email}</>}. <Link to="/voicemail" className="text-brand-700 hover:underline dark:text-brand-100">Gérer la boîte, le PIN et les annonces</Link></p> : <p className="mt-3 text-slate-500">La boîte sera créée à l'enregistrement.</p>}
      {saveBar}
    </Card>
  );
}

function DevicesTab({ ext }: { ext: Detail }) {
  const { can } = useAuth();
  const devices = useApi<Device[]>(['devices', ext.id], `/extensions/${ext.id}/devices`);
  const [prov, setProv] = useState<{ qr: string; link: string; webLink: string; endpoint: string; expiresAt: string; emailed: boolean } | null>(null);
  const [label, setLabel] = useState('');
  const [ask, setAsk] = useState(false);
  const [sendEmail, setSendEmail] = useState(false);
  const provision = useAction((b: { label?: string; sendEmail: boolean }) => api.post<NonNullable<typeof prov>>(`/extensions/${ext.id}/devices/provision`, b), { invalidate: [['devices', ext.id], ['extension', String(ext.id)]], onSuccess: (r) => { setAsk(false); setProv(r); } });
  const revoke = useAction((d: number) => api.del(`/devices/${d}`), { success: 'Appareil révoqué immédiatement', invalidate: [['devices', ext.id]] });
  const notify = useAction(() => api.post(`/devices/notify/${ext.id}`), { success: 'Notification de test envoyée' });
  const list = devices.data?.filter((d) => !d.revokedAt) ?? [];
  const revoked = devices.data?.filter((d) => d.revokedAt) ?? [];
  return (
    <Card title="Terminaux et mobiles" padded={false} actions={<>{can('devices', 'update') && <Button onClick={() => notify.mutate()}>Tester le push</Button>}{can('devices', 'create') && <Button variant="primary" onClick={() => { setLabel(''); setSendEmail(false); setAsk(true); }}>Ajouter un appareil mobile</Button>}</>}>
      <Table head={['Appareil', 'Endpoint', 'État', 'Version', 'Vu', '']} empty={!list.length && <p className="p-6 text-slate-500">Aucun appareil. Ajoutez un mobile : un QR code à scanner avec AsterPhone sera généré.</p>}>
        {list.map((d) => (
          <tr key={d.id} className="border-t border-slate-100 dark:border-slate-800">
            <Td><b>{d.label ?? (d.type === 'mobile' ? 'Mobile' : 'Poste')}</b><div className="text-[13px] text-slate-500">{d.model ?? (d.provisioned ? '' : 'en attente de scan')}{d.osVersion && ` · Android ${d.osVersion}`}</div></Td>
            <Td mono>{d.endpoint}</Td>
            <Td><span className="flex items-center gap-2"><Dot tone={statusTone(d.live.status)} />{statusLabel(d.live.status)}</span>{d.type === 'mobile' && <div className="text-[13px] text-slate-500">{d.pushReady ? 'Push prêt' : 'Push non configuré'}</div>}</Td>
            <Td>{d.appVersion ?? '—'}</Td>
            <Td>{relTime(d.lastSeenAt)}</Td>
            <Td className="text-right">{can('devices', 'delete') && <Button size="sm" variant="ghost" className="text-red-600" onClick={() => confirm(`Révoquer ${d.endpoint} ? L'appareil est déconnecté tout de suite.`) && revoke.mutate(d.id)}>Révoquer</Button>}</Td>
          </tr>
        ))}
      </Table>
      {!!revoked.length && <p className="px-5 py-3 text-[14px] text-slate-500">{revoked.length} appareil(s) révoqué(s) : {revoked.map((d) => d.endpoint).join(', ')}</p>}
      <Modal open={ask} onClose={() => setAsk(false)} title="Ajouter un appareil mobile" footer={<><Button onClick={() => setAsk(false)}>Annuler</Button><Button variant="primary" loading={provision.isPending} onClick={() => provision.mutate({ label: label || undefined, sendEmail })}>Générer le QR code</Button></>}>
        <label className="block text-[14px] font-medium">Nom de l'appareil<Input className="mt-1" value={label} placeholder="Mobile de Karim" onChange={(e) => setLabel(e.target.value)} /></label>
        <div className="mt-3"><Check label={`Envoyer aussi le lien par email${ext.email ? ` (${ext.email})` : ''}`} checked={sendEmail} disabled={!ext.email} onChange={setSendEmail} /></div>
        <p className="mt-3 text-[14px] text-slate-500">Un nouvel endpoint PJSIP ({ext.number}-mob-N) est créé avec ses propres identifiants. Le QR est valable 15 minutes et ne sert qu'une fois.</p>
      </Modal>
      <Modal open={!!prov} onClose={() => setProv(null)} title="Scanner avec AsterPhone" footer={<Button variant="primary" onClick={() => setProv(null)}>Terminé</Button>}>
        {prov && <div className="text-center">
          <img src={prov.qr} alt="QR code de configuration AsterPhone" className="mx-auto h-72 w-72 rounded-lg bg-white p-2" />
          <p className="mt-3">Endpoint <span className="font-mono">{prov.endpoint}</span> · expire à {new Date(prov.expiresAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</p>
          {prov.emailed && <Alert tone="green">Lien envoyé par email.</Alert>}
          <details className="mt-3 text-left text-[13px]"><summary className="cursor-pointer text-slate-500">Lien de configuration</summary><code className="block break-all rounded bg-slate-100 p-2 dark:bg-slate-800">{prov.webLink}</code></details>
        </div>}
      </Modal>
    </Card>
  );
}
