import type { Request } from 'express';
import { prisma } from './db.js';

const SECRET_KEYS = /pass|secret|pin|token|hash|enc$/i;
function scrub(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(scrub);
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET_KEYS.test(k) ? (x ? '••••' : x) : scrub(x)]));
  }
  return v;
}

/** Journal d'audit : qui, quand, quoi, avant/après, IP (CDC §2). Les secrets sont masqués. */
export async function audit(req: Request | null, action: string, object: string, objectId: string | number | null, before?: unknown, after?: unknown) {
  await prisma.auditLog.create({
    data: {
      userId: req?.user?.id ?? null, userName: req?.user?.name ?? (req?.device ? `appareil ${req.device.endpointId}` : 'système'),
      action, object, objectId: objectId === null ? null : String(objectId),
      before: before === undefined ? undefined : (scrub(JSON.parse(JSON.stringify(before))) as object),
      after: after === undefined ? undefined : (scrub(JSON.parse(JSON.stringify(after))) as object),
      ip: req?.ip ?? null,
    },
  });
}
