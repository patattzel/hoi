import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { DbClient } from '../db/client.js';
import { AuthedRequest } from '../services/auth.js';
import { encryptSecret } from '../services/crypto.js';
import { discoverJmapSession, syncJmapAccount } from '../services/jmapClient.js';

export function createJmapRouter(db: DbClient): Router {
  const router = Router();

  router.post('/jmap/test', async (req: AuthedRequest, res, next) => {
    try {
      const sessionUrl = String(req.body?.sessionUrl || '').trim();
      const token = String(req.body?.token || '').trim();
      if (!sessionUrl || !token) {
        res.status(400).json({ error: 'JMAP Session-URL und Bearer-Token erforderlich' });
        return;
      }
      const session = await discoverJmapSession(sessionUrl, token);
      res.json({ ok: true, session });
    } catch (err) {
      next(err);
    }
  });

  router.post('/jmap/connect', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const sessionUrl = String(req.body?.sessionUrl || '').trim();
      const token = String(req.body?.token || '').trim();
      const label = String(req.body?.label || 'JMAP Postfach').trim();
      if (!sessionUrl || !token) {
        res.status(400).json({ error: 'JMAP Session-URL und Bearer-Token erforderlich' });
        return;
      }

      const session = await discoverJmapSession(sessionUrl, token);
      const emailAddress = String(req.body?.emailAddress || session.username || '').trim().toLowerCase();
      if (!emailAddress.includes('@')) {
        res.status(400).json({ error: 'Gültige E-Mail-Adresse erforderlich' });
        return;
      }

      const id = uuidv4();
      const created = await db.query(
        `INSERT INTO mail_accounts (
           id, user_id, label, email_address, protocol, jmap_session_url, jmap_token_enc, enabled
         ) VALUES ($1, $2, $3, $4, 'jmap', $5, $6, TRUE)
         RETURNING id, label, email_address, protocol, jmap_session_url, enabled, created_at`,
        [id, userId, label, emailAddress, sessionUrl, encryptSecret(token)]
      );

      let sync = null;
      if (req.body?.syncNow !== false) {
        sync = await syncJmapAccount(db, userId, id).catch((e) => ({
          error: e instanceof Error ? e.message : String(e),
        }));
      }

      res.status(201).json({ ok: true, account: created.rows[0], session, sync });
    } catch (err) {
      next(err);
    }
  });

  router.post('/jmap/:accountId/sync', async (req: AuthedRequest, res, next) => {
    try {
      const result = await syncJmapAccount(db, req.user!.id, String(req.params.accountId));
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
