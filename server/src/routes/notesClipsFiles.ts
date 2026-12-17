import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { config } from '../config.js';
import { DbClient } from '../db/client.js';
import { AuthedRequest } from '../services/auth.js';

const SAFE_INLINE_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
  'image/avif',
  'text/plain',
]);

export function createNotesClipsFilesRouter(db: DbClient): Router {
  const router = Router();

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
        conds.push(
          `(a.content_type ILIKE 'text/%' OR a.content_type ILIKE '%word%' OR a.content_type ILIKE '%sheet%' OR a.content_type ILIKE '%document%')`
        );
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

      const normalizedMime = String(att.content_type || 'application/octet-stream')
        .split(';')[0]
        .trim()
        .toLowerCase();
      const wantsInline = req.query.inline === '1';
      const allowInline = wantsInline && SAFE_INLINE_TYPES.has(normalizedMime);
      const effectiveContentType = allowInline ? normalizedMime : 'application/octet-stream';
      const disposition = allowInline ? 'inline' : 'attachment';

      // RFC 6266: ASCII fallback filename + UTF-8 percent-encoded filename*
      const rawName = String(att.filename || 'attachment.bin').replace(/[\r\n]/g, ' ').trim();
      const asciiFallback =
        rawName
          .replace(/[^\x20-\x7E]/g, '_')
          .replace(/["\\]/g, '_')
          .trim() || 'attachment.bin';
      const rfc5987 = encodeURIComponent(rawName).replace(
        /[!'()*]/g,
        (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
      );

      res.setHeader('Content-Type', effectiveContentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
      res.setHeader(
        'Content-Disposition',
        `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${rfc5987}`
      );
      res.send(data);
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // COMPOSER SNIPPETS
  // =========================================================================
  router.get('/snippets', async (req: AuthedRequest, res, next) => {
    try {
      const rows = await db.query(
        `SELECT id, shortcut, title, body, created_at FROM snippets WHERE user_id = $1 ORDER BY shortcut ASC`,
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
      const shortcut = String(req.body?.shortcut || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '');
      const title = String(req.body?.title || '').trim();
      const body = String(req.body?.body || '').trim();
      if (!shortcut || !body) {
        res.status(400).json({ error: 'Kürzel und Text erforderlich' });
        return;
      }
      const id = uuidv4();
      const created = await db.query(
        `INSERT INTO snippets (id, user_id, shortcut, title, body)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id, shortcut) DO UPDATE SET title = EXCLUDED.title, body = EXCLUDED.body
         RETURNING *`,
        [id, userId, shortcut, title || shortcut, body]
      );
      res.status(201).json({ snippet: created.rows[0] });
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

  return router;
}
