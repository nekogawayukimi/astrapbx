import { useEffect, useMemo, useState } from 'react';
import type { Destination } from '@astrapbx/shared';
import { api } from '../lib/api';
import { useApi, useAction } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { FormFields, type FieldSpec } from '../components/Form';
import { DestinationPicker, useDestinationLabel } from '../components/DestinationPicker';
import { Alert, Button, Card, Empty, Input, Kbd, PageHeader, Spinner, Textarea, cx } from '../components/ui';

type Option = { key: string; destination: Destination };
type Menu = { id: number; name: string; number: string | null; announcementSoundId: number | null; announcementText: string | null; timeoutSec: number; repeats: number; directDial: boolean; parentId: number | null; options: Option[] };
const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];

const menuFields: FieldSpec[] = [
  { key: 'name', label: 'Nom du menu', type: 'text' },
  { key: 'number', label: 'Numéro interne (pour le tester)', type: 'text', nullable: true, mono: true },
  { key: 'announcementSoundId', label: 'Annonce enregistrée', type: 'ref', url: '/sounds', queryKey: 'sounds' },
  { key: 'parentId', label: 'Menu parent', type: 'ref', url: '/ivr-menus', queryKey: 'ivr-menus', hint: 'Pour la touche « retour au menu précédent »' },
  { key: 'timeoutSec', label: 'Délai de saisie (s)', type: 'number', min: 1, max: 60 },
  { key: 'repeats', label: 'Répétitions avant « sans réponse »', type: 'number', min: 0, max: 5 },
  { key: 'directDial', label: 'Autoriser la composition directe d’un numéro interne', type: 'bool' },
];

/** Éditeur de SVI : arbre des menus, panneau de propriétés et simulateur au clavier (CDC §7.4). */
export default function Ivr() {
  const { can } = useAuth();
  const q = useApi<Menu[]>(['ivr-menus'], '/ivr-menus');
  const [sel, setSel] = useState<number | null>(null);
  const [draft, setDraft] = useState<Menu | null>(null);
  const label = useDestinationLabel();
  useEffect(() => { if (q.data?.length && sel === null) setSel(q.data.find((m) => !m.parentId)?.id ?? q.data[0]!.id); }, [q.data, sel]);
  useEffect(() => { const m = q.data?.find((x) => x.id === sel); setDraft(m ? structuredClone(m) : null); }, [sel, q.data]);
  const save = useAction((m: Menu) => { const { id, ...b } = m; return api.patch(`/ivr-menus/${id}`, b); }, { success: 'Menu enregistré (à appliquer)', invalidate: [['ivr-menus']] });
  const create = useAction((parentId: number | null) => api.post<Menu>('/ivr-menus', { name: parentId ? 'Sous-menu' : 'Nouveau menu', parentId, options: [{ key: 'timeout', destination: { type: 'hangup' } }] }), { success: 'Menu créé', invalidate: [['ivr-menus']], onSuccess: (m) => setSel(m.id) });
  const del = useAction((id: number) => api.del(`/ivr-menus/${id}`), { success: 'Menu supprimé (à appliquer)', invalidate: [['ivr-menus']], onSuccess: () => setSel(null) });
  const tts = useAction((b: { name: string; text: string }) => api.post<{ id: number }>('/sounds/tts', b), { success: 'Annonce générée par synthèse vocale', invalidate: [['sounds']], onSuccess: (s) => draft && setDraft({ ...draft, announcementSoundId: s.id }) });

  const roots = useMemo(() => q.data?.filter((m) => !m.parentId || !q.data?.some((p) => p.id === m.parentId)) ?? [], [q.data]);
  if (q.isLoading) return <Spinner />;

  const Tree = ({ m, depth }: { m: Menu; depth: number }) => (
    <li>
      <button type="button" onClick={() => setSel(m.id)} className={cx('w-full rounded-lg px-3 py-2 text-left', sel === m.id ? 'bg-brand-50 font-semibold text-brand-700 dark:bg-brand-900/40 dark:text-brand-100' : 'hover:bg-slate-100 dark:hover:bg-slate-800')} style={{ paddingLeft: 12 + depth * 18 }}>
        {m.name}{m.number && <span className="ml-2 font-mono text-[13px] text-slate-500">{m.number}</span>}
        <div className="text-[13px] font-normal text-slate-500">{m.options.filter((o) => o.key.length === 1).length} touche(s)</div>
      </button>
      <ul>{q.data!.filter((c) => c.parentId === m.id && c.id !== m.id).map((c) => <Tree key={c.id} m={c} depth={depth + 1} />)}</ul>
    </li>
  );

  const setOpt = (key: string, d: Destination | null) => {
    if (!draft) return;
    const others = draft.options.filter((o) => o.key !== key);
    setDraft({ ...draft, options: d ? [...others, { key, destination: d }] : others });
  };
  const optOf = (key: string) => draft?.options.find((o) => o.key === key)?.destination ?? null;

  return (
    <div>
      <PageHeader title="SVI (menus vocaux)" subtitle="« Tapez 1 pour le service commercial… » : chaque touche mène à une destination."
        actions={can('ivr', 'create') && <Button variant="primary" onClick={() => create.mutate(null)}>Nouveau menu</Button>} />
      {!q.data?.length ? <Empty>Aucun menu vocal. Créez-en un, puis reliez-le à une route entrante.</Empty> : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[280px_1fr_320px]">
          <Card title="Arborescence" padded={false}><ul className="p-2">{roots.map((m) => <Tree key={m.id} m={m} depth={0} />)}</ul></Card>
          {draft && <div className="space-y-4">
            <Card title={draft.name} actions={<>{can('ivr', 'create') && <Button size="sm" onClick={() => create.mutate(draft.id)}>Ajouter un sous-menu</Button>}{can('ivr', 'delete') && <Button size="sm" variant="ghost" className="text-red-600" onClick={() => confirm(`Supprimer le menu ${draft.name} ?`) && del.mutate(draft.id)}>Supprimer</Button>}</>}>
              <FormFields fields={menuFields} value={draft as unknown as Record<string, unknown>} onChange={(v) => setDraft(v as unknown as Menu)} />
              <div className="mt-4">
                <label className="text-[14px] font-medium" htmlFor="ivr-tts">Texte de l'annonce (synthèse vocale)</label>
                <Textarea id="ivr-tts" className="mt-1" value={draft.announcementText ?? ''} placeholder="Bienvenue chez… Pour le service commercial, tapez 1." onChange={(e) => setDraft({ ...draft, announcementText: e.target.value })} />
                <Button size="sm" className="mt-2" disabled={!draft.announcementText} loading={tts.isPending} onClick={() => tts.mutate({ name: `SVI ${draft.name}`, text: draft.announcementText! })}>Générer l'annonce</Button>
              </div>
            </Card>
            <Card title="Touches">
              <div className="space-y-2">
                {[...keys, 'timeout', 'invalid'].map((k) => (
                  <div key={k} className="flex items-center gap-3">
                    <span className="w-32 shrink-0">{k.length === 1 ? <Kbd>{k}</Kbd> : k === 'timeout' ? 'Sans saisie' : 'Touche invalide'}</span>
                    <div className="flex-1"><DestinationPicker value={optOf(k)} onChange={(d) => setOpt(k, d)} allow={['extension', 'ring_group', 'queue', 'ivr', 'voicemail', 'announcement', 'external', 'conference', 'hangup', 'ivr_back']} /></div>
                  </div>
                ))}
              </div>
              {can('ivr', 'update') && <div className="mt-4 flex justify-end"><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(draft)}>Enregistrer le menu</Button></div>}
            </Card>
          </div>}
          {draft && <Simulator menus={q.data} start={draft} label={label} />}
        </div>
      )}
    </div>
  );
}

/** Simule le parcours d'un appelant : on « tape » sur le clavier et on suit les destinations. */
function Simulator({ menus, start, label }: { menus: Menu[]; start: Menu; label: (d: Destination | null) => string }) {
  const [path, setPath] = useState<{ menu: Menu; key?: string }[]>([{ menu: start }]);
  const [end, setEnd] = useState<string | null>(null);
  const [digits, setDigits] = useState('');
  useEffect(() => { setPath([{ menu: start }]); setEnd(null); setDigits(''); }, [start.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = path[path.length - 1]!.menu;
  const press = (k: string) => {
    if (end) return;
    const d = cur.options.find((o) => o.key === k)?.destination ?? cur.options.find((o) => o.key === 'invalid')?.destination;
    if (!d) { setEnd(`Touche ${k} : invalide, le menu est rejoué`); return; }
    if (d.type === 'ivr') { const m = menus.find((x) => x.id === d.id); if (m) { setPath([...path, { menu: m, key: k }]); return; } }
    if (d.type === 'ivr_back') { if (path.length > 1) setPath(path.slice(0, -1)); else setEnd('Pas de menu précédent'); return; }
    setEnd(`Touche ${k} → ${label(d)}`);
  };
  return (
    <Card title="Simulateur">
      <p className="text-[14px] text-slate-500">Parcours : {path.map((p, i) => <span key={i}>{i > 0 && ` → ${p.key} → `}<b>{p.menu.name}</b></span>)}</p>
      <div className="mt-3 rounded-lg bg-slate-50 p-3 text-[14px] dark:bg-slate-800">{cur.announcementText || (cur.announcementSoundId ? 'Annonce enregistrée' : 'Aucune annonce définie')}</div>
      <div className="mt-4 grid grid-cols-3 gap-2">{keys.map((k) => <button key={k} type="button" onClick={() => press(k)} className="rounded-lg border border-slate-300 py-3 font-mono text-lg font-semibold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800">{k}</button>)}</div>
      <Button size="sm" className="mt-2 w-full" onClick={() => { const d = cur.options.find((o) => o.key === 'timeout')?.destination; setEnd(`Sans saisie après ${cur.timeoutSec} s × ${cur.repeats + 1} → ${d ? label(d) : 'raccrocher'}`); }}>Ne rien taper</Button>
      {cur.directDial && <div className="mt-3 flex gap-2"><Input aria-label="Numéro interne" className="font-mono" placeholder="207" value={digits} onChange={(e) => setDigits(e.target.value)} /><Button size="sm" onClick={() => setEnd(`Composition directe → ext. ${digits}`)}>Composer</Button></div>}
      {end && <div className="mt-3"><Alert tone="blue">{end}</Alert><Button size="sm" className="mt-2" onClick={() => { setPath([{ menu: start }]); setEnd(null); }}>Recommencer</Button></div>}
    </Card>
  );
}
