import fs from 'node:fs/promises';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import { simpleParser, AddressObject } from 'mailparser';
import { DbClient } from '../db/client.js';
import { config } from '../config.js';
import { sanitizeEmailHtml, stripHtmlToSnippet } from './sanitizer.js';

export type SenderStatus = 'pending' | 'imbox' | 'feed' | 'paper_trail' | 'blocked';

export interface EmailAddress {
  name: string;
  address: string;
}

export interface IncomingAttachment {
  filename: string;
  contentType: string;
  content: Buffer;
  contentId?: string;
  isInline?: boolean;
}

export interface IncomingEmailInput {
  userId: string;
  accountId?: string | null;
  mailboxEmail?: string | null;
  deliveredTo?: string | null;
  imapUid?: number | null;
  imapFolder?: string | null;
  rfcMessageId?: string;
  inReplyTo?: string;
  references?: string;
  from: EmailAddress;
  to: EmailAddress[];
  cc?: EmailAddress[];
  subject: string;
  html?: string | null;
  text?: string;
  receivedAt?: Date;
  direction?: 'inbound' | 'outbound';
  attachments?: IncomingAttachment[];
  forceBox?: SenderStatus | 'sent';
  forceSeen?: boolean;
  unsubscribeUrl?: string | null;
  unsubscribeMailto?: string | null;
  dkimVerified?: boolean;
  icalRaw?: string | null;
}

function parseListUnsubscribeHeader(rawHeader: unknown): {
  unsubscribeUrl: string | null;
  unsubscribeMailto: string | null;
} {
  let text = '';
  if (typeof rawHeader === 'string') {
    text = rawHeader;
  } else if (Array.isArray(rawHeader)) {
    text = rawHeader.map((item) => (typeof item === 'string' ? item : JSON.stringify(item))).join(', ');
  } else if (rawHeader && typeof rawHeader === 'object') {
    const obj = rawHeader as { text?: unknown; value?: unknown };
    if (typeof obj.text === 'string') {
      text = obj.text;
    } else {
      text = JSON.stringify(rawHeader);
    }
  }

  let unsubscribeUrl: string | null = null;
  let unsubscribeMailto: string | null = null;

  const urlMatch = text.match(/<(https?:\/\/[^>\s]+)>/i) || text.match(/(https?:\/\/[^\s,<>"]+)/i);
  if (urlMatch?.[1]) unsubscribeUrl = urlMatch[1].trim();

  const mailtoMatch = text.match(/<(mailto:[^>\s]+)>/i) || text.match(/(mailto:[^\s,<>"]+)/i);
  if (mailtoMatch?.[1]) unsubscribeMailto = mailtoMatch[1].trim();

  return { unsubscribeUrl, unsubscribeMailto };
}

function extractHeaderEmail(raw: unknown): string | null {
  if (!raw) return null;
  const text =
    typeof raw === 'string'
      ? raw
      : Array.isArray(raw)
      ? raw.map(String).join(', ')
      : typeof raw === 'object' && 'text' in (raw as object)
      ? String((raw as { text?: unknown }).text || '')
      : '';
  const match = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  return match ? match[0].toLowerCase() : null;
}

const AVATAR_PALETTE = [
  '#2557D6',
  '#0F766E',
  '#B45309',
  '#BE123C',
  '#0369A1',
  '#4338CA',
  '#15803D',
  '#C2410C',
  '#6D28D9',
  '#0E7490',
];

export function pickAvatarColor(email: string): string {
  let hash = 0;
  for (let i = 0; i < email.length; i++) {
    hash = (hash * 31 + email.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

export function normalizeSubject(subject: string): string {
  return subject
    .replace(/^(\s*(re|fwd|fw|aw|wg)\s*:\s*)+/i, '')
    .trim();
}

export function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || `post-${Date.now()}`
  );
}

function extractAddresses(addrObj?: AddressObject | AddressObject[]): EmailAddress[] {
  if (!addrObj) return [];
  const list = Array.isArray(addrObj) ? addrObj : [addrObj];
  const result: EmailAddress[] = [];
  for (const item of list) {
    for (const v of item.value || []) {
      if (v.address) {
        result.push({
          name: (v.name || '').trim(),
          address: v.address.trim().toLowerCase(),
        });
      }
    }
  }
  return result;
}

export async function ingestRawMimeEmail(
  db: DbClient,
  userId: string,
  raw: Buffer | string,
  options: {
    accountId?: string | null;
    mailboxEmail?: string | null;
    imapUid?: number | null;
    imapFolder?: string | null;
    forceSeen?: boolean;
  } = {}
): Promise<{ threadId: string; messageId: string; worldPostId?: string } | null> {
  const parsed = await simpleParser(raw);

  const fromList = extractAddresses(parsed.from);
  const from: EmailAddress = fromList[0] || {
    name: 'Unbekannt',
    address: 'unknown@localhost',
  };
  const to = extractAddresses(parsed.to);
  const cc = extractAddresses(parsed.cc);

  const deliveredTo =
    extractHeaderEmail(parsed.headers?.get('delivered-to')) ||
    extractHeaderEmail(parsed.headers?.get('x-original-to')) ||
    extractHeaderEmail(parsed.headers?.get('envelope-to')) ||
    (options.mailboxEmail ? options.mailboxEmail.trim().toLowerCase() : null);

  const rfcMessageId = parsed.messageId ? parsed.messageId.trim() : undefined;
  if (rfcMessageId) {
    const existing = await db.query<{
      id: string;
      account_id: string | null;
      imap_uid: number | null;
    }>(
      `SELECT id, account_id, imap_uid FROM messages WHERE user_id = $1 AND rfc_message_id = $2 AND account_id IS NOT DISTINCT FROM $3 LIMIT 1`,
      [userId, rfcMessageId, options.accountId ?? null]
    );
    if (existing.rows.length > 0) {
      const row = existing.rows[0];
      if ((!row.account_id && options.accountId) || (!row.imap_uid && options.imapUid)) {
        await db.query(
          `UPDATE messages
           SET account_id = COALESCE(account_id, $1),
               mailbox_email = CASE WHEN mailbox_email = '' THEN $2 ELSE mailbox_email END,
               delivered_to = CASE WHEN delivered_to = '' THEN $3 ELSE delivered_to END,
               imap_uid = COALESCE(imap_uid, $4),
               imap_folder = CASE WHEN $5 != '' THEN $5 ELSE imap_folder END
           WHERE id = $6`,
          [
            options.accountId || null,
            (options.mailboxEmail || '').trim().toLowerCase(),
            deliveredTo || '',
            options.imapUid ?? null,
            options.imapFolder || '',
            row.id,
          ]
        );
      }
      return null; // Already ingested (deduplicated)
    }
  }

  const references = Array.isArray(parsed.references)
    ? parsed.references.join(' ')
    : parsed.references || undefined;

  const rawListUnsub =
    parsed.headers?.get('list-unsubscribe') ||
    parsed.headerLines?.find((h) => h.key?.toLowerCase() === 'list-unsubscribe')?.line ||
    (parsed.headers?.get('list') as { unsubscribe?: unknown } | undefined)?.unsubscribe;
  const listUnsub = parseListUnsubscribeHeader(rawListUnsub);

  const attachments: IncomingAttachment[] = (parsed.attachments || []).map((att) => ({
    filename: att.filename || 'attachment.bin',
    contentType: att.contentType || 'application/octet-stream',
    content: att.content,
    contentId: att.cid || undefined,
    isInline: att.contentDisposition === 'inline',
  }));

  const rawAuthResults =
    parsed.headers?.get('authentication-results') ||
    parsed.headerLines?.find((h) => h.key?.toLowerCase() === 'authentication-results')?.line ||
    '';
  const authResultsText =
    typeof rawAuthResults === 'string' ? rawAuthResults : JSON.stringify(rawAuthResults);
  const dkimVerified = /\bdkim\s*=\s*pass\b/i.test(authResultsText);

  return ingestEmail(db, {
    userId,
    accountId: options.accountId || null,
    mailboxEmail: options.mailboxEmail || null,
    deliveredTo,
    imapUid: options.imapUid ?? null,
    imapFolder: options.imapFolder || 'INBOX',
    rfcMessageId,
    inReplyTo: parsed.inReplyTo || undefined,
    references,
    from,
    to,
    cc,
    subject: parsed.subject || '(Ohne Betreff)',
    html: typeof parsed.html === 'string' ? parsed.html : null,
    text: parsed.text || '',
    receivedAt: parsed.date || new Date(),
    direction: 'inbound',
    attachments,
    forceSeen: options.forceSeen,
    unsubscribeUrl: listUnsub.unsubscribeUrl,
    unsubscribeMailto: listUnsub.unsubscribeMailto,
    dkimVerified,
  });
}

export async function ingestEmail(
  db: DbClient,
  input: IncomingEmailInput
): Promise<{ threadId: string; messageId: string; worldPostId?: string }> {
  const fromEmail = input.from.address.trim().toLowerCase();
  const fromName = input.from.name.trim() || fromEmail.split('@')[0];
  const domain = fromEmail.includes('@') ? fromEmail.split('@')[1] : 'local';
  const receivedAt = input.receivedAt || new Date();
  const direction = input.direction || 'inbound';
  const subject = (input.subject || '(Ohne Betreff)').trim();
  const accountId = input.accountId || null;
  const mailboxEmail = (input.mailboxEmail || '').trim().toLowerCase();
  const deliveredTo = (input.deliveredTo || mailboxEmail || '').trim().toLowerCase();
  const imapUid = input.imapUid ?? null;
  const imapFolder = (input.imapFolder || 'INBOX').trim() || 'INBOX';

  // Check user's spy pixel blocking setting
  const userRes = await db.query<{ spy_pixel_blocking: boolean; email: string }>(
    `SELECT spy_pixel_blocking, email FROM users WHERE id = $1`,
    [input.userId]
  );
  const blockSpyPixels = userRes.rows[0]?.spy_pixel_blocking ?? true;

  // Sanitize HTML + run Spy-Pixel Blocker
  const sanitized = sanitizeEmailHtml(input.html, input.text || '', {
    blockSpyPixels,
    proxyImages: true,
  });

  // Upsert sender in The Screener table (for inbound emails)
  let senderId: string | null = null;
  let senderStatus: SenderStatus = 'pending';

  if (direction === 'inbound') {
    const existingSender = await db.query<{ id: string; status: SenderStatus; name: string }>(
      `SELECT id, status, name FROM senders WHERE user_id = $1 AND email = $2`,
      [input.userId, fromEmail]
    );

    if (existingSender.rows.length > 0) {
      senderId = existingSender.rows[0].id;
      senderStatus = existingSender.rows[0].status;
      if (!existingSender.rows[0].name && fromName) {
        await db.query(`UPDATE senders SET name = $1, updated_at = NOW() WHERE id = $2`, [
          fromName,
          senderId,
        ]);
      }
    } else {
      senderId = uuidv4();
      senderStatus =
        input.forceBox && input.forceBox !== 'sent' ? input.forceBox : 'pending';
      await db.query(
        `INSERT INTO senders (id, user_id, email, name, domain, status, avatar_color, screened_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          senderId,
          input.userId,
          fromEmail,
          fromName,
          domain,
          senderStatus,
          pickAvatarColor(fromEmail),
          senderStatus === 'pending' ? null : new Date(),
        ]
      );
    }

    // Apply fine-grained Screener rules (subject overrides sender/domain; domain applies if pending)
    if (!input.forceBox) {
      const rulesRes = await db.query<{
        match_type: 'sender' | 'domain' | 'subject';
        match_value: string;
        decision: SenderStatus;
      }>(
        `SELECT match_type, match_value, decision FROM screener_rules WHERE user_id = $1`,
        [input.userId]
      );
      const subjectLower = subject.toLowerCase();
      const subjectRule = rulesRes.rows.find(
        (r) => r.match_type === 'subject' && subjectLower.includes(r.match_value.toLowerCase())
      );
      const domainRule = rulesRes.rows.find(
        (r) =>
          r.match_type === 'domain' &&
          (domain === r.match_value.toLowerCase() || domain.endsWith(`.${r.match_value.toLowerCase()}`))
      );
      if (subjectRule) {
        senderStatus = subjectRule.decision;
      } else if (senderStatus === 'pending' && domainRule) {
        senderStatus = domainRule.decision;
      }
    }
  }

  // Resolve existing thread via In-Reply-To / References / normalized Subject
  let threadId: string | null = null;
  let threadIsIgnored = false;

  const refIds: string[] = [];
  if (input.inReplyTo) refIds.push(input.inReplyTo.trim());
  if (input.references) {
    for (const token of input.references.split(/\s+/)) {
      if (token.trim()) refIds.push(token.trim());
    }
  }

  if (refIds.length > 0) {
    const matchRes = await db.query<{ thread_id: string }>(
      `SELECT thread_id FROM messages WHERE user_id = $1 AND rfc_message_id = ANY($2::text[])
         AND account_id IS NOT DISTINCT FROM $3
         AND thread_id IN (SELECT id FROM threads WHERE trashed_at IS NULL) LIMIT 1`,
      [input.userId, refIds, accountId]
    );
    if (matchRes.rows.length > 0) {
      threadId = matchRes.rows[0].thread_id;
    }
  }

  if (!threadId) {
    const norm = normalizeSubject(subject);
    if (norm.length >= 3) {
      const subMatch = await db.query<{ id: string }>(
        `SELECT id FROM threads
         WHERE user_id = $1 AND LOWER(original_subject) = LOWER($2) AND trashed_at IS NULL AND account_id IS NOT DISTINCT FROM $3
         ORDER BY last_message_at DESC LIMIT 1`,
        [input.userId, norm, accountId]
      );
      if (subMatch.rows.length > 0) {
        threadId = subMatch.rows[0].id;
      }
    }
  }

  const targetBox: SenderStatus | 'sent' =
    input.forceBox || (direction === 'outbound' ? 'sent' : senderStatus);

  const hasAttachments = (input.attachments?.length || 0) > 0;
  const blockedCount = sanitized.spyPixelsBlocked.length;

  if (threadId) {
    const existingThread = await db.query<{ is_ignored: boolean; box: string }>(
      `SELECT is_ignored, box FROM threads WHERE id = $1`,
      [threadId]
    );
    threadIsIgnored = existingThread.rows[0]?.is_ignored ?? false;

    const shouldMarkUnseen = direction === 'inbound' && !threadIsIgnored && !input.forceSeen;
    const isInbound = direction === 'inbound';
    await db.query(
      `UPDATE threads SET
         snippet = $1,
         last_message_at = GREATEST(last_message_at, $2::timestamptz),
         message_count = message_count + 1,
         has_attachments = has_attachments OR $3,
         spy_pixels_blocked_total = spy_pixels_blocked_total + $4,
         is_seen = CASE WHEN $5 THEN FALSE ELSE is_seen END,
         box = CASE WHEN box = 'sent' AND $6 != 'sent' THEN $6 ELSE box END,
         is_waiting_on = CASE WHEN $8 THEN FALSE ELSE is_waiting_on END,
         waiting_since = CASE WHEN $8 THEN NULL ELSE waiting_since END,
         account_id = COALESCE(account_id, $9),
         mailbox_email = CASE WHEN mailbox_email = '' THEN $10 ELSE mailbox_email END,
         updated_at = NOW()
       WHERE id = $7`,
      [
        sanitized.textSnippet,
        receivedAt.toISOString(),
        hasAttachments,
        blockedCount,
        shouldMarkUnseen,
        targetBox,
        threadId,
        isInbound,
        accountId,
        mailboxEmail,
      ]
    );
  } else {
    threadId = uuidv4();
    const cleanOrig = normalizeSubject(subject) || subject;
    await db.query(
      `INSERT INTO threads (
         id, user_id, account_id, mailbox_email, subject, original_subject, snippet, box, is_seen,
         last_message_at, message_count, has_attachments, spy_pixels_blocked_total,
         primary_sender_email, primary_sender_name
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11, $12, $13, $14)`,
      [
        threadId,
        input.userId,
        accountId,
        mailboxEmail,
        subject,
        cleanOrig,
        sanitized.textSnippet,
        targetBox,
        input.forceSeen ?? direction === 'outbound',
        receivedAt.toISOString(),
        hasAttachments,
        blockedCount,
        fromEmail,
        fromName,
      ]
    );
  }

  const messageId = uuidv4();
  const rfcId = input.rfcMessageId || `<${messageId}@${config.cloudron.smtp.domain}>`;
  const finalUnsubUrl = input.unsubscribeUrl || sanitized.unsubscribeUrl || null;
  const finalUnsubMailto = input.unsubscribeMailto || sanitized.unsubscribeMailto || null;

  let icalRaw = input.icalRaw || null;
  if (!icalRaw && input.attachments && input.attachments.length > 0) {
    const icsAtt = input.attachments.find(
      (a) =>
        a.contentType.toLowerCase().includes('text/calendar') ||
        a.filename.toLowerCase().endsWith('.ics')
    );
    if (icsAtt) {
      icalRaw = icsAtt.content.toString('utf8');
    }
  }

  await db.query(
    `INSERT INTO messages (
       id, user_id, thread_id, sender_id, account_id, mailbox_email, delivered_to,
       imap_uid, imap_folder, rfc_message_id, in_reply_to, references_header,
       from_email, from_name, to_addresses, cc_addresses, subject,
       html_raw, html_sanitized, text_body, snippet, direction,
       spy_pixels_blocked, has_remote_images, unsubscribe_url, unsubscribe_mailto, ical_raw, received_at
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7,
       $8, $9, $10, $11, $12,
       $13, $14, $15::jsonb, $16::jsonb, $17,
       $18, $19, $20, $21, $22,
       $23::jsonb, $24, $25, $26, $27, $28
     )`,
    [
      messageId,
      input.userId,
      threadId,
      senderId,
      accountId,
      mailboxEmail,
      deliveredTo,
      imapUid,
      imapFolder,
      rfcId,
      input.inReplyTo || null,
      input.references || null,
      fromEmail,
      fromName,
      JSON.stringify(input.to),
      JSON.stringify(input.cc || []),
      subject,
      input.html || null,
      sanitized.html,
      input.text || stripHtmlToSnippet(sanitized.html, 10000),
      sanitized.textSnippet,
      direction,
      JSON.stringify(sanitized.spyPixelsBlocked),
      sanitized.hasRemoteImages,
      finalUnsubUrl,
      finalUnsubMailto,
      icalRaw,
      receivedAt.toISOString(),
    ]
  );

  // Store attachments in localstorage
  if (input.attachments && input.attachments.length > 0) {
    await fs.mkdir(config.attachmentsDir, { recursive: true });
    for (const att of input.attachments) {
      const attId = uuidv4();
      const safeName = att.filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
      const diskName = `${attId}_${safeName}`;
      const diskPath = path.join(config.attachmentsDir, diskName);
      await fs.writeFile(diskPath, att.content);

      await db.query(
        `INSERT INTO attachments (
           id, user_id, message_id, thread_id, filename, content_type,
           size_bytes, storage_path, content_id, is_inline
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          attId,
          input.userId,
          messageId,
          threadId,
          att.filename,
          att.contentType,
          att.content.byteLength,
          diskName,
          att.contentId || null,
          Boolean(att.isInline),
        ]
      );
    }
  }

  // HOI World: only allow own verified senders targeting world@<own-domain>.
  // Inbound emails are saved as drafts (published = FALSE) for explicit review;
  // only explicit outbound posts from HOI publish immediately.
  let worldPostId: string | undefined;
  const worldRecipients = input.to.filter((addr) => addr.address.toLowerCase().startsWith('world@'));
  if (worldRecipients.length > 0) {
    const [ownerRes, accountRes] = await Promise.all([
      db.query<{ email: string }>(`SELECT email FROM users WHERE id = $1 LIMIT 1`, [input.userId]),
      db.query<{ email_address: string }>(
        `SELECT email_address FROM mail_accounts WHERE user_id = $1`,
        [input.userId]
      ),
    ]);
    const ownAddresses = new Set<string>(
      [
        ownerRes.rows[0]?.email,
        ...accountRes.rows.map((r) => r.email_address),
        config.cloudron.smtp.from,
      ]
        .filter((a): a is string => Boolean(a && a.includes('@')))
        .map((a) => a.trim().toLowerCase())
    );
    const ownDomains = new Set<string>(
      [
        config.cloudron.smtp.domain,
        config.cloudron.email.domain,
        ...config.cloudron.email.domains,
        ...Array.from(ownAddresses).map((a) => a.split('@')[1]),
      ]
        .filter(Boolean)
        .map((d) => d.trim().toLowerCase())
    );

    const targetsOwnDomain = worldRecipients.some((addr) => {
      const dom = addr.address.toLowerCase().split('@')[1] || '';
      return ownDomains.has(dom);
    });
    const isOwnSender = ownAddresses.has(fromEmail);
    const isAuthenticated = direction === 'outbound' || input.dkimVerified === true;

    if (targetsOwnDomain && isOwnSender && isAuthenticated) {
      worldPostId = uuidv4();
      const baseSlug = slugify(subject);
      const uniqueSlug = `${baseSlug}-${worldPostId.slice(0, 6)}`;
      const publishNow = direction === 'outbound';
      await db.query(
        `INSERT INTO world_posts (id, user_id, slug, title, content_html, content_text, excerpt, published, published_at, source_message_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          worldPostId,
          input.userId,
          uniqueSlug,
          subject,
          sanitized.html,
          input.text || stripHtmlToSnippet(sanitized.html, 10000),
          sanitized.textSnippet,
          publishNow,
          receivedAt.toISOString(),
          messageId,
        ]
      );
    }
  }

  return { threadId, messageId, worldPostId };
}
