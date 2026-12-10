import nodemailer from 'nodemailer';
import { DbClient } from '../db/client.js';
import { config } from '../config.js';
import { EmailAddress, IncomingAttachment } from './ingestion.js';

export interface OutboundEmailPayload {
  userId: string;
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
  warning?: string;
}

export async function sendOutboundEmail(
  db: DbClient,
  payload: OutboundEmailPayload
): Promise<SendResult> {
  // Prefer user's custom enabled SMTP account, else fall back to Cloudron sendmail addon
  const accountRes = await db.query<{
    smtp_host: string;
    smtp_port: number;
    smtp_secure: boolean;
    smtp_user: string;
    smtp_pass: string;
    email_address: string;
  }>(
    `SELECT smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass, email_address
     FROM mail_accounts
     WHERE user_id = $1 AND enabled = TRUE AND smtp_host != ''
     ORDER BY is_cloudron_default ASC, created_at DESC
     LIMIT 1`,
    [payload.userId]
  );

  let host = config.cloudron.smtp.host;
  let port = config.cloudron.smtp.port;
  let secure = config.cloudron.smtp.secure;
  let user = config.cloudron.smtp.user;
  let pass = config.cloudron.smtp.pass;
  let fromAddr = config.cloudron.smtp.from || payload.from.address;

  if (accountRes.rows.length > 0) {
    const acc = accountRes.rows[0];
    host = acc.smtp_host;
    port = acc.smtp_port;
    secure = acc.smtp_secure;
    user = acc.smtp_user;
    pass = acc.smtp_pass;
    fromAddr = acc.email_address || fromAddr;
  }

  if (!host) {
    return {
      deliveredVia: 'local-only',
      messageId: `<local-${Date.now()}@${config.cloudron.smtp.domain}>`,
      warning: 'Kein SMTP-Server konfiguriert (Demo/Lokal-Modus) – Nachricht wurde lokal gespeichert.',
    };
  }

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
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
  };
}
