import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { io } from 'socket.io-client';
import { useQueryClient } from '@tanstack/react-query';

export interface LiveCall { id: string; from: { num: string; name: string }; to: { num: string; name: string }; via: string; startedAt: number; answeredAt: number | null; state: 'ringing' | 'up' | 'hold' | 'transfer'; channel: string; queue?: string }
export interface LiveState {
  calls: LiveCall[];
  endpoints: Record<string, { status: string; contacts: { uri: string; userAgent?: string; rttMs?: number; ip?: string }[] }>;
  trunks: Record<string, { status: string; lastCode?: string; since: number }>;
  queues: { name: string; waiting: { caller: string; name: string; since: number }[]; members: { iface: string; status: string; paused: boolean }[] }[];
  parking: { slot: string; caller: string; callerName: string; since: number }[];
}
const empty: LiveState = { calls: [], endpoints: {}, trunks: {}, queues: [], parking: [] };
const Ctx = createContext<{ state: LiveState; connected: boolean }>({ state: empty, connected: false });

/** Flux temps réel Socket.IO (/live) : appels, postes, trunks, files. Invalide aussi les requêtes concernées. */
export function LiveProvider({ children, enabled }: { children: ReactNode; enabled: boolean }) {
  const [state, setState] = useState<LiveState>(empty);
  const [connected, setConnected] = useState(false);
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    const s = io({ path: '/live', transports: ['websocket', 'polling'], withCredentials: true });
    s.on('connect', () => setConnected(true));
    s.on('disconnect', () => setConnected(false));
    s.on('state', (st: LiveState) => setState(st));
    s.on('update', (patch: Partial<LiveState>) => {
      setState((prev) => ({ ...prev, ...patch }));
      if (patch.queues) qc.invalidateQueries({ queryKey: ['queues-live'] });
      if (patch.trunks || patch.endpoints) qc.invalidateQueries({ queryKey: ['summary'] });
    });
    s.on('config', () => { qc.invalidateQueries({ queryKey: ['pending'] }); qc.invalidateQueries({ queryKey: ['summary'] }); });
    return () => { s.close(); };
  }, [enabled, qc]);
  return <Ctx.Provider value={{ state, connected }}>{children}</Ctx.Provider>;
}
export const useLive = () => useContext(Ctx);

/** Re-rendu chaque seconde (durées des appels). */
export function useTick(ms = 1000) {
  const [, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set((x) => x + 1), ms); return () => clearInterval(t); }, [ms]);
}
