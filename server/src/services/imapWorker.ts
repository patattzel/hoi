import { ImapFlow } from 'imapflow';
import { DbClient } from '../db/client.js';
import { config } from '../config.js';
import { ingestRawMimeEmail } from './ingestion.js';
import { decryptSecret } from './crypto.js';

interface ImapAccountConfig {
  id: string;
  userId: string;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  lastUid: number;
}

export class ImapSyncWorker {
  private timer: NodeJS.Timeout | null = null;
  private syncing = false;

  constructor(private readonly db: DbClient) {}

  start(): void {
    // Poll every 45 seconds (works reliably across Cloudron email addon, recvmail, and external IMAP)
    this.timer = setInterval(() => {
      void this.syncAllAccounts().catch((err) => {
        console.error('[HOI IMAP] Background sync error:', err?.message || err);
      });
    }, 45_000);

    // Kick off initial sync shortly after boot
    setTimeout(() => {
      void this.syncAllAccounts().catch(() => {});
    }, 3_000);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async syncAllAccounts(): Promise<{ synced: number; errors: string[] }> {
    if (this.syncing) return { synced: 0, errors: [] };
    this.syncing = true;

    try {
      const accounts = await this.loadAccounts();
      return await this.runSyncBatch(accounts);
    } finally {
      this.syncing = false;
    }
  }

  async syncUserAccounts(userId: string): Promise<{ synced: number; errors: string[] }> {
    const accounts = await this.loadAccounts(userId);
    return await this.runSyncBatch(accounts);
  }

  private async runSyncBatch(
    accounts: ImapAccountConfig[]
  ): Promise<{ synced: number; errors: string[] }> {
    let synced = 0;
    const errors: string[] = [];

    for (const acc of accounts) {
      try {
        const count = await this.syncAccount(acc);
        synced += count;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        errors.push(`${acc.user} (${acc.host}): ${message}`);
        if (acc.id !== 'cloudron-env') {
          await this.db.query(
            `UPDATE mail_accounts SET last_error = $1 WHERE id = $2`,
            [message, acc.id]
          );
        }
      }
    }

    return { synced, errors };
  }

  private async loadAccounts(filterUserId?: string): Promise<ImapAccountConfig[]> {
    const result: ImapAccountConfig[] = [];

    const dbAccounts = await this.db.query<{
      id: string;
      user_id: string;
      imap_host: string;
      imap_port: number;
      imap_secure: boolean;
      imap_user: string;
      imap_pass: string;
      last_uid: number;
    }>(
      filterUserId
        ? `SELECT id, user_id, imap_host, imap_port, imap_secure, imap_user, imap_pass, last_uid
           FROM mail_accounts
           WHERE user_id = $1 AND enabled = TRUE AND imap_host != '' AND imap_user != ''`
        : `SELECT id, user_id, imap_host, imap_port, imap_secure, imap_user, imap_pass, last_uid
           FROM mail_accounts
           WHERE enabled = TRUE AND imap_host != '' AND imap_user != ''`,
      filterUserId ? [filterUserId] : []
    );

    for (const row of dbAccounts.rows) {
      result.push({
        id: row.id,
        userId: row.user_id,
        host: row.imap_host,
        port: row.imap_port,
        secure: row.imap_secure,
        user: row.imap_user,
        pass: decryptSecret(row.imap_pass),
        lastUid: row.last_uid || 0,
      });
    }

    // Legacy single-mailbox Cloudron recvmail fallback (only when NOT using multi-user `email` addon)
    if (!filterUserId && config.cloudron.imap.enabled && !config.cloudron.email.enabled && result.length === 0) {
      const firstUser = await this.db.query<{ id: string }>(
        `SELECT id FROM users ORDER BY created_at ASC LIMIT 1`
      );
      if (firstUser.rows.length > 0) {
        result.push({
          id: 'cloudron-env',
          userId: firstUser.rows[0].id,
          host: config.cloudron.imap.host,
          port: config.cloudron.imap.port,
          secure: config.cloudron.imap.secure,
          user: config.cloudron.imap.user,
          pass: config.cloudron.imap.pass,
          lastUid: 0,
        });
      }
    }

    return result;
  }

  private async syncAccount(acc: ImapAccountConfig): Promise<number> {
    const client = new ImapFlow({
      host: acc.host,
      port: acc.port,
      secure: acc.secure,
      auth: {
        user: acc.user,
        pass: acc.pass,
      },
      tls: {
        rejectUnauthorized: !config.cloudron.isCloudron,
      },
      logger: false,
    });

    let ingested = 0;
    let maxUid = acc.lastUid;

    await client.connect();
    try {
      const lock = await client.getMailboxLock('INBOX');
      try {
        const range = acc.lastUid > 0 ? `${acc.lastUid + 1}:*` : '1:*';
        for await (const msg of client.fetch(range, { uid: true, source: true }, { uid: true })) {
          if (msg.uid <= acc.lastUid) continue;
          if (msg.source) {
            const res = await ingestRawMimeEmail(this.db, acc.userId, msg.source);
            if (res) ingested++;
          }
          if (msg.uid > maxUid) maxUid = msg.uid;
        }
      } finally {
        lock.release();
      }

      if (acc.id !== 'cloudron-env') {
        await this.db.query(
          `UPDATE mail_accounts SET last_uid = $1, last_synced_at = NOW(), last_error = NULL WHERE id = $2`,
          [maxUid, acc.id]
        );
      }
    } finally {
      await client.logout().catch(() => {});
    }

    return ingested;
  }
}
