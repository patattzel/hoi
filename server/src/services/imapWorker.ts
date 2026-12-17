import { ImapFlow, ListResponse } from 'imapflow';
import { DbClient } from '../db/client.js';
import { config } from '../config.js';
import { ingestRawMimeEmail } from './ingestion.js';
import { decryptSecret } from './crypto.js';
import { exchangeOidcToken } from './cloudronBridge.js';
import { moveConversations, TrashSync } from './trash.js';
import { emitUserEvent } from './realtimeHub.js';

export type FolderSpecialUse =
  | 'inbox'
  | 'sent'
  | 'spam'
  | 'trash'
  | 'drafts'
  | 'archive'
  | 'all'
  | 'custom';

export interface ImapFolderInfo {
  path: string;
  name: string;
  delimiter: string;
  specialUse: FolderSpecialUse;
  messages: number;
  unseen: number;
}

interface ImapAccountConfig {
  id: string;
  userId: string;
  emailAddress: string;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  authMode: 'password' | 'cloudron_oidc';
  isCloudronDefault: boolean;
  lastUid: number;
}

const SPECIAL_USE_ORDER: FolderSpecialUse[] = [
  'inbox',
  'sent',
  'drafts',
  'archive',
  'spam',
  'trash',
  'custom',
];

export function classifyFolderSpecialUse(folder: Pick<ListResponse, 'path' | 'name' | 'specialUse'>): FolderSpecialUse {
  const attr = (folder.specialUse || '').toLowerCase();
  const pathLower = (folder.path || '').toLowerCase();
  const nameLower = (folder.name || '').toLowerCase();

  if (pathLower === 'inbox' || attr === '\\inbox') return 'inbox';
  if (attr === '\\sent' || /(^|[./])(sent|sent items|sent messages|gesendet)$/.test(pathLower) || nameLower === 'sent') {
    return 'sent';
  }
  if (attr === '\\junk' || /(^|[./])(spam|junk|junk e-mail)$/.test(pathLower) || nameLower === 'spam' || nameLower === 'junk') {
    return 'spam';
  }
  if (attr === '\\trash' || /(^|[./])(trash|deleted|deleted items|papierkorb)$/.test(pathLower) || nameLower === 'trash') {
    return 'trash';
  }
  if (attr === '\\drafts' || /(^|[./])(drafts|entwuerfe|entwürfe)$/.test(pathLower) || nameLower === 'drafts') {
    return 'drafts';
  }
  if (attr === '\\archive' || /(^|[./])(archive|archiv)$/.test(pathLower) || nameLower === 'archive') {
    return 'archive';
  }
  if (attr === '\\all' || pathLower === 'virtual' || pathLower.startsWith('virtual/') || pathLower.startsWith('virtual.')) {
    return 'all';
  }
  return 'custom';
}

export class ImapSyncWorker {
  private timer: NodeJS.Timeout | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private syncing = false;
  private readonly trashSync = new TrashSync();
  private stopped = false;
  private userSyncInFlight = new Map<string, Promise<{ synced: number; errors: string[] }>>();
  private idleWatchers = new Map<
    string,
    { client: ImapFlow; backoffMs: number; closing: boolean }
  >();

  constructor(private readonly db: DbClient) {}

  start(): void {
    this.stopped = false;
    // Poll every 45 seconds as a safety net alongside real-time IDLE
    this.timer = setInterval(() => {
      if (this.stopped) return;
      void this.syncAllAccounts().catch((err) => {
        console.error('[HOI IMAP] Background sync error:', err?.message || err);
      });
    }, 45_000);
    this.timer.unref?.();

    // Maintain IMAP IDLE watchers every 60 seconds
    this.idleTimer = setInterval(() => {
      if (this.stopped) return;
      void this.ensureIdleWatchers().catch(() => {});
    }, 60_000);
    this.idleTimer.unref?.();

    // Kick off initial sync + IDLE watchers shortly after boot
    const bootTimer = setTimeout(() => {
      if (this.stopped) return;
      void this.syncAllAccounts()
        .then(() => {
          if (!this.stopped) return this.ensureIdleWatchers();
        })
        .catch(() => {});
    }, 2_500);
    bootTimer.unref?.();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.idleTimer) {
      clearInterval(this.idleTimer);
      this.idleTimer = null;
    }
    for (const [, watcher] of this.idleWatchers) {
      watcher.closing = true;
      try {
        watcher.client.close();
      } catch {
        // ignore close errors
      }
    }
    this.idleWatchers.clear();
  }

  triggerUserSync(userId: string): void {
    if (this.stopped) return;
    void this.syncUserAccounts(userId)
      .then(() => {
        if (!this.stopped) void this.ensureIdleWatchers().catch(() => {});
      })
      .catch(() => {});
  }

  async syncAllAccounts(): Promise<{ synced: number; errors: string[] }> {
    if (this.stopped || this.syncing) return { synced: 0, errors: [] };
    this.syncing = true;

    try {
      const accounts = await this.loadAccounts();
      return await this.runSyncBatch(accounts);
    } finally {
      this.syncing = false;
    }
  }

  async syncUserAccounts(userId: string): Promise<{ synced: number; errors: string[] }> {
    if (this.stopped) return { synced: 0, errors: [] };
    const existing = this.userSyncInFlight.get(userId);
    if (existing) return await existing;

    const promise = (async () => {
      const accounts = await this.loadAccounts(userId);
      return await this.runSyncBatch(accounts);
    })();
    this.userSyncInFlight.set(userId, promise);
    try {
      return await promise;
    } finally {
      if (this.userSyncInFlight.get(userId) === promise) {
        this.userSyncInFlight.delete(userId);
      }
    }
  }

  private async runSyncBatch(
    accounts: ImapAccountConfig[]
  ): Promise<{ synced: number; errors: string[] }> {
    let synced = 0;
    const errors: string[] = [];

    for (const acc of accounts) {
      if (this.stopped) break;
      try {
        const count = await this.syncAccount(acc);
        synced += count;
      } catch (err) {
        if (this.stopped) break;
        const message = err instanceof Error ? err.message : String(err);
        errors.push(`${acc.user} (${acc.host}): ${message}`);
        if (acc.id !== 'cloudron-env') {
          await this.db
            .query(`UPDATE mail_accounts SET last_error = $1 WHERE id = $2`, [message, acc.id])
            .catch(() => {});
        }
      }
    }

    return { synced, errors };
  }

  private async loadAccounts(filterUserId?: string, accountId?: string): Promise<ImapAccountConfig[]> {
    const result: ImapAccountConfig[] = [];

    const whereParts = ["enabled = TRUE", "imap_user != ''"];
    const params: unknown[] = [];
    if (filterUserId) {
      params.push(filterUserId);
      whereParts.push(`user_id = $${params.length}`);
    }
    if (accountId) {
      params.push(accountId);
      whereParts.push(`id = $${params.length}`);
    }

    const dbAccounts = await this.db.query<{
      id: string;
      user_id: string;
      email_address: string;
      imap_host: string;
      imap_port: number;
      imap_secure: boolean;
      imap_user: string;
      imap_pass: string;
      auth_mode: string | null;
      is_cloudron_default: boolean;
      last_uid: number;
    }>(
      `SELECT id, user_id, email_address, imap_host, imap_port, imap_secure, imap_user, imap_pass,
              auth_mode, is_cloudron_default, last_uid
       FROM mail_accounts
       WHERE ${whereParts.join(' AND ')}`,
      params
    );

    for (const row of dbAccounts.rows) {
      const authMode: 'password' | 'cloudron_oidc' =
        row.auth_mode === 'cloudron_oidc' ? 'cloudron_oidc' : 'password';

      // Always prefer live Cloudron runtime env vars for Cloudron-managed accounts
      const host =
        row.is_cloudron_default && config.cloudron.email.imapHost
          ? config.cloudron.email.imapHost
          : row.imap_host;
      const port =
        row.is_cloudron_default && config.cloudron.email.enabled
          ? config.cloudron.email.imapPort
          : row.imap_port;
      const secure =
        row.is_cloudron_default && config.cloudron.email.enabled
          ? config.cloudron.email.imapSecure
          : row.imap_secure;

      if (!host) continue;

      result.push({
        id: row.id,
        userId: row.user_id,
        emailAddress: row.email_address.trim().toLowerCase(),
        host,
        port,
        secure,
        user: row.imap_user,
        pass: authMode === 'cloudron_oidc' ? '' : decryptSecret(row.imap_pass),
        authMode,
        isCloudronDefault: row.is_cloudron_default,
        lastUid: row.last_uid || 0,
      });
    }

    // Legacy single-mailbox Cloudron recvmail fallback (only when NOT using multi-user `email` addon)
    if (!filterUserId && !accountId && config.cloudron.imap.enabled && !config.cloudron.email.enabled && result.length === 0) {
      const firstUser = await this.db.query<{ id: string }>(
        `SELECT id FROM users ORDER BY created_at ASC LIMIT 1`
      );
      if (firstUser.rows.length > 0) {
        result.push({
          id: 'cloudron-env',
          userId: firstUser.rows[0].id,
          emailAddress: config.cloudron.imap.toAddress || config.cloudron.imap.user,
          host: config.cloudron.imap.host,
          port: config.cloudron.imap.port,
          secure: config.cloudron.imap.secure,
          user: config.cloudron.imap.user,
          pass: config.cloudron.imap.pass,
          authMode: 'password',
          isCloudronDefault: true,
          lastUid: 0,
        });
      }
    }

    return result;
  }

  private async connectClient(acc: ImapAccountConfig, retriedFresh = false): Promise<ImapFlow> {
    const pass =
      acc.authMode === 'cloudron_oidc'
        ? await exchangeOidcToken(this.db, acc.userId, 'mail', { fresh: retriedFresh })
        : acc.pass;

    const client = new ImapFlow({
      host: acc.host,
      port: acc.port,
      secure: acc.secure,
      auth: {
        user: acc.user,
        pass,
      },
      tls: {
        rejectUnauthorized: !config.cloudron.isCloudron && !acc.isCloudronDefault,
      },
      logger: false,
      connectionTimeout: 20_000,
      greetingTimeout: 12_000,
    });

    try {
      await client.connect();
      return client;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        acc.authMode === 'cloudron_oidc' &&
        !retriedFresh &&
        /auth|login|credentials|command failed/i.test(msg)
      ) {
        return await this.connectClient(acc, true);
      }
      throw err;
    }
  }

  private async syncFolder(
    client: ImapFlow,
    acc: ImapAccountConfig,
    folderPath: string,
    options: { isSent?: boolean; initialLimit?: number } = {}
  ): Promise<{ ingested: number; maxUid: number }> {
    let ingested = 0;
    let maxUid = 0;
    const initialLimit = options.initialLimit ?? 200;

    let stateUidValidity = 0;
    let stateHighestModseq = 0;
    let stateLastUid = folderPath === 'INBOX' ? acc.lastUid : 0;

    if (acc.id !== 'cloudron-env') {
      const stateRes = await this.db.query<{
        uid_validity: string | number;
        highest_modseq: string | number;
        last_uid: number;
      }>(
        `SELECT uid_validity, highest_modseq, last_uid FROM imap_folder_state
         WHERE account_id = $1 AND folder = $2 LIMIT 1`,
        [acc.id, folderPath]
      );
      if (stateRes.rows[0]) {
        stateUidValidity = Number(stateRes.rows[0].uid_validity || 0);
        stateHighestModseq = Number(stateRes.rows[0].highest_modseq || 0);
        stateLastUid = Math.max(stateLastUid, Number(stateRes.rows[0].last_uid || 0));
      }
    }

    const lock = await client.getMailboxLock(folderPath);
    try {
      const mailbox = client.mailbox;
      const exists = typeof mailbox === 'object' && mailbox ? mailbox.exists || 0 : 0;
      const currentUidValidity =
        typeof mailbox === 'object' && mailbox ? Number(mailbox.uidValidity || 0) : 0;
      const currentModseq =
        typeof mailbox === 'object' && mailbox && mailbox.highestModseq
          ? Number(mailbox.highestModseq)
          : 0;

      // Reset UID cursor if UIDVALIDITY changed (RFC 3501)
      if (stateUidValidity > 0 && currentUidValidity > 0 && stateUidValidity !== currentUidValidity) {
        stateLastUid = 0;
        stateHighestModseq = 0;
      }
      maxUid = stateLastUid;

      if (exists > 0) {
        const useUidRange = stateLastUid > 0;
        const range = useUidRange
          ? `${stateLastUid + 1}:*`
          : exists > initialLimit
          ? `${exists - initialLimit + 1}:*`
          : '1:*';

        for await (const msg of client.fetch(
          range,
          { uid: true, flags: true, source: true },
          { uid: useUidRange }
        )) {
          if (msg.uid <= stateLastUid) continue;
          if (msg.source) {
            const alreadySeenOnImap = Boolean(msg.flags?.has('\\Seen'));
            const res = await ingestRawMimeEmail(this.db, acc.userId, msg.source, {
              accountId: acc.id !== 'cloudron-env' ? acc.id : null,
              mailboxEmail: acc.emailAddress,
              imapUid: msg.uid,
              imapFolder: folderPath,
              forceSeen: options.isSent ? true : alreadySeenOnImap,
            });
            if (res) {
              ingested++;
              // Apply any existing HOI IMAP keywords set by another device/instance
              if (msg.flags) {
                const kwUpdates: string[] = [];
                if (msg.flags.has('$HoiReplyLater')) kwUpdates.push('is_reply_later = TRUE');
                if (msg.flags.has('$HoiSetAside')) kwUpdates.push('is_set_aside = TRUE');
                if (msg.flags.has('$HoiWaiting')) kwUpdates.push('is_waiting_on = TRUE');
                if (msg.flags.has('$HoiGolden')) kwUpdates.push('is_golden = TRUE');
                if (kwUpdates.length > 0) {
                  await this.db.query(
                    `UPDATE threads SET ${kwUpdates.join(', ')}, updated_at = NOW() WHERE id = $1`,
                    [res.threadId]
                  );
                }
              }
            }
          }
          if (msg.uid > maxUid) maxUid = msg.uid;
        }

        // Reconcile flag changes (\Seen + HOI keywords) made on other devices (CONDSTORE when available)
        if (folderPath === 'INBOX' && acc.id !== 'cloudron-env' && stateLastUid > 0) {
          const fetchOpts: { uid: boolean; changedSince?: bigint } = { uid: true };
          if (stateHighestModseq > 0 && currentModseq > stateHighestModseq) {
            fetchOpts.changedSince = BigInt(stateHighestModseq);
          }
          const recentRange = stateLastUid > 100 ? `${stateLastUid - 99}:${stateLastUid}` : `1:${stateLastUid}`;
          try {
            for await (const flagMsg of client.fetch(recentRange, { uid: true, flags: true }, fetchOpts)) {
              if (!flagMsg.flags) continue;
              const isSeen = flagMsg.flags.has('\\Seen');
              await this.db.query(
                `UPDATE threads SET is_seen = $1, updated_at = NOW()
                 WHERE id IN (
                   SELECT thread_id FROM messages
                   WHERE user_id = $2 AND account_id = $3 AND imap_uid = $4 AND imap_folder = $5
                 ) AND is_seen != $1`,
                [isSeen, acc.userId, acc.id, flagMsg.uid, folderPath]
              );
            }
          } catch {
            // Some servers don't support CHANGEDSINCE; non-fatal
          }
        }
      }

      if (acc.id !== 'cloudron-env') {
        await this.db.query(
          `INSERT INTO imap_folder_state (account_id, folder, uid_validity, highest_modseq, last_uid, last_synced_at)
           VALUES ($1, $2, $3, $4, $5, NOW())
           ON CONFLICT (account_id, folder)
           DO UPDATE SET uid_validity = EXCLUDED.uid_validity,
                         highest_modseq = EXCLUDED.highest_modseq,
                         last_uid = GREATEST(imap_folder_state.last_uid, EXCLUDED.last_uid),
                         last_synced_at = NOW()`,
          [acc.id, folderPath, currentUidValidity, currentModseq, maxUid]
        );
      }
    } finally {
      lock.release();
    }

    return { ingested, maxUid };
  }

  private async syncAccount(acc: ImapAccountConfig): Promise<number> {
    const client = await this.connectClient(acc);
    let ingested = 0;
    let maxInboxUid = acc.lastUid;

    try {
      const inboxRes = await this.syncFolder(client, acc, 'INBOX', { initialLimit: 200 });
      ingested += inboxRes.ingested;
      maxInboxUid = Math.max(maxInboxUid, inboxRes.maxUid);

      // Also sync Sent and Archive folders so mail sent/archived on iPhone/other clients appears in HOI
      try {
        const listed = await client.list();
        const extraFolders = listed.filter((f) => {
          const su = classifyFolderSpecialUse(f);
          return su === 'sent' || su === 'archive';
        });
        for (const folder of extraFolders) {
          const su = classifyFolderSpecialUse(folder);
          const extra = await this.syncFolder(client, acc, folder.path, {
            isSent: su === 'sent',
            initialLimit: 50,
          }).catch(() => ({ ingested: 0, maxUid: 0 }));
          ingested += extra.ingested;
        }
      } catch {
        // Non-fatal: INBOX sync succeeded
      }

      if (acc.id !== 'cloudron-env') {
        await this.db.query(
          `UPDATE mail_accounts SET last_uid = $1, last_synced_at = NOW(), last_error = NULL WHERE id = $2`,
          [maxInboxUid, acc.id]
        );
        // An inaccessible Trash folder must not prevent inbox delivery.
        const changed = await this.trashMailbox(client)
          .then((box) => this.trashSync.reconcile(this.db, acc.userId, acc.id, box))
          .catch(() => false);
        if (changed) emitUserEvent(acc.userId, { type: 'summary_updated' });
      }
    } finally {
      await client.logout().catch(() => {});
    }

    if (ingested > 0) {
      emitUserEvent(acc.userId, { type: 'mail_sync', accountId: acc.id, synced: ingested });
    }

    return ingested;
  }

  /**
   * Maintains lightweight IMAP IDLE connections for instant incoming email push
   * across up to 8 active mailboxes.
   */
  private async ensureIdleWatchers(): Promise<void> {
    if (this.stopped) return;
    const accounts = (await this.loadAccounts()).slice(0, 8);
    const activeIds = new Set(accounts.map((a) => a.id));

    for (const [id, watcher] of this.idleWatchers) {
      if (!activeIds.has(id)) {
        watcher.closing = true;
        try {
          watcher.client.close();
        } catch {
          // ignore
        }
        this.idleWatchers.delete(id);
      }
    }

    for (const acc of accounts) {
      if (this.stopped || this.idleWatchers.has(acc.id)) continue;
      void this.startIdleWatcher(acc, 5_000);
    }
  }

  private async startIdleWatcher(acc: ImapAccountConfig, backoffMs: number): Promise<void> {
    if (this.stopped || this.idleWatchers.has(acc.id)) return;
    let client: ImapFlow | null = null;
    try {
      client = await this.connectClient(acc);
      if (this.stopped) {
        client.close();
        return;
      }

      const watcher = { client, backoffMs, closing: false };
      this.idleWatchers.set(acc.id, watcher);

      client.on('exists', () => {
        if (!this.stopped) {
          this.triggerUserSync(acc.userId);
        }
      });

      const handleDisconnect = () => {
        const current = this.idleWatchers.get(acc.id);
        if (current && current.client === client) {
          this.idleWatchers.delete(acc.id);
        }
        if (!this.stopped && !watcher.closing) {
          const nextBackoff = Math.min(60_000, Math.round(backoffMs * 1.8));
          const t = setTimeout(() => {
            void this.startIdleWatcher(acc, nextBackoff);
          }, backoffMs);
          t.unref?.();
        }
      };

      client.once('close', handleDisconnect);
      client.once('error', handleDisconnect);

      const lock = await client.getMailboxLock('INBOX');
      // ImapFlow enters IDLE automatically when idle() is awaited on an open mailbox
      try {
        while (!this.stopped && !watcher.closing && client.usable) {
          await client.idle();
        }
      } finally {
        lock.release();
      }
    } catch {
      const current = this.idleWatchers.get(acc.id);
      if (current && current.client === client) {
        this.idleWatchers.delete(acc.id);
      }
      if (!this.stopped) {
        const nextBackoff = Math.min(60_000, Math.round(backoffMs * 1.8));
        const t = setTimeout(() => {
          void this.startIdleWatcher(acc, nextBackoff);
        }, backoffMs);
        t.unref?.();
      }
    }
  }

  async listAccountFolders(accountId: string, userId: string): Promise<ImapFolderInfo[]> {
    const accounts = await this.loadAccounts(userId, accountId);
    if (accounts.length === 0) {
      return [
        { path: 'INBOX', name: 'Posteingang', delimiter: '/', specialUse: 'inbox', messages: 0, unseen: 0 },
        { path: 'Sent', name: 'Gesendet', delimiter: '/', specialUse: 'sent', messages: 0, unseen: 0 },
        { path: 'Archive', name: 'Archiv', delimiter: '/', specialUse: 'archive', messages: 0, unseen: 0 },
        { path: 'Spam', name: 'Spam', delimiter: '/', specialUse: 'spam', messages: 0, unseen: 0 },
        { path: 'Trash', name: 'Papierkorb', delimiter: '/', specialUse: 'trash', messages: 0, unseen: 0 },
      ];
    }

    const client = await this.connectClient(accounts[0]);
    try {
      const list = await client.list();
      const out: ImapFolderInfo[] = [];
      for (const item of list) {
        const specialUse = classifyFolderSpecialUse(item);
        if (specialUse === 'all') continue;
        let messages = 0;
        let unseen = 0;
        try {
          const st = await client.status(item.path, { messages: true, unseen: true });
          messages = st.messages || 0;
          unseen = st.unseen || 0;
        } catch {
          // ignore status errors for non-selectable folders
        }
        out.push({
          path: item.path,
          name: item.name || item.path,
          delimiter: item.delimiter || '/',
          specialUse,
          messages,
          unseen,
        });
      }
      out.sort((a, b) => {
        const ai = SPECIAL_USE_ORDER.indexOf(a.specialUse);
        const bi = SPECIAL_USE_ORDER.indexOf(b.specialUse);
        if (ai !== bi) return ai - bi;
        return a.name.localeCompare(b.name);
      });
      return out;
    } finally {
      await client.logout().catch(() => {});
    }
  }

  private async trashMailbox(client: ImapFlow) {
    const folders = await client.list();
    const trash = folders.find(f => f.specialUse?.toLowerCase() === '\\trash')
      || folders.find(f => classifyFolderSpecialUse(f) === 'trash');
    if (!trash) throw new Error('No trash folder');
    const sent = folders.find(f => classifyFolderSpecialUse(f) === 'sent')?.path || 'Sent';
    return { client, trash: trash.path, sent };
  }

  async moveTrash(userId: string, ids: string[], restore: boolean) {
    const result = await moveConversations(this.db, userId, ids, restore, async id => {
      const [account] = await this.loadAccounts(userId, id);
      if (!account) throw new Error('Mailbox unavailable');
      const client = await this.connectClient(account);
      try {
        return await this.trashMailbox(client);
      } catch (error) {
        await client.logout().catch(() => {});
        throw error;
      }
    });
    if (result.moved.length) emitUserEvent(userId, { type: 'summary_updated' });
    return result;
  }

  async appendSentMessage(accountId: string, userId: string, rawMime: Buffer): Promise<void> {
    const accounts = await this.loadAccounts(userId, accountId);
    if (accounts.length === 0) return;

    const client = await this.connectClient(accounts[0]);
    try {
      const list = await client.list();
      const sentFolder =
        list.find((f) => classifyFolderSpecialUse(f) === 'sent')?.path || 'Sent';
      await client.append(sentFolder, rawMime, ['\\Seen']);
    } finally {
      await client.logout().catch(() => {});
    }
  }

  async syncThreadFlagsToImap(
    userId: string,
    threadId: string,
    patch: {
      is_seen?: boolean;
      is_golden?: boolean;
      is_reply_later?: boolean;
      is_set_aside?: boolean;
      is_waiting_on?: boolean;
    }
  ): Promise<void> {
    if (this.stopped) return;
    if (
      patch.is_seen === undefined &&
      patch.is_golden === undefined &&
      patch.is_reply_later === undefined &&
      patch.is_set_aside === undefined &&
      patch.is_waiting_on === undefined
    ) {
      return;
    }

    const msgRes = await this.db.query<{
      account_id: string | null;
      imap_folder: string;
      imap_uid: number | null;
    }>(
      `SELECT account_id, imap_folder, imap_uid
       FROM messages
       WHERE user_id = $1 AND thread_id = $2 AND account_id IS NOT NULL AND imap_uid IS NOT NULL AND trash_origin IS NULL`,
      [userId, threadId]
    );

    const byAccount = new Map<string, Map<string, number[]>>();
    for (const row of msgRes.rows) {
      if (!row.account_id || !row.imap_uid) continue;
      const folder = row.imap_folder || 'INBOX';
      let fMap = byAccount.get(row.account_id);
      if (!fMap) {
        fMap = new Map();
        byAccount.set(row.account_id, fMap);
      }
      const list = fMap.get(folder) || [];
      list.push(row.imap_uid);
      fMap.set(folder, list);
    }

    for (const [accountId, folderMap] of byAccount) {
      const accounts = await this.loadAccounts(userId, accountId);
      if (accounts.length === 0) continue;
      let client: ImapFlow | null = null;
      try {
        client = await this.connectClient(accounts[0]);
        for (const [folder, uids] of folderMap) {
          const lock = await client.getMailboxLock(folder);
          try {
            const uidSet = uids.join(',');
            const addFlags: string[] = [];
            const removeFlags: string[] = [];
            if (typeof patch.is_seen === 'boolean') {
              (patch.is_seen ? addFlags : removeFlags).push('\\Seen');
            }
            if (typeof patch.is_golden === 'boolean') {
              (patch.is_golden ? addFlags : removeFlags).push('\\Flagged', '$HoiGolden');
            }
            if (typeof patch.is_reply_later === 'boolean') {
              (patch.is_reply_later ? addFlags : removeFlags).push('$HoiReplyLater');
            }
            if (typeof patch.is_set_aside === 'boolean') {
              (patch.is_set_aside ? addFlags : removeFlags).push('$HoiSetAside');
            }
            if (typeof patch.is_waiting_on === 'boolean') {
              (patch.is_waiting_on ? addFlags : removeFlags).push('$HoiWaiting');
            }
            if (addFlags.length > 0) {
              await client.messageFlagsAdd(uidSet, addFlags, { uid: true }).catch(() => {});
            }
            if (removeFlags.length > 0) {
              await client.messageFlagsRemove(uidSet, removeFlags, { uid: true }).catch(() => {});
            }
          } finally {
            lock.release();
          }
        }
      } catch {
        // Best-effort IMAP flag sync
      } finally {
        await client?.logout().catch(() => {});
      }
    }
  }

  async moveSenderMessagesOnImap(
    userId: string,
    senderEmail: string,
    target: 'spam' | 'trash' | 'inbox'
  ): Promise<void> {
    if (this.stopped) return;
    const msgRes = await this.db.query<{
      id: string;
      account_id: string | null;
      imap_folder: string;
      imap_uid: number | null;
    }>(
      `SELECT id, account_id, imap_folder, imap_uid
       FROM messages
       WHERE user_id = $1 AND LOWER(from_email) = LOWER($2)
         AND account_id IS NOT NULL AND imap_uid IS NOT NULL AND trash_origin IS NULL`,
      [userId, senderEmail]
    );

    const byAccount = new Map<string, Map<string, number[]>>();
    for (const row of msgRes.rows) {
      if (!row.account_id || !row.imap_uid) continue;
      const folder = row.imap_folder || 'INBOX';
      let fMap = byAccount.get(row.account_id);
      if (!fMap) {
        fMap = new Map();
        byAccount.set(row.account_id, fMap);
      }
      const list = fMap.get(folder) || [];
      list.push(row.imap_uid);
      fMap.set(folder, list);
    }

    for (const [accountId, folderMap] of byAccount) {
      const accounts = await this.loadAccounts(userId, accountId);
      if (accounts.length === 0) continue;
      let client: ImapFlow | null = null;
      try {
        client = await this.connectClient(accounts[0]);
        const folders = await client.list();
        const destPath =
          target === 'inbox'
            ? 'INBOX'
            : folders.find((f) => classifyFolderSpecialUse(f) === target)?.path ||
              (target === 'spam' ? 'Spam' : 'Trash');

        for (const [folder, uids] of folderMap) {
          if (folder === destPath) continue;
          const lock = await client.getMailboxLock(folder);
          try {
            const result = await client.messageMove(uids.join(','), destPath, { uid: true });
            if (result) for (const [oldUid, newUid] of result.uidMap || []) {
              await this.db.query(
                `UPDATE messages SET imap_folder = $1, imap_uid = $2
                 WHERE user_id = $3 AND account_id = $4 AND imap_folder = $5 AND imap_uid = $6 AND trash_origin IS NULL`,
                [destPath, newUid, userId, accountId, folder, oldUid]
              );
            }
          } finally {
            lock.release();
          }
        }
      } catch {
        // Best-effort IMAP SpamAssassin training move
      } finally {
        await client?.logout().catch(() => {});
      }
    }
  }

  /**
   * Server-side IMAP search across folders (utilizes Cloudron's Apache Solr full-text
   * & attachment index), importing newly discovered matches into HOI.
   */
  async searchImapServer(
    userId: string,
    query: string,
    accountId?: string,
    limit = 40
  ): Promise<{ synced: number; threadIds: string[] }> {
    const accounts = await this.loadAccounts(userId, accountId);
    const threadIds = new Set<string>();
    let synced = 0;

    for (const acc of accounts) {
      let client: ImapFlow | null = null;
      try {
        client = await this.connectClient(acc);
        const folders = (await client.list()).filter((f) => {
          const su = classifyFolderSpecialUse(f);
          return su !== 'all' && su !== 'trash' && su !== 'spam';
        });

        for (const folder of folders) {
          if (synced >= limit) break;
          const lock = await client.getMailboxLock(folder.path);
          try {
            const matchedUids = await client.search(
              { or: [{ text: query }, { subject: query }, { from: query }] },
              { uid: true }
            );
            if (!Array.isArray(matchedUids) || matchedUids.length === 0) continue;
            const recentUids = matchedUids.slice(-Math.max(1, limit - synced)).reverse();
            for await (const msg of client.fetch(
              recentUids.join(','),
              { uid: true, flags: true, source: true },
              { uid: true }
            )) {
              if (!msg.source) continue;
              const existingByUid = await this.db.query<{ thread_id: string }>(
                `SELECT thread_id FROM messages WHERE user_id = $1 AND account_id = $2 AND imap_uid = $3 AND imap_folder = $4 LIMIT 1`,
                [userId, acc.id, msg.uid, folder.path]
              );
              if (existingByUid.rows.length > 0) {
                threadIds.add(existingByUid.rows[0].thread_id);
                continue;
              }
              const res = await ingestRawMimeEmail(this.db, acc.userId, msg.source, {
                accountId: acc.id,
                mailboxEmail: acc.emailAddress,
                imapUid: msg.uid,
                imapFolder: folder.path,
                forceSeen: Boolean(msg.flags?.has('\\Seen')),
              });
              if (res) {
                synced++;
                threadIds.add(res.threadId);
              }
            }
          } finally {
            lock.release();
          }
        }
      } catch {
        // continue to next account
      } finally {
        await client?.logout().catch(() => {});
      }
    }

    return { synced, threadIds: Array.from(threadIds) };
  }

  /**
   * Saves a draft as an RFC 2822 message with \Draft flag in the account's IMAP Drafts folder.
   */
  async saveDraftToImap(
    userId: string,
    accountId: string,
    draft: {
      from: string;
      to: string[];
      cc?: string[];
      subject: string;
      bodyText: string;
      previousImapUid?: number | null;
      previousImapFolder?: string | null;
    }
  ): Promise<{ imapUid: number | null; imapFolder: string } | null> {
    const accounts = await this.loadAccounts(userId);
    const acc = accounts.find((a) => a.id === accountId);
    if (!acc) return null;

    let client: ImapFlow | null = null;
    try {
      client = await this.connectClient(acc);
      const listed = await client.list();
      const draftsFolder =
        listed.find((f) => classifyFolderSpecialUse(f) === 'drafts')?.path || 'Drafts';

      const headers = [
        `From: ${draft.from || acc.emailAddress}`,
        draft.to.length > 0 ? `To: ${draft.to.join(', ')}` : '',
        draft.cc && draft.cc.length > 0 ? `Cc: ${draft.cc.join(', ')}` : '',
        `Subject: ${draft.subject || '(Entwurf)'}`,
        `Date: ${new Date().toUTCString()}`,
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset="utf-8"',
      ]
        .filter(Boolean)
        .join('\r\n');
      const rawMime = `${headers}\r\n\r\n${draft.bodyText || ''}`;

      const appended = await client.append(draftsFolder, rawMime, ['\\Draft', '\\Seen']);
      const newUid =
        appended && typeof appended === 'object' && 'uid' in appended && typeof appended.uid === 'number'
          ? appended.uid
          : null;

      // Remove superseded draft UID from IMAP
      if (draft.previousImapUid) {
        const oldFolder = draft.previousImapFolder || draftsFolder;
        const lock = await client.getMailboxLock(oldFolder);
        try {
          await client.messageDelete(String(draft.previousImapUid), { uid: true }).catch(() => {});
        } finally {
          lock.release();
        }
      }

      return { imapUid: newUid, imapFolder: draftsFolder };
    } catch {
      return null;
    } finally {
      await client?.logout().catch(() => {});
    }
  }

  async deleteDraftFromImap(
    userId: string,
    accountId: string,
    imapUid: number,
    imapFolder = 'Drafts'
  ): Promise<void> {
    const accounts = await this.loadAccounts(userId);
    const acc = accounts.find((a) => a.id === accountId);
    if (!acc) return;
    let client: ImapFlow | null = null;
    try {
      client = await this.connectClient(acc);
      const lock = await client.getMailboxLock(imapFolder);
      try {
        await client.messageDelete(String(imapUid), { uid: true }).catch(() => {});
      } finally {
        lock.release();
      }
    } catch {
      // Non-fatal
    } finally {
      await client?.logout().catch(() => {});
    }
  }
}
