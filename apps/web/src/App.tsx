import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import type { Module } from '@astrapbx/shared';
import { useAuth } from './lib/auth';
import { useApi } from './lib/hooks';
import { LiveProvider } from './lib/live';
import { Layout } from './components/Layout';
import { Empty, Spinner } from './components/ui';
import { Login, Setup, TotpStep } from './pages/Login';

const Dashboard = lazy(() => import('./pages/Dashboard'));
const Extensions = lazy(() => import('./pages/Extensions'));
const ExtensionDetail = lazy(() => import('./pages/ExtensionDetail'));
const Trunks = lazy(() => import('./pages/Trunks'));
const RoutesPage = lazy(() => import('./pages/Routes'));
const Ivr = lazy(() => import('./pages/Ivr'));
const Queues = lazy(() => import('./pages/Queues'));
const Voicemail = lazy(() => import('./pages/Voicemail'));
const Hold = lazy(() => import('./pages/Hold'));
const Cdr = lazy(() => import('./pages/Cdr'));
const System = lazy(() => import('./pages/System'));
const Me = lazy(() => import('./pages/Me'));

export default function App() {
  const { me, loading, can } = useAuth();
  const setup = useApi<{ needsSetup: boolean }>(['setup'], me ? null : '/setup/status');
  if (loading || (!me && setup.isLoading)) return <Spinner />;
  if (!me) return setup.data?.needsSetup ? <Setup /> : <Login />;
  if (me.totpEnrollmentRequired) return <TotpStep enroll />;
  if (me.totpPending) return <TotpStep enroll={false} />;

  const guard = (m: Module, el: ReactNode) => (can(m) ? el : <Empty>Vous n'avez pas accès à cette page.</Empty>);
  const home = can('dashboard') ? <Dashboard /> : me.extension ? <Navigate to="/me" replace /> : <Empty>Aucun module n'est accessible avec votre rôle.</Empty>;
  return (
    <LiveProvider enabled={can('dashboard') || can('live')}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<Suspense fallback={<Spinner />}>{home}</Suspense>} />
          {([
            ['/extensions', 'extensions', <Extensions />], ['/extensions/:id', 'extensions', <ExtensionDetail />], ['/trunks', 'trunks', <Trunks />],
            ['/routes', 'routes', <RoutesPage />], ['/ivr', 'ivr', <Ivr />], ['/queues', 'queues', <Queues />], ['/voicemail', 'voicemail', <Voicemail />],
            ['/hold', 'moh', <Hold />], ['/cdr', 'cdr', <Cdr />], ['/system', 'system', <System />],
          ] as [string, Module, ReactNode][]).map(([path, m, el]) => <Route key={path} path={path} element={<Suspense fallback={<Spinner />}>{guard(m, el)}</Suspense>} />)}
          <Route path="/me" element={<Suspense fallback={<Spinner />}><Me /></Suspense>} />
          <Route path="*" element={<Empty>Page introuvable.</Empty>} />
        </Route>
      </Routes>
    </LiveProvider>
  );
}
