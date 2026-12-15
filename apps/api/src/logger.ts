import pino from 'pino';
import { env } from './env.js';
/** Journaux JSON (CDC §5 Exploitation). */
export const logger = pino({ level: env.NODE_ENV === 'test' ? (process.env.TEST_LOG ?? 'silent') : env.LOG_LEVEL, base: { app: 'astrapbx-api' } });
