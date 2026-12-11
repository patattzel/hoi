import nodemailer from 'nodemailer';
import { DbClient } from '../db/client.js';
import { config } from '../config.js';
import { EmailAddress, IncomingAttachment } from './ingestion.js';
import { decryptSecret } from './crypto.js';

export interface OutboundEmailPayload {
  userId: string;
  fromAccountId?: string;
  from: EmailAddress;
  to: EmailAddress[];
  cc?: EmailAddress[];
  subject: string;
  text: string;
  html: string;
  inReplyTo?: string;
  references?: string;
  attachments?: IncomingAttachment[];
}

export interface SendResult {
  deliveredVia: 'smtp' | 'local-only';
  messageId: string;
  fromAddress: string;
  warning?: string;
}

export async function sendOutboundEmail(
  db: DbClient,
  payload: OutboundEmailPayload
): Promise<SendResult> {
  // Prefer explicitly selected account, else user's primary / enabled Cloudron or custom SMTP account
  const accountRes = payload.fromAccountId
    ? await db.query<{
        smtp_host: string;
        smtp_port: number;
        smtp_secure: boolean;
        smtp_user: string;
        smtp_pass: string;
        email_address: string;
        is_cloudron_default: boolean;
      }>(
        `SELECT smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass, email_address, is_cloudron_default
         FROM mail_accounts
         WHERE id = $1 AND user_id = $2 AND enabled = TRUE AND smtp_host != ''
         LIMIT 1`,
        [payload.fromAccountId, payload.userId]
      )
    : await db.query<{
        smtp_host: string;
        smtp_port: number;
        smtp_secure: boolean;
        smtp_user: string;
        smtp_pass: string;
        email_address: string;
        is_cloudron_default: boolean;
      }>(
        `SELECT smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass, email_address, is_cloudron_default
         FROM mail_accounts
         WHERE user_id = $1 AND enabled = TRUE AND smtp_host != ''
         ORDER BY is_primary DESC, is_cloudron_default DESC, created_at DESC
         LIMIT 1`,
        [payload.userId]
      );

  let host = config.cloudron.smtp.host;
  let port = config.cloudron.smtp.port;
  let secure = config.cloudron.smtp.secure;
  let user = config.cloudron.smtp.user;
  let pass = config.cloudron.smtp.pass;
  let fromAddr = payload.from.address || config.cloudron.smtp.from;
  let isCloudronInternalPlain = false;

  if (accountRes.rows.length > 0) {
    const acc = accountRes.rows[0];
    host = acc.smtp_host;
    port = acc.smtp_port;
    secure = acc.smtp_secure;
    user = acc.smtp_user;
    pass = decryptSecret(acc.smtp_pass);
    fromAddr = acc.email_address || fromAddr;
    isCloudronInternalPlain =
      acc.is_cloudron_default &&
      config.cloudron.email.enabled &&
      host === config.cloudron.email.smtpHost &&
      !secure &&
      port === Number(process.env.CLOUDRON_EMAIL_SMTP_PORT || 0);
  }

  if (!host) {
    return {
      deliveredVia: 'local-only',
      messageId: `<local-${Date.now()}@${config.cloudron.smtp.domain}>`,
      fromAddress: fromAddr,
      warning: config.cloudron.email.enabled
        ? 'Noch kein Cloudron-Postfach verbunden – verbinde dein Postfach in den Einstellungen, um echte E-Mails zu senden.'
        : 'Kein SMTP-Server konfiguriert (Demo/Lokal-Modus) – Nachricht wurde lokal gespeichert.',
    };
  }

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    ignoreTLS: isCloudronInternalPlain || undefined,
    auth: user ? { user, pass } : undefined,
    tls: {
      // Cloudron internal mail server may use self-signed cert
      rejectUnauthorized: !config.cloudron.isCloudron,
    },
  });

  const senderDisplayName = payload.from.name || config.cloudron.smtp.fromDisplayName || 'HOI';
  const info = await transporter.sendMail({
    from: senderDisplayName ? `"${senderDisplayName}" <${fromAddr}>` : fromAddr,
    to: payload.to.map((a) => (a.name ? `"${a.name}" <${a.address}>` : a.address)),
    cc: payload.cc?.map((a) => (a.name ? `"${a.name}" <${a.address}>` : a.address)),
    subject: payload.subject,
    text: payload.text,
    html: payload.html,
    inReplyTo: payload.inReplyTo,
    references: payload.references,
    attachments: payload.attachments?.map((att) => ({
      filename: att.filename,
      content: att.content,
      contentType: att.contentType,
    })),
  });

  return {
    deliveredVia: 'smtp',
    messageId: info.messageId || `<sent-${Date.now()}@${config.cloudron.smtp.domain}>`,
    fromAddress: fromAddr,
  };
}
