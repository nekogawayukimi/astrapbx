import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { can as canPerm, type Action, type Module, type Permissions } from '@astrapbx/shared';
import { api } from './api';

export interface Me {
  id: number; email: string; name: string; role: { key: string; name: string }; permissions: Permissions;
  extension: { id: number; number: string; name: string } | null; totpEnabled: boolean; totpPending: boolean; totpEnrollmentRequired: boolean;
}

const Ctx = createContext<{ me: Me | null; loading: boolean; refresh: () => void; can: (m: Module, a?: Action) => boolean }>({ me: null, loading: true, refresh: () => {}, can: () => false });

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['me'], queryFn: () => api.get<Me>('/auth/me').catch(() => null), staleTime: 60_000, retry: false });
  useEffect(() => {
    const h = () => qc.setQueryData(['me'], null);
    window.addEventListener('astrapbx:unauthorized', h);
    return () => window.removeEventListener('astrapbx:unauthorized', h);
  }, [qc]);
  const me = q.data ?? null;
  return <Ctx.Provider value={{ me, loading: q.isLoading, refresh: () => qc.invalidateQueries({ queryKey: ['me'] }), can: (m, a = 'read') => canPerm(me?.permissions, m, a) }}>{children}</Ctx.Provider>;
}
export const useAuth = () => useContext(Ctx);
