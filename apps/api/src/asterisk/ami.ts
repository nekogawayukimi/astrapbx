import { EventEmitter } from 'node:events';
import net from 'node:net';
import { logger } from '../logger.js';

export type AmiMessage = Record<string, string> & { events?: AmiMessage[] };

/** Client AMI minimal : actions avec ActionID, événements, listes (EventList), reconnexion automatique. */
export class AmiClient extends EventEmitter {
  private socket: net.Socket | null = null;
  private buffer = '';
  private seq = 0;
  private pending = new Map<string, { resolve: (m: AmiMessage) => void; reject: (e: Error) => void; list: AmiMessage[]; response?: AmiMessage; timer: NodeJS.Timeout }>();
  connected = false;
  private stopped = false;

  constructor(private opts: { host: string; port: number; username: string; secret: string }) { super(); }

  connect() {
    this.stopped = false;
    const s = net.createConnection({ host: this.opts.host, port: this.opts.port });
    this.socket = s;
    s.setEncoding('utf8');
    s.on('data', (chunk: string) => this.onData(chunk));
    s.on('connect', async () => {
      try {
        const r = await this.action({ Action: 'Login', Username: this.opts.username, Secret: this.opts.secret, Events: 'on' });
        if (r.Response !== 'Success') throw new Error(r.Message ?? 'Login AMI refusé');
        this.connected = true;
        logger.info('AMI connecté');
        this.emit('connected');
      } catch (e) { logger.error({ err: e }, 'Connexion AMI refusée'); s.destroy(); }
    });
    s.on('error', (e) => logger.warn({ err: e.message }, 'AMI : erreur de connexion'));
    s.on('close', () => {
      if (this.connected) this.emit('disconnected');
      this.connected = false;
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('AMI déconnecté')); }
      this.pending.clear();
      if (!this.stopped) setTimeout(() => this.connect(), 3000);
    });
  }
  close() { this.stopped = true; this.socket?.destroy(); }

  private onData(chunk: string) {
    this.buffer += chunk;
    if (this.buffer.startsWith('Asterisk Call Manager')) { const i = this.buffer.indexOf('\r\n'); if (i >= 0) this.buffer = this.buffer.slice(i + 2); }
    let idx: number;
    while ((idx = this.buffer.indexOf('\r\n\r\n')) >= 0) {
      const raw = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 4);
      const msg: AmiMessage = {};
      const outputs: string[] = [];
      for (const line of raw.split('\r\n')) {
        const c = line.indexOf(': ');
        if (c < 0) { if (line) outputs.push(line); continue; }
        const k = line.slice(0, c), v = line.slice(c + 2);
        if (k === 'Output') outputs.push(v); else msg[k] = v;
      }
      if (outputs.length) msg.Output = outputs.join('\n');
      this.dispatch(msg);
    }
  }

  private dispatch(msg: AmiMessage) {
    const id = msg.ActionID;
    const p = id ? this.pending.get(id) : undefined;
    if (p) {
      if (msg.Response) {
        p.response = msg;
        if (msg.EventList !== 'start' && !(msg.Message ?? '').toLowerCase().includes('will follow')) { this.finish(id!, msg); }
        return;
      }
      if (msg.Event && msg.EventList === 'Complete') { this.finish(id!, { ...(p.response ?? {}), events: p.list } as AmiMessage); return; }
      if (msg.Event) { p.list.push(msg); return; }
    }
    if (msg.Event) this.emit('event', msg);
  }
  private finish(id: string, m: AmiMessage) {
    const p = this.pending.get(id); if (!p) return;
    clearTimeout(p.timer); this.pending.delete(id); p.resolve(m);
  }

  action(fields: Record<string, string | number | undefined>, timeoutMs = 10_000): Promise<AmiMessage> {
    if (!this.socket || this.socket.destroyed) return Promise.reject(new Error('AMI non connecté'));
    const id = `astrapbx-${++this.seq}`;
    const lines = Object.entries({ ...fields, ActionID: id }).filter(([, v]) => v !== undefined).map(([k, v]) => {
      if (k === 'Variables') return String(v).split('\n').map((x) => `Variable: ${x}`).join('\r\n');
      return `${k}: ${String(v).replace(/[\r\n]/g, ' ')}`;
    });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Délai AMI dépassé (${fields.Action})`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, list: [], timer });
      this.socket!.write(lines.join('\r\n') + '\r\n\r\n');
    });
  }
}
