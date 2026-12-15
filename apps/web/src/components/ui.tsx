import { useEffect, useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'outline' | 'ghostDanger';
const variants: Record<Variant, string> = {
  primary: 'bg-brand-600 text-white hover:bg-brand-700 disabled:bg-brand-600/50',
  secondary: 'bg-white text-slate-800 border border-slate-300 hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-100 dark:border-slate-600',
  outline: 'bg-white text-brand-700 border border-brand-600 hover:bg-brand-50 dark:bg-transparent dark:text-brand-100',
  danger: 'bg-white text-red-700 border border-red-300 hover:bg-red-50 dark:bg-transparent dark:text-red-300 dark:border-red-800',
  ghost: 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
  ghostDanger: 'text-red-600 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/40',
};
export function Button({ variant = 'secondary', size = 'md', className, loading, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md'; loading?: boolean }) {
  return (
    <button {...p} disabled={p.disabled || loading} className={cx('inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60', size === 'sm' ? 'px-2.5 py-1 text-sm' : 'px-4 py-2 text-[15px]', variants[variant], className)}>
      {loading && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />}
      {children}
    </button>
  );
}

export function Card({ title, actions, children, className, padded = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; padded?: boolean }) {
  return (
    <section className={cx('rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900', className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 px-5 pt-4 pb-2">
          {title && <h2 className="text-lg font-semibold">{title}</h2>}
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={padded ? 'px-5 pb-5 pt-2' : ''}>{children}</div>
    </section>
  );
}

/** Couleurs d'état identiques partout (CDC §6) : vert disponible, bleu en communication, ambre pause/alerte, rouge erreur, gris hors ligne. */
export type Tone = 'green' | 'blue' | 'amber' | 'red' | 'gray' | 'violet';
const tones: Record<Tone, string> = {
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:ring-emerald-900',
  blue: 'bg-blue-50 text-blue-700 ring-blue-200 dark:bg-blue-950 dark:text-blue-300 dark:ring-blue-900',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:ring-amber-900',
  red: 'bg-red-50 text-red-700 ring-red-200 dark:bg-red-950 dark:text-red-300 dark:ring-red-900',
  gray: 'bg-slate-100 text-slate-600 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700',
  violet: 'bg-violet-50 text-violet-700 ring-violet-200 dark:bg-violet-950 dark:text-violet-300 dark:ring-violet-900',
};
export function Badge({ tone = 'gray', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[13px] font-medium ring-1 ring-inset', tones[tone], className)}>{children}</span>;
}
export const Dot = ({ tone }: { tone: Tone }) => <span className={cx('inline-block h-2 w-2 rounded-full', { green: 'bg-emerald-500', blue: 'bg-blue-500', amber: 'bg-amber-500', red: 'bg-red-500', gray: 'bg-slate-400', violet: 'bg-violet-500' }[tone])} aria-hidden />;

export const statusTone = (s: string): Tone => ({ registered: 'green', available: 'green', online: 'green', answered: 'green', up: 'green', open: 'green', in_call: 'blue', inuse: 'blue', ringing: 'blue', paused: 'amber', hold: 'amber', warning: 'amber', busy: 'amber', holiday: 'amber', rejected: 'red', unreachable: 'red', failed: 'red', missed: 'red', error: 'red', closed: 'gray', transfer: 'violet' } as Record<string, Tone>)[s] ?? 'gray';
export const statusLabel = (s: string) => ({ registered: 'Enregistré', in_call: 'En communication', offline: 'Hors ligne', online: 'En ligne', unreachable: 'Injoignable', rejected: 'Rejeté', unknown: 'Inconnu', ringing: 'Sonne', up: 'En ligne', hold: 'En attente', transfer: 'Transfert', available: 'Disponible', inuse: 'En appel', paused: 'Pause', answered: 'Répondu', missed: 'Manqué', busy: 'Occupé', failed: 'Échec', open: 'Ouvert', closed: 'Fermé', holiday: 'Férié' } as Record<string, string>)[s] ?? s;

export function Field({ label, hint, error, children, className }: { label: ReactNode; hint?: ReactNode; error?: string; children: (id: string) => ReactNode; className?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-[14px] font-medium text-slate-700 dark:text-slate-300">{label}</label>
      {children(id)}
      {hint && !error && <p className="mt-1 text-[13px] text-slate-500">{hint}</p>}
      {error && <p className="mt-1 text-[13px] text-red-600" role="alert">{error}</p>}
    </div>
  );
}
const control = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[15px] shadow-sm placeholder:text-slate-400 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20 disabled:bg-slate-100 dark:border-slate-700 dark:bg-slate-950';
export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(control, className)} />;
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx(control, 'min-h-20', className)} />;
export const Select = ({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(control, 'pr-8', className)}>{children}</select>;

export function Check({ label, checked, onChange, disabled }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={cx('inline-flex cursor-pointer select-none items-center gap-2 text-[15px]', disabled && 'opacity-60')}>
      <input type="checkbox" className="h-4.5 w-4.5 rounded border-slate-300 accent-brand-600" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: ReactNode }[]; value: T; onChange: (k: T) => void }) {
  return (
    <div role="tablist" className="mb-5 flex gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-800">
      {tabs.map((t) => (
        <button key={t.key} role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)}
          className={cx('-mb-px whitespace-nowrap border-b-2 px-4 py-2.5 text-[15px] font-medium', value === t.key ? 'border-brand-600 text-brand-700 dark:text-brand-100' : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400')}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange }: { options: { key: T; label: string }[]; value: T; onChange: (k: T) => void }) {
  return (
    <div className="inline-flex rounded-lg bg-slate-100 p-1 dark:bg-slate-800" role="group">
      {options.map((o) => (
        <button key={o.key} onClick={() => onChange(o.key)} aria-pressed={value === o.key} className={cx('rounded-md px-3 py-1 text-sm font-medium', value === o.key ? 'bg-white shadow-sm dark:bg-slate-700' : 'text-slate-600 dark:text-slate-300')}>{o.label}</button>
      ))}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, breadcrumb }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; breadcrumb?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        {breadcrumb && <div className="mb-2 text-sm text-slate-500">{breadcrumb}</div>}
        <h1 className="text-[28px] font-bold leading-tight tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-[15px] text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} onCancel={onClose} className={cx('m-auto w-full rounded-xl bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/50 dark:bg-slate-900 dark:text-slate-100', wide ? 'max-w-3xl' : 'max-w-lg')}>
      {open && (
        <div className="flex max-h-[85vh] flex-col">
          <header className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
            <h2 className="text-lg font-semibold">{title}</h2>
            <button onClick={onClose} className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label="Fermer">✕</button>
          </header>
          <div className="overflow-y-auto px-5 py-4">{children}</div>
          {footer && <footer className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}

export function Table({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty?: ReactNode }) {
  const hasRows = Array.isArray(children) ? children.flat().filter(Boolean).length > 0 : !!children;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[15px]">
        <thead><tr className="border-b border-slate-200 text-[13px] font-semibold text-slate-500 dark:border-slate-800">{head.map((h, i) => <th key={i} className="whitespace-nowrap px-4 py-2.5">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{children}</tbody>
      </table>
      {!hasRows && <div className="px-4 py-10 text-center text-slate-500">{empty ?? 'Aucun élément'}</div>}
    </div>
  );
}
export const Td = ({ children, className, mono }: { children?: ReactNode; className?: string; mono?: boolean }) => <td className={cx('px-4 py-3 align-middle', mono && 'font-mono text-[14px]', className)}>{children}</td>;

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'amber' | 'red' }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="text-[14px] text-slate-500">{label}</div>
      <div className={cx('mt-1 text-[32px] font-bold leading-tight tabular', tone === 'amber' && 'text-amber-600', tone === 'red' && 'text-red-600')}>{value}</div>
      {sub && <div className="mt-1 text-[13px] text-slate-500">{sub}</div>}
    </div>
  );
}

export function Alert({ tone = 'amber', children, action }: { tone?: 'amber' | 'red' | 'blue' | 'green'; children: ReactNode; action?: ReactNode }) {
  const c = { amber: 'border-amber-300 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200 dark:border-amber-800', red: 'border-red-300 bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-200', blue: 'border-blue-200 bg-blue-50 text-blue-900 dark:bg-blue-950 dark:text-blue-200', green: 'border-emerald-200 bg-emerald-50 text-emerald-900' }[tone];
  return <div role="status" className={cx('mb-4 flex items-center justify-between gap-4 rounded-xl border px-4 py-3 text-[15px]', c)}><div className="flex items-center gap-2">{tone !== 'green' && tone !== 'blue' && <span aria-hidden>⚠</span>}{children}</div>{action}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-dashed border-slate-300 px-6 py-10 text-center text-slate-500 dark:border-slate-700">{children}</div>;
}

export const Spinner = () => <div className="flex justify-center py-12"><span className="h-6 w-6 animate-spin rounded-full border-2 border-brand-600 border-t-transparent" role="status" aria-label="Chargement" /></div>;
export const Kbd = ({ children }: { children: ReactNode }) => <span className="inline-flex min-w-6 justify-center rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[13px] font-semibold dark:bg-slate-800">{children}</span>;
