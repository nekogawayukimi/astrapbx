import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt } from 'node:crypto';
import { env } from './env.js';

const key = () => Buffer.from(env.SECRET_KEY, 'hex');

/** Chiffre un secret au repos en AES-256-GCM (CDC §5). Format : v1.iv.tag.data (base64url). */
export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), data.toString('base64url')].join('.');
}
export function decrypt(enc: string): string {
  const [v, iv, tag, data] = enc.split('.');
  if (v !== 'v1') throw new Error('Format de secret inconnu');
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8');
}
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 24) => randomBytes(bytes).toString('base64url');

/** Mot de passe SIP de 20 caractères (EF-10), sans caractères ambigus. */
export function generateSipPassword(len = 20): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  return Array.from({ length: len }, () => alphabet[randomInt(alphabet.length)]).join('');
}
export const generatePin = (len = 4) => Array.from({ length: len }, () => randomInt(10)).join('');
