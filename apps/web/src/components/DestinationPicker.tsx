import { destinationLabels, destinationTypes, type Destination, type DestinationType } from '@astrapbx/shared';
import { useApi, useExtensions } from '../lib/hooks';
import { Input, Select } from './ui';

type Named = { id: number; name: string; number?: string; mailbox?: string };

/** Sélecteur de destination typée partagé par les routes, SVI, files et groupes (CDC §7.1). */
export function DestinationPicker({ value, onChange, allow, id }: { value: Destination | null | undefined; onChange: (d: Destination | null) => void; allow?: DestinationType[]; id?: string }) {
  const types = (allow ?? destinationTypes.filter((t) => t !== 'ivr_back')) as DestinationType[];
  const ext = useExtensions();
  const queues = useApi<Named[]>(['queues'], '/queues');
  const groups = useApi<Named[]>(['ring-groups'], '/ring-groups');
  const ivrs = useApi<Named[]>(['ivr-menus'], '/ivr-menus');
  const boxes = useApi<Named[]>(['voicemail-boxes'], '/voicemail-boxes');
  const sounds = useApi<Named[]>(['sounds'], '/sounds');
  const rooms = useApi<Named[]>(['conference-rooms'], '/conference-rooms');
  const targets: Partial<Record<DestinationType, Named[] | undefined>> = {
    extension: ext.data?.map((e) => ({ id: e.id, name: `${e.number} · ${e.name}` })), queue: queues.data?.map((q) => ({ id: q.id, name: `${q.number} · ${q.name}` })),
    ring_group: groups.data?.map((g) => ({ id: g.id, name: `${g.number} · ${g.name}` })), ivr: ivrs.data, voicemail: boxes.data?.map((b) => ({ id: b.id, name: `${b.mailbox} · ${b.name}` })),
    announcement: sounds.data, conference: rooms.data?.map((r) => ({ id: r.id, name: `${r.number} · ${r.name}` })),
  };
  const t = value?.type;
  const list = t ? targets[t] : undefined;
  return (
    <div className="flex gap-2">
      <Select id={id} value={t ?? ''} onChange={(e) => onChange(e.target.value ? ({ type: e.target.value as DestinationType } as Destination) : null)} className="w-48 shrink-0" aria-label="Type de destination">
        <option value="">— Aucune —</option>
        {types.map((x) => <option key={x} value={x}>{destinationLabels[x]}</option>)}
      </Select>
      {list && (
        <Select value={value?.id ?? ''} onChange={(e) => onChange({ ...value!, id: Number(e.target.value) || undefined })} aria-label="Cible">
          <option value="">Choisir…</option>
          {list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </Select>
      )}
      {t === 'external' && <Input value={value?.number ?? ''} placeholder="0612345678" onChange={(e) => onChange({ type: 'external', number: e.target.value.replace(/\s/g, '') })} aria-label="Numéro externe" />}
    </div>
  );
}

/** Libellé lisible d'une destination. */
export function useDestinationLabel() {
  const ext = useExtensions();
  const queues = useApi<Named[]>(['queues'], '/queues');
  const groups = useApi<Named[]>(['ring-groups'], '/ring-groups');
  const ivrs = useApi<Named[]>(['ivr-menus'], '/ivr-menus');
  const boxes = useApi<Named[]>(['voicemail-boxes'], '/voicemail-boxes');
  const sounds = useApi<Named[]>(['sounds'], '/sounds');
  return (d: Destination | null | undefined): string => {
    if (!d) return '—';
    const find = (l?: Named[]) => l?.find((x) => x.id === d.id);
    switch (d.type) {
      case 'extension': { const e = ext.data?.find((x) => x.id === d.id); return e ? `Ext. ${e.number}` : 'Extension'; }
      case 'queue': { const q = find(queues.data); return q ? `File ${q.number}` : 'File'; }
      case 'ring_group': { const g = find(groups.data); return g ? `Groupe ${g.number}` : 'Groupe'; }
      case 'ivr': return find(ivrs.data)?.name ?? 'SVI';
      case 'voicemail': { const b = find(boxes.data); return b ? `Messagerie ${b.mailbox}` : 'Messagerie'; }
      case 'announcement': return `Annonce ${find(sounds.data)?.name ?? ''}`.trim();
      case 'external': return `Externe ${d.number}`;
      case 'ivr_back': return 'Menu précédent';
      case 'hangup': return 'Raccrocher';
      default: return destinationLabels[d.type];
    }
  };
}
