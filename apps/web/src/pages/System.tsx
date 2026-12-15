import { useEffect, useState } from 'react';
import { actions, modules, type Settings } from '@astrapbx/shared';
import { api } from '../lib/api';
import { useApi, useAction } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { bytes, fmtDate } from '../lib/format';
import { EditModal, FormFields, type FieldSpec } from '../components/Form';
import { Alert, Badge, Button, Card, Empty, Modal, PageHeader, Spinner, Table, Tabs, Td } from '../components/ui';

type Tab = 'install' | 'versions' | 'settings' | 'users' | 'roles' | 'audit' | 'backups' | 'security';
type Check = { id: string; label: string; status: 'ok' | 'warn' | 'fail' | 'info'; detail?: string };
type Install = { report: { generatedAt: string; host?: string; mode?: string; installDir?: string; checks?: Check[]; ports?: Record<string, number>; choices?: Record<string, string>; services?: { name: string; status: string }[] } | null; installDir: string; asterisk: { mode: string; connected: boolean; version: string | null } };
type Version = { id: number; createdAt: string; status: string; comment: string | null; author: string; changes: number };
type User = { id: number; email: string; name: string; active: boolean; totpEnabled: boolean; lastLoginAt: string | null; role: { key: string; name: string }; extension: string | null; departmentIds: number[] };
type Role = { id: number; key: string; name: string; builtin: boolean; permissions: Record<string, unknown> };
type Audit = { id: number; userName: string | null; action: string; object: string; objectId: string | null; before: unknown; after: unknown; ip: string | null; createdAt: string };
const tone = { ok: 'green', warn: 'amber', fail: 'red', info: 'gray' } as const;
const moduleLabels: Record<string, string> = { dashboard: 'Tableau de bord', live: 'Supervision en direct', extensions: 'Extensions', devices: 'Appareils', trunks: 'Trunks', routes: 'Routes', calendars: 'Calendriers', ivr: 'SVI', queues: 'Files', ring_groups: "Groupes d'appel", voicemail: 'Messagerie', sounds: 'Sons', moh: "Musiques d'attente", feature_codes: 'Codes étoile', cdr: 'Historique', recordings: 'Enregistrements', config: 'Application de la config', system: 'Système', users: 'Utilisateurs', audit: 'Audit', backups: 'Sauvegardes' };
const actionLabels: Record<string, string> = { read: 'Lire', create: 'Créer', update: 'Modifier', delete: 'Supprimer' };

function InstallTab() {
  const q = useApi<Install>(['install'], '/system/install');
  const push = useApi<{ configured: boolean; recent: { type: string; at: number; ok: boolean; token: string; error?: string }[] }>(['push'], '/system/push');
  if (q.isLoading || !q.data) return <Spinner />;
  const r = q.data.report;
  return (
    <div className="space-y-4">
      <Card title="Asterisk">
        <p className="flex items-center gap-2"><Badge tone={q.data.asterisk.connected ? 'green' : 'red'}>{q.data.asterisk.connected ? 'Connecté' : 'Non connecté'}</Badge> mode {q.data.asterisk.mode}{q.data.asterisk.version && <span className="font-mono text-[14px] text-slate-500">{q.data.asterisk.version}</span>}</p>
        <p className="mt-2 text-[14px] text-slate-500">Dossier d'installation : <span className="font-mono">{q.data.installDir}</span></p>
      </Card>
      <Card title="Rapport d'installation">
        {!r ? <Empty>Aucun rapport : la console n'a pas été installée par le script <span className="font-mono">install.sh</span> (développement).</Empty> : <>
          <p className="text-[14px] text-slate-500">Généré le {fmtDate(r.generatedAt)}{r.host && ` sur ${r.host}`}{r.mode && ` · mode ${r.mode}`}</p>
          <ul className="mt-3 space-y-2">{r.checks?.map((c) => <li key={c.id} className="flex items-start gap-3"><Badge tone={tone[c.status]}>{({ ok: 'OK', warn: 'Attention', fail: 'Échec', info: 'Info' })[c.status]}</Badge><span>{c.label}{c.detail && <span className="block text-[14px] text-slate-500">{c.detail}</span>}</span></li>)}</ul>
          {r.ports && <div className="mt-4"><h3 className="font-semibold">Ports retenus</h3><p className="font-mono text-[14px]">{Object.entries(r.ports).map(([k, v]) => `${k} ${v}`).join(' · ')}</p></div>}
          {r.choices && <div className="mt-3"><h3 className="font-semibold">Choix</h3><ul className="text-[14px]">{Object.entries(r.choices).map(([k, v]) => <li key={k}>{k} : {v}</li>)}</ul></div>}
        </>}
      </Card>
      <Card title="Notifications push (AsterPhone)">
        <p><Badge tone={push.data?.configured ? 'green' : 'amber'}>{push.data?.configured ? 'Firebase configuré' : 'Firebase non configuré'}</Badge></p>
        {!push.data?.configured && <p className="mt-2 text-[14px] text-slate-500">Déposez le compte de service Firebase dans <span className="font-mono">/opt/astrapbx/secrets/firebase.json</span> pour réveiller les mobiles à l'arrivée d'un appel.</p>}
        <ul className="mt-3 space-y-1 text-[14px]">{push.data?.recent.map((p, i) => <li key={i}><Badge tone={p.ok ? 'green' : 'red'}>{p.type}</Badge> {new Date(p.at).toLocaleString('fr-FR')} · {p.token}{p.error && ` · ${p.error}`}</li>)}</ul>
      </Card>
    </div>
  );
}

function VersionsTab() {
  const { can } = useAuth();
  const q = useApi<Version[]>(['versions'], '/config/versions');
  const [view, setView] = useState<number | null>(null);
  const files = useApi<{ files: Record<string, string> }>(['version-files', view], view ? `/config/versions/${view}/files` : null);
  const [file, setFile] = useState('');
  const rollback = useAction((v: number) => api.post<{ version: number }>(`/config/rollback/${v}`), { success: (r) => `Retour arrière effectué (version ${r.version})`, invalidate: [['versions']] });
  return (
    <Card title="Versions de la configuration" padded={false}>
      <Table head={['Version', 'Date', 'Auteur', 'Changements', 'Commentaire', 'État', '']} empty={!q.data?.length && <Empty>Aucune version appliquée.</Empty>}>
        {q.data?.map((v, i) => (
          <tr key={v.id} className="border-t border-slate-100 dark:border-slate-800">
            <Td mono>v{v.id}</Td><Td>{fmtDate(v.createdAt)}</Td><Td>{v.author}</Td><Td>{v.changes}</Td><Td>{v.comment ?? '—'}</Td>
            <Td><Badge tone={v.status === 'applied' ? (i === 0 ? 'green' : 'gray') : v.status === 'failed' ? 'red' : 'amber'}>{i === 0 && v.status === 'applied' ? 'En service' : v.status === 'applied' ? 'Appliquée' : v.status === 'failed' ? 'Échec, restaurée' : v.status}</Badge></Td>
            <Td className="whitespace-nowrap text-right"><Button size="sm" variant="ghost" onClick={() => { setView(v.id); setFile(''); }}>Fichiers</Button>{i > 0 && v.status === 'applied' && can('config', 'update') && <Button size="sm" variant="ghost" onClick={() => confirm(`Revenir à la version ${v.id} ? La configuration actuelle sera remplacée (une nouvelle version est créée).`) && rollback.mutate(v.id)}>Revenir à cette version</Button>}</Td>
          </tr>
        ))}
      </Table>
      <Modal open={!!view} onClose={() => setView(null)} title={`Fichiers générés · v${view}`} wide footer={<Button variant="primary" onClick={() => setView(null)}>Fermer</Button>}>
        {!files.data ? <Spinner /> : <div className="grid grid-cols-[220px_1fr] gap-4">
          <ul className="space-y-1">{Object.keys(files.data.files).sort().map((f) => <li key={f}><button type="button" className={`w-full rounded px-2 py-1 text-left font-mono text-[13px] ${file === f ? 'bg-brand-50 font-semibold dark:bg-brand-900/40' : 'hover:bg-slate-100 dark:hover:bg-slate-800'}`} onClick={() => setFile(f)}>{f}</button></li>)}</ul>
          <pre className="max-h-[60vh] overflow-auto rounded-lg bg-slate-950 p-3 text-[12px] text-slate-100">{file ? files.data.files[file] : 'Choisissez un fichier.'}</pre>
        </div>}
      </Modal>
    </Card>
  );
}

const settingsFields: FieldSpec[] = [
  { key: 'serverName', label: 'Nom du serveur', type: 'text' }, { key: 'publicHost', label: 'Nom public (DNS)', type: 'text', mono: true, hint: 'Utilisé dans les QR codes et par AsterPhone' },
  { key: 'timezone', label: 'Fuseau horaire', type: 'text' }, { key: 'language', label: 'Langue des annonces', type: 'select', options: [{ value: 'fr', label: 'Français' }, { value: 'en', label: 'Anglais' }] },
  { key: 'extensionRange.from', label: 'Plage des extensions : de', type: 'number' }, { key: 'extensionRange.to', label: 'à', type: 'number' },
  { key: 'sip.udpPort', label: 'Port SIP UDP/TCP', type: 'number' }, { key: 'sip.tlsPort', label: 'Port SIP TLS', type: 'number' },
  { key: 'sip.rtpStart', label: 'RTP : premier port', type: 'number' }, { key: 'sip.rtpEnd', label: 'RTP : dernier port', type: 'number' },
  { key: 'sip.externalIp', label: 'IP publique (NAT)', type: 'text', mono: true, hint: 'Vide si le serveur a une IP publique' },
  { key: 'stun', label: 'Serveurs STUN (pour AsterPhone)', type: 'list', placeholder: 'stun:stun.exemple.fr:3478' },
  { key: 'smtp.host', label: 'SMTP : serveur', type: 'text', mono: true }, { key: 'smtp.port', label: 'SMTP : port', type: 'number' },
  { key: 'smtp.user', label: 'SMTP : identifiant', type: 'text' }, { key: 'smtp.from', label: 'Adresse d’expédition', type: 'email' },
  { key: 'firewall.banAfterFailures', label: 'Bannir une IP après N échecs SIP', type: 'number' }, { key: 'firewall.windowSec', label: 'sur une fenêtre de (s)', type: 'number' },
  { key: 'firewall.allowList', label: 'IP jamais bannies', type: 'list', placeholder: '192.168.1.0/24' },
  { key: 'retention.cdrDays', label: 'Conservation de l’historique (jours)', type: 'number' }, { key: 'retention.recordingsDays', label: 'Conservation des enregistrements (jours)', type: 'number' },
  { key: 'retention.voicemailDays', label: 'Conservation des messages vocaux (jours)', type: 'number' },
  { key: 'sessionIdleMinutes', label: 'Déconnexion après inactivité (min)', type: 'number', min: 5, max: 480 },
  { key: 'mobilePolicy.minAppVersion', label: 'AsterPhone : version minimale', type: 'text', mono: true },
  { key: 'mobilePolicy.conference', label: 'AsterPhone : conférence à trois autorisée', type: 'bool' },
  { key: 'mobilePolicy.externalTransfer', label: 'AsterPhone : transfert vers l’extérieur autorisé', type: 'bool' },
  { key: 'mobilePolicy.lockedSettings', label: 'AsterPhone : réglages verrouillés', type: 'multi', options: ['transport', 'srtp', 'codecs', 'stun', 'ringtone'].map((v) => ({ value: v, label: v })) },
];
function SettingsTab() {
  const { can } = useAuth();
  const q = useApi<Settings>(['settings'], '/settings');
  const [v, setV] = useState<Record<string, unknown>>({});
  useEffect(() => { if (q.data) setV(q.data as unknown as Record<string, unknown>); }, [q.data]);
  const save = useAction((b: Record<string, unknown>) => api.put('/settings', b), { success: 'Réglages enregistrés (à appliquer)', invalidate: [['settings']] });
  if (!q.data) return <Spinner />;
  return <Card title="Réglages généraux"><FormFields fields={settingsFields} value={v} onChange={setV} />{can('system', 'update') && <div className="mt-4 flex justify-end"><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(v)}>Enregistrer</Button></div>}</Card>;
}

function UsersTab() {
  const { can, me } = useAuth();
  const q = useApi<User[]>(['users'], '/users');
  const roles = useApi<{ roles: Role[] }>(['roles'], '/roles');
  const [edit, setEdit] = useState<{ id: number | null; initial: Record<string, unknown> } | null>(null);
  const del = useAction((id: number) => api.del(`/users/${id}`), { success: 'Utilisateur supprimé', invalidate: [['users']] });
  const resetTotp = useAction((id: number) => api.patch(`/users/${id}`, { resetTotp: true }), { success: 'Double authentification réinitialisée', invalidate: [['users']] });
  const fields: FieldSpec[] = [
    { key: 'name', label: 'Nom', type: 'text' }, { key: 'email', label: 'Email (identifiant)', type: 'email' },
    { key: 'password', label: edit?.id ? 'Nouveau mot de passe (facultatif)' : 'Mot de passe', type: 'password', hint: '12 caractères minimum' },
    { key: 'roleKey', label: 'Rôle', type: 'select', options: roles.data?.roles.map((r) => ({ value: r.key, label: r.name })) ?? [] },
    { key: 'extensionNumber', label: 'Extension (portail « Mon poste »)', type: 'text', nullable: true, mono: true },
    { key: 'departmentIds', label: 'Services (périmètre des superviseurs)', type: 'refs', url: '/departments', queryKey: 'departments' },
    { key: 'active', label: 'Compte actif', type: 'bool' },
  ];
  return (
    <Card title="Utilisateurs de la console" padded={false} actions={can('users', 'create') && <Button variant="primary" onClick={() => setEdit({ id: null, initial: { roleKey: 'admin_telephonie', active: true, departmentIds: [] } })}>Ajouter</Button>}>
      <Table head={['Nom', 'Rôle', 'Extension', '2FA', 'Dernière connexion', '']}>
        {q.data?.map((u) => (
          <tr key={u.id} className="border-t border-slate-100 dark:border-slate-800">
            <Td><b>{u.name}</b>{!u.active && <Badge className="ml-2">désactivé</Badge>}<div className="text-[13px] text-slate-500">{u.email}</div></Td>
            <Td>{u.role.name}</Td><Td mono>{u.extension ?? '—'}</Td>
            <Td>{u.totpEnabled ? <Badge tone="green">Activée</Badge> : <Badge tone="amber">Non</Badge>}</Td><Td>{fmtDate(u.lastLoginAt)}</Td>
            <Td className="whitespace-nowrap text-right">{can('users', 'update') && <><Button size="sm" variant="ghost" onClick={() => setEdit({ id: u.id, initial: { name: u.name, email: u.email, roleKey: u.role.key, extensionNumber: u.extension, departmentIds: u.departmentIds, active: u.active } })}>Modifier</Button>{u.totpEnabled && <Button size="sm" variant="ghost" onClick={() => confirm(`Réinitialiser la double authentification de ${u.name} ?`) && resetTotp.mutate(u.id)}>Réinit. 2FA</Button>}</>}
              {can('users', 'delete') && u.id !== me?.id && <Button size="sm" variant="ghost" className="text-red-600" onClick={() => confirm(`Supprimer ${u.name} ?`) && del.mutate(u.id)}>Supprimer</Button>}</Td>
          </tr>
        ))}
      </Table>
      <EditModal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? "Modifier l'utilisateur" : 'Nouvel utilisateur'} fields={fields} initial={edit?.initial ?? {}} url="/users" id={edit?.id} invalidate={['users']} />
    </Card>
  );
}

function RolesTab() {
  const { can } = useAuth();
  const q = useApi<{ roles: Role[] }>(['roles'], '/roles');
  const [sel, setSel] = useState<Role | null>(null);
  const save = useAction((r: Role) => (r.id ? api.patch(`/roles/${r.id}`, { name: r.name, permissions: r.permissions }) : api.post('/roles', r)), { success: 'Rôle enregistré', invalidate: [['roles']], onSuccess: () => setSel(null) });
  const perms = (sel?.permissions ?? {}) as Record<string, string[] | boolean>;
  const toggle = (m: string, a: string) => { if (!sel) return; const cur = (perms[m] as string[] | undefined) ?? []; setSel({ ...sel, permissions: { ...perms, [m]: cur.includes(a) ? cur.filter((x) => x !== a) : [...cur, a] } }); };
  return (
    <div className="space-y-4">
      <Card title="Rôles" padded={false} actions={can('users', 'create') && <Button variant="primary" onClick={() => setSel({ id: 0, key: '', name: 'Nouveau rôle', builtin: false, permissions: { dashboard: ['read'] } })}>Nouveau rôle</Button>}>
        <Table head={['Rôle', 'Type', '']}>{q.data?.roles.map((r) => <tr key={r.id} className="border-t border-slate-100 dark:border-slate-800"><Td><b>{r.name}</b> <span className="font-mono text-[13px] text-slate-500">{r.key}</span></Td><Td>{r.builtin ? <Badge>Intégré</Badge> : <Badge tone="blue">Personnalisé</Badge>}</Td><Td className="text-right">{r.key !== 'superadmin' && can('users', 'update') && <Button size="sm" variant="ghost" onClick={() => setSel(structuredClone(r))}>Permissions</Button>}</Td></tr>)}</Table>
      </Card>
      <Modal open={!!sel} onClose={() => setSel(null)} title={sel?.id ? `Permissions · ${sel.name}` : 'Nouveau rôle'} wide footer={<><Button onClick={() => setSel(null)}>Annuler</Button><Button variant="primary" loading={save.isPending} onClick={() => sel && save.mutate(sel)}>Enregistrer</Button></>}>
        {sel && <>
          {!sel.id && <div className="mb-4 grid grid-cols-2 gap-3"><label className="text-[14px] font-medium">Nom<input className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-900" value={sel.name} onChange={(e) => setSel({ ...sel, name: e.target.value })} /></label><label className="text-[14px] font-medium">Clé technique<input className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono dark:border-slate-700 dark:bg-slate-900" value={sel.key} onChange={(e) => setSel({ ...sel, key: e.target.value })} placeholder="standardiste" /></label></div>}
          <Table head={['Module', ...actions.map((a) => actionLabels[a])]}>
            {modules.map((m) => <tr key={m} className="border-t border-slate-100 dark:border-slate-800"><Td>{moduleLabels[m] ?? m}</Td>{actions.map((a) => <Td key={a}><input type="checkbox" className="h-5 w-5" aria-label={`${moduleLabels[m]} ${actionLabels[a]}`} checked={((perms[m] as string[] | undefined) ?? []).includes(a)} onChange={() => toggle(m, a)} /></Td>)}</tr>)}
          </Table>
          <div className="mt-3 flex gap-6">
            <label className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={!!perms.live_spy} onChange={(e) => setSel({ ...sel, permissions: { ...perms, live_spy: e.target.checked } })} /> Écoute discrète des appels</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={!!perms.scoped} onChange={(e) => setSel({ ...sel, permissions: { ...perms, scoped: e.target.checked } })} /> Limité aux services de l'utilisateur</label>
          </div>
        </>}
      </Modal>
    </div>
  );
}

function AuditTab() {
  const [page, setPage] = useState(1);
  const [object, setObject] = useState('');
  const q = useApi<{ total: number; rows: Audit[] }>(['audit', page, object], `/audit?page=${page}${object ? `&object=${object}` : ''}`);
  const [sel, setSel] = useState<Audit | null>(null);
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / 50)) : 1;
  return (
    <Card title="Journal d'audit" padded={false} actions={<input aria-label="Filtrer par objet" className="h-9 rounded-lg border border-slate-300 px-3 dark:border-slate-700 dark:bg-slate-900" placeholder="Objet (ex. extensions)" value={object} onChange={(e) => { setObject(e.target.value.trim()); setPage(1); }} />}>
      <Table head={['Date', 'Utilisateur', 'Action', 'Objet', 'IP', '']}>
        {q.data?.rows.map((a) => <tr key={a.id} className="border-t border-slate-100 dark:border-slate-800"><Td>{fmtDate(a.createdAt)}</Td><Td>{a.userName ?? 'système'}</Td><Td><b>{a.action}</b></Td><Td mono>{a.object}{a.objectId && ` #${a.objectId}`}</Td><Td mono>{a.ip ?? '—'}</Td><Td className="text-right">{(a.before != null || a.after != null) && <Button size="sm" variant="ghost" onClick={() => setSel(a)}>Détail</Button>}</Td></tr>)}
      </Table>
      {pages > 1 && <div className="flex items-center justify-end gap-2 px-5 py-3"><Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Précédent</Button><span className="text-[14px]">Page {page} / {pages}</span><Button size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Suivant</Button></div>}
      <Modal open={!!sel} onClose={() => setSel(null)} title="Détail" wide footer={<Button variant="primary" onClick={() => setSel(null)}>Fermer</Button>}>
        <div className="grid grid-cols-2 gap-4"><div><h3 className="mb-1 font-semibold">Avant</h3><pre className="max-h-96 overflow-auto rounded bg-slate-100 p-2 text-[12px] dark:bg-slate-800">{JSON.stringify(sel?.before, null, 2)}</pre></div><div><h3 className="mb-1 font-semibold">Après</h3><pre className="max-h-96 overflow-auto rounded bg-slate-100 p-2 text-[12px] dark:bg-slate-800">{JSON.stringify(sel?.after, null, 2)}</pre></div></div>
      </Modal>
    </Card>
  );
}

function BackupsTab() {
  const { can } = useAuth();
  const q = useApi<{ name: string; sizeBytes: number; createdAt: string }[]>(['backups'], '/backups');
  const make = useAction(() => api.post('/backups'), { success: 'Sauvegarde créée', invalidate: [['backups']] });
  return (
    <Card title="Sauvegardes" padded={false} actions={can('backups', 'create') && <Button variant="primary" loading={make.isPending} onClick={() => make.mutate(undefined)}>Sauvegarder maintenant</Button>}>
      <Table head={['Fichier', 'Taille', 'Date', '']} empty={!q.data?.length && <Empty>Aucune sauvegarde. Une sauvegarde automatique est faite chaque nuit.</Empty>}>
        {q.data?.map((b) => <tr key={b.name} className="border-t border-slate-100 dark:border-slate-800"><Td mono>{b.name}</Td><Td>{bytes(b.sizeBytes)}</Td><Td>{fmtDate(b.createdAt)}</Td><Td className="text-right"><a className="font-medium text-brand-700 hover:underline dark:text-brand-100" href={`/api/v1/backups/${encodeURIComponent(b.name)}`}>Télécharger</a></Td></tr>)}
      </Table>
      <p className="px-5 py-3 text-[14px] text-slate-500">Contenu : base de données, sons, messagerie, enregistrements et fichiers générés. Restauration : <span className="font-mono">/opt/astrapbx/bin/astrapbx restore &lt;fichier&gt;</span>.</p>
    </Card>
  );
}

function SecurityTab() {
  const { can } = useAuth();
  const q = useApi<{ ip: string; reason: string; failures: number; bannedAt: string; expiresAt: string | null }[]>(['bans'], '/firewall/bans');
  const unban = useAction((ip: string) => api.del(`/firewall/bans/${encodeURIComponent(ip)}`), { success: 'Adresse débloquée', invalidate: [['bans']] });
  return (
    <Card title="Adresses bloquées par le pare-feu" padded={false}>
      <Table head={['Adresse', 'Motif', 'Échecs', 'Bloquée le', 'Jusqu’au', '']} empty={!q.data?.length && <Empty>Aucune adresse bloquée.</Empty>}>
        {q.data?.map((b) => <tr key={b.ip} className="border-t border-slate-100 dark:border-slate-800"><Td mono>{b.ip}</Td><Td>{b.reason}</Td><Td>{b.failures}</Td><Td>{fmtDate(b.bannedAt)}</Td><Td>{b.expiresAt ? fmtDate(b.expiresAt) : 'Permanent'}</Td><Td className="text-right">{can('system', 'update') && <Button size="sm" variant="ghost" onClick={() => unban.mutate(b.ip)}>Débloquer</Button>}</Td></tr>)}
      </Table>
      <div className="p-5"><Alert tone="blue">Le blocage passe par une chaîne dédiée ASTRAPBX du pare-feu de l'hôte : les règles existantes ne sont jamais modifiées.</Alert></div>
    </Card>
  );
}

export default function System() {
  const { can } = useAuth();
  const [tab, setTab] = useState<Tab>('install');
  const tabs = ([
    { key: 'install', label: 'Installation', ok: can('system') }, { key: 'versions', label: 'Versions', ok: can('config') }, { key: 'settings', label: 'Réglages', ok: can('system') },
    { key: 'users', label: 'Utilisateurs', ok: can('users') }, { key: 'roles', label: 'Rôles', ok: can('users') }, { key: 'audit', label: 'Audit', ok: can('audit') },
    { key: 'backups', label: 'Sauvegardes', ok: can('backups') }, { key: 'security', label: 'Pare-feu', ok: can('system') },
  ] as { key: Tab; label: string; ok: boolean }[]).filter((t) => t.ok);
  useEffect(() => { if (tabs.length && !tabs.some((t) => t.key === tab)) setTab(tabs[0]!.key); }, [tabs, tab]);
  return (
    <div className="space-y-4">
      <PageHeader title="Système et installation" subtitle="État du serveur, versions de la configuration, comptes et sécurité." />
      <Tabs<Tab> value={tab} onChange={setTab} tabs={tabs} />
      {tab === 'install' && <InstallTab />}{tab === 'versions' && <VersionsTab />}{tab === 'settings' && <SettingsTab />}{tab === 'users' && <UsersTab />}
      {tab === 'roles' && <RolesTab />}{tab === 'audit' && <AuditTab />}{tab === 'backups' && <BackupsTab />}{tab === 'security' && <SecurityTab />}
    </div>
  );
}
