import client from 'prom-client';
import type { Pbx } from '../asterisk/pbx.js';

/** Métriques Prometheus (CDC §5 Exploitation). */
export function metricsRegistry(pbx: Pbx) {
  const reg = new client.Registry();
  client.collectDefaultMetrics({ register: reg, prefix: 'astrapbx_api_' });
  new client.Gauge({ name: 'astrapbx_active_calls', help: 'Appels en cours', registers: [reg], collect() { this.set(pbx.live.calls.size); } });
  new client.Gauge({ name: 'astrapbx_registered_endpoints', help: 'Endpoints enregistrés', registers: [reg], collect() { this.set([...pbx.live.endpoints.values()].filter((e) => e.contacts.length).length); } });
  new client.Gauge({ name: 'astrapbx_queue_waiting', help: 'Appelants en attente', labelNames: ['queue'], registers: [reg], collect() { for (const q of pbx.live.queues.values()) this.set({ queue: q.name }, q.waiting.length); } });
  new client.Gauge({ name: 'astrapbx_trunk_up', help: 'Trunk en ligne (1) ou non (0)', labelNames: ['trunk'], registers: [reg], collect() { for (const t of pbx.live.trunks.values()) this.set({ trunk: t.endpoint }, ['registered', 'online'].includes(t.status) ? 1 : 0); } });
  new client.Gauge({ name: 'astrapbx_asterisk_connected', help: 'AMI connecté', registers: [reg], collect() { this.set(pbx.isConnected() ? 1 : 0); } });
  return reg;
}
