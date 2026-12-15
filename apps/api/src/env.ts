import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(3000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string(),
  /** Clé AES-256-GCM des secrets au repos (64 caractères hexadécimaux). */
  SECRET_KEY: z.string().regex(/^[0-9a-f]{64}$/i).default('0'.repeat(64)),
  PUBLIC_URL: z.string().default('https://pbx.exemple.fr'),
  COOKIE_SECURE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  TRUST_PROXY: z.string().default('loopback'),
  /** ami = vrai Asterisk ; mock = simulateur de démonstration ; off = aucun Asterisk */
  ASTERISK_MODE: z.enum(['ami', 'mock', 'off']).default('mock'),
  AMI_HOST: z.string().default('127.0.0.1'),
  AMI_PORT: z.coerce.number().default(5038),
  AMI_USER: z.string().default('astrapbx'),
  AMI_SECRET: z.string().default('astrapbx'),
  ARI_URL: z.string().default('http://127.0.0.1:8088'),
  ARI_USER: z.string().default('astrapbx'),
  ARI_PASSWORD: z.string().default('astrapbx'),
  ASTERISK_CONF_DIR: z.string().default('./data/asterisk-etc'),
  SPOOL_DIR: z.string().default('./data/spool'),
  SOUNDS_DIR: z.string().default('./data/sounds'),
  MOH_DIR: z.string().default('./data/moh'),
  /** Dossier des certificats TLS tel que vu par Asterisk */
  ASTERISK_KEYS_DIR: z.string().default('/etc/asterisk/keys'),
  DATA_DIR: z.string().default('./data'),
  FCM_CREDENTIALS: z.string().optional(),
  WEB_DIST: z.string().optional(),
  TTS_COMMAND: z.string().optional(),
  LOG_LEVEL: z.string().default('info'),
  INSTALL_DIR: z.string().default('/opt/astrapbx'),
  /** Valeurs choisies par install.sh, utilisées tant que les réglages n'ont pas été modifiés dans la console */
  PUBLIC_HOST: z.string().optional(),
  SIP_PORT: z.coerce.number().int().optional(), SIP_TLS_PORT: z.coerce.number().int().optional(),
  RTP_START: z.coerce.number().int().optional(), RTP_END: z.coerce.number().int().optional(),
});

export type Env = z.infer<typeof schema>;
export const env: Env = schema.parse(process.env);
if (env.NODE_ENV === 'production' && /^0+$/.test(env.SECRET_KEY)) {
  throw new Error('SECRET_KEY doit être défini en production (openssl rand -hex 32)');
}
