import { v4 as uuidv4 } from 'uuid';
import nodemailer from 'nodemailer';
import { DbClient } from '../db/client.js';
import { config } from '../config.js';
import { EmailAddress, IncomingAttachment } from './ingestion.js';
import { decryptSecret } from './crypto.js';
import { AccountIdentity, exchangeOidcToken } from './cloudronBridge.js';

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
  fromName: string;
  accountId?: string;
  rawMime?: Buffer;
  warning?: string;
}

export function isAddressAllowedForAccount(
  candidate: string,
  primaryEmail: string,
  aliases: string[],
  identities: AccountIdentity[]
): boolean {
  const clean = candidate.trim().toLowerCase();
  if (!clean || !clean.includes('@')) return false;

  const baseAddresses = new Set<string>([
    primaryEmail.trim().toLowerCase(),
    ...aliases.map((a) => a.trim().toLowerCase()),
    ...identities.map((i) => i.email.trim().toLowerCase()),
  ]);

  if (baseAddresses.has(clean)) return true;

  // Support Cloudron +tag subaddressing (RFC 5233) based on primary or any alias
  const atIdx = clean.indexOf('@');
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  if (local.includes('+')) {
    const baseLocal = local.slice(0, local.indexOf('+'));
    if (baseLocal && baseAddresses.has(`${baseLocal}@${domain}`)) {
      return true;
    }
  }
  return false;
}

async function buildRawMimeBuffer(mailOptions: nodemailer.SendMailOptions): Promise<Buffer> {
  const streamTransport = nodemailer.createTransport({
    streamTransport: true,
    newline: 'windows',
    buffer: true,
  });
  const info = await streamTransport.sendMail(mailOptions);
  if (Buffer.isBuffer(info.message)) return info.message;
  return Buffer.from(String(info.message || ''), 'utf8');
}

export async function sendOutboundEmail(
  db: DbClient,
  payload: OutboundEmailPayload
): Promise<SendResult> {
  const accountRes = payload.fromAccountId
    ? await db.query<{
        id: string;
        smtp_host: string;
        smtp_port: number;
        smtp_secure: boolean;
        smtp_user: string;
        smtp_pass: string;
        email_address: string;
        auth_mode: string | null;
        is_cloudron_default: boolean;
        aliases_json: unknown;
        identities_json: unknown;
      }>(
        `SELECT id, smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass, email_address,
                auth_mode, is_cloudron_default, aliases_json, identities_json
         FROM mail_accounts
         WHERE id = $1 AND user_id = $2 AND enabled = TRUE
         LIMIT 1`,
        [payload.fromAccountId, payload.userId]
      )
    : await db.query<{
        id: string;
        smtp_host: string;
        smtp_port: number;
        smtp_secure: boolean;
        smtp_user: string;
        smtp_pass: string;
        email_address: string;
        auth_mode: string | null;
        is_cloudron_default: boolean;
        aliases_json: unknown;
        identities_json: unknown;
      }>(
        `SELECT id, smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass, email_address,
                auth_mode, is_cloudron_default, aliases_json, identities_json
         FROM mail_accounts
         WHERE user_id = $1 AND enabled = TRUE
         ORDER BY is_primary DESC, is_cloudron_default DESC, created_at DESC
         LIMIT 1`,
        [payload.userId]
      );

  let accountId: string | undefined;
  let host = config.cloudron.smtp.host;
  let port = config.cloudron.smtp.port;
  let secure = config.cloudron.smtp.secure;
  let user = config.cloudron.smtp.user;
  let pass = config.cloudron.smtp.pass;
  let fromAddr = (payload.from.address || config.cloudron.smtp.from || '').trim().toLowerCase();
  let senderDisplayName = payload.from.name || config.cloudron.smtp.fromDisplayName || 'HOI';
  let authMode: 'password' | 'cloudron_oidc' = 'password';
  let isCloudronDefault = false;

  if (accountRes.rows.length > 0) {
    const acc = accountRes.rows[0];
    accountId = acc.id;
    authMode = acc.auth_mode === 'cloudron_oidc' ? 'cloudron_oidc' : 'password';
    isCloudronDefault = acc.is_cloudron_default;
    host =
      acc.is_cloudron_default && config.cloudron.email.smtpHost
        ? config.cloudron.email.smtpHost
        : acc.smtp_host;
    port =
      acc.is_cloudron_default && config.cloudron.email.enabled
        ? config.cloudron.email.smtpPort
        : acc.smtp_port;
    secure =
      acc.is_cloudron_default && config.cloudron.email.enabled
        ? config.cloudron.email.smtpSecure
        : acc.smtp_secure;
    user = acc.smtp_user || acc.email_address;
    pass = authMode === 'cloudron_oidc' ? '' : decryptSecret(acc.smtp_pass);

    const aliases = Array.isArray(acc.aliases_json)
      ? (acc.aliases_json as unknown[]).map(String)
      : [];
    const identities = Array.isArray(acc.identities_json)
      ? (acc.identities_json as AccountIdentity[])
      : [];

    const requestedFrom = (payload.from.address || '').trim().toLowerCase();
    if (
      requestedFrom &&
      isAddressAllowedForAccount(requestedFrom, acc.email_address, aliases, identities)
    ) {
      fromAddr = requestedFrom;
      const matchedIdentity = identities.find((i) => i.email?.toLowerCase() === requestedFrom);
      if (matchedIdentity?.displayName && !payload.from.name) {
        senderDisplayName = matchedIdentity.displayName;
      }
    } else {
      const defaultIdentity =
        identities.find((i) => i.isDefault) || identities.find((i) => i.isPrimary);
      fromAddr = (defaultIdentity?.email || acc.email_address || fromAddr).trim().toLowerCase();
      if (defaultIdentity?.displayName && !payload.from.name) {
        senderDisplayName = defaultIdentity.displayName;
      }
    }
  }

  const msgDomain = fromAddr.includes('@') ? fromAddr.split('@')[1] : config.cloudron.smtp.domain;
  const generatedMessageId = `<${uuidv4()}@${msgDomain || 'hoi.local'}>`;

  if (!host) {
    return {
      deliveredVia: 'local-only',
      messageId: generatedMessageId,
      fromAddress: fromAddr,
      fromName: senderDisplayName,
      accountId,
      warning: config.cloudron.email.enabled
        ? 'Noch kein Cloudron-Postfach verbunden – öffne Einstellungen, um deine Postfächer zu synchronisieren.'
        : 'Kein SMTP-Server konfiguriert (Demo/Lokal-Modus) – Nachricht wurde lokal gespeichert.',
    };
  }

  const mailOptions: nodemailer.SendMailOptions = {
    messageId: generatedMessageId,
    from: senderDisplayName ? `"${senderDisplayName.replace(/"/g, '')}" <${fromAddr}>` : fromAddr,
    to: payload.to.map((a) => (a.name ? `"${a.name.replace(/"/g, '')}" <${a.address}>` : a.address)),
    cc: payload.cc?.map((a) =>
      a.name ? `"${a.name.replace(/"/g, '')}" <${a.address}>` : a.address
    ),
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
  };

  const attemptSend = async (fresh: boolean) => {
    const effectivePass =
      authMode === 'cloudron_oidc'
        ? await exchangeOidcToken(db, payload.userId, 'mail', { fresh })
        : pass;

    const transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: user ? { user, pass: effectivePass } : undefined,
      tls: {
        // Cloudron internal mail server may use self-signed cert
        rejectUnauthorized: !config.cloudron.isCloudron && !isCloudronDefault,
      },
    });

    return await transporter.sendMail(mailOptions);
  };

  let info;
  try {
    info = await attemptSend(false);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (authMode === 'cloudron_oidc' && /auth|535|credentials|login/i.test(msg)) {
      info = await attemptSend(true);
    } else {
      throw err;
    }
  }

  const finalMessageId = info.messageId || generatedMessageId;
  const rawMime = await buildRawMimeBuffer({ ...mailOptions, messageId: finalMessageId }).catch(
    () => undefined
  );

  return {
    deliveredVia: 'smtp',
    messageId: finalMessageId,
    fromAddress: fromAddr,
    fromName: senderDisplayName,
    accountId,
    rawMime,
  };
}
