import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { DbClient } from '../db/client.js';
import { AuthedRequest } from '../services/auth.js';
import { ImapSyncWorker } from '../services/imapWorker.js';

export function createDraftsRouter(db: DbClient, imapWorker: ImapSyncWorker): Router {
  const router = Router();

  router.get('/drafts', async (req: AuthedRequest, res, next) => {
    try {
      const rows = await db.query(
        `SELECT * FROM drafts WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 100`,
        [req.user!.id]
      );
      res.json({ drafts: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/drafts', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const existingId = req.body?.id ? String(req.body.id) : null;
      const accountId = req.body?.accountId ? String(req.body.accountId) : null;
      const threadId = req.body?.threadId ? String(req.body.threadId) : null;
      const fromAddress = String(req.body?.fromAddress || req.user!.email || '').trim();
      const toAddresses = Array.isArray(req.body?.to)
        ? req.body.to.map(String)
        : typeof req.body?.to === 'string'
        ? req.body.to.split(/[,;]+/).map((s: string) => s.trim()).filter(Boolean)
        : [];
      const ccAddresses = Array.isArray(req.body?.cc)
        ? req.body.cc.map(String)
        : typeof req.body?.cc === 'string'
        ? req.body.cc.split(/[,;]+/).map((s: string) => s.trim()).filter(Boolean)
        : [];
      const subject = String(req.body?.subject || '');
      const bodyText = String(req.body?.bodyText || '');

      let draftRow: Record<string, unknown>;
      let prevUid: number | null = null;
      let prevFolder: string | null = null;

      if (existingId) {
        const prev = await db.query<{ imap_uid: number | null; imap_folder: string }>(
          `SELECT imap_uid, imap_folder FROM drafts WHERE id = $1 AND user_id = $2 LIMIT 1`,
          [existingId, userId]
        );
        if (prev.rows.length > 0) {
          prevUid = prev.rows[0].imap_uid;
          prevFolder = prev.rows[0].imap_folder;
          const upd = await db.query(
            `UPDATE drafts
             SET account_id = $1, thread_id = $2, from_address = $3,
                 to_addresses = $4::jsonb, cc_addresses = $5::jsonb,
                 subject = $6, body_text = $7, updated_at = NOW()
             WHERE id = $8 AND user_id = $9
             RETURNING *`,
            [
              accountId,
              threadId,
              fromAddress,
              JSON.stringify(toAddresses),
              JSON.stringify(ccAddresses),
              subject,
              bodyText,
              existingId,
              userId,
            ]
          );
          draftRow = upd.rows[0];
        } else {
          const ins = await db.query(
            `INSERT INTO drafts (id, user_id, account_id, thread_id, from_address, to_addresses, cc_addresses, subject, body_text)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9)
             RETURNING *`,
            [
              existingId,
              userId,
              accountId,
              threadId,
              fromAddress,
              JSON.stringify(toAddresses),
              JSON.stringify(ccAddresses),
              subject,
              bodyText,
            ]
          );
          draftRow = ins.rows[0];
        }
      } else {
        const id = uuidv4();
        const ins = await db.query(
          `INSERT INTO drafts (id, user_id, account_id, thread_id, from_address, to_addresses, cc_addresses, subject, body_text)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9)
           RETURNING *`,
          [
            id,
            userId,
            accountId,
            threadId,
            fromAddress,
            JSON.stringify(toAddresses),
            JSON.stringify(ccAddresses),
            subject,
            bodyText,
          ]
        );
        draftRow = ins.rows[0];
      }

      // Best-effort background sync to IMAP Drafts folder
      if (accountId) {
        const draftId = String(draftRow.id);
        void imapWorker
          .saveDraftToImap(userId, accountId, {
            from: fromAddress,
            to: toAddresses,
            cc: ccAddresses,
            subject,
            bodyText,
            previousImapUid: prevUid,
            previousImapFolder: prevFolder,
          })
          .then(async (imapRes) => {
            if (imapRes && imapRes.imapUid) {
              await db.query(
                `UPDATE drafts SET imap_uid = $1, imap_folder = $2 WHERE id = $3`,
                [imapRes.imapUid, imapRes.imapFolder, draftId]
              );
            }
          })
          .catch(() => {});
      }

      res.status(existingId ? 200 : 201).json({ draft: draftRow });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/drafts/:id', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const existing = await db.query<{
        account_id: string | null;
        imap_uid: number | null;
        imap_folder: string;
      }>(
        `SELECT account_id, imap_uid, imap_folder FROM drafts WHERE id = $1 AND user_id = $2 LIMIT 1`,
        [req.params.id, userId]
      );
      await db.query(`DELETE FROM drafts WHERE id = $1 AND user_id = $2`, [req.params.id, userId]);
      const row = existing.rows[0];
      if (row?.account_id && row?.imap_uid) {
        void imapWorker
          .deleteDraftFromImap(userId, row.account_id, row.imap_uid, row.imap_folder || 'Drafts')
          .catch(() => {});
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
