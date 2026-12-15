import nodemailer from 'nodemailer';
import { getSettings } from './settings.js';
import { logger } from '../logger.js';

/** Envoi via le SMTP des paramètres généraux (EF-143). Sans SMTP configuré : journalisé, non envoyé. */
export async function sendMail(to: string, subject: string, text: string, attachments?: { filename: string; path?: string; content?: Buffer | string }[]) {
  const s = (await getSettings()).smtp;
  if (!s.host) { logger.warn({ to, subject }, 'SMTP non configuré : email non envoyé'); return false; }
  const t = nodemailer.createTransport({ host: s.host, port: s.port, secure: s.port === 465, auth: s.user ? { user: s.user, pass: process.env.SMTP_PASSWORD ?? '' } : undefined });
  await t.sendMail({ from: s.from, to, subject, text, attachments });
  return true;
}
