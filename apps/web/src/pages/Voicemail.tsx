import { useState } from 'react';
import { api } from '../lib/api';
import { useApi, useAction } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { fmtDate, fmtDuration, fmtPhone } from '../lib/format';
import { CrudSection, type FieldSpec } from '../components/Form';
import { Badge, Button, Card, Empty, PageHeader, Select, Table, Td } from '../components/ui';

type Box = { id: number; mailbox: string; name: string; email: string | null; extension: { number: string; name: string } | null; shared: boolean; maxMessages: number; purgeDays: number } & Record<string, unknown>;
type Msg = { id: string; folder: 'INBOX' | 'Old'; from: string; fromName: string; receivedAt: string; durationSec: number; transcription?: string };

const fields: FieldSpec[] = [
  { key: 'mailbox', label: 'Numéro de boîte', type: 'text', mono: true },
  { key: 'name', label: 'Nom', type: 'text' },
  { key: 'extensionId', label: 'Extension associée', type: 'ref', url: '/extensions', queryKey: 'extensions' },
  { key: 'pin', label: 'Nouveau code PIN', type: 'text', mono: true, hint: 'Laisser vide pour conserver le code (généré à la création)' },
  { key: 'email', label: 'Notification par email', type: 'email', nullable: true },
  { key: 'maxMessages', label: 'Messages maximum', type: 'number', min: 1 },
  { key: 'maxMessageSec', label: 'Durée maximale d’un message (s)', type: 'number', min: 10 },
  { key: 'purgeDays', label: 'Suppression après (jours, 0 = jamais)', type: 'number', min: 0 },
  { key: 'attachAudio', label: "Joindre l'audio à l'email", type: 'bool' },
  { key: 'deleteAfterEmail', label: "Supprimer après l'envoi par email", type: 'bool' },
  { key: 'transcription', label: 'Transcription en texte (si un moteur est configuré)', type: 'bool' },
  { key: 'shared', label: "Boîte partagée (service, accueil…)", type: 'bool' },
];

const greetings = [{ k: 'unavail', l: 'Absent / non-réponse' }, { k: 'busy', l: 'Occupé' }, { k: 'temp', l: 'Temporaire (prioritaire)' }, { k: 'greet', l: 'Nom' }] as const;

function Messages({ mailbox }: { mailbox: string }) {
  const { can } = useAuth();
  const q = useApi<Msg[]>(['vm-messages', mailbox], `/voicemail/${mailbox}/messages`);
  const g = useApi<Record<string, boolean>>(['vm-greetings', mailbox], `/voicemail/${mailbox}/greetings`);
  const del = useAction((id: string) => api.del(`/voicemail/${mailbox}/messages/${encodeURIComponent(id)}`), { success: 'Message supprimé', invalidate: [['vm-messages', mailbox]] });
  const up = useAction(({ kind, file }: { kind: string; file: File }) => { const f = new FormData(); f.append('file', file); return api.upload(`/voicemail/${mailbox}/greetings/${kind}`, f); }, { success: 'Annonce importée', invalidate: [['vm-greetings', mailbox]] });
  const [playing, setPlaying] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <Card title={`Messages de la boîte ${mailbox}`} padded={false}>
        <Table head={['', 'De', 'Reçu', 'Durée', '']} empty={!q.data?.length && <Empty>Aucun message.</Empty>}>
          {q.data?.map((m) => (
            <tr key={m.id} className="border-t border-slate-100 dark:border-slate-800">
              <Td>{m.folder === 'INBOX' ? <Badge tone="blue">Nouveau</Badge> : <Badge>Écouté</Badge>}</Td>
              <Td><b>{m.fromName || fmtPhone(m.from)}</b> <span className="font-mono text-slate-500">{fmtPhone(m.from)}</span>{m.transcription && <div className="text-[14px] italic text-slate-500">« {m.transcription} »</div>}</Td>
              <Td>{fmtDate(m.receivedAt)}</Td><Td mono>{fmtDuration(m.durationSec)}</Td>
              <Td className="text-right">{playing === m.id ? <audio controls autoPlay src={`/api/v1/voicemail/${mailbox}/messages/${encodeURIComponent(m.id)}/audio`} className="inline h-9" /> : <Button size="sm" onClick={() => setPlaying(m.id)}>Écouter</Button>}
                {can('voicemail', 'delete') && <Button size="sm" variant="ghost" className="text-red-600" onClick={() => confirm('Supprimer ce message ?') && del.mutate(m.id)}>Supprimer</Button>}</Td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="Annonces personnalisées">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {greetings.map((x) => (
            <div key={x.k} className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700">
              <span>{x.l} {g.data?.[x.k] ? <Badge tone="green">Personnalisée</Badge> : <Badge>Par défaut</Badge>}</span>
              {can('voicemail', 'update') && <label className="cursor-pointer text-[14px] font-medium text-brand-700 hover:underline dark:text-brand-100">Importer<input type="file" accept="audio/*" className="sr-only" onChange={(e) => e.target.files?.[0] && up.mutate({ kind: x.k, file: e.target.files[0] })} /></label>}
            </div>
          ))}
        </div>
        <p className="mt-3 text-[14px] text-slate-500">L'utilisateur peut aussi enregistrer ses annonces depuis son poste par *97.</p>
      </Card>
    </div>
  );
}

export default function Voicemail() {
  const boxes = useApi<Box[]>(['voicemail-boxes'], '/voicemail-boxes');
  const [sel, setSel] = useState('');
  return (
    <div className="space-y-6">
      <PageHeader title="Messagerie vocale" subtitle="Boîtes vocales, codes PIN, notifications par email et annonces." />
      <CrudSection<Box> title="Boîtes vocales" url="/voicemail-boxes" queryKey="voicemail-boxes" module="voicemail" wide
        columns={[{ label: 'Boîte', render: (b) => b.mailbox, mono: true }, { label: 'Nom', render: (b) => <span><b>{b.name}</b>{b.shared && <Badge className="ml-2">partagée</Badge>}</span> }, { label: 'Extension', render: (b) => b.extension ? `${b.extension.number} · ${b.extension.name}` : '—' }, { label: 'Email', render: (b) => b.email ?? '—' }]}
        extraActions={(b) => <Button size="sm" variant="ghost" onClick={() => setSel(b.mailbox)}>Messages</Button>}
        toForm={(b) => ({ ...b, pin: undefined })}
        fields={fields} defaults={{ attachAudio: true, maxMessages: 100, maxMessageSec: 180, purgeDays: 90, shared: false }} />
      <div className="flex items-center gap-3"><label htmlFor="vm-sel" className="font-medium">Consulter la boîte</label><Select id="vm-sel" className="w-72" value={sel} onChange={(e) => setSel(e.target.value)}><option value="">Choisir…</option>{boxes.data?.map((b) => <option key={b.id} value={b.mailbox}>{b.mailbox} · {b.name}</option>)}</Select></div>
      {sel && <Messages mailbox={sel} />}
    </div>
  );
}
