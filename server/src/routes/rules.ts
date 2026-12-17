import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { DbClient } from '../db/client.js';
import { AuthedRequest } from '../services/auth.js';
import { SenderStatus } from '../services/ingestion.js';
import { DbAccountForSieve, createSieveFilter } from '../services/sieveClient.js';

export async function syncScreenerDecisionToSieve(
  db: DbClient,
  userId: string,
  rule: {
    matchType: 'sender' | 'domain' | 'subject';
    matchValue: string;
    decision: SenderStatus;
  }
): Promise<boolean> {
  if (rule.decision === 'pending' || rule.decision === 'imbox') {
    return false; // Imbox stays in INBOX by default
  }

  const accRes = await db.query<DbAccountForSieve>(
    `SELECT id, user_id, email_address, imap_host, imap_user, imap_pass,
            auth_mode, sieve_host, sieve_port, sieve_secure
     FROM mail_accounts
     WHERE user_id = $1 AND enabled = TRUE`,
    [userId]
  );
  if (accRes.rows.length === 0) return false;

  const field = rule.matchType === 'subject' ? 'subject' : 'from';
  const match = rule.matchType === 'sender' ? 'is' : 'contains';
  const value = rule.matchType === 'domain' ? `@${rule.matchValue.replace(/^@/, '')}` : rule.matchValue;

  const action =
    rule.decision === 'blocked'
      ? 'discard'
      : 'fileinto';
  const folder =
    rule.decision === 'feed'
      ? 'HOI/Lesestoff'
      : rule.decision === 'paper_trail'
      ? 'HOI/Belege'
      : undefined;

  let anySynced = false;
  for (const acc of accRes.rows) {
    if (!acc.sieve_host && !acc.imap_host) continue;
    try {
      await createSieveFilter(db, userId, acc, {
        name: `HOI Screener (${rule.matchType}: ${rule.matchValue})`,
        enabled: true,
        field,
        match,
        value,
        action,
        folder,
      });
      anySynced = true;
    } catch {
      // Sieve server may be offline or not configured for this account; non-fatal
    }
  }
  return anySynced;
}

export function createScreenerRulesRouter(db: DbClient): Router {
  const router = Router();

  router.get('/screener/rules', async (req: AuthedRequest, res, next) => {
    try {
      const rows = await db.query(
        `SELECT id, match_type, match_value, decision, sieve_synced, created_at
         FROM screener_rules
         WHERE user_id = $1
         ORDER BY created_at DESC`,
        [req.user!.id]
      );
      res.json({ rules: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/screener/rules', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const matchType = String(req.body?.matchType || '').trim() as 'sender' | 'domain' | 'subject';
      const matchValue = String(req.body?.matchValue || '').trim().toLowerCase();
      const decision = String(req.body?.decision || '').trim() as SenderStatus;

      if (!['sender', 'domain', 'subject'].includes(matchType)) {
        res.status(400).json({ error: 'matchType muss sender, domain oder subject sein' });
        return;
      }
      if (!matchValue) {
        res.status(400).json({ error: 'matchValue darf nicht leer sein' });
        return;
      }
      if (!['imbox', 'feed', 'paper_trail', 'blocked'].includes(decision)) {
        res.status(400).json({ error: 'Ungültige Entscheidung' });
        return;
      }

      const id = uuidv4();
      const sieveSynced = await syncScreenerDecisionToSieve(db, userId, {
        matchType,
        matchValue,
        decision,
      });

      const saved = await db.query(
        `INSERT INTO screener_rules (id, user_id, match_type, match_value, decision, sieve_synced)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (user_id, match_type, match_value)
         DO UPDATE SET decision = EXCLUDED.decision, sieve_synced = EXCLUDED.sieve_synced
         RETURNING *`,
        [id, userId, matchType, matchValue, decision, sieveSynced]
      );

      res.status(201).json({ rule: saved.rows[0], sieveSynced });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/screener/rules/:id', async (req: AuthedRequest, res, next) => {
    try {
      await db.query(`DELETE FROM screener_rules WHERE id = $1 AND user_id = $2`, [
        req.params.id,
        req.user!.id,
      ]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
