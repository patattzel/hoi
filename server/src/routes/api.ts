import fs from 'node:fs/promises';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { DbClient } from '../db/client.js';
import { config } from '../config.js';
import {
  AuthedRequest,
  buildOidcLoginUrl,
  buildOidcLogoutUrl,
  createAuthMiddleware,
  createSession,
  destroySession,
  handleOidcCallback,
} from '../services/auth.js';
import { encryptSecret } from '../services/crypto.js';
import {
  AccountIdentity,
  buildMergedIdentities,
  exchangeOidcTokenForResource,
  getAppBridgeOrigin,
  getMailAutoexpungeFromBridge,
  getMailboxSpamAllowlistFromBridge,
  getMailboxSpamBlocklistFromBridge,
  getMailboxSpamLearnFromBridge,
  getMailboxUsageFromBridge,
  getUserOidcTokenStatus,
  setMailboxSpamAllowlistOnBridge,
  setMailboxSpamBlocklistOnBridge,
  syncBridgeMailboxesForUser,
} from '../services/cloudronBridge.js';
import {
  DiscoveredCloudronMailbox,
  discoverAssignedMailboxes,
  verifyCloudronImapCredentials,
} from '../services/cloudronMailboxes.js';
import { fetchProxiedImage } from '../services/imageProxy.js';
import {
  EmailAddress,
  IncomingAttachment,
  SenderStatus,
  ingestEmail,
  slugify,
} from '../services/ingestion.js';
import { subscribeUserEvents } from '../services/realtimeHub.js';
import {
  formatComposedTextToHtml,
  plainTextToHtml,
  sanitizeEmailHtml,
  stripHtmlToSnippet,
} from '../services/sanitizer.js';
import {
  DbAccountForSieve,
  SieveError,
  createSieveFilter,
  deleteSieveFilter,
  getSieveOverview,
  setSieveForwarding,
  setSieveVacation,
  updateSieveFilter,
} from '../services/sieveClient.js';
import { isAddressAllowedForAccount, sendOutboundEmail } from '../services/smtpSender.js';
import { ImapSyncWorker } from '../services/imapWorker.js';
import { BubbleUpWorker } from '../services/bubbleUpWorker.js';
import { createCalendarRouter } from './calendar.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 10 },
});

function parseAddressList(input: unknown): EmailAddress[] {
  if (!input) return [];
  if (Array.isArray(input)) {
    return input
      .map((item) => {
        if (typeof item === 'string') return { name: '', address: item.trim().toLowerCase() };
        if (item && typeof item === 'object' && 'address' in item) {
          return {
            name: String((item as { name?: string }).name || '').trim(),
            address: String((item as { address: string }).address).trim().toLowerCase(),
          };
        }
        return null;
      })
      .filter((a): a is EmailAddress => Boolean(a && a.address.includes('@')));
  }
  if (typeof input === 'string') {
    return input
      .split(/[,;]+/)
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const match = part.match(/^(.+?)\s*<([^>]+)>$/);
        if (match) {
          return { name: match[1].replace(/^"|"$/g, '').trim(), address: match[2].trim().toLowerCase() };
        }
        return { name: '', address: part.toLowerCase() };
      })
      .filter((a) => a.address.includes('@'));
  }
  return [];
}

export function createApiRouter(
  db: DbClient,
  imapWorker: ImapSyncWorker,
  bubbleUpWorker: BubbleUpWorker
): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  // =========================================================================
  // HEALTH CHECK (Cloudron healthCheckPath)
  // =========================================================================
  router.get('/health', async (_req, res) => {
    const ok = await db.ping();
    res.status(ok ? 200 : 503).json({
      status: ok ? 'ok' : 'degraded',
      app: 'HOI',
      database: db.backend,
      cloudron: config.cloudron.isCloudron,
      uptime: Math.floor(process.uptime()),
    });
  });

  // =========================================================================
  // PRIVACY IMAGE PROXY (HMAC-signed, no session required for <img> tags)
  // =========================================================================
  router.get('/proxy/image', async (req, res) => {
    const rawUrl = String(req.query.url || '');
    const sig = String(req.query.sig || '');
    if (!rawUrl || !sig) {
      res.status(400).send('Missing url or sig');
      return;
    }
    try {
      const img = await fetchProxiedImage(rawUrl, sig);
      res.setHeader('Content-Type', img.contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(img.buffer);
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode || 502;
      res.status(status).send('Image unavailable');
    }
  });

  // =========================================================================
  // PUBLIC HOI WORLD SUBSCRIBE
  // =========================================================================
  router.post('/world/subscribe', async (req, res, next) => {
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      if (!email || !email.includes('@')) {
        res.status(400).json({ error: 'Ungültige E-Mail-Adresse' });
        return;
      }
      const ownerRes = await db.query<{ id: string }>(
        `SELECT id FROM users ORDER BY created_at ASC LIMIT 1`
      );
      if (ownerRes.rows.length === 0) {
        res.status(404).json({ error: 'Blog nicht gefunden' });
        return;
      }
      await db.query(
        `INSERT INTO world_subscribers (id, user_id, email, confirmed)
         VALUES ($1, $2, $3, TRUE)
         ON CONFLICT (user_id, email) DO NOTHING`,
        [uuidv4(), ownerRes.rows[0].id, email]
      );
      if (req.headers.accept?.includes('text/html')) {
        res.redirect('/world?subscribed=1');
        return;
      }
      res.json({ ok: true, email });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // AUTHENTICATION (Cloudron OIDC + Local Login + Dev Auto-Login)
  // =========================================================================
  router.get('/auth/oidc/login', async (req, res, next) => {
    try {
      const oidcActive =
        config.cloudron.oidc.enabled ||
        Boolean((process.env.CLOUDRON_OIDC_ISSUER || process.env.CLOUDRON_OIDC_DISCOVERY_URL) && process.env.CLOUDRON_OIDC_CLIENT_ID);
      if (!oidcActive) {
        res.redirect('/');
        return;
      }
      const url = await buildOidcLoginUrl(res, req);
      res.redirect(url);
    } catch (err) {
      next(err);
    }
  });

  router.get('/auth/oidc/callback', async (req, res, next) => {
    try {
      const user = await handleOidcCallback(db, req, res);
      // Kick off immediate IMAP sync across all newly provisioned Cloudron mailboxes
      imapWorker.triggerUserSync(user.id);
      res.redirect('/');
    } catch (err) {
      next(err);
    }
  });

  router.post('/auth/login', async (req, res, next) => {
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      const userRes = await db.query<{
        id: string;
        email: string;
        display_name: string;
        password_hash: string | null;
      }>(`SELECT id, email, display_name, password_hash FROM users WHERE email = $1 LIMIT 1`, [
        email,
      ]);

      const user = userRes.rows[0];
      if (!user || !user.password_hash || !(await bcrypt.compare(password, user.password_hash))) {
        res.status(401).json({ error: 'Ungültige Zugangsdaten' });
        return;
      }

      await createSession(db, user.id, res);
      res.json({ ok: true, user: { id: user.id, email: user.email, display_name: user.display_name } });
    } catch (err) {
      next(err);
    }
  });

  router.post('/auth/logout', async (req, res, next) => {
    try {
      await destroySession(db, req, res);
      const logoutUrl = await buildOidcLogoutUrl(req);
      res.json({ ok: true, logoutUrl });
    } catch (err) {
      next(err);
    }
  });

  // All routes below require authentication
  router.use(requireAuth);

  // Real-time Server-Sent Events stream for instant IMAP IDLE push
  router.get('/events', (req: AuthedRequest, res) => {
    const unsub = subscribeUserEvents(req.user!.id, res);
    req.on('close', unsub);
  });

  router.get('/auth/me', async (req: AuthedRequest, res: Response, next) => {
    try {
      const user = req.user!;
      const oidcActive =
        config.cloudron.oidc.enabled ||
        Boolean((process.env.CLOUDRON_OIDC_ISSUER || process.env.CLOUDRON_OIDC_DISCOVERY_URL) && process.env.CLOUDRON_OIDC_CLIENT_ID);

      let bridgeSync: Awaited<ReturnType<typeof syncBridgeMailboxesForUser>> | null = null;
      if (getAppBridgeOrigin() && (oidcActive || user.oidc_sub)) {
        bridgeSync = await syncBridgeMailboxesForUser(db, user, {
          userDisplayName: user.display_name,
        });
      }

      const accountsRes = await db.query<{
        id: string;
        label: string;
        email_address: string;
        imap_host: string;
        is_cloudron_default: boolean;
        is_primary: boolean;
        auth_mode: string;
        aliases_json: unknown;
        identities_json: unknown;
        sync_spam_acl: boolean;
        enabled: boolean;
        last_synced_at: string | null;
        last_error: string | null;
      }>(
        `SELECT id, label, email_address, imap_host, is_cloudron_default, is_primary,
                auth_mode, aliases_json, identities_json, sync_spam_acl,
                enabled, last_synced_at, last_error
         FROM mail_accounts
         WHERE user_id = $1
         ORDER BY is_primary DESC, is_cloudron_default DESC, created_at ASC`,
        [user.id]
      );

      const hasUnsyncedAccounts = accountsRes.rows.some(
        (r) => r.enabled && Boolean(r.imap_host || r.is_cloudron_default) && !r.last_synced_at
      );
      if ((bridgeSync?.ok && (bridgeSync.added > 0 || bridgeSync.hasUnsyncedAccounts)) || hasUnsyncedAccounts) {
        imapWorker.triggerUserSync(user.id);
      }

      let needsOidcReauth = Boolean(bridgeSync?.needsOidcReauth);
      if (!bridgeSync && oidcActive && getAppBridgeOrigin()) {
        const tokenStatus = await getUserOidcTokenStatus(db, user.id).catch(() => ({
          needsReauth: false,
        }));
        needsOidcReauth = tokenStatus.needsReauth;
      }

      res.json({
        user,
        accounts: accountsRes.rows.map(({ imap_host: _h, ...rest }) => rest),
        cloudron: {
          isCloudron: config.cloudron.isCloudron,
          oidcEnabled: oidcActive,
          providerName: config.cloudron.oidc.providerName,
          imapEnabled: config.cloudron.imap.enabled,
          smtpEnabled: config.cloudron.smtp.enabled,
          needsOidcReauth,
          bridgeActive: Boolean(bridgeSync?.ok),
          bridgeError: bridgeSync && !bridgeSync.ok ? bridgeSync.error : undefined,
          sieveEnabled: Boolean(config.cloudron.email.sieveHost || process.env.CLOUDRON_EMAIL_SIEVE_SERVER),
          contactsEnabled: Boolean(config.cloudron.contactsOrigin),
          emailAddon: {
            enabled: config.cloudron.email.enabled,
            domain: config.cloudron.email.domain,
            domains: config.cloudron.email.domains,
            imapHost: config.cloudron.email.imapHost,
            smtpHost: config.cloudron.email.smtpHost,
            discoveryApiEnabled: config.cloudron.api.enabled,
            appBridgeEnabled: Boolean(getAppBridgeOrigin()),
          },
          demoMode: config.demoMode,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // SUMMARY & BADGE COUNTS
  // =========================================================================
  router.get('/summary', async (req: AuthedRequest, res, next) => {
    try {
      await bubbleUpWorker.processDue();
      const userId = req.user!.id;
      const accountId = String(req.query.accountId || '').trim();
      const filterAccount = Boolean(accountId && accountId !== 'all');

      const threadParams: unknown[] = filterAccount ? [userId, accountId] : [userId];
      const threadWhere = filterAccount ? 'user_id = $1 AND account_id = $2' : 'user_id = $1';

      const [screenerRes, countsRes, pixelsRes, perAccountRes] = await Promise.all([
        db.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM senders WHERE user_id = $1 AND status = 'pending'`,
          [userId]
        ),
        db.query<{
          imbox_unseen: string;
          imbox_total: string;
          feed_unseen: string;
          paper_trail_total: string;
          reply_later_count: string;
          set_aside_count: string;
          waiting_on_count: string;
          bubble_up_scheduled_count: string;
          bubbled_up_count: string;
        }>(
          `SELECT
             COUNT(*) FILTER (WHERE box = 'imbox' AND is_seen = FALSE AND is_ignored = FALSE AND (bubble_up_at IS NULL OR bubble_up_at <= NOW()))::text AS imbox_unseen,
             COUNT(*) FILTER (WHERE box = 'imbox' AND is_ignored = FALSE AND (bubble_up_at IS NULL OR bubble_up_at <= NOW()))::text AS imbox_total,
             COUNT(*) FILTER (WHERE box = 'feed' AND is_seen = FALSE AND is_ignored = FALSE)::text AS feed_unseen,
             COUNT(*) FILTER (WHERE box = 'paper_trail')::text AS paper_trail_total,
             COUNT(*) FILTER (WHERE is_reply_later = TRUE)::text AS reply_later_count,
             COUNT(*) FILTER (WHERE is_set_aside = TRUE)::text AS set_aside_count,
             COUNT(*) FILTER (WHERE is_waiting_on = TRUE)::text AS waiting_on_count,
             COUNT(*) FILTER (WHERE bubble_up_at IS NOT NULL AND bubble_up_at > NOW())::text AS bubble_up_scheduled_count,
             COUNT(*) FILTER (WHERE bubbled_up = TRUE AND is_ignored = FALSE)::text AS bubbled_up_count
           FROM threads WHERE trashed_at IS NULL AND ${threadWhere}`,
          threadParams
        ),
        db.query<{ total: string }>(
          `SELECT COALESCE(SUM(spy_pixels_blocked_total), 0)::text AS total FROM threads WHERE trashed_at IS NULL AND ${threadWhere}`,
          threadParams
        ),
        db.query<{
          account_id: string;
          mailbox_email: string;
          imbox_unseen: number;
          total_count: number;
        }>(
          `SELECT account_id,
                  MAX(mailbox_email) AS mailbox_email,
                  COUNT(*) FILTER (WHERE box = 'imbox' AND is_seen = FALSE AND is_ignored = FALSE AND (bubble_up_at IS NULL OR bubble_up_at <= NOW()))::int AS imbox_unseen,
                  COUNT(*) FILTER (WHERE box != 'blocked')::int AS total_count
           FROM threads
           WHERE user_id = $1 AND account_id IS NOT NULL AND trashed_at IS NULL
           GROUP BY account_id`,
          [userId]
        ),
      ]);

      const c = countsRes.rows[0];
      res.json({
        screenerPending: Number(screenerRes.rows[0]?.count || 0),
        imboxUnseen: Number(c?.imbox_unseen || 0),
        imboxTotal: Number(c?.imbox_total || 0),
        feedUnseen: Number(c?.feed_unseen || 0),
        paperTrailTotal: Number(c?.paper_trail_total || 0),
        replyLaterCount: Number(c?.reply_later_count || 0),
        setAsideCount: Number(c?.set_aside_count || 0),
        waitingOnCount: Number(c?.waiting_on_count || 0),
        bubbleUpScheduledCount: Number(c?.bubble_up_scheduled_count || 0),
        bubbledUpCount: Number(c?.bubbled_up_count || 0),
        spyPixelsBlockedTotal: Number(pixelsRes.rows[0]?.total || 0),
        perAccount: perAccountRes.rows.map((r) => ({
          accountId: r.account_id,
          email: r.mailbox_email,
          imboxUnseen: Number(r.imbox_unseen || 0),
          totalCount: Number(r.total_count || 0),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // THE SCREENER & SENDERS MANAGEMENT
  // =========================================================================
  router.get('/screener', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const sendersRes = await db.query<{
        id: string;
        email: string;
        name: string;
        domain: string;
        status: SenderStatus;
        avatar_color: string;
        created_at: string;
      }>(
        `SELECT id, email, name, domain, status, avatar_color, created_at
         FROM senders
         WHERE user_id = $1 AND status = 'pending'
         ORDER BY created_at DESC`,
        [userId]
      );

      const items = await Promise.all(
        sendersRes.rows.map(async (sender) => {
          const msgRes = await db.query<{
            id: string;
            thread_id: string;
            mailbox_email: string;
            subject: string;
            snippet: string;
            html_sanitized: string;
            spy_pixels_blocked: unknown;
            unsubscribe_url: string | null;
            unsubscribe_mailto: string | null;
            received_at: string;
          }>(
            `SELECT id, thread_id, mailbox_email, subject, snippet, html_sanitized, spy_pixels_blocked,
                    unsubscribe_url, unsubscribe_mailto, received_at
             FROM messages
             WHERE user_id = $1 AND from_email = $2
             ORDER BY received_at DESC LIMIT 1`,
            [userId, sender.email]
          );

          const countRes = await db.query<{ count: string }>(
            `SELECT COUNT(*)::text AS count FROM messages WHERE user_id = $1 AND from_email = $2`,
            [userId, sender.email]
          );

          const attRes = await db.query<{ filename: string; content_type: string; size_bytes: number }>(
            `SELECT filename, content_type, size_bytes FROM attachments WHERE message_id = $1`,
            [msgRes.rows[0]?.id || '']
          );

          return {
            ...sender,
            messageCount: Number(countRes.rows[0]?.count || 0),
            latestMessage: msgRes.rows[0] || null,
            attachments: attRes.rows,
          };
        })
      );

      res.json({ items });
    } catch (err) {
      next(err);
    }
  });

  router.post('/screener/:senderId/decide', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const { senderId } = req.params;
      const decision = String(req.body?.decision || '') as SenderStatus;
      const allowed: SenderStatus[] = ['imbox', 'feed', 'paper_trail', 'blocked', 'pending'];
      if (!allowed.includes(decision)) {
        res.status(400).json({ error: 'Ungültige Screener-Entscheidung' });
        return;
      }

      const prevRes = await db.query<{ status: SenderStatus }>(
        `SELECT status FROM senders WHERE id = $1 AND user_id = $2`,
        [senderId, userId]
      );
      const prevStatus = prevRes.rows[0]?.status;

      const senderRes = await db.query<{ id: string; email: string }>(
        `UPDATE senders
         SET status = $1, screened_at = NOW(), updated_at = NOW()
         WHERE id = $2 AND user_id = $3
         RETURNING id, email`,
        [decision, senderId, userId]
      );

      if (senderRes.rows.length === 0) {
        res.status(404).json({ error: 'Absender nicht gefunden' });
        return;
      }

      const senderEmail = senderRes.rows[0].email;

      // Move all existing threads from this sender to the chosen destination
      await db.query(
        `UPDATE threads
         SET box = $1,
             is_seen = CASE WHEN $1 = 'blocked' THEN TRUE ELSE is_seen END,
             updated_at = NOW()
         WHERE user_id = $2 AND LOWER(primary_sender_email) = LOWER($3)`,
        [decision, userId, senderEmail]
      );

      // Best-effort Cloudron SpamAssassin IMAP move & App Bridge blocklist sync
      if (decision === 'blocked') {
        void imapWorker.moveSenderMessagesOnImap(userId, senderEmail, 'spam').catch(() => {});
        if (getAppBridgeOrigin()) {
          void (async () => {
            const accs = await db.query<{ email_address: string }>(
              `SELECT email_address FROM mail_accounts
               WHERE user_id = $1 AND auth_mode = 'cloudron_oidc' AND sync_spam_acl = TRUE`,
              [userId]
            );
            for (const row of accs.rows) {
              const [name, domain] = row.email_address.split('@');
              if (!name || !domain) continue;
              const current = await getMailboxSpamBlocklistFromBridge(db, userId, name, domain).catch(
                () => null
              );
              if (current && !current.includes(senderEmail.toLowerCase())) {
                await setMailboxSpamBlocklistOnBridge(db, userId, name, domain, [
                  ...current,
                  senderEmail.toLowerCase(),
                ]).catch(() => {});
              }
            }
          })();
        }
      } else if (prevStatus === 'blocked' && decision === 'imbox') {
        void imapWorker.moveSenderMessagesOnImap(userId, senderEmail, 'inbox').catch(() => {});
      }

      res.json({ ok: true, senderId, decision });
    } catch (err) {
      next(err);
    }
  });

  router.get('/senders', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const status = String(req.query.status || 'all');
      const params: unknown[] = [userId];
      let where = 'WHERE s.user_id = $1';
      if (status !== 'all') {
        params.push(status);
        where += ` AND s.status = $${params.length}`;
      }

      const rows = await db.query(
        `SELECT s.id, s.email, s.name, s.domain, s.status, s.avatar_color, s.notes, s.is_bundled, s.screened_at,
                (SELECT COUNT(*)::int FROM messages m WHERE m.user_id = s.user_id AND m.from_email = s.email) AS message_count
         FROM senders s
         ${where}
         ORDER BY s.updated_at DESC`,
        params
      );
      res.json({ senders: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.get('/senders/:senderId/dossier', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const { senderId } = req.params;

      const senderRes = await db.query<{
        id: string;
        email: string;
        name: string;
        domain: string;
        status: SenderStatus;
        avatar_color: string;
        notes: string;
        is_bundled: boolean;
        screened_at: string | null;
      }>(
        `SELECT s.id, s.email, s.name, s.domain, s.status, s.avatar_color, s.notes, s.is_bundled, s.screened_at
         FROM senders s
         WHERE s.id = $1 AND s.user_id = $2`,
        [senderId, userId]
      );
      if (senderRes.rows.length === 0) {
        res.status(404).json({ error: 'Absender nicht gefunden' });
        return;
      }

      const sender = senderRes.rows[0];
      const [threadsRes, attsRes, statsRes] = await Promise.all([
        db.query(
          `SELECT id, subject, snippet, box, is_seen, is_golden, is_waiting_on, last_message_at, message_count, has_attachments
           FROM threads
           WHERE user_id = $1 AND trashed_at IS NULL AND LOWER(primary_sender_email) = LOWER($2)
           ORDER BY last_message_at DESC
           LIMIT 25`,
          [userId, sender.email]
        ),
        db.query(
          `SELECT a.id, a.filename, a.content_type, a.size_bytes, a.thread_id, a.message_id,
                  t.subject AS thread_subject, m.received_at
           FROM attachments a
           JOIN messages m ON m.id = a.message_id
           JOIN threads t ON t.id = a.thread_id
           WHERE a.user_id = $1 AND t.trashed_at IS NULL AND LOWER(m.from_email) = LOWER($2)
           ORDER BY m.received_at DESC
           LIMIT 25`,
          [userId, sender.email]
        ),
        db.query<{
          message_count: number;
          thread_count: number;
          spy_pixels_blocked_total: number;
        }>(
          `SELECT
             (SELECT COUNT(*)::int FROM messages m WHERE m.user_id = $1 AND LOWER(m.from_email) = LOWER($2)) AS message_count,
             (SELECT COUNT(*)::int FROM threads t WHERE t.user_id = $1 AND LOWER(t.primary_sender_email) = LOWER($2)) AS thread_count,
             (SELECT COALESCE(SUM(t.spy_pixels_blocked_total), 0)::int FROM threads t WHERE t.user_id = $1 AND LOWER(t.primary_sender_email) = LOWER($2)) AS spy_pixels_blocked_total`,
          [userId, sender.email]
        ),
      ]);

      const stats = statsRes.rows[0] || {
        message_count: 0,
        thread_count: 0,
        spy_pixels_blocked_total: 0,
      };
      res.json({
        sender: { ...sender, message_count: stats.message_count },
        threads: threadsRes.rows,
        attachments: attsRes.rows,
        stats,
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/senders/:senderId', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const { senderId } = req.params;
      const { status, notes, name, is_bundled } = req.body || {};

      const existing = await db.query<{ email: string }>(
        `SELECT email FROM senders WHERE id = $1 AND user_id = $2`,
        [senderId, userId]
      );
      if (existing.rows.length === 0) {
        res.status(404).json({ error: 'Absender nicht gefunden' });
        return;
      }

      if (status) {
        await db.query(
          `UPDATE senders SET status = $1, screened_at = NOW(), updated_at = NOW() WHERE id = $2 AND user_id = $3`,
          [status, senderId, userId]
        );
        await db.query(
          `UPDATE threads SET box = $1, updated_at = NOW() WHERE user_id = $2 AND LOWER(primary_sender_email) = LOWER($3)`,
          [status, userId, existing.rows[0].email]
        );
      }
      if (typeof notes === 'string') {
        await db.query(
          `UPDATE senders SET notes = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3`,
          [notes, senderId, userId]
        );
      }
      if (typeof name === 'string') {
        await db.query(
          `UPDATE senders SET name = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3`,
          [name, senderId, userId]
        );
      }
      if (typeof is_bundled === 'boolean') {
        await db.query(
          `UPDATE senders SET is_bundled = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3`,
          [is_bundled, senderId, userId]
        );
      }

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // THREADS (Imbox, The Feed, Paper Trail, Reply Later, Set Aside, Everything)
  // =========================================================================
  router.get('/threads', async (req: AuthedRequest, res, next) => {
    try {
      await bubbleUpWorker.processDue();
      const userId = req.user!.id;
      const box = String(req.query.box || 'imbox');
      const q = String(req.query.q || '').trim();
      const accountId = String(req.query.accountId || '').trim();

      const params: unknown[] = [userId];
      const conditions: string[] = ['t.user_id = $1',
        box === 'trash' ? 't.trashed_at IS NOT NULL' : 't.trashed_at IS NULL'];

      if (accountId && accountId !== 'all') {
        params.push(accountId);
        conditions.push(`t.account_id = $${params.length}`);
      }

      if (box === 'imbox') {
        conditions.push(
          `t.box = 'imbox' AND t.is_ignored = FALSE AND (t.bubble_up_at IS NULL OR t.bubble_up_at <= NOW())`
        );
      } else if (box === 'feed') {
        conditions.push(`t.box = 'feed' AND t.is_ignored = FALSE`);
      } else if (box === 'paper_trail') {
        conditions.push(`t.box = 'paper_trail' AND t.is_ignored = FALSE`);
      } else if (box === 'board') {
        conditions.push(`t.box != 'blocked' AND (t.is_reply_later OR t.is_set_aside OR t.is_waiting_on)`);
      } else if (box === 'reply_later') {
        conditions.push(`t.is_reply_later = TRUE`);
      } else if (box === 'set_aside') {
        conditions.push(`t.is_set_aside = TRUE`);
      } else if (box === 'waiting_on') {
        conditions.push(`t.is_waiting_on = TRUE`);
      } else if (box === 'bubble_up') {
        conditions.push(`(t.bubble_up_at IS NOT NULL OR t.bubbled_up = TRUE)`);
      } else if (box === 'sent') {
        conditions.push(`EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = t.id AND m.direction = 'outbound')`);
      } else if (box === 'ignored') {
        conditions.push(`t.is_ignored = TRUE`);
      } else if (box === 'everything') {
        conditions.push(`t.box != 'blocked'`);
      }

      if (q) {
        params.push(`%${q}%`);
        const idx = params.length;
        conditions.push(`(
          t.subject ILIKE $${idx}
          OR t.snippet ILIKE $${idx}
          OR t.primary_sender_name ILIKE $${idx}
          OR t.primary_sender_email ILIKE $${idx}
          OR EXISTS (SELECT 1 FROM notes n WHERE n.thread_id = t.id AND n.user_id = t.user_id AND n.content ILIKE $${idx})
          OR EXISTS (
            SELECT 1 FROM messages m
            WHERE m.thread_id = t.id AND (m.text_body ILIKE $${idx} OR m.subject ILIKE $${idx})
          )
        )`);
      }

      const orderBy = box === 'trash' ? 't.trashed_at DESC' :
        box === 'imbox'
          ? 't.is_golden DESC, t.bubbled_up DESC, t.last_message_at DESC'
          : box === 'bubble_up'
          ? 't.bubbled_up DESC, COALESCE(t.bubble_up_at, t.last_message_at) ASC'
          : box === 'waiting_on'
          ? 'COALESCE(t.waiting_since, t.last_message_at) ASC'
          : 't.last_message_at DESC';

      const threadsRes = await db.query<{
        id: string;
        account_id: string | null;
        mailbox_email: string;
        subject: string;
        original_subject: string;
        snippet: string;
        box: string;
        is_seen: boolean;
        is_reply_later: boolean;
        is_set_aside: boolean;
        is_ignored: boolean;
        is_golden: boolean;
        is_waiting_on: boolean;
        waiting_since: string | null;
        bubble_up_at: string | null;
        bubbled_up: boolean;
        last_message_at: string;
        message_count: number;
        has_attachments: boolean;
        spy_pixels_blocked_total: number;
        primary_sender_email: string;
        primary_sender_name: string;
        avatar_color: string | null;
        sender_id: string | null;
        sender_bundled: boolean;
        unsubscribe_url: string | null;
        note_count: number;
        note_preview: string | null;
        steps_total: number;
        steps_done: number;
      }>(
        `SELECT t.id, t.account_id, t.mailbox_email, t.subject, t.original_subject, t.snippet, t.box,
                t.trashed_at, t.is_seen, t.is_reply_later, t.is_set_aside, t.is_ignored, t.is_golden,
                t.is_waiting_on, t.waiting_since,
                t.bubble_up_at, t.bubbled_up, t.last_message_at, t.message_count,
                t.has_attachments, t.spy_pixels_blocked_total,
                t.primary_sender_email, t.primary_sender_name,
                s.avatar_color, s.id AS sender_id, COALESCE(s.is_bundled, FALSE) AS sender_bundled,
                (SELECT m.unsubscribe_url FROM messages m WHERE m.thread_id = t.id AND m.unsubscribe_url IS NOT NULL ORDER BY m.received_at DESC LIMIT 1) AS unsubscribe_url,
                (SELECT COUNT(*)::int FROM notes n WHERE n.thread_id = t.id AND n.user_id = t.user_id) AS note_count,
                (SELECT LEFT(n.content, 160) FROM notes n WHERE n.thread_id = t.id AND n.user_id = t.user_id
                 ORDER BY n.updated_at DESC LIMIT 1) AS note_preview,
                (SELECT COUNT(*)::int FROM thread_steps ts WHERE ts.thread_id = t.id) AS steps_total,
                (SELECT COUNT(*)::int FROM thread_steps ts WHERE ts.thread_id = t.id AND ts.completed = TRUE) AS steps_done
         FROM threads t
         LEFT JOIN senders s ON s.user_id = t.user_id AND LOWER(s.email) = LOWER(t.primary_sender_email)
         WHERE ${conditions.join(' AND ')}
         ORDER BY ${orderBy}
         LIMIT 100`,
        params
      );

      // For The Feed, include full expanded HTML of latest message so newsletters render directly open!
      if (box === 'feed') {
        const enriched = await Promise.all(
          threadsRes.rows.map(async (t) => {
            const latestMsg = await db.query<{
              id: string;
              html_sanitized: string;
              text_body: string;
              spy_pixels_blocked: unknown;
              unsubscribe_url: string | null;
              unsubscribe_mailto: string | null;
              received_at: string;
            }>(
              `SELECT id, html_sanitized, text_body, spy_pixels_blocked, unsubscribe_url, unsubscribe_mailto, received_at
               FROM messages WHERE thread_id = $1 ORDER BY received_at DESC LIMIT 1`,
              [t.id]
            );
            return { ...t, latestMessage: latestMsg.rows[0] || null };
          })
        );
        res.json({ threads: enriched });
        return;
      }

      // For Paper Trail, include attachment chips inline
      if (box === 'paper_trail') {
        const enriched = await Promise.all(
          threadsRes.rows.map(async (t) => {
            const atts = await db.query<{ id: string; filename: string; content_type: string; size_bytes: number }>(
              `SELECT id, filename, content_type, size_bytes FROM attachments WHERE thread_id = $1`,
              [t.id]
            );
            return { ...t, attachments: atts.rows };
          })
        );
        res.json({ threads: enriched });
        return;
      }

      res.json({ threads: threadsRes.rows });
    } catch (err) {
      next(err);
    }
  });

  router.get('/threads/:id', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const { id } = req.params;

      const threadRes = await db.query(
        `SELECT t.*, s.id AS sender_id, s.status AS sender_status, s.avatar_color, s.notes AS sender_notes,
                COALESCE(s.is_bundled, FALSE) AS sender_bundled
         FROM threads t
         LEFT JOIN senders s ON s.user_id = t.user_id AND LOWER(s.email) = LOWER(t.primary_sender_email)
         WHERE t.id = $1 AND t.user_id = $2`,
        [id, userId]
      );

      if (threadRes.rows.length === 0) {
        res.status(404).json({ error: 'Thread nicht gefunden' });
        return;
      }

      const [messagesRes, attachmentsRes, notesRes, clipsRes, stepsRes] = await Promise.all([
        db.query(
          `SELECT id, thread_id, sender_id, account_id, mailbox_email, delivered_to,
                  rfc_message_id, in_reply_to, from_email, from_name,
                  to_addresses, cc_addresses, subject, html_sanitized, text_body, snippet,
                  direction, spy_pixels_blocked, has_remote_images, unsubscribe_url, unsubscribe_mailto,
                  reactions, received_at
           FROM messages
           WHERE thread_id = $1 AND user_id = $2
           ORDER BY received_at ASC`,
          [id, userId]
        ),
        db.query(
          `SELECT id, message_id, filename, content_type, size_bytes, is_inline, created_at
           FROM attachments
           WHERE thread_id = $1 AND user_id = $2
           ORDER BY created_at ASC`,
          [id, userId]
        ),
        db.query(
          `SELECT id, content, created_at, updated_at
           FROM notes
           WHERE thread_id = $1 AND user_id = $2
           ORDER BY created_at DESC`,
          [id, userId]
        ),
        db.query(
          `SELECT id, quote_text, note, sender_name, created_at
           FROM clips
           WHERE thread_id = $1 AND user_id = $2
           ORDER BY created_at DESC`,
          [id, userId]
        ),
        db.query(
          `SELECT id, title, completed, position, created_at
           FROM thread_steps
           WHERE thread_id = $1 AND user_id = $2
           ORDER BY position ASC, created_at ASC`,
          [id, userId]
        ),
      ]);

      res.json({
        thread: threadRes.rows[0],
        messages: messagesRes.rows,
        attachments: attachmentsRes.rows,
        notes: notesRes.rows,
        clips: clipsRes.rows,
        steps: stepsRes.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/threads/:id', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const { id } = req.params;
      const body = req.body || {};

      const sets: string[] = [];
      const params: unknown[] = [];

      const assign = (col: string, val: unknown) => {
        params.push(val);
        sets.push(`${col} = $${params.length}`);
      };

      if (typeof body.is_seen === 'boolean') {
        assign('is_seen', body.is_seen);
        if (body.is_seen) assign('bubbled_up', false);
      }
      if (typeof body.is_reply_later === 'boolean') assign('is_reply_later', body.is_reply_later);
      if (typeof body.is_set_aside === 'boolean') assign('is_set_aside', body.is_set_aside);
      if (typeof body.is_ignored === 'boolean') assign('is_ignored', body.is_ignored);
      if (typeof body.is_golden === 'boolean') assign('is_golden', body.is_golden);
      if (typeof body.is_waiting_on === 'boolean') {
        assign('is_waiting_on', body.is_waiting_on);
        assign('waiting_since', body.is_waiting_on ? new Date().toISOString() : null);
      }
      if (body.bubble_up_at !== undefined) {
        assign('bubble_up_at', body.bubble_up_at ? new Date(body.bubble_up_at).toISOString() : null);
        if (body.bubble_up_at) {
          assign('is_seen', true);
          assign('bubbled_up', false);
        }
      }
      if (typeof body.bubbled_up === 'boolean') assign('bubbled_up', body.bubbled_up);
      if (typeof body.subject === 'string' && body.subject.trim()) {
        assign('subject', body.subject.trim());
      }
      if (typeof body.box === 'string') {
        assign('box', body.box);
      }

      if (sets.length === 0) {
        res.status(400).json({ error: 'Keine Änderungen angegeben' });
        return;
      }

      sets.push('updated_at = NOW()');
      params.push(id, userId);

      const updated = await db.query(
        `UPDATE threads SET ${sets.join(', ')}
         WHERE id = $${params.length - 1} AND user_id = $${params.length}
         RETURNING *`,
        params
      );

      if (updated.rows.length === 0) {
        res.status(404).json({ error: 'Thread nicht gefunden' });
        return;
      }

      if (typeof body.is_seen === 'boolean' || typeof body.is_golden === 'boolean') {
        void imapWorker
          .syncThreadFlagsToImap(userId, String(id), {
            is_seen: typeof body.is_seen === 'boolean' ? body.is_seen : undefined,
            is_golden: typeof body.is_golden === 'boolean' ? body.is_golden : undefined,
          })
          .catch(() => {});
      }

      res.json({ thread: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.post('/threads/bulk', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const threadIds = Array.isArray(req.body?.threadIds)
        ? (req.body.threadIds as unknown[]).map(String).filter(Boolean)
        : [];
      const patch = req.body?.patch || {};

      if (threadIds.length === 0) {
        res.status(400).json({ error: 'Keine Threads ausgewählt' });
        return;
      }

      const sets: string[] = [];
      const params: unknown[] = [];

      const assign = (col: string, val: unknown) => {
        params.push(val);
        sets.push(`${col} = $${params.length}`);
      };

      if (typeof patch.is_seen === 'boolean') {
        assign('is_seen', patch.is_seen);
        if (patch.is_seen) assign('bubbled_up', false);
      }
      if (typeof patch.is_reply_later === 'boolean') assign('is_reply_later', patch.is_reply_later);
      if (typeof patch.is_set_aside === 'boolean') assign('is_set_aside', patch.is_set_aside);
      if (typeof patch.is_ignored === 'boolean') assign('is_ignored', patch.is_ignored);
      if (typeof patch.is_golden === 'boolean') assign('is_golden', patch.is_golden);
      if (typeof patch.is_waiting_on === 'boolean') {
        assign('is_waiting_on', patch.is_waiting_on);
        assign('waiting_since', patch.is_waiting_on ? new Date().toISOString() : null);
      }
      if (typeof patch.box === 'string') assign('box', patch.box);
      if (patch.bubble_up_at !== undefined) {
        assign(
          'bubble_up_at',
          patch.bubble_up_at ? new Date(String(patch.bubble_up_at)).toISOString() : null
        );
        if (patch.bubble_up_at) {
          assign('is_seen', true);
          assign('bubbled_up', false);
        }
      }

      if (sets.length === 0) {
        res.status(400).json({ error: 'Keine Änderungen angegeben' });
        return;
      }

      sets.push('updated_at = NOW()');
      params.push(userId, threadIds);

      const updated = await db.query(
        `UPDATE threads SET ${sets.join(', ')}
         WHERE user_id = $${params.length - 1} AND id = ANY($${params.length}::text[])`,
        params
      );

      res.json({ ok: true, updated: updated.rowCount });
    } catch (err) {
      next(err);
    }
  });

  // MERGE THREADS (HEY signature feature!)
  router.post('/threads/:id/merge', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const targetThreadId = req.params.id;
      const sourceThreadId = String(req.body?.sourceThreadId || '');

      if (!sourceThreadId || sourceThreadId === targetThreadId) {
        res.status(400).json({ error: 'Ungültiger Quell-Thread zum Zusammenführen' });
        return;
      }

      const check = await db.query<{ id: string }>(
        `SELECT id FROM threads WHERE user_id = $1 AND trashed_at IS NULL AND id IN ($2, $3)`,
        [userId, targetThreadId, sourceThreadId]
      );
      if (check.rows.length < 2) {
        res.status(404).json({ error: 'Einer der Threads wurde nicht gefunden' });
        return;
      }

      await db.query(
        `UPDATE messages SET thread_id = $1 WHERE thread_id = $2 AND user_id = $3`,
        [targetThreadId, sourceThreadId, userId]
      );
      await db.query(
        `UPDATE attachments SET thread_id = $1 WHERE thread_id = $2 AND user_id = $3`,
        [targetThreadId, sourceThreadId, userId]
      );
      await db.query(
        `UPDATE notes SET thread_id = $1 WHERE thread_id = $2 AND user_id = $3`,
        [targetThreadId, sourceThreadId, userId]
      );
      await db.query(
        `UPDATE clips SET thread_id = $1 WHERE thread_id = $2 AND user_id = $3`,
        [targetThreadId, sourceThreadId, userId]
      );
      await db.query(
        `UPDATE thread_steps SET thread_id = $1 WHERE thread_id = $2 AND user_id = $3`,
        [targetThreadId, sourceThreadId, userId]
      );

      // Recompute target thread stats
      await db.query(
        `UPDATE threads SET
           message_count = (SELECT COUNT(*)::int FROM messages WHERE thread_id = $1),
           has_attachments = EXISTS (SELECT 1 FROM attachments WHERE thread_id = $1),
           last_message_at = COALESCE((SELECT MAX(received_at) FROM messages WHERE thread_id = $1), last_message_at),
           snippet = COALESCE((SELECT snippet FROM messages WHERE thread_id = $1 ORDER BY received_at DESC LIMIT 1), snippet),
           updated_at = NOW()
         WHERE id = $1`,
        [targetThreadId]
      );

      await db.query(`DELETE FROM threads WHERE id = $1 AND user_id = $2`, [sourceThreadId, userId]);

      res.json({ ok: true, targetThreadId });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // FIZZY STEPS (Lightweight action checklist inside any email thread)
  // =========================================================================
  router.post('/threads/:id/steps', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const threadId = req.params.id;
      const title = String(req.body?.title || '').trim();
      if (!title) {
        res.status(400).json({ error: 'Schritt darf nicht leer sein' });
        return;
      }

      const check = await db.query<{ id: string }>(
        `SELECT id FROM threads WHERE id = $1 AND user_id = $2`,
        [threadId, userId]
      );
      if (check.rows.length === 0) {
        res.status(404).json({ error: 'Thread nicht gefunden' });
        return;
      }

      const posRes = await db.query<{ next_pos: number }>(
        `SELECT COALESCE(MAX(position), -1)::int + 1 AS next_pos FROM thread_steps WHERE thread_id = $1`,
        [threadId]
      );
      const id = uuidv4();
      const created = await db.query(
        `INSERT INTO thread_steps (id, user_id, thread_id, title, completed, position)
         VALUES ($1, $2, $3, $4, FALSE, $5)
         RETURNING id, title, completed, position, created_at`,
        [id, userId, threadId, title.slice(0, 240), posRes.rows[0]?.next_pos ?? 0]
      );
      res.status(201).json({ step: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/steps/:stepId', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const { stepId } = req.params;
      const body = req.body || {};

      const sets: string[] = [];
      const params: unknown[] = [];
      if (typeof body.completed === 'boolean') {
        params.push(body.completed);
        sets.push(`completed = $${params.length}`);
      }
      if (typeof body.title === 'string' && body.title.trim()) {
        params.push(body.title.trim().slice(0, 240));
        sets.push(`title = $${params.length}`);
      }
      if (sets.length === 0) {
        res.status(400).json({ error: 'Keine Änderungen angegeben' });
        return;
      }

      params.push(stepId, userId);
      const updated = await db.query(
        `UPDATE thread_steps SET ${sets.join(', ')}
         WHERE id = $${params.length - 1} AND user_id = $${params.length}
         RETURNING id, title, completed, position, created_at`,
        params
      );
      if (updated.rows.length === 0) {
        res.status(404).json({ error: 'Schritt nicht gefunden' });
        return;
      }
      res.json({ step: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/steps/:stepId', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      await db.query(`DELETE FROM thread_steps WHERE id = $1 AND user_id = $2`, [
        req.params.stepId,
        userId,
      ]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // MESSAGE REACTIONS (Quiet Fizzy-style personal markers on messages)
  // =========================================================================
  router.post('/messages/:id/reactions', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const messageId = req.params.id;
      const emoji = String(req.body?.emoji || '').trim();
      const allowed = new Set(['👍', '❤️', '🔥', '✅', '👀', '🎉']);
      if (!emoji || !allowed.has(emoji)) {
        res.status(400).json({ error: 'Ungültige Reaktion' });
        return;
      }

      const existing = await db.query<{ reactions: unknown }>(
        `SELECT reactions FROM messages WHERE id = $1 AND user_id = $2`,
        [messageId, userId]
      );
      if (existing.rows.length === 0) {
        res.status(404).json({ error: 'Nachricht nicht gefunden' });
        return;
      }

      const current: string[] = Array.isArray(existing.rows[0].reactions)
        ? (existing.rows[0].reactions as string[])
        : [];
      const nextReactions = current.includes(emoji)
        ? current.filter((e) => e !== emoji)
        : [...current, emoji];

      await db.query(
        `UPDATE messages SET reactions = $1::jsonb WHERE id = $2 AND user_id = $3`,
        [JSON.stringify(nextReactions), messageId, userId]
      );
      res.json({ reactions: nextReactions });
    } catch (err) {
      next(err);
    }
  });

  router.post('/threads/trash', async (req: AuthedRequest, res, next) => {
    try {
      const { ids, restore } = req.body || {};
      if (!Array.isArray(ids) || !ids.length || ids.length > 100 ||
          ids.some(id => typeof id !== 'string' || !id) || typeof restore !== 'boolean') {
        res.status(400).json({ error: 'Invalid selection' });
        return;
      }
      res.json(await imapWorker.moveTrash(req.user!.id, ids, restore));
    } catch (err) {
      next(err);
    }
  });

  // Older clients must never bypass the recoverable trash.
  router.delete('/threads/:id', async (req: AuthedRequest, res, next) => {
    try {
      const result = await imapWorker.moveTrash(req.user!.id, [String(req.params.id)], false);
      if (!result.moved.length) {
        res.status(409).json({ error: 'Move failed' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // COMPOSE, REPLY & SIMULATE INCOMING MAIL
  // =========================================================================
  router.post(
    '/messages/send',
    upload.array('attachments', 10),
    async (req: AuthedRequest, res, next) => {
      try {
        const user = req.user!;
        const to = parseAddressList(req.body?.to);
        const cc = parseAddressList(req.body?.cc);
        const subject = String(req.body?.subject || '(Ohne Betreff)').trim();
        const textBody = String(req.body?.body || '').trim();
        const threadId = req.body?.threadId ? String(req.body.threadId) : undefined;
        const inReplyTo = req.body?.inReplyTo ? String(req.body.inReplyTo) : undefined;
        let fromAccountId = req.body?.fromAccountId ? String(req.body.fromAccountId) : undefined;
        const requestedFromAddress = req.body?.fromAddress
          ? String(req.body.fromAddress).trim().toLowerCase()
          : undefined;
        const requestedFromName = req.body?.fromName ? String(req.body.fromName).trim() : undefined;
        const clearReplyLater =
          req.body?.clearReplyLater === true || req.body?.clearReplyLater === 'true';
        const markWaitingOn =
          req.body?.markWaitingOn === true || req.body?.markWaitingOn === 'true';
        const followUpDays = Math.max(0, Math.min(90, Number(req.body?.followUpDays || 0) || 0));

        if (to.length === 0) {
          res.status(400).json({ error: 'Bitte mindestens eine Empfänger-Adresse angeben.' });
          return;
        }

        // Inspect user accounts to resolve matching identity/signature & auto-match account if fromAddress is given
        const accsRes = await db.query<{
          id: string;
          email_address: string;
          aliases_json: unknown;
          identities_json: unknown;
          is_primary: boolean;
        }>(
          `SELECT id, email_address, aliases_json, identities_json, is_primary
           FROM mail_accounts WHERE user_id = $1 AND enabled = TRUE
           ORDER BY is_primary DESC, is_cloudron_default DESC, created_at ASC`,
          [user.id]
        );

        let selectedAcc = fromAccountId
          ? accsRes.rows.find((a) => a.id === fromAccountId)
          : undefined;

        if (!selectedAcc && requestedFromAddress) {
          selectedAcc = accsRes.rows.find((a) => {
            const aliases = Array.isArray(a.aliases_json) ? a.aliases_json.map(String) : [];
            const ids = Array.isArray(a.identities_json)
              ? (a.identities_json as AccountIdentity[])
              : [];
            return isAddressAllowedForAccount(requestedFromAddress, a.email_address, aliases, ids);
          });
          if (selectedAcc) fromAccountId = selectedAcc.id;
        }
        if (!selectedAcc && accsRes.rows.length > 0) {
          selectedAcc = accsRes.rows[0];
          fromAccountId = selectedAcc.id;
        }

        let effectiveSignature = user.signature || '';
        let effectiveDisplayName = requestedFromName || user.display_name;
        let effectiveFromAddress = requestedFromAddress || user.email;

        if (selectedAcc) {
          const ids = Array.isArray(selectedAcc.identities_json)
            ? (selectedAcc.identities_json as AccountIdentity[])
            : [];
          const lookupAddr = requestedFromAddress || selectedAcc.email_address.toLowerCase();
          const matchedId =
            ids.find((i) => i.email?.toLowerCase() === lookupAddr) ||
            ids.find((i) => i.isDefault) ||
            ids.find((i) => i.isPrimary);
          if (matchedId) {
            if (matchedId.signature) effectiveSignature = matchedId.signature;
            if (!requestedFromName && matchedId.displayName) {
              effectiveDisplayName = matchedId.displayName;
            }
          }
          if (!requestedFromAddress) {
            effectiveFromAddress =
              matchedId?.email || selectedAcc.email_address.toLowerCase() || user.email;
          }
        }

        const fullText = effectiveSignature
          ? `${textBody}\n\n--\n${effectiveSignature}`
          : textBody;
        const htmlBody = formatComposedTextToHtml(fullText);

        const files = (req.files as Express.Multer.File[] | undefined) || [];
        const attachments: IncomingAttachment[] = files.map((f) => ({
          filename: f.originalname,
          contentType: f.mimetype || 'application/octet-stream',
          content: f.buffer,
        }));

        const sendResult = await sendOutboundEmail(db, {
          userId: user.id,
          fromAccountId,
          from: { name: effectiveDisplayName, address: effectiveFromAddress },
          to,
          cc,
          subject,
          text: fullText,
          html: htmlBody,
          inReplyTo,
          attachments,
        });

        const sentFromAddress = sendResult.fromAddress || effectiveFromAddress || user.email;
        const sentFromName = sendResult.fromName || effectiveDisplayName || user.display_name;
        const mailboxEmail = selectedAcc?.email_address.toLowerCase() || sentFromAddress;
        const accountIdForThread = sendResult.accountId || selectedAcc?.id || null;
        let targetThreadId = threadId;
        let worldPostId: string | undefined;

        if (targetThreadId) {
          // Append outbound reply to existing thread
          const messageId = uuidv4();
          const snippet = stripHtmlToSnippet(htmlBody);
          await db.query(
            `INSERT INTO messages (
               id, user_id, thread_id, account_id, mailbox_email, delivered_to,
               rfc_message_id, in_reply_to,
               from_email, from_name, to_addresses, cc_addresses, subject,
               html_raw, html_sanitized, text_body, snippet, direction, received_at
             ) VALUES (
               $1, $2, $3, $4, $5, $6,
               $7, $8,
               $9, $10, $11::jsonb, $12::jsonb, $13,
               $14, $15, $16, $17, 'outbound', NOW()
             )`,
            [
              messageId,
              user.id,
              targetThreadId,
              accountIdForThread,
              mailboxEmail,
              sentFromAddress,
              sendResult.messageId,
              inReplyTo || null,
              sentFromAddress,
              sentFromName,
              JSON.stringify(to),
              JSON.stringify(cc),
              subject,
              htmlBody,
              htmlBody,
              fullText,
              snippet,
            ]
          );

          if (attachments.length > 0) {
            await fs.mkdir(config.attachmentsDir, { recursive: true });
            for (const att of attachments) {
              const attId = uuidv4();
              const safeName = att.filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
              const diskName = `${attId}_${safeName}`;
              await fs.writeFile(path.join(config.attachmentsDir, diskName), att.content);
              await db.query(
                `INSERT INTO attachments (id, user_id, message_id, thread_id, filename, content_type, size_bytes, storage_path)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
                [attId, user.id, messageId, targetThreadId, att.filename, att.contentType, att.content.byteLength, diskName]
              );
            }
          }

          await db.query(
            `UPDATE threads SET
               snippet = $1,
               last_message_at = NOW(),
               message_count = message_count + 1,
               has_attachments = has_attachments OR $2,
               is_seen = TRUE,
               is_reply_later = CASE WHEN $3 THEN FALSE ELSE is_reply_later END,
               account_id = COALESCE(account_id, $6),
               mailbox_email = CASE WHEN mailbox_email = '' THEN $7 ELSE mailbox_email END,
               updated_at = NOW()
             WHERE id = $4 AND user_id = $5`,
            [
              snippet,
              attachments.length > 0,
              clearReplyLater,
              targetThreadId,
              user.id,
              accountIdForThread,
              mailboxEmail,
            ]
          );
        } else {
          const ingested = await ingestEmail(db, {
            userId: user.id,
            accountId: accountIdForThread,
            mailboxEmail,
            deliveredTo: sentFromAddress,
            rfcMessageId: sendResult.messageId,
            from: { name: sentFromName, address: sentFromAddress },
            to,
            cc,
            subject,
            html: htmlBody,
            text: fullText,
            direction: 'outbound',
            attachments,
            forceBox: 'sent',
            forceSeen: true,
          });
          targetThreadId = ingested.threadId;
          worldPostId = ingested.worldPostId;
        }

        // Collect recipients into local address autocomplete (excluding user's own addresses)
        const selfSet = new Set<string>([user.email.toLowerCase()]);
        for (const a of accsRes.rows) {
          selfSet.add(a.email_address.toLowerCase());
          if (Array.isArray(a.aliases_json)) {
            for (const al of a.aliases_json) selfSet.add(String(al).toLowerCase());
          }
        }
        for (const recip of [...to, ...cc]) {
          const addr = recip.address.trim().toLowerCase();
          if (!addr.includes('@') || selfSet.has(addr) || addr.startsWith('world@')) continue;
          await db
            .query(
              `INSERT INTO collected_contacts (user_id, email, name, send_count, last_used_at)
               VALUES ($1, $2, $3, 1, NOW())
               ON CONFLICT (user_id, email)
               DO UPDATE SET
                 send_count = collected_contacts.send_count + 1,
                 name = CASE WHEN EXCLUDED.name != '' THEN EXCLUDED.name ELSE collected_contacts.name END,
                 last_used_at = NOW()`,
              [user.id, addr, (recip.name || '').trim()]
            )
            .catch(() => {});
        }

        // Copy sent mail to mailbox's IMAP \Sent folder asynchronously
        if (sendResult.deliveredVia === 'smtp' && sendResult.accountId && sendResult.rawMime) {
          void imapWorker
            .appendSentMessage(sendResult.accountId, user.id, sendResult.rawMime)
            .catch(() => {});
        }

        if (markWaitingOn && targetThreadId) {
          const followUpIso =
            followUpDays > 0
              ? new Date(Date.now() + followUpDays * 24 * 60 * 60 * 1000).toISOString()
              : null;
          if (followUpIso) {
            await db.query(
              `UPDATE threads
               SET is_waiting_on = TRUE,
                   waiting_since = NOW(),
                   bubble_up_at = $1,
                   bubbled_up = FALSE,
                   updated_at = NOW()
               WHERE id = $2 AND user_id = $3`,
              [followUpIso, targetThreadId, user.id]
            );
          } else {
            await db.query(
              `UPDATE threads
               SET is_waiting_on = TRUE,
                   waiting_since = NOW(),
                   updated_at = NOW()
               WHERE id = $1 AND user_id = $2`,
              [targetThreadId, user.id]
            );
          }
        }

        res.json({
          ok: true,
          threadId: targetThreadId,
          worldPostId,
          deliveredVia: sendResult.deliveredVia,
          fromAddress: sentFromAddress,
          warning: sendResult.warning,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // =========================================================================
  // CONTACTS AUTOCOMPLETE (Collected Contacts + Approved Senders + Cloudron Contacts)
  // =========================================================================
  router.get('/contacts/suggest', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const q = String(req.query.q || '').trim().toLowerCase();
      const pattern = `%${q}%`;

      const [collectedRes, sendersRes] = await Promise.all([
        db.query<{ email: string; name: string; send_count: number }>(
          q
            ? `SELECT email, name, send_count
               FROM collected_contacts
               WHERE user_id = $1 AND (LOWER(email) LIKE $2 OR LOWER(name) LIKE $2)
               ORDER BY send_count DESC, last_used_at DESC LIMIT 12`
            : `SELECT email, name, send_count
               FROM collected_contacts
               WHERE user_id = $1
               ORDER BY send_count DESC, last_used_at DESC LIMIT 12`,
          q ? [userId, pattern] : [userId]
        ),
        db.query<{ email: string; name: string }>(
          q
            ? `SELECT email, name
               FROM senders
               WHERE user_id = $1 AND status != 'blocked' AND (LOWER(email) LIKE $2 OR LOWER(name) LIKE $2)
               ORDER BY screened_at DESC NULLS LAST, updated_at DESC LIMIT 12`
            : `SELECT email, name
               FROM senders
               WHERE user_id = $1 AND status IN ('imbox', 'feed', 'paper_trail')
               ORDER BY screened_at DESC NULLS LAST, updated_at DESC LIMIT 8`,
          q ? [userId, pattern] : [userId]
        ),
      ]);

      const merged = new Map<string, { email: string; name: string; source: 'collected' | 'sender' | 'cloudron' }>();
      for (const c of collectedRes.rows) {
        const email = c.email.trim().toLowerCase();
        merged.set(email, { email, name: c.name || '', source: 'collected' });
      }
      for (const s of sendersRes.rows) {
        const email = s.email.trim().toLowerCase();
        if (!merged.has(email)) {
          merged.set(email, { email, name: s.name || '', source: 'sender' });
        }
      }

      // Optional Cloudron Contacts app integration via RFC 8693 token exchange
      if (q && config.cloudron.contactsOrigin) {
        try {
          const contactsToken = await exchangeOidcTokenForResource(
            db,
            userId,
            config.cloudron.contactsOrigin,
            { scope: 'contacts' }
          );
          const cRes = await fetch(
            `${config.cloudron.contactsOrigin}/api/v1/contacts?q=${encodeURIComponent(q)}`,
            {
              headers: { Authorization: `Bearer ${contactsToken}`, Accept: 'application/json' },
              signal: AbortSignal.timeout(2_500),
            }
          );
          if (cRes.ok) {
            const payload = (await cRes.json()) as {
              contacts?: Array<{ email?: string; emails?: string[]; displayName?: string; name?: string }>;
            };
            for (const c of payload.contacts || []) {
              const addr = (c.email || c.emails?.[0] || '').trim().toLowerCase();
              if (addr && !merged.has(addr)) {
                merged.set(addr, { email: addr, name: c.displayName || c.name || '', source: 'cloudron' });
              }
            }
          }
        } catch {
          // Contacts app optional / non-fatal
        }
      }

      res.json({ contacts: Array.from(merged.values()).slice(0, 12) });
    } catch (err) {
      next(err);
    }
  });

  // Server-side IMAP Search (utilizes Cloudron's Apache Solr index across INBOX/Sent/Archive)
  router.get('/search/imap', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const q = String(req.query.q || '').trim();
      const accountId = String(req.query.accountId || '').trim();
      if (!q) {
        res.status(400).json({ error: 'Suchbegriff fehlt' });
        return;
      }

      const result = await imapWorker.searchImapServer(
        userId,
        q,
        accountId && accountId !== 'all' ? accountId : undefined,
        40
      );

      let threads: unknown[] = [];
      if (result.threadIds.length > 0) {
        const tRes = await db.query(
          `SELECT t.id, t.account_id, t.mailbox_email, t.subject, t.original_subject, t.snippet, t.box,
                  t.trashed_at, t.is_seen, t.is_reply_later, t.is_set_aside, t.is_ignored, t.is_golden,
                  t.is_waiting_on, t.waiting_since,
                  t.bubble_up_at, t.bubbled_up, t.last_message_at, t.message_count,
                  t.has_attachments, t.spy_pixels_blocked_total,
                  t.primary_sender_email, t.primary_sender_name,
                  s.avatar_color, s.id AS sender_id, COALESCE(s.is_bundled, FALSE) AS sender_bundled
           FROM threads t
           LEFT JOIN senders s ON s.user_id = t.user_id AND LOWER(s.email) = LOWER(t.primary_sender_email)
           WHERE t.user_id = $1 AND t.trashed_at IS NULL AND t.id = ANY($2::text[])
           ORDER BY t.last_message_at DESC`,
          [userId, result.threadIds]
        );
        threads = tRes.rows;
      }

      res.json({ ok: true, synced: result.synced, threads });
    } catch (err) {
      next(err);
    }
  });

  // Simulate an incoming email for testing Screener / Spy-Pixel Blocker / HOI World
  router.post('/messages/simulate', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.user!;
      const preset = String(req.body?.preset || 'custom');

      const presets: Record<
        string,
        { fromName: string; fromEmail: string; subject: string; html: string; toWorld?: boolean }
      > = {
        new_person: {
          fromName: 'Sophie Weber',
          fromEmail: `sophie.${Date.now().toString().slice(-4)}@weber-studio.ch`,
          subject: 'Kurze Frage zu eurem Self-Hosting-Setup',
          html: `<p>Hoi ${user.display_name}!</p><p>Ich habe gesehen, dass du HOI auf Cloudron einsetzt. Wie läuft der Mail-Import über recvmail im Alltag? Würde mich über einen kurzen Erfahrungsaustausch freuen!</p><p>Liebe Grüße, Sophie</p>`,
        },
        tracked_newsletter: {
          fromName: 'Indie Web Dispatch',
          fromEmail: `dispatch.${Date.now().toString().slice(-4)}@indieweb.news`,
          subject: 'Warum kleine, fokussierte Web-Apps 2026 gewinnen',
          html: `<h3>Weniger Features, mehr Ruhe</h3><p>Moderne Teams kehren zu überschaubaren Werkzeugen zurück, die einen Job richtig gut machen – ohne KI-Popups an jeder Ecke.</p><img src="https://track.hubspot.com/open/indie.gif" width="1" height="1" /><img src="https://pixel.mailchimp.com/1x1.png" width="1" height="1" />`,
        },
        spam_cold: {
          fromName: 'Max Growth',
          fromEmail: `max.${Date.now().toString().slice(-4)}@hyper-funnel-pro.biz`,
          subject: 'Re: Deine Domain – Letzte Chance für 300% mehr Leads!',
          html: `<p>Hallo! Ich folge nur kurz nach auf meine letzte Mail (die ich nie geschickt habe). Wann passt ein 10-Minuten-Call?</p><img src="https://links.mixmax.com/open/spam1.gif" width="1" height="1" /><img src="https://r.superhuman.com/pixel/spam2.png" width="1" height="1" />`,
        },
      };

      const picked = presets[preset];
      const fromName = String(req.body?.fromName || picked?.fromName || 'Gast Absender');
      const fromEmail = String(
        req.body?.fromEmail || picked?.fromEmail || `test-${Date.now()}@example.org`
      );
      const subject = String(req.body?.subject || picked?.subject || 'Testnachricht an HOI');
      const html = String(
        req.body?.html ||
          picked?.html ||
          `<p>Dies ist eine simulierte Test-E-Mail an HOI.</p>`
      );

      const ingested = await ingestEmail(db, {
        userId: user.id,
        from: { name: fromName, address: fromEmail },
        to: [{ name: user.display_name, address: user.email }],
        subject,
        html,
        direction: 'inbound',
      });

      res.json({ ok: true, ...ingested });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // PRIVATE NOTES
  // =========================================================================
  router.post('/notes', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const content = String(req.body?.content || '').trim();
      const threadId = req.body?.threadId ? String(req.body.threadId) : null;
      const senderId = req.body?.senderId ? String(req.body.senderId) : null;

      if (!content) {
        res.status(400).json({ error: 'Notiz darf nicht leer sein' });
        return;
      }

      const id = uuidv4();
      const created = await db.query(
        `INSERT INTO notes (id, user_id, thread_id, sender_id, content)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [id, userId, threadId, senderId, content]
      );
      res.status(201).json({ note: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/notes/:id', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const content = String(req.body?.content || '').trim();
      const updated = await db.query(
        `UPDATE notes SET content = $1, updated_at = NOW()
         WHERE id = $2 AND user_id = $3 RETURNING *`,
        [content, req.params.id, userId]
      );
      if (updated.rows.length === 0) {
        res.status(404).json({ error: 'Notiz nicht gefunden' });
        return;
      }
      res.json({ note: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/notes/:id', async (req: AuthedRequest, res, next) => {
    try {
      await db.query(`DELETE FROM notes WHERE id = $1 AND user_id = $2`, [
        req.params.id,
        req.user!.id,
      ]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // CLIP IT (Saved Email Snippets)
  // =========================================================================
  router.get('/clips', async (req: AuthedRequest, res, next) => {
    try {
      const q = String(req.query.q || '').trim();
      const params: unknown[] = [req.user!.id];
      let where = 'WHERE user_id = $1';
      if (q) {
        params.push(`%${q}%`);
        where += ` AND (quote_text ILIKE $2 OR note ILIKE $2 OR sender_name ILIKE $2 OR thread_subject ILIKE $2)`;
      }
      const rows = await db.query(
        `SELECT * FROM clips ${where} ORDER BY created_at DESC LIMIT 200`,
        params
      );
      res.json({ clips: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/clips', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const quoteText = String(req.body?.quoteText || '').trim();
      if (!quoteText) {
        res.status(400).json({ error: 'Clip-Text fehlt' });
        return;
      }
      const id = uuidv4();
      const created = await db.query(
        `INSERT INTO clips (id, user_id, thread_id, message_id, sender_email, sender_name, thread_subject, quote_text, note)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
        [
          id,
          userId,
          req.body?.threadId || null,
          req.body?.messageId || null,
          String(req.body?.senderEmail || ''),
          String(req.body?.senderName || ''),
          String(req.body?.threadSubject || ''),
          quoteText,
          String(req.body?.note || ''),
        ]
      );
      res.status(201).json({ clip: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/clips/:id', async (req: AuthedRequest, res, next) => {
    try {
      await db.query(`DELETE FROM clips WHERE id = $1 AND user_id = $2`, [
        req.params.id,
        req.user!.id,
      ]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // GLOBAL FILES VIEW (All Attachments Across All Threads)
  // =========================================================================
  router.get('/files', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const q = String(req.query.q || '').trim();
      const type = String(req.query.type || 'all');
      const accountId = String(req.query.accountId || '').trim();

      const params: unknown[] = [userId];
      const conds: string[] = ['a.user_id = $1'];

      if (accountId && accountId !== 'all') {
        params.push(accountId);
        conds.push(`m.account_id = $${params.length}`);
      }

      if (q) {
        params.push(`%${q}%`);
        const idx = params.length;
        conds.push(`(a.filename ILIKE $${idx} OR t.subject ILIKE $${idx} OR m.from_name ILIKE $${idx})`);
      }
      if (type === 'pdf') {
        conds.push(`a.content_type ILIKE '%pdf%'`);
      } else if (type === 'image') {
        conds.push(`a.content_type ILIKE 'image/%'`);
      } else if (type === 'doc') {
        conds.push(`(a.content_type ILIKE 'text/%' OR a.content_type ILIKE '%word%' OR a.content_type ILIKE '%sheet%' OR a.content_type ILIKE '%document%')`);
      }

      const rows = await db.query(
        `SELECT a.id, a.filename, a.content_type, a.size_bytes, a.created_at,
                a.thread_id, a.message_id,
                t.subject AS thread_subject,
                m.from_name, m.from_email, m.received_at
         FROM attachments a
         JOIN threads t ON t.id = a.thread_id
         JOIN messages m ON m.id = a.message_id
         WHERE t.trashed_at IS NULL AND ${conds.join(' AND ')}
         ORDER BY m.received_at DESC
         LIMIT 200`,
        params
      );

      res.json({ files: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.get('/files/:id/download', async (req: AuthedRequest, res, next) => {
    try {
      const attRes = await db.query<{
        filename: string;
        content_type: string;
        storage_path: string;
      }>(
        `SELECT filename, content_type, storage_path FROM attachments WHERE id = $1 AND user_id = $2`,
        [req.params.id, req.user!.id]
      );
      if (attRes.rows.length === 0) {
        res.status(404).send('Datei nicht gefunden');
        return;
      }
      const att = attRes.rows[0];
      const fullPath = path.join(config.attachmentsDir, path.basename(att.storage_path));
      const data = await fs.readFile(fullPath);

      res.setHeader('Content-Type', att.content_type);
      res.setHeader(
        'Content-Disposition',
        `${req.query.inline === '1' ? 'inline' : 'attachment'}; filename="${att.filename.replace(/"/g, '')}"`
      );
      res.send(data);
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // HOI WORLD (Admin API)
  // =========================================================================
  router.get('/world/posts', async (req: AuthedRequest, res, next) => {
    try {
      const [posts, subs] = await Promise.all([
        db.query(
          `SELECT * FROM world_posts WHERE user_id = $1 ORDER BY published_at DESC`,
          [req.user!.id]
        ),
        db.query(
          `SELECT id, email, confirmed, created_at FROM world_subscribers WHERE user_id = $1 ORDER BY created_at DESC`,
          [req.user!.id]
        ),
      ]);
      res.json({
        posts: posts.rows,
        subscribers: subs.rows,
        worldEmail: `world@${config.cloudron.smtp.domain}`,
        publicUrl: `${config.appOrigin}/world`,
        rssUrl: `${config.appOrigin}/world/feed.xml`,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/world/posts', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.user!;
      const title = String(req.body?.title || '').trim();
      const rawBody = String(req.body?.body || '').trim();
      if (!title || !rawBody) {
        res.status(400).json({ error: 'Titel und Text erforderlich' });
        return;
      }

      const id = uuidv4();
      const slug = `${slugify(title)}-${id.slice(0, 5)}`;
      const html = formatComposedTextToHtml(rawBody);
      const sanitized = sanitizeEmailHtml(html, rawBody);

      const created = await db.query(
        `INSERT INTO world_posts (id, user_id, slug, title, content_html, content_text, excerpt, published, published_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, NOW()) RETURNING *`,
        [id, user.id, slug, title, sanitized.html, rawBody, sanitized.textSnippet]
      );

      // Notify confirmed subscribers if SMTP is active
      if (config.cloudron.smtp.enabled) {
        const subs = await db.query<{ email: string }>(
          `SELECT email FROM world_subscribers WHERE user_id = $1 AND confirmed = TRUE`,
          [user.id]
        );
        for (const s of subs.rows) {
          void sendOutboundEmail(db, {
            userId: user.id,
            from: { name: user.world_title || user.display_name, address: user.email },
            to: [{ name: '', address: s.email }],
            subject: title,
            text: `${rawBody}\n\nOnline lesen: ${config.appOrigin}/world/${slug}`,
            html: `${sanitized.html}<hr/><p><a href="${config.appOrigin}/world/${slug}">Im Web lesen</a></p>`,
          }).catch(() => {});
        }
      }

      res.status(201).json({ post: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/world/posts/:id', async (req: AuthedRequest, res, next) => {
    try {
      await db.query(`DELETE FROM world_posts WHERE id = $1 AND user_id = $2`, [
        req.params.id,
        req.user!.id,
      ]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/world/subscribers/:id', async (req: AuthedRequest, res, next) => {
    try {
      await db.query(`DELETE FROM world_subscribers WHERE id = $1 AND user_id = $2`, [
        req.params.id,
        req.user!.id,
      ]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // SETTINGS, MAIL ACCOUNTS & CLOUDRON MULTI-MAILBOX CONNECT
  // =========================================================================
  router.get('/settings', async (req: AuthedRequest, res, next) => {
    try {
      const accounts = await db.query(
        `SELECT id, label, email_address, imap_host, imap_port, imap_secure, imap_user,
                smtp_host, smtp_port, smtp_secure, smtp_user,
                sieve_host, sieve_port, sieve_secure, sync_spam_acl,
                is_cloudron_default, is_primary,
                auth_mode, aliases_json, identities_json, last_synced_at, last_error, enabled
         FROM mail_accounts WHERE user_id = $1
         ORDER BY is_primary DESC, is_cloudron_default DESC, created_at DESC`,
        [req.user!.id]
      );

      res.json({
        user: req.user,
        accounts: accounts.rows,
        cloudron: {
          isCloudron: config.cloudron.isCloudron,
          databaseBackend: db.backend,
          redisConfigured: Boolean(config.redisUrl),
          oidcEnabled:
            config.cloudron.oidc.enabled ||
            Boolean((process.env.CLOUDRON_OIDC_ISSUER || process.env.CLOUDRON_OIDC_DISCOVERY_URL) && process.env.CLOUDRON_OIDC_CLIENT_ID),
          emailAddon: {
            enabled: config.cloudron.email.enabled,
            domain: config.cloudron.email.domain,
            domains: config.cloudron.email.domains,
            imapHost: config.cloudron.email.imapHost,
            imapPort: config.cloudron.email.imapPort,
            smtpHost: config.cloudron.email.smtpHost,
            smtpPort: config.cloudron.email.smtpPort,
            sieveHost: config.cloudron.email.sieveHost,
            sievePort: config.cloudron.email.sievePort,
            discoveryApiEnabled: config.cloudron.api.enabled,
            appBridgeEnabled: Boolean(getAppBridgeOrigin()),
          },
          imapAddon: {
            enabled: config.cloudron.imap.enabled,
            host: config.cloudron.imap.host,
            port: config.cloudron.imap.port,
            toAddress: config.cloudron.imap.toAddress,
          },
          smtpAddon: {
            enabled: config.cloudron.smtp.enabled,
            host: config.cloudron.smtp.host,
            port: config.cloudron.smtp.port,
            from: config.cloudron.smtp.from,
          },
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/cloudron/mailboxes', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.user!;
      let bridgeActive = false;
      let bridgeError: string | undefined;
      let needsOidcReauth = false;
      let bridgeMailboxes: Array<{ email: string; aliases: string[] }> = [];

      if (getAppBridgeOrigin()) {
        const bridgeSync = await syncBridgeMailboxesForUser(db, user, {
          userDisplayName: user.display_name,
        });
        if (bridgeSync.ok) {
          bridgeActive = true;
          bridgeMailboxes = bridgeSync.mailboxes.map((m) => ({
            email: m.email,
            aliases: m.aliases,
          }));
          if (bridgeSync.added > 0 || bridgeSync.hasUnsyncedAccounts) {
            imapWorker.triggerUserSync(user.id);
          }
        } else {
          bridgeError = bridgeSync.error;
          needsOidcReauth = bridgeSync.needsOidcReauth;
        }
      }

      const connectedRes = await db.query<{
        id: string;
        label: string;
        email_address: string;
        is_primary: boolean;
        is_cloudron_default: boolean;
        auth_mode: string;
        aliases_json: string[];
        identities_json: AccountIdentity[];
        last_synced_at: string | null;
        last_error: string | null;
      }>(
        `SELECT id, label, email_address, is_primary, is_cloudron_default, auth_mode,
                aliases_json, identities_json, last_synced_at, last_error
         FROM mail_accounts
         WHERE user_id = $1
         ORDER BY is_primary DESC, created_at ASC`,
        [user.id]
      );

      const connectedEmails = new Set(
        connectedRes.rows.map((r) => r.email_address.trim().toLowerCase())
      );

      const discovered = await discoverAssignedMailboxes(user, connectedEmails);

      // Merge App Bridge mailboxes (with aliases!) + fallback discovery
      const mergedMap = new Map<string, DiscoveredCloudronMailbox>();
      for (const bm of bridgeMailboxes) {
        const email = bm.email.toLowerCase();
        const domain = email.split('@')[1] || '';
        mergedMap.set(email, {
          email,
          label: email === user.email.toLowerCase() ? `${user.display_name} (${email})` : email,
          domain,
          ownerType: email === user.email.toLowerCase() ? 'oidc' : 'user',
          aliases: bm.aliases,
          connected: connectedEmails.has(email),
        });
      }
      for (const dm of discovered.mailboxes) {
        if (!mergedMap.has(dm.email)) {
          const connectedRow = connectedRes.rows.find(
            (c) => c.email_address.trim().toLowerCase() === dm.email
          );
          mergedMap.set(dm.email, {
            ...dm,
            aliases: Array.isArray(connectedRow?.aliases_json) ? connectedRow.aliases_json : undefined,
          });
        }
      }

      res.json({
        emailAddonEnabled: config.cloudron.email.enabled,
        appBridgeEnabled: Boolean(getAppBridgeOrigin()),
        bridgeActive,
        bridgeError,
        needsOidcReauth,
        domains: config.cloudron.email.domains,
        imapHost: config.cloudron.email.imapHost,
        smtpHost: config.cloudron.email.smtpHost,
        discoverySource: bridgeActive ? 'cloudron-app-bridge' : discovered.discoverySource,
        mailboxes: Array.from(mergedMap.values()),
        connectedAccounts: connectedRes.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/cloudron/mailboxes/refresh', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.user!;
      const bridgeSync = await syncBridgeMailboxesForUser(db, user, {
        userDisplayName: user.display_name,
      });
      const imapResult = await imapWorker.syncUserAccounts(user.id);
      res.json({
        ok: bridgeSync.ok,
        bridgeMailboxes: bridgeSync.mailboxes.length,
        added: bridgeSync.added,
        bridgeError: bridgeSync.error,
        needsOidcReauth: bridgeSync.needsOidcReauth,
        syncedMessages: imapResult.synced,
        errors: imapResult.errors,
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // CLOUDRON MAIL POWER SUITE (Identities, Quota, Spam ACLs, ManageSieve)
  // =========================================================================
  async function loadOwnedAccount(userId: string, accountId: unknown) {
    const res = await db.query<
      DbAccountForSieve & {
        user_id: string;
        aliases_json: unknown;
        identities_json: unknown;
        sync_spam_acl: boolean;
      }
    >(
      `SELECT id, user_id, email_address, imap_host, imap_user, imap_pass,
              sieve_host, sieve_port, sieve_secure, auth_mode, is_cloudron_default,
              aliases_json, identities_json, sync_spam_acl
       FROM mail_accounts WHERE id = $1 AND user_id = $2 LIMIT 1`,
      [String(accountId), userId]
    );
    return res.rows[0] || null;
  }

  router.put('/accounts/:accountId/identities', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.user!;
      const acc = await loadOwnedAccount(user.id, req.params.accountId);
      if (!acc) {
        res.status(404).json({ error: 'Postfach nicht gefunden' });
        return;
      }

      const rawList = Array.isArray(req.body?.identities) ? req.body.identities : [];
      const aliases = Array.isArray(acc.aliases_json) ? acc.aliases_json.map(String) : [];
      const cleaned: AccountIdentity[] = [];

      for (const item of rawList) {
        if (!item || typeof item !== 'object') continue;
        const obj = item as Record<string, unknown>;
        const email = String(obj.email || '').trim().toLowerCase();
        if (!isAddressAllowedForAccount(email, acc.email_address, aliases, [])) {
          res.status(400).json({
            error: `Adresse ${email} gehört nicht zu diesem Cloudron-Postfach oder seinen Aliasen.`,
          });
          return;
        }
        const isPrimary = email === acc.email_address.trim().toLowerCase();
        const isAlias = aliases.some((a) => a.toLowerCase() === email);
        cleaned.push({
          id: String(obj.id || uuidv4()),
          email,
          displayName: String(obj.displayName || user.display_name).trim().slice(0, 120),
          signature: String(obj.signature || '').slice(0, 2000),
          isPrimary,
          isDefault: Boolean(obj.isDefault),
          source: isPrimary ? 'primary' : isAlias ? 'cloudron_alias' : 'custom',
        });
      }

      const finalIdentities = buildMergedIdentities(
        acc.email_address,
        aliases,
        cleaned,
        user.display_name
      );

      await db.query(
        `UPDATE mail_accounts SET identities_json = $1::jsonb WHERE id = $2 AND user_id = $3`,
        [JSON.stringify(finalIdentities), acc.id, user.id]
      );

      res.json({ ok: true, identities: finalIdentities });
    } catch (err) {
      next(err);
    }
  });

  router.get('/accounts/:accountId/cloudron-status', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.user!;
      const acc = await loadOwnedAccount(user.id, req.params.accountId);
      if (!acc) {
        res.status(404).json({ error: 'Postfach nicht gefunden' });
        return;
      }

      if (!getAppBridgeOrigin() || acc.auth_mode !== 'cloudron_oidc') {
        res.json({
          supported: false,
          needsOidcReauth: false,
          syncSpamAcl: acc.sync_spam_acl,
          usage: null,
          spamLearn: null,
          allowlist: [],
          blocklist: [],
          autoexpunge: null,
        });
        return;
      }

      const [name, domain] = acc.email_address.split('@');
      if (!name || !domain) {
        res.json({ supported: false, needsOidcReauth: false });
        return;
      }

      const [usageRes, learnRes, allowRes, blockRes, expungeRes] = await Promise.allSettled([
        getMailboxUsageFromBridge(db, user.id, name, domain),
        getMailboxSpamLearnFromBridge(db, user.id, name, domain),
        getMailboxSpamAllowlistFromBridge(db, user.id, name, domain),
        getMailboxSpamBlocklistFromBridge(db, user.id, name, domain),
        getMailAutoexpungeFromBridge(db, user.id),
      ]);

      const reauthErr = [usageRes, learnRes, allowRes, blockRes, expungeRes].find(
        (r) =>
          r.status === 'rejected' &&
          (r.reason as { code?: string })?.code === 'oidc_reauth_required'
      );

      res.json({
        supported: !reauthErr,
        needsOidcReauth: Boolean(reauthErr),
        syncSpamAcl: acc.sync_spam_acl,
        usage: usageRes.status === 'fulfilled' ? usageRes.value : null,
        spamLearn: learnRes.status === 'fulfilled' ? learnRes.value : null,
        allowlist: allowRes.status === 'fulfilled' ? allowRes.value : [],
        blocklist: blockRes.status === 'fulfilled' ? blockRes.value : [],
        autoexpunge: expungeRes.status === 'fulfilled' ? expungeRes.value : null,
      });
    } catch (err) {
      next(err);
    }
  });

  router.put('/accounts/:accountId/spam-acl', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.user!;
      const acc = await loadOwnedAccount(user.id, req.params.accountId);
      if (!acc) {
        res.status(404).json({ error: 'Postfach nicht gefunden' });
        return;
      }

      if (typeof req.body?.syncSpamAcl === 'boolean') {
        await db.query(
          `UPDATE mail_accounts SET sync_spam_acl = $1 WHERE id = $2 AND user_id = $3`,
          [req.body.syncSpamAcl, acc.id, user.id]
        );
      }

      const [name, domain] = acc.email_address.split('@');
      if (!getAppBridgeOrigin() || acc.auth_mode !== 'cloudron_oidc' || !name || !domain) {
        res.status(400).json({ error: 'Cloudron App Bridge ist für dieses Postfach nicht aktiv.' });
        return;
      }

      const allowlist = Array.isArray(req.body?.allowlist)
        ? await setMailboxSpamAllowlistOnBridge(
            db,
            user.id,
            name,
            domain,
            req.body.allowlist.map(String)
          )
        : undefined;

      const blocklist = Array.isArray(req.body?.blocklist)
        ? await setMailboxSpamBlocklistOnBridge(
            db,
            user.id,
            name,
            domain,
            req.body.blocklist.map(String)
          )
        : undefined;

      res.json({ ok: true, allowlist, blocklist });
    } catch (err) {
      next(err);
    }
  });

  router.get('/accounts/:accountId/sieve', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.user!;
      const acc = await loadOwnedAccount(user.id, req.params.accountId);
      if (!acc) {
        res.status(404).json({ error: 'Postfach nicht gefunden' });
        return;
      }

      const folders = await imapWorker.listAccountFolders(acc.id, user.id).catch(() => []);

      try {
        const overview = await getSieveOverview(db, user.id, acc);
        res.json({
          ...overview,
          folders,
        });
      } catch (err) {
        res.json({
          available: false,
          error: err instanceof Error ? err.message : 'ManageSieve nicht erreichbar',
          vacation: {
            enabled: false,
            subject: 'Abwesenheitsnotiz',
            message: '',
            days: 4,
            startDate: '',
            endDate: '',
            addresses: [acc.email_address],
          },
          forwarding: { enabled: false, address: '' },
          filters: [],
          folders,
        });
      }
    } catch (err) {
      next(err);
    }
  });

  router.put('/accounts/:accountId/sieve/vacation', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.user!;
      const acc = await loadOwnedAccount(user.id, req.params.accountId);
      if (!acc) {
        res.status(404).json({ error: 'Postfach nicht gefunden' });
        return;
      }
      const aliases = Array.isArray(acc.aliases_json) ? acc.aliases_json.map(String) : [];
      const payload = {
        ...req.body,
        addresses:
          Array.isArray(req.body?.addresses) && req.body.addresses.length > 0
            ? req.body.addresses
            : [acc.email_address, ...aliases],
      };
      const vacation = await setSieveVacation(db, user.id, acc, payload);
      res.json({ ok: true, vacation });
    } catch (err) {
      if (err instanceof SieveError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  router.put('/accounts/:accountId/sieve/forwarding', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.user!;
      const acc = await loadOwnedAccount(user.id, req.params.accountId);
      if (!acc) {
        res.status(404).json({ error: 'Postfach nicht gefunden' });
        return;
      }
      const forwarding = await setSieveForwarding(db, user.id, acc, req.body);
      res.json({ ok: true, forwarding });
    } catch (err) {
      if (err instanceof SieveError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  router.post('/accounts/:accountId/sieve/filters', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.user!;
      const acc = await loadOwnedAccount(user.id, req.params.accountId);
      if (!acc) {
        res.status(404).json({ error: 'Postfach nicht gefunden' });
        return;
      }
      const filterInput = { ...(req.body || {}) };
      if (Array.isArray(filterInput.actions)) {
        const needsFolder = filterInput.actions.some(
          (a: { type?: string; folder?: string }) =>
            (a?.type === 'spam' || a?.type === 'delete') && !a.folder
        );
        if (needsFolder) {
          const folders = await imapWorker.listAccountFolders(acc.id, user.id).catch(() => []);
          const spamFolder = folders.find((f) => f.specialUse === 'spam')?.path || 'Spam';
          const trashFolder = folders.find((f) => f.specialUse === 'trash')?.path || 'Trash';
          filterInput.actions = filterInput.actions.map((a: { type?: string; folder?: string }) => {
            if (a?.type === 'spam' && !a.folder) return { ...a, folder: spamFolder };
            if (a?.type === 'delete' && !a.folder) return { ...a, folder: trashFolder };
            return a;
          });
        }
      }
      const filter = await createSieveFilter(db, user.id, acc, filterInput);
      res.status(201).json({ ok: true, filter });
    } catch (err) {
      if (err instanceof SieveError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  router.patch('/accounts/:accountId/sieve/filters/:filterId', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.user!;
      const acc = await loadOwnedAccount(user.id, req.params.accountId);
      if (!acc) {
        res.status(404).json({ error: 'Postfach nicht gefunden' });
        return;
      }
      const filter = await updateSieveFilter(
        db,
        user.id,
        acc,
        String(req.params.filterId),
        req.body || {}
      );
      res.json({ ok: true, filter });
    } catch (err) {
      if (err instanceof SieveError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  router.delete('/accounts/:accountId/sieve/filters/:filterId', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.user!;
      const acc = await loadOwnedAccount(user.id, req.params.accountId);
      if (!acc) {
        res.status(404).json({ error: 'Postfach nicht gefunden' });
        return;
      }
      await deleteSieveFilter(db, user.id, acc, String(req.params.filterId));
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof SieveError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  router.post('/cloudron/mailboxes/connect', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.user!;
      const rawMailboxes: unknown[] = Array.isArray(req.body?.mailboxes)
        ? req.body.mailboxes
        : typeof req.body?.email === 'string'
        ? [req.body.email]
        : [];
      const password = String(req.body?.password || '');
      const skipVerify = Boolean(req.body?.skipVerify && !config.cloudron.isCloudron);

      const emails = Array.from(
        new Set(
          rawMailboxes
            .map((m) => String(m || '').trim().toLowerCase())
            .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))
        )
      );

      if (emails.length === 0) {
        res.status(400).json({ error: 'Bitte mindestens eine gültige Cloudron-Postfachadresse angeben.' });
        return;
      }
      if (!password) {
        res.status(400).json({
          error: 'Bitte dein Cloudron-Passwort oder Cloudron E-Mail-App-Passwort eingeben.',
        });
        return;
      }

      const imapHost = config.cloudron.email.imapHost || config.cloudron.imap.host;
      const imapPort = config.cloudron.email.enabled
        ? config.cloudron.email.imapPort
        : config.cloudron.imap.port || 993;
      const imapSecure = config.cloudron.email.enabled
        ? config.cloudron.email.imapSecure
        : config.cloudron.imap.secure;
      const smtpHost = config.cloudron.email.smtpHost || config.cloudron.smtp.host || imapHost;
      const smtpPort = config.cloudron.email.enabled
        ? config.cloudron.email.smtpPort
        : config.cloudron.smtp.port || 587;
      const smtpSecure = config.cloudron.email.enabled
        ? config.cloudron.email.smtpSecure
        : config.cloudron.smtp.secure;

      const connected: Array<{ id: string; email_address: string; label: string }> = [];
      const failed: Array<{ email: string; error: string }> = [];

      const existingCountRes = await db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM mail_accounts WHERE user_id = $1`,
        [user.id]
      );
      let hasPrimary = Number(existingCountRes.rows[0]?.count || 0) > 0;

      for (const email of emails) {
        if (config.cloudron.email.enabled && !skipVerify) {
          const check = await verifyCloudronImapCredentials(email, password);
          if (!check.ok) {
            failed.push({ email, error: check.error || 'Anmeldung fehlgeschlagen' });
            continue;
          }
        }

        const encryptedPass = encryptSecret(password);
        const existing = await db.query<{ id: string }>(
          `SELECT id FROM mail_accounts WHERE user_id = $1 AND LOWER(email_address) = $2 LIMIT 1`,
          [user.id, email]
        );

        const label =
          email === user.email.toLowerCase()
            ? `Cloudron (${email})`
            : `Cloudron · ${email}`;

        if (existing.rows.length > 0) {
          const accId = existing.rows[0].id;
          await db.query(
            `UPDATE mail_accounts
             SET label = $1, imap_host = $2, imap_port = $3, imap_secure = $4,
                 imap_user = $5, imap_pass = $6,
                 smtp_host = $7, smtp_port = $8, smtp_secure = $9,
                 smtp_user = $10, smtp_pass = $11,
                 is_cloudron_default = TRUE, enabled = TRUE, last_error = NULL
             WHERE id = $12 AND user_id = $13`,
            [
              label,
              imapHost || 'mail',
              imapPort,
              imapSecure,
              email,
              encryptedPass,
              smtpHost || 'mail',
              smtpPort,
              smtpSecure,
              email,
              encryptedPass,
              accId,
              user.id,
            ]
          );
          connected.push({ id: accId, email_address: email, label });
        } else {
          const accId = uuidv4();
          const makePrimary = !hasPrimary;
          if (makePrimary) hasPrimary = true;

          await db.query(
            `INSERT INTO mail_accounts (
               id, user_id, label, email_address,
               imap_host, imap_port, imap_secure, imap_user, imap_pass,
               smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass,
               is_cloudron_default, is_primary, enabled
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,TRUE,$15,TRUE)`,
            [
              accId,
              user.id,
              label,
              email,
              imapHost || 'mail',
              imapPort,
              imapSecure,
              email,
              encryptedPass,
              smtpHost || 'mail',
              smtpPort,
              smtpSecure,
              email,
              encryptedPass,
              makePrimary,
            ]
          );
          connected.push({ id: accId, email_address: email, label });
        }
      }

      if (connected.length === 0 && failed.length > 0) {
        res.status(401).json({
          error: failed[0].error,
          connected,
          failed,
        });
        return;
      }

      // Kick off immediate background sync for the newly connected mailbox(es)
      if (config.cloudron.email.enabled && connected.length > 0) {
        void imapWorker.syncUserAccounts(user.id).catch(() => {});
      }

      res.status(201).json({
        ok: true,
        connected,
        failed,
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/settings', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const body = req.body || {};
      const sets: string[] = [];
      const params: unknown[] = [];

      const setField = (col: string, val: unknown) => {
        params.push(val);
        sets.push(`${col} = $${params.length}`);
      };

      if (typeof body.display_name === 'string' && body.display_name.trim()) {
        setField('display_name', body.display_name.trim());
      }
      if (typeof body.signature === 'string') setField('signature', body.signature);
      if (body.locale === 'de' || body.locale === 'en') setField('locale', body.locale);
      const VALID_THEMES = new Set(['light', 'nordic_sand', 'dark', 'tokyo_night', 'everforest']);
      if (typeof body.theme === 'string' && VALID_THEMES.has(body.theme)) {
        setField('theme', body.theme);
      }
      if (typeof body.spy_pixel_blocking === 'boolean') {
        setField('spy_pixel_blocking', body.spy_pixel_blocking);
      }
      if (typeof body.world_title === 'string') setField('world_title', body.world_title.trim());
      if (typeof body.world_bio === 'string') setField('world_bio', body.world_bio.trim());

      if (sets.length === 0) {
        res.status(400).json({ error: 'Keine Felder angegeben' });
        return;
      }

      sets.push('updated_at = NOW()');
      params.push(userId);

      const updated = await db.query(
        `UPDATE users SET ${sets.join(', ')} WHERE id = $${params.length}
         RETURNING id, email, display_name, oidc_sub, oidc_username, oidc_groups, signature, locale, theme, spy_pixel_blocking, world_slug, world_title, world_bio`,
        params
      );
      res.json({ user: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // REUSABLE SNIPPETS / TEXTBAUSTEINE
  // =========================================================================
  router.get('/snippets', async (req: AuthedRequest, res, next) => {
    try {
      const rows = await db.query(
        `SELECT id, shortcut, title, body, created_at
         FROM snippets
         WHERE user_id = $1
         ORDER BY shortcut ASC`,
        [req.user!.id]
      );
      res.json({ snippets: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/snippets', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const rawShortcut = String(req.body?.shortcut || '')
        .trim()
        .toLowerCase()
        .replace(/^\/+/, '')
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 32);
      const title = String(req.body?.title || '').trim().slice(0, 120);
      const bodyText = String(req.body?.body || '').trim().slice(0, 4000);

      if (!rawShortcut || !title || !bodyText) {
        res.status(400).json({ error: 'Kürzel, Titel und Text sind erforderlich.' });
        return;
      }

      const id = uuidv4();
      const saved = await db.query(
        `INSERT INTO snippets (id, user_id, shortcut, title, body)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id, shortcut)
         DO UPDATE SET title = EXCLUDED.title, body = EXCLUDED.body
         RETURNING id, shortcut, title, body, created_at`,
        [id, userId, rawShortcut, title, bodyText]
      );
      res.status(201).json({ snippet: saved.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/snippets/:id', async (req: AuthedRequest, res, next) => {
    try {
      await db.query(`DELETE FROM snippets WHERE id = $1 AND user_id = $2`, [
        req.params.id,
        req.user!.id,
      ]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/settings/accounts', async (req: AuthedRequest, res, next) => {
    try {
      const b = req.body || {};
      const id = uuidv4();
      const created = await db.query(
        `INSERT INTO mail_accounts (
           id, user_id, label, email_address,
           imap_host, imap_port, imap_secure, imap_user, imap_pass,
           smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         RETURNING id, label, email_address, imap_host, imap_port, smtp_host, smtp_port, is_primary, is_cloudron_default, enabled`,
        [
          id,
          req.user!.id,
          String(b.label || 'Eigenes Postfach'),
          String(b.email_address || req.user!.email).trim().toLowerCase(),
          String(b.imap_host || ''),
          Number(b.imap_port || 993),
          b.imap_secure !== false,
          String(b.imap_user || ''),
          encryptSecret(String(b.imap_pass || '')),
          String(b.smtp_host || ''),
          Number(b.smtp_port || 587),
          Boolean(b.smtp_secure),
          String(b.smtp_user || ''),
          encryptSecret(String(b.smtp_pass || '')),
        ]
      );
      res.status(201).json({ account: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/settings/accounts/:id/primary', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const accountId = req.params.id;
      const exists = await db.query<{ id: string }>(
        `SELECT id FROM mail_accounts WHERE id = $1 AND user_id = $2`,
        [accountId, userId]
      );
      if (exists.rows.length === 0) {
        res.status(404).json({ error: 'Postfach nicht gefunden' });
        return;
      }
      await db.query(`UPDATE mail_accounts SET is_primary = FALSE WHERE user_id = $1`, [userId]);
      await db.query(
        `UPDATE mail_accounts SET is_primary = TRUE WHERE id = $1 AND user_id = $2`,
        [accountId, userId]
      );
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/settings/accounts/:id', async (req: AuthedRequest, res, next) => {
    try {
      await db.query(`DELETE FROM mail_accounts WHERE id = $1 AND user_id = $2`, [
        req.params.id,
        req.user!.id,
      ]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/settings/sync', async (req: AuthedRequest, res, next) => {
    try {
      const result = await imapWorker.syncUserAccounts(req.user!.id);
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // HOI CALENDAR
  // =========================================================================
  router.use('/calendar', createCalendarRouter(db));

  return router;
}
