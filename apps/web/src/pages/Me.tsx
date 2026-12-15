import { useEffect, useState } from 'react';
import type { Forwards } from '@astrapbx/shared';
import { api } from '../lib/api';
import { useApi, useAction } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { fmtDate, fmtDuration, fmtPhone } from '../lib/format';
import { ForwardsEditor } from './ExtensionDetail';
import { Badge, Button, Card, Check, Empty, Input, Modal, PageHeader, Spinner, Table, Td, statusLabel, statusTone } from '../components/ui';

type VmMsg = { id: string; folder: string; from: string; fromName: string; receivedAt: string; durationSec: number; transcription?: string };
type MyCall = { id: string; startedAt: string; direction: string; peer: string; peerName: string; status: string; durationSec: number };
type MyQueue = { id: string; name: string; number: string; loggedIn: boolean; dynamic: boolean };

/** Portail « Mon poste » (self-service) : renvois, ne pas déranger, messagerie, historique, files, mobile. */
export default function Me() {
  const { me } = useAuth();
  if (!me?.extension) return <Empty>Votre compte n'est relié à aucune extension.</Empty>;
  return <Portal />;
}

function Portal() {
  const { me } = useAuth();
  const info = useApi<{ extension: string; name: string; dnd: boolean; voicemail: { new: number; old: number } | null }>(['me'], '/me');
  const fw = useApi<Forwards>(['me-forwards'], '/me/forwards');
  const vm = useApi<VmMsg[]>(['me-vm'], '/me/voicemail');
  const cdr = useApi<MyCall[]>(['me-cdr'], '/me/cdr?limit=30');
  const queues = useApi<MyQueue[]>(['me-queues'], '/me/queues');
  const [forwards, setForwards] = useState<Forwards | null>(null);
  const [prov, setProv] = useState<{ qr: string; endpoint: string; expiresAt: string } | null>(null);
  const [password, setPassword] = useState({ current: '', next: '' });
  const [playing, setPlaying] = useState<string | null>(null);
  useEffect(() => { if (fw.data) setForwards(fw.data); }, [fw.data]);
  const saveFw = useAction((f: Forwards) => api.put('/me/forwards', f), { success: 'Renvois mis à jour', invalidate: [['me-forwards']] });
  const dnd = useAction((enabled: boolean) => api.put('/me/dnd', { enabled }), { success: (r: unknown) => ((r as { enabled: boolean }).enabled ? 'Ne pas déranger activé' : 'Ne pas déranger désactivé'), invalidate: [['me']] });
  const delVm = useAction((id: string) => api.del(`/me/voicemail/${encodeURIComponent(id)}`), { success: 'Message supprimé', invalidate: [['me-vm'], ['me']] });
  const queue = useAction(({ id, loggedIn }: { id: string; loggedIn: boolean }) => api.put(`/me/queues/${encodeURIComponent(id)}`, { loggedIn }), { invalidate: [['me-queues']] });
  const provision = useAction(() => api.post<NonNullable<typeof prov>>('/me/provision'), { onSuccess: setProv });
  const pw = useAction((b: typeof password) => api.post('/auth/password', b), { success: 'Mot de passe changé', onSuccess: () => setPassword({ current: '', next: '' }) });

  if (!me?.extension || info.isLoading) return <Spinner />;
  return (
    <div className="space-y-6">
      <PageHeader title={`Mon poste ${me.extension.number}`} subtitle={me.extension.name} actions={<Button variant="primary" onClick={() => provision.mutate(undefined)}>Configurer AsterPhone sur mon mobile</Button>} />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card title="Disponibilité">
          <Check label="Ne pas déranger (les appels vont directement à la messagerie)" checked={!!info.data?.dnd} onChange={(v) => dnd.mutate(v)} />
          {!!queues.data?.length && <div className="mt-4"><h3 className="mb-2 font-semibold">Mes files d'attente</h3>
            <ul className="space-y-2">{queues.data.map((q) => <li key={q.id} className="flex items-center justify-between"><span>File <span className="font-mono">{q.number}</span> · {q.name}</span>{q.dynamic ? <Button size="sm" onClick={() => queue.mutate({ id: q.id, loggedIn: !q.loggedIn })}>{q.loggedIn ? 'Me déconnecter' : 'Me connecter'}</Button> : <Badge tone="green">Membre permanent</Badge>}</li>)}</ul></div>}
        </Card>
        <Card title="Renvois">{forwards && <><ForwardsEditor value={forwards} onChange={setForwards} /><div className="mt-4 flex justify-end"><Button variant="primary" loading={saveFw.isPending} onClick={() => saveFw.mutate(forwards)}>Enregistrer</Button></div></>}</Card>
      </div>
      <Card title={`Messagerie vocale${info.data?.voicemail ? ` · ${info.data.voicemail.new} nouveau(x)` : ''}`} padded={false}>
        <Table head={['', 'De', 'Reçu', 'Durée', '']} empty={!vm.data?.length && <Empty>Aucun message.</Empty>}>
          {vm.data?.map((m) => <tr key={m.id} className="border-t border-slate-100 dark:border-slate-800">
            <Td>{m.folder === 'INBOX' ? <Badge tone="blue">Nouveau</Badge> : <Badge>Écouté</Badge>}</Td>
            <Td><b>{m.fromName || fmtPhone(m.from)}</b> <span className="font-mono text-slate-500">{fmtPhone(m.from)}</span>{m.transcription && <div className="text-[14px] italic text-slate-500">« {m.transcription} »</div>}</Td>
            <Td>{fmtDate(m.receivedAt)}</Td><Td mono>{fmtDuration(m.durationSec)}</Td>
            <Td className="whitespace-nowrap text-right">{playing === m.id ? <audio controls autoPlay src={`/api/v1/me/voicemail/${encodeURIComponent(m.id)}/audio`} className="inline h-9" /> : <Button size="sm" onClick={() => setPlaying(m.id)}>Écouter</Button>}<Button size="sm" variant="ghostDanger" onClick={() => delVm.mutate(m.id)}>Supprimer</Button></Td>
          </tr>)}
        </Table>
      </Card>
      <Card title="Mes derniers appels" padded={false}>
        <Table head={['Date', 'Sens', 'Numéro', 'Durée', 'Statut']} empty={!cdr.data?.length && <Empty>Aucun appel.</Empty>}>
          {cdr.data?.map((c) => <tr key={c.id} className="border-t border-slate-100 dark:border-slate-800"><Td>{fmtDate(c.startedAt)}</Td><Td>{c.direction === 'in' ? 'Reçu' : 'Émis'}</Td><Td><span className="font-mono">{fmtPhone(c.peer)}</span> {c.peerName}</Td><Td mono>{fmtDuration(c.durationSec)}</Td><Td><Badge tone={statusTone(c.status)}>{({ transferred: 'Transféré', answered_elsewhere: 'Pris par un collègue' } as Record<string, string>)[c.status] ?? statusLabel(c.status)}</Badge></Td></tr>)}
        </Table>
      </Card>
      <Card title="Mot de passe de la console">
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); pw.mutate(password); }}>
          <label className="text-[14px] font-medium">Actuel<Input type="password" autoComplete="current-password" className="mt-1 w-56" value={password.current} onChange={(e) => setPassword({ ...password, current: e.target.value })} /></label>
          <label className="text-[14px] font-medium">Nouveau (12 caractères min.)<Input type="password" autoComplete="new-password" minLength={12} className="mt-1 w-56" value={password.next} onChange={(e) => setPassword({ ...password, next: e.target.value })} /></label>
          <Button type="submit" loading={pw.isPending}>Changer</Button>
        </form>
      </Card>
      <Modal open={!!prov} onClose={() => setProv(null)} title="Scannez avec AsterPhone" footer={<Button variant="primary" onClick={() => setProv(null)}>Terminé</Button>}>
        {prov && <div className="text-center"><img src={prov.qr} alt="QR code de configuration AsterPhone" className="mx-auto h-72 w-72 rounded-lg bg-white p-2" /><p className="mt-3">Ouvrez AsterPhone, touchez « Scanner un QR code ». Valable jusqu'à {new Date(prov.expiresAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}, une seule fois.</p></div>}
      </Modal>
    </div>
  );
}
