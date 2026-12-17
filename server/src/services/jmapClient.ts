import { DbClient } from '../db/client.js';
import { decryptSecret } from './crypto.js';
import { ingestEmail } from './ingestion.js';

export interface JmapSession {
  username: string;
  apiUrl: string;
  downloadUrl?: string;
  primaryMailAccountId: string;
  capabilities: string[];
}

export async function discoverJmapSession(
  sessionUrl: string,
  bearerToken: string
): Promise<JmapSession> {
  const normalizedUrl = sessionUrl.includes('.well-known/jmap')
    ? sessionUrl
    : `${sessionUrl.replace(/\/$/, '')}/.well-known/jmap`;

  const res = await fetch(normalizedUrl, {
    headers: {
      Authorization: `Bearer ${bearerToken}`,
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    throw new Error(`JMAP Session-Discovery fehlgeschlagen (HTTP ${res.status})`);
  }
  const data = (await res.json()) as {
    username?: string;
    apiUrl?: string;
    downloadUrl?: string;
    primaryAccounts?: Record<string, string>;
    capabilities?: Record<string, unknown>;
  };

  const apiUrl = String(data.apiUrl || '');
  const primaryMailAccountId =
    data.primaryAccounts?.['urn:ietf:params:jmap:mail'] ||
    Object.values(data.primaryAccounts || {})[0] ||
    '';
  if (!apiUrl || !primaryMailAccountId) {
    throw new Error('Ungültige JMAP-Session: apiUrl oder primaryAccounts fehlt');
  }

  return {
    username: String(data.username || ''),
    apiUrl,
    downloadUrl: data.downloadUrl,
    primaryMailAccountId,
    capabilities: Object.keys(data.capabilities || {}),
  };
}

/**
 * Syncs recent emails from a JMAP account (RFC 8620/8621 — Stalwart, Fastmail, Cyrus)
 * into HOI without needing IMAP polling.
 */
export async function syncJmapAccount(
  db: DbClient,
  userId: string,
  accountId: string,
  limit = 50
): Promise<{ synced: number; totalFound: number }> {
  const accRes = await db.query<{
    id: string;
    email_address: string;
    jmap_session_url: string;
    jmap_token_enc: string;
  }>(
    `SELECT id, email_address, jmap_session_url, jmap_token_enc
     FROM mail_accounts WHERE id = $1 AND user_id = $2 AND protocol = 'jmap' LIMIT 1`,
    [accountId, userId]
  );
  const acc = accRes.rows[0];
  if (!acc || !acc.jmap_session_url || !acc.jmap_token_enc) {
    throw new Error('JMAP-Konto nicht gefunden oder unvollständig konfiguriert');
  }

  const token = decryptSecret(acc.jmap_token_enc);
  const session = await discoverJmapSession(acc.jmap_session_url, token);

  const jmapReq = {
    using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'],
    methodCalls: [
      [
        'Email/query',
        {
          accountId: session.primaryMailAccountId,
          sort: [{ property: 'receivedAt', isAscending: false }],
          limit,
        },
        'q0',
      ],
      [
        'Email/get',
        {
          accountId: session.primaryMailAccountId,
          '#ids': { resultOf: 'q0', name: 'Email/query', path: '/ids' },
          properties: [
            'id',
            'messageId',
            'inReplyTo',
            'references',
            'from',
            'to',
            'cc',
            'subject',
            'receivedAt',
            'keywords',
            'preview',
            'textBody',
            'htmlBody',
            'bodyValues',
          ],
          fetchTextBodyValues: true,
          fetchHTMLBodyValues: true,
        },
        'g0',
      ],
    ],
  };

  const res = await fetch(session.apiUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(jmapReq),
  });
  if (!res.ok) {
    throw new Error(`JMAP API-Aufruf fehlgeschlagen (HTTP ${res.status})`);
  }

  const body = (await res.json()) as {
    methodResponses?: Array<[string, Record<string, unknown>, string]>;
  };
  const getResp = body.methodResponses?.find((r) => r[0] === 'Email/get')?.[1];
  const emails = (Array.isArray(getResp?.list) ? getResp.list : []) as Array<{
    id: string;
    messageId?: string[];
    inReplyTo?: string[];
    references?: string[];
    from?: Array<{ name?: string; email?: string }>;
    to?: Array<{ name?: string; email?: string }>;
    cc?: Array<{ name?: string; email?: string }>;
    subject?: string;
    receivedAt?: string;
    keywords?: Record<string, boolean>;
    preview?: string;
    textBody?: Array<{ partId: string }>;
    htmlBody?: Array<{ partId: string }>;
    bodyValues?: Record<string, { value?: string }>;
  }>;

  let synced = 0;
  for (const em of emails) {
    const rfcId = em.messageId?.[0] ? `<${em.messageId[0].replace(/^<|>$/g, '')}>` : `<jmap-${em.id}@hoi.local>`;
    const exists = await db.query(
      `SELECT id FROM messages WHERE user_id = $1 AND rfc_message_id = $2 AND account_id = $3 LIMIT 1`,
      [userId, rfcId, acc.id]
    );
    if (exists.rows.length > 0) continue;

    const fromObj = em.from?.[0];
    const from = {
      name: fromObj?.name || '',
      address: (fromObj?.email || 'unknown@jmap.local').toLowerCase(),
    };
    const to = (em.to || [])
      .filter((a) => a.email)
      .map((a) => ({ name: a.name || '', address: a.email!.toLowerCase() }));
    const cc = (em.cc || [])
      .filter((a) => a.email)
      .map((a) => ({ name: a.name || '', address: a.email!.toLowerCase() }));

    const htmlPartId = em.htmlBody?.[0]?.partId;
    const textPartId = em.textBody?.[0]?.partId;
    const html = htmlPartId ? em.bodyValues?.[htmlPartId]?.value || null : null;
    const text = (textPartId ? em.bodyValues?.[textPartId]?.value : '') || em.preview || '';
    const keywords = em.keywords || {};

    const ingested = await ingestEmail(db, {
      userId,
      accountId: acc.id,
      mailboxEmail: acc.email_address,
      rfcMessageId: rfcId,
      inReplyTo: em.inReplyTo?.[0] ? `<${em.inReplyTo[0].replace(/^<|>$/g, '')}>` : undefined,
      references: em.references?.map((r) => `<${r.replace(/^<|>$/g, '')}>`).join(' '),
      from,
      to: to.length > 0 ? to : [{ name: '', address: acc.email_address }],
      cc,
      subject: em.subject || '(Ohne Betreff)',
      html,
      text,
      receivedAt: em.receivedAt ? new Date(em.receivedAt) : new Date(),
      direction: from.address === acc.email_address.toLowerCase() ? 'outbound' : 'inbound',
      forceSeen: Boolean(keywords.$seen),
    });

    // Apply HOI JMAP keywords if set on another device
    const kwUpdates: string[] = [];
    if (keywords.$HoiReplyLater) kwUpdates.push('is_reply_later = TRUE');
    if (keywords.$HoiSetAside) kwUpdates.push('is_set_aside = TRUE');
    if (keywords.$HoiWaiting) kwUpdates.push('is_waiting_on = TRUE');
    if (keywords.$flagged || keywords.$HoiGolden) kwUpdates.push('is_golden = TRUE');
    if (kwUpdates.length > 0) {
      await db.query(
        `UPDATE threads SET ${kwUpdates.join(', ')}, updated_at = NOW() WHERE id = $1`,
        [ingested.threadId]
      );
    }
    synced++;
  }

  await db.query(
    `UPDATE mail_accounts SET last_synced_at = NOW(), last_error = NULL WHERE id = $1`,
    [acc.id]
  );

  return { synced, totalFound: emails.length };
}
