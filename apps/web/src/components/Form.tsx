import { useEffect, useState, type ReactNode } from 'react';
import type { Destination, DestinationType } from '@astrapbx/shared';
import { api, errorMessage } from '../lib/api';
import { useApi, useAction } from '../lib/hooks';
import { DestinationPicker } from './DestinationPicker';
import { Button, Card, Check, Field, Input, Modal, Select, Spinner, Table, Td, Textarea, Empty, PageHeader, cx } from './ui';
import { useAuth } from '../lib/auth';
import type { Module } from '@astrapbx/shared';

/** Formulaires déclaratifs : un écran CRUD = une liste de champs (chemins « a.b » acceptés). */
export type FieldSpec =
  | { key: string; label: string; type: 'text' | 'password' | 'email'; placeholder?: string; hint?: string; mono?: boolean; nullable?: boolean }
  | { key: string; label: string; type: 'number'; min?: number; max?: number; hint?: string; nullable?: boolean }
  | { key: string; label: string; type: 'textarea'; hint?: string }
  | { key: string; label: string; type: 'bool'; hint?: string }
  | { key: string; label: string; type: 'select'; options: { value: string; label: string }[]; hint?: string }
  | { key: string; label: string; type: 'multi'; options: { value: string; label: string }[]; hint?: string }
  | { key: string; label: string; type: 'ref'; url: string; queryKey: string; display?: (x: Record<string, unknown>) => string; nullable?: boolean; hint?: string }
  | { key: string; label: string; type: 'refs'; url: string; queryKey: string; display?: (x: Record<string, unknown>) => string; hint?: string }
  | { key: string; label: string; type: 'destination'; allow?: DestinationType[]; nullable?: boolean; hint?: string }
  | { key: string; label: string; type: 'list'; placeholder?: string; hint?: string }
  | { key: string; label: string; type: 'custom'; render: (v: unknown, set: (v: unknown) => void, all: Record<string, unknown>) => ReactNode; hint?: string; wide?: boolean };

export const getPath = (o: Record<string, unknown>, p: string): unknown => p.split('.').reduce<unknown>((a, k) => (a && typeof a === 'object' ? (a as Record<string, unknown>)[k] : undefined), o);
export function setPath<T extends Record<string, unknown>>(o: T, p: string, v: unknown): T {
  const [k, ...rest] = p.split('.');
  if (!rest.length) return { ...o, [k!]: v };
  return { ...o, [k!]: setPath(((o[k!] as Record<string, unknown>) ?? {}), rest.join('.'), v) };
}

const nameOf = (x: Record<string, unknown>) => [x.number ?? x.mailbox, x.name].filter(Boolean).join(' · ') || String(x.id);

function RefSelect({ spec, value, onChange, id }: { spec: Extract<FieldSpec, { type: 'ref' }>; value: unknown; onChange: (v: unknown) => void; id: string }) {
  const q = useApi<Record<string, unknown>[]>([spec.queryKey], spec.url);
  return (
    <Select id={id} value={value == null ? '' : String(value)} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">{spec.nullable === false ? 'Choisir…' : '— Aucun —'}</option>
      {q.data?.map((x) => <option key={String(x.id)} value={String(x.id)}>{(spec.display ?? nameOf)(x)}</option>)}
    </Select>
  );
}
function RefsChips({ spec, value, onChange }: { spec: Extract<FieldSpec, { type: 'refs' }>; value: unknown; onChange: (v: unknown) => void }) {
  const q = useApi<Record<string, unknown>[]>([spec.queryKey], spec.url);
  const sel = (value as number[] | undefined) ?? [];
  return (
    <div className="flex flex-wrap gap-2">
      {q.data?.map((x) => {
        const on = sel.includes(x.id as number);
        return <button type="button" key={String(x.id)} aria-pressed={on} onClick={() => onChange(on ? sel.filter((s) => s !== x.id) : [...sel, x.id])} className={cx('rounded-full border px-3 py-1 text-[14px]', on ? 'border-brand-600 bg-brand-50 font-semibold text-brand-700 dark:bg-brand-900/40 dark:text-brand-100' : 'border-slate-300 dark:border-slate-700')}>{on ? `${sel.indexOf(x.id as number) + 1}. ` : ''}{(spec.display ?? nameOf)(x)}</button>;
      })}
      {q.data && !q.data.length && <span className="text-slate-500">Aucun élément disponible.</span>}
    </div>
  );
}
function ListInput({ value, onChange, placeholder, id }: { value: unknown; onChange: (v: unknown) => void; placeholder?: string; id: string }) {
  const [text, setText] = useState(((value as string[]) ?? []).join('\n'));
  useEffect(() => { setText(((value as string[]) ?? []).join('\n')); }, [JSON.stringify(value)]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Textarea id={id} value={text} placeholder={placeholder ?? 'Une valeur par ligne'} onChange={(e) => { setText(e.target.value); onChange(e.target.value.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean)); }} className="font-mono" />;
}

export function FormFields({ fields, value, onChange, errors }: { fields: FieldSpec[]; value: Record<string, unknown>; onChange: (v: Record<string, unknown>) => void; errors?: Record<string, string> }) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {fields.map((f) => {
        const v = getPath(value, f.key);
        const set = (nv: unknown) => onChange(setPath(value, f.key, nv));
        if (f.type === 'bool') return <div key={f.key} className="md:col-span-2"><Check label={<span>{f.label}{f.hint && <span className="block text-[13px] text-slate-500">{f.hint}</span>}</span>} checked={!!v} onChange={set} /></div>;
        const wide = ['textarea', 'multi', 'refs', 'destination', 'list'].includes(f.type) || (f.type === 'custom' && f.wide);
        return (
          <Field key={f.key} label={f.label} hint={f.hint} error={errors?.[f.key]} className={wide ? 'md:col-span-2' : undefined}>
            {(id) => {
              switch (f.type) {
                case 'text': case 'password': case 'email':
                  return <Input id={id} type={f.type} value={(v as string) ?? ''} placeholder={f.placeholder} className={f.mono ? 'font-mono' : undefined} autoComplete={f.type === 'password' ? 'new-password' : undefined} onChange={(e) => set(e.target.value === '' && f.nullable ? null : e.target.value)} />;
                case 'number':
                  return <Input id={id} type="number" min={f.min} max={f.max} value={v == null ? '' : String(v)} onChange={(e) => set(e.target.value === '' ? (f.nullable ? null : undefined) : Number(e.target.value))} />;
                case 'textarea': return <Textarea id={id} value={(v as string) ?? ''} onChange={(e) => set(e.target.value)} />;
                case 'select': return <Select id={id} value={(v as string) ?? ''} onChange={(e) => set(e.target.value)}>{f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>;
                case 'multi': {
                  const sel = (v as string[]) ?? [];
                  return <div className="flex flex-wrap gap-2">{f.options.map((o) => { const on = sel.includes(o.value); return <button type="button" key={o.value} aria-pressed={on} onClick={() => set(on ? sel.filter((s) => s !== o.value) : [...sel, o.value])} className={cx('rounded-full border px-3 py-1 text-[14px]', on ? 'border-brand-600 bg-brand-50 font-semibold text-brand-700 dark:bg-brand-900/40 dark:text-brand-100' : 'border-slate-300 dark:border-slate-700')}>{o.label}</button>; })}</div>;
                }
                case 'ref': return <RefSelect spec={f} value={v} onChange={set} id={id} />;
                case 'refs': return <RefsChips spec={f} value={v} onChange={set} />;
                case 'destination': return <DestinationPicker id={id} value={v as Destination | null} allow={f.allow} onChange={set} />;
                case 'list': return <ListInput id={id} value={v} onChange={set} placeholder={f.placeholder} />;
                case 'custom': return f.render(v, set, value);
              }
            }}
          </Field>
        );
      })}
    </div>
  );
}

/** Erreurs zod renvoyées par l'API → champ par champ. */
export function fieldErrors(e: unknown): Record<string, string> {
  const d = (e as { details?: { path?: string; message: string }[] })?.details;
  const out: Record<string, string> = {};
  if (Array.isArray(d)) for (const x of d) if (x.path) out[x.path] = x.message;
  return out;
}

export function EditModal({ open, onClose, title, fields, initial, url, id, invalidate, onSaved, wide }: {
  open: boolean; onClose: () => void; title: string; fields: FieldSpec[]; initial: Record<string, unknown>; url: string; id?: number | null; invalidate: string[]; onSaved?: (r: unknown) => void; wide?: boolean;
}) {
  const [v, setV] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');
  useEffect(() => { if (open) { setV(initial); setErrors({}); setErr(''); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useAction((body: Record<string, unknown>) => (id ? api.patch(`${url}/${id}`, body) : api.post(url, body)), {
    success: 'Enregistré (brouillon, à appliquer)', invalidate: invalidate.map((k) => [k]),
    onSuccess: (r) => { onClose(); onSaved?.(r); },
  });
  return (
    <Modal open={open} onClose={onClose} title={title} wide={wide}
      footer={<><Button onClick={onClose}>Annuler</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(v, { onError: (e) => { setErrors(fieldErrors(e)); setErr(errorMessage(e)); } })}>Enregistrer</Button></>}>
      {err && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-[14px] text-red-700 dark:bg-red-950 dark:text-red-200" role="alert">{err}</p>}
      <FormFields fields={fields} value={v} onChange={setV} errors={errors} />
    </Modal>
  );
}

/** Page CRUD générique : tableau + modale d'édition + suppression. */
export function CrudSection<T extends { id: number }>({ title, subtitle, url, queryKey, module, columns, fields, defaults, toForm, wide, extraActions, header = 'card' }: {
  title: string; subtitle?: string; url: string; queryKey: string; module: Module; columns: { label: string; render: (x: T) => ReactNode; mono?: boolean }[];
  fields: FieldSpec[]; defaults: Record<string, unknown>; toForm?: (x: T) => Record<string, unknown>; wide?: boolean; extraActions?: (x: T) => ReactNode; header?: 'card' | 'page';
}) {
  const { can } = useAuth();
  const q = useApi<T[]>([queryKey], url);
  const [edit, setEdit] = useState<{ id: number | null; initial: Record<string, unknown> } | null>(null);
  const del = useAction((id: number) => api.del(`${url}/${id}`), { success: 'Supprimé (brouillon, à appliquer)', invalidate: [[queryKey]] });
  const add = can(module, 'create') && <Button variant="primary" onClick={() => setEdit({ id: null, initial: defaults })}>Ajouter</Button>;
  const body = q.isLoading ? <Spinner /> : (
    <Table head={[...columns.map((c) => c.label), '']} empty={!q.data?.length && <Empty>Aucun élément pour l'instant.</Empty>}>
      {q.data?.map((x) => (
        <tr key={x.id} className="border-t border-slate-100 dark:border-slate-800">
          {columns.map((c, i) => <Td key={i} mono={c.mono}>{c.render(x)}</Td>)}
          <Td className="whitespace-nowrap text-right">
            {extraActions?.(x)}
            {can(module, 'update') && <Button size="sm" variant="ghost" onClick={() => setEdit({ id: x.id, initial: (toForm ?? ((y) => y as unknown as Record<string, unknown>))(x) })}>Modifier</Button>}
            {can(module, 'delete') && <Button size="sm" variant="ghost" className="text-red-600" onClick={() => { if (confirm(`Supprimer « ${(x as unknown as { name?: string; number?: string }).name ?? (x as unknown as { number?: string }).number ?? x.id} » ?`)) del.mutate(x.id); }}>Supprimer</Button>}
          </Td>
        </tr>
      ))}
    </Table>
  );
  return (
    <>
      {header === 'page' ? <><PageHeader title={title} subtitle={subtitle} actions={add} /><Card padded={false}>{body}</Card></> : <Card title={title} actions={add} padded={false}>{subtitle && <p className="px-5 pt-3 text-[14px] text-slate-500">{subtitle}</p>}{body}</Card>}
      <EditModal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? `Modifier · ${title}` : `Ajouter · ${title}`} fields={fields} initial={edit?.initial ?? defaults} url={url} id={edit?.id} invalidate={[queryKey]} wide={wide} />
    </>
  );
}
