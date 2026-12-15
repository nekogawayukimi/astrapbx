import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import type { Module } from '@astrapbx/shared';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLive } from '../lib/live';
import { useAction, useApi } from '../lib/hooks';
import { Badge, Button, Modal, cx } from './ui';

interface Pending { changes: { module: string; moduleLabel: string; id: string; label: string; kind: 'added' | 'modified' | 'removed'; fields?: string[] }[]; issues: { level: string; message: string }[]; changedFiles: string[]; reload: string[] }
interface Summary { trunks: { states: { status: string }[] }; calls: { active: number } }

const nav: { group: string; items: { to: string; label: string; module: Module; badge?: 'calls' | 'trunks' }[] }[] = [
  { group: 'Supervision', items: [{ to: '/', label: 'Tableau de bord', module: 'dashboard', badge: 'calls' }, { to: '/cdr', label: 'Historique des appels', module: 'cdr' }] },
  { group: 'Téléphonie', items: [
    { to: '/extensions', label: 'Extensions', module: 'extensions' }, { to: '/trunks', label: 'Trunks et numéros', module: 'trunks', badge: 'trunks' },
    { to: '/routes', label: 'Routes et horaires', module: 'routes' }, { to: '/ivr', label: 'SVI (menus vocaux)', module: 'ivr' },
    { to: '/queues', label: 'Files et groupes', module: 'queues' }, { to: '/voicemail', label: 'Messagerie vocale', module: 'voicemail' },
    { to: '/hold', label: 'Attente et transferts', module: 'moh' },
  ] },
  { group: 'Administration', items: [{ to: '/system', label: 'Système et installation', module: 'system' }] },
];

export function Logo() {
  return (
    <div className="flex items-center gap-3">
      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-600"><svg viewBox="0 0 32 32" className="h-6 w-6" aria-hidden><path d="M5 17h5l3-8 5 15 3-7h6" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg></div>
      <div><div className="text-[17px] font-bold leading-tight text-white">AstraPBX</div><div className="text-[12px] text-slate-400">Console Asterisk</div></div>
    </div>
  );
}

function ApplyButton() {
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const [comment, setComment] = useState('');
  const pending = useApi<Pending>(['pending'], can('config') ? '/config/pending' : null, { refetchInterval: 30_000 });
  const apply = useAction(() => api.post<{ version: number; reloaded: string[] }>('/config/apply', { comment: comment || undefined }), { success: (r) => `Version ${r.version} appliquée · rechargement : ${r.reloaded.join(', ') || 'aucun'}`, invalidate: [['summary'], ['versions']], onSuccess: () => { setOpen(false); setComment(''); } });
  const discard = useAction(() => api.post('/config/discard'), { success: 'Brouillons abandonnés', invalidate: [[]], onSuccess: () => setOpen(false) });
  if (!can('config')) return null;
  const n = pending.data?.changes.length ?? 0;
  const errors = pending.data?.issues.filter((i) => i.level === 'error') ?? [];
  const kind = { added: ['Ajout', 'green'], modified: ['Modif.', 'blue'], removed: ['Suppr.', 'red'] } as const;
  return (
    <>
      <Button variant={n ? 'primary' : 'secondary'} onClick={() => setOpen(true)}>{n ? `Appliquer ${n} changement${n > 1 ? 's' : ''}` : 'Configuration à jour'}</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Appliquer la configuration" wide
        footer={<>{n > 0 && can('config', 'update') && <Button variant="danger" onClick={() => confirm('Abandonner tous les changements non appliqués ?') && discard.mutate(undefined)} loading={discard.isPending}>Abandonner les brouillons</Button>}<Button onClick={() => setOpen(false)}>Fermer</Button><Button variant="primary" disabled={!n || errors.length > 0 || !can('config', 'update')} loading={apply.isPending} onClick={() => apply.mutate(undefined)}>Valider et appliquer</Button></>}>
        <p className="mb-3 text-[15px] text-slate-600">Les fichiers sont générés et contrôlés, puis seuls les modules concernés sont rechargés à chaud : les appels en cours ne sont pas coupés. En cas de refus d'Asterisk, l'état précédent est restauré.</p>
        {errors.length > 0 && <div className="mb-3 rounded-lg border border-red-200 bg-red-50 p-3 text-[14px] text-red-800"><b>Configuration refusée :</b><ul className="ml-5 list-disc">{errors.map((e, i) => <li key={i}>{e.message}</li>)}</ul></div>}
        {pending.data?.issues.filter((i) => i.level === 'warning').map((w, i) => <div key={i} className="mb-1 text-[14px] text-amber-700">⚠ {w.message}</div>)}
        <ul className="my-3 divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
          {pending.data?.changes.map((c) => (
            <li key={`${c.module}-${c.id}`} className="flex items-center gap-3 px-3 py-2 text-[15px]">
              <Badge tone={kind[c.kind][1]}>{kind[c.kind][0]}</Badge><span className="text-slate-500">{c.moduleLabel}</span><span className="font-medium">{c.label}</span>
              {c.fields && <span className="ml-auto truncate text-[13px] text-slate-400">{c.fields.slice(0, 4).join(', ')}</span>}
            </li>
          ))}
          {!n && <li className="px-3 py-6 text-center text-slate-500">Aucun changement en attente.</li>}
        </ul>
        {pending.data && n > 0 && <p className="mb-3 text-[13px] text-slate-500">Rechargements prévus : {pending.data.reload.join(' · ') || 'aucun'}</p>}
        <input className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950" placeholder="Commentaire de version (facultatif)" value={comment} onChange={(e) => setComment(e.target.value)} aria-label="Commentaire" />
      </Modal>
    </>
  );
}

function GlobalSearch() {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const res = useApi<{ type: string; label: string; url: string }[]>(['search', q], q.length >= 2 ? `/search?q=${encodeURIComponent(q)}` : null);
  return (
    <div className="relative w-80">
      <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onBlur={() => setTimeout(() => setOpen(false), 150)} onFocus={() => setOpen(true)}
        placeholder="Numéro, nom, SDA, file…" aria-label="Recherche globale" className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-[15px] dark:border-slate-700 dark:bg-slate-900" />
      <span className="pointer-events-none absolute left-3 top-2.5 text-slate-400" aria-hidden>⌕</span>
      {open && q.length >= 2 && (
        <ul className="absolute z-40 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-900">
          {(res.data ?? []).map((r, i) => <li key={i}><button className="w-full px-3 py-2 text-left text-[15px] hover:bg-slate-50 dark:hover:bg-slate-800" onMouseDown={() => { nav(r.url); setQ(''); }}>{r.label}</button></li>)}
          {res.data?.length === 0 && <li className="px-3 py-2 text-slate-500">Aucun résultat</li>}
        </ul>
      )}
    </div>
  );
}

function useDarkMode(): [boolean, (v: boolean) => void] {
  const [dark, setDark] = useState(() => localStorage.getItem('astrapbx-theme') === 'dark' || (!localStorage.getItem('astrapbx-theme') && matchMedia('(prefers-color-scheme: dark)').matches));
  useEffect(() => { document.documentElement.classList.toggle('dark', dark); localStorage.setItem('astrapbx-theme', dark ? 'dark' : 'light'); }, [dark]);
  return [dark, setDark];
}

export function Layout({ children }: { children?: ReactNode }) {
  const { me, can } = useAuth();
  const { state } = useLive();
  const qc = useQueryClient();
  const navTo = useNavigate();
  const [dark, setDark] = useDarkMode();
  const summary = useApi<Summary>(['summary'], can('dashboard') ? '/live/summary' : null, { refetchInterval: 20_000 });
  const trunkAlerts = summary.data?.trunks.states.filter((t) => ['rejected', 'unreachable'].includes(t.status)).length ?? 0;
  const logout = async () => { await api.post('/auth/logout').catch(() => {}); qc.clear(); navTo('/login'); };
  return (
    <div className="flex min-h-full">
      <aside className="sticky top-0 flex h-screen w-62 shrink-0 flex-col bg-ink-950 px-3 py-5 text-slate-300">
        <div className="px-2 pb-6"><Logo /></div>
        <nav className="flex-1 space-y-5 overflow-y-auto" aria-label="Menu principal">
          {nav.map((g) => {
            const items = g.items.filter((i) => can(i.module));
            if (!items.length) return null;
            return (
              <div key={g.group}>
                <div className="px-2 pb-2 text-[12px] font-semibold uppercase tracking-wider text-slate-500">{g.group}</div>
                {items.map((i) => (
                  <NavLink key={i.to} to={i.to} end={i.to === '/'} className={({ isActive }) => cx('flex items-center justify-between rounded-lg px-3 py-2.5 text-[15px]', isActive ? 'bg-slate-800 font-semibold text-white' : 'hover:bg-slate-800/60 hover:text-white')}>
                    {i.label}
                    {i.badge === 'calls' && state.calls.length > 0 && <span className="rounded-full bg-brand-600 px-2 text-[12px] font-semibold text-white">{state.calls.length}</span>}
                    {i.badge === 'trunks' && trunkAlerts > 0 && <span className="rounded-full bg-amber-600 px-2 text-[12px] font-semibold text-white">{trunkAlerts}</span>}
                  </NavLink>
                ))}
              </div>
            );
          })}
          {me?.extension && <div><div className="px-2 pb-2 text-[12px] font-semibold uppercase tracking-wider text-slate-500">Mon poste</div><NavLink to="/me" className={({ isActive }) => cx('block rounded-lg px-3 py-2.5 text-[15px]', isActive ? 'bg-slate-800 font-semibold text-white' : 'hover:bg-slate-800/60')}>Portail {me.extension.number}</NavLink></div>}
        </nav>
        <div className="border-t border-slate-800 px-2 pt-4 text-[13px]">
          <div className="truncate font-medium text-white">{me?.name}</div>
          <div className="truncate text-slate-500">{me?.role.name}</div>
          <div className="mt-2 flex gap-3"><button onClick={() => setDark(!dark)} className="hover:text-white">{dark ? 'Thème clair' : 'Thème sombre'}</button><button onClick={logout} className="hover:text-white">Déconnexion</button></div>
        </div>
      </aside>
      <main className="min-w-0 flex-1 px-8 py-6">
        {can('extensions') && <div className="mb-2 flex justify-end gap-3"><GlobalSearch /><ApplyButton /></div>}
        {children ?? <Outlet />}
      </main>
    </div>
  );
}
