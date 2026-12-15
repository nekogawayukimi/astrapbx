import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { api, errorMessage } from './api';
import { useToast } from '../components/toast';

export const useApi = <T,>(key: QueryKey, url: string | null, opts: { refetchInterval?: number } = {}) =>
  useQuery({ queryKey: key, queryFn: () => api.get<T>(url!), enabled: !!url, ...opts });

/** Mutation avec message de succès, message d'erreur et invalidation (y compris le compteur « Appliquer N changements »). */
export function useAction<V, R = unknown>(fn: (v: V) => Promise<R>, opts: { success?: string | ((r: R) => string); invalidate?: QueryKey[]; onSuccess?: (r: R) => void } = {}) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      for (const k of [...(opts.invalidate ?? []), ['pending']]) qc.invalidateQueries({ queryKey: k });
      if (opts.success) toast(typeof opts.success === 'function' ? opts.success(r) : opts.success);
      opts.onSuccess?.(r);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
}

export interface ExtensionRow {
  id: number; number: string; name: string; email: string | null; departmentId: number | null; department: { id: number; name: string } | null;
  callClass: string; transport: string; codecs: string[]; srtp: boolean; cli: string | null; cliHidden: boolean; callPin: string | null; maxContacts: number;
  dnd: boolean; callWaiting: boolean; ringAllDevices: boolean; recording: string; voicemailEnabled: boolean; mohClassId: number | null; rbtSoundId: number | null;
  forwards: { immediate: { enabled: boolean; destination?: string }; busy: { enabled: boolean; destination?: string }; noAnswer: { enabled: boolean; destination?: string; delaySec: number }; unreachable: { enabled: boolean; destination?: string } };
  live: { status: string; contacts: { uri: string; userAgent?: string; rttMs?: number; ip?: string }[]; call: { id: string; peer: { num: string; name: string }; since: number } | null };
  devices: { id: number; type: string; label: string | null; endpoint: string; model: string | null; appVersion: string | null; lastSeenAt: string | null; pushReady: boolean; provisioned: boolean; live: { status: string } }[];
  voicemail: { id: number; mailbox: string; email: string | null } | null;
}
export const useExtensions = () => useApi<ExtensionRow[]>(['extensions'], '/extensions');
export const useNamed = <T extends { id: number }>(key: string, url: string) => useApi<T[]>([key], url);
