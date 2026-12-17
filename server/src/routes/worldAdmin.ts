import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { config } from '../config.js';
import { DbClient } from '../db/client.js';
import { AuthedRequest } from '../services/auth.js';
import { slugify } from '../services/ingestion.js';
import { formatComposedTextToHtml, sanitizeEmailHtml } from '../services/sanitizer.js';
import { sendOutboundEmail } from '../services/smtpSender.js';

export function createWorldAdminRouter(db: DbClient): Router {
  const router = Router();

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
      const published = req.body?.published !== false;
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
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW()) RETURNING *`,
        [id, user.id, slug, title, sanitized.html, rawBody, sanitized.textSnippet, published]
      );

      // Notify confirmed subscribers if published and SMTP is active
      if (published && config.cloudron.smtp.enabled) {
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

  router.patch('/world/posts/:id', async (req: AuthedRequest, res, next) => {
    try {
      const published = Boolean(req.body?.published);
      const updated = await db.query(
        `UPDATE world_posts SET published = $1, published_at = CASE WHEN $1 THEN NOW() ELSE published_at END
         WHERE id = $2 AND user_id = $3 RETURNING *`,
        [published, req.params.id, req.user!.id]
      );
      if (updated.rows.length === 0) {
        res.status(404).json({ error: 'Beitrag nicht gefunden' });
        return;
      }
      res.json({ post: updated.rows[0] });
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

  return router;
}
