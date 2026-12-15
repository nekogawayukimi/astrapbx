import { useState, type FormEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Button, Input } from '../components/ui';

function Shell({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 p-4 dark:bg-slate-950">
      <div className="w-full max-w-md rounded-2xl bg-white p-8 shadow-sm dark:bg-slate-900">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-600"><svg viewBox="0 0 32 32" className="h-6 w-6" aria-hidden><path d="M5 17h5l3-8 5 15 3-7h6" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg></div>
          <span className="text-xl font-bold">AstraPBX</span>
        </div>
        <h1 className="text-2xl font-bold">{title}</h1>
        {subtitle && <p className="mt-1 text-slate-500">{subtitle}</p>}
        <div className="mt-6">{children}</div>
      </div>
    </div>
  );
}
const Err = ({ e }: { e: string }) => (e ? <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-[14px] text-red-700 dark:bg-red-950 dark:text-red-200">{e}</p> : null);
const Label = ({ children, ...p }: { children: ReactNode; htmlFor: string }) => <label {...p} className="mb-1 block text-[14px] font-medium">{children}</label>;

export function Login() {
  const { refresh } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await api.post('/auth/login', { email, password }); refresh(); } catch (x) { setErr(errorMessage(x)); } finally { setBusy(false); }
  };
  return (
    <Shell title="Connexion" subtitle="Console d'administration de la téléphonie">
      <form className="space-y-4" onSubmit={submit}>
        <Err e={err} />
        <div><Label htmlFor="email">Email</Label><Input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        <div><Label htmlFor="password">Mot de passe</Label><Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></div>
        <Button variant="primary" type="submit" loading={busy} className="w-full">Se connecter</Button>
      </form>
    </Shell>
  );
}

export function TotpStep({ enroll }: { enroll: boolean }) {
  const { refresh } = useAuth();
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [setup, setSetup] = useState<{ qr: string; secret: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const start = async () => { try { setSetup(await api.post('/auth/totp/setup')); } catch (x) { setErr(errorMessage(x)); } };
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await api.post('/auth/totp', { code }); refresh(); } catch (x) { setErr(errorMessage(x)); setCode(''); } finally { setBusy(false); }
  };
  const logout = async () => { await api.post('/auth/logout').catch(() => {}); refresh(); };
  if (enroll && !setup) return (
    <Shell title="Activer la double authentification" subtitle="Obligatoire pour les super-administrateurs.">
      <Err e={err} />
      <p>Installez une application d'authentification (Google Authenticator, Microsoft Authenticator, FreeOTP…) puis scannez le code qui va s'afficher.</p>
      <div className="mt-4 flex gap-2"><Button variant="primary" onClick={start}>Afficher le QR code</Button><Button variant="ghost" onClick={logout}>Se déconnecter</Button></div>
    </Shell>
  );
  return (
    <Shell title={enroll ? 'Scannez puis saisissez le code' : 'Code de vérification'} subtitle={enroll ? undefined : 'Saisissez le code à 6 chiffres de votre application.'}>
      {setup && <div className="mb-4 text-center"><img src={setup.qr} alt="QR code de double authentification" className="mx-auto h-48 w-48 rounded bg-white p-2" /><p className="mt-2 break-all font-mono text-[13px] text-slate-500">{setup.secret}</p></div>}
      <form className="space-y-4" onSubmit={submit}>
        <Err e={err} />
        <div><Label htmlFor="totp">Code</Label><Input id="totp" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required autoFocus className="text-center font-mono text-2xl tracking-[0.4em]" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></div>
        <Button variant="primary" type="submit" loading={busy} className="w-full">Valider</Button>
        <Button variant="ghost" type="button" className="w-full" onClick={logout}>Se déconnecter</Button>
      </form>
    </Shell>
  );
}

/** Assistant de première configuration (EF-150) : compte super-administrateur et réglages de base. */
export function Setup() {
  const qc = useQueryClient();
  const { refresh } = useAuth();
  const [v, setV] = useState({ name: '', email: '', password: '', confirm: '', publicHost: location.hostname, from: 200, to: 699 });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr('');
    if (v.password !== v.confirm) return setErr('Les deux mots de passe ne correspondent pas');
    setBusy(true);
    try {
      await api.post('/setup', { admin: { name: v.name, email: v.email, password: v.password }, publicHost: v.publicHost, extensionRange: { from: v.from, to: v.to }, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      qc.setQueryData(['setup'], { needsSetup: false }); refresh();
    } catch (x) { setErr(errorMessage(x)); } finally { setBusy(false); }
  };
  const f = (k: keyof typeof v) => ({ value: String(v[k]), onChange: (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: typeof v[k] === 'number' ? Number(e.target.value) : e.target.value }) });
  return (
    <Shell title="Bienvenue" subtitle="Créons le compte super-administrateur de la console.">
      <form className="space-y-4" onSubmit={submit}>
        <Err e={err} />
        <div><Label htmlFor="s-name">Votre nom</Label><Input id="s-name" required {...f('name')} /></div>
        <div><Label htmlFor="s-email">Email</Label><Input id="s-email" type="email" autoComplete="username" required {...f('email')} /></div>
        <div><Label htmlFor="s-pw">Mot de passe (12 caractères minimum)</Label><Input id="s-pw" type="password" autoComplete="new-password" minLength={12} required {...f('password')} /></div>
        <div><Label htmlFor="s-pw2">Confirmation</Label><Input id="s-pw2" type="password" autoComplete="new-password" required {...f('confirm')} /></div>
        <div><Label htmlFor="s-host">Nom public du serveur</Label><Input id="s-host" className="font-mono" required {...f('publicHost')} /></div>
        <div className="grid grid-cols-2 gap-3"><div><Label htmlFor="s-from">Extensions de</Label><Input id="s-from" type="number" {...f('from')} /></div><div><Label htmlFor="s-to">à</Label><Input id="s-to" type="number" {...f('to')} /></div></div>
        <Button variant="primary" type="submit" loading={busy} className="w-full">Créer le compte</Button>
      </form>
    </Shell>
  );
}
