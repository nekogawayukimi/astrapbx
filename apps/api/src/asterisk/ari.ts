import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { logger } from '../logger.js';

/** Client ARI minimal (REST + WebSocket d'événements) pour la passerelle push et l'écoute. */
export class AriClient extends EventEmitter {
  private ws: WebSocket | null = null;
  private stopped = false;
  constructor(private opts: { url: string; user: string; password: string; app: string }) { super(); }

  private get auth() { return 'Basic ' + Buffer.from(`${this.opts.user}:${this.opts.password}`).toString('base64'); }

  async request<T = unknown>(method: string, path: string, query?: Record<string, string>, body?: unknown): Promise<T> {
    const u = new URL(`/ari${path}`, this.opts.url);
    if (query) for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
    const r = await fetch(u, { method, headers: { Authorization: this.auth, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    if (!r.ok) throw new Error(`ARI ${method} ${path} : ${r.status} ${await r.text()}`);
    return (r.status === 204 ? undefined : await r.json()) as T;
  }

  connect() {
    this.stopped = false;
    const u = new URL('/ari/events', this.opts.url.replace(/^http/, 'ws'));
    u.searchParams.set('app', this.opts.app);
    u.searchParams.set('subscribeAll', 'false');
    const ws = new WebSocket(u, { headers: { Authorization: this.auth } });
    this.ws = ws;
    ws.on('open', () => { logger.info({ app: this.opts.app }, 'ARI connecté'); this.emit('connected'); });
    ws.on('message', (d) => { try { const e = JSON.parse(d.toString()); this.emit(e.type, e); this.emit('event', e); } catch { /* ignoré */ } });
    ws.on('error', (e) => logger.warn({ err: e.message }, 'ARI : erreur'));
    ws.on('close', () => { if (!this.stopped) setTimeout(() => this.connect(), 3000); });
  }
  close() { this.stopped = true; this.ws?.close(); }

  continueChannel(id: string) { return this.request('POST', `/channels/${encodeURIComponent(id)}/continue`); }
  setVar(id: string, variable: string, value: string) { return this.request('POST', `/channels/${encodeURIComponent(id)}/variable`, { variable, value }); }
  ring(id: string) { return this.request('POST', `/channels/${encodeURIComponent(id)}/ring`); }
}
