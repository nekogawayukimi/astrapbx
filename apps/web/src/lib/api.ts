/** Client de l'API AstraPBX : JSON, cookie de session, en-tête anti-CSRF, erreurs au format { error: { code, message } }. */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}

async function request<T>(method: string, url: string, body?: unknown, opts: { raw?: boolean } = {}): Promise<T> {
  const isForm = body instanceof FormData;
  const res = await fetch(`/api/v1${url}`, {
    method, credentials: 'same-origin',
    headers: { ...(body !== undefined && !isForm ? { 'Content-Type': typeof body === 'string' ? 'text/csv' : 'application/json' } : {}), ...(method !== 'GET' ? { 'X-AstraPBX': '1' } : {}) },
    body: body === undefined ? undefined : isForm || typeof body === 'string' ? (body as BodyInit) : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  if (opts.raw) return res as unknown as T;
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  if (!res.ok) {
    const e = (data as { error?: { code: string; message: string; details?: unknown } })?.error;
    if (res.status === 401 && e?.code !== 'bad_credentials' && e?.code !== 'bad_totp') window.dispatchEvent(new CustomEvent('astrapbx:unauthorized', { detail: e?.code }));
    throw new ApiError(res.status, e?.code ?? 'error', e?.message ?? `Erreur ${res.status}`, e?.details);
  }
  return data as T;
}

export const api = {
  get: <T>(u: string) => request<T>('GET', u),
  post: <T>(u: string, b?: unknown) => request<T>('POST', u, b ?? {}),
  put: <T>(u: string, b?: unknown) => request<T>('PUT', u, b ?? {}),
  patch: <T>(u: string, b?: unknown) => request<T>('PATCH', u, b ?? {}),
  del: <T>(u: string) => request<T>('DELETE', u),
  upload: <T>(u: string, form: FormData) => request<T>('POST', u, form),
};

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    const d = e.details as { path?: string; message: string }[] | undefined;
    if (Array.isArray(d) && d.length && d[0]?.message) return `${e.message} : ${d.map((x) => (x.path ? `${x.path} — ${x.message}` : x.message)).join(' ; ')}`;
    return e.message;
  }
  return (e as Error)?.message ?? 'Erreur inconnue';
}
