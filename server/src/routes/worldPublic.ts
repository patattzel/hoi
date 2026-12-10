import { Router } from 'express';
import { DbClient } from '../db/client.js';
import { config } from '../config.js';
import { escapeHtml } from '../services/sanitizer.js';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function renderWorldPage(opts: {
  title: string;
  blogTitle: string;
  bio: string;
  bodyHtml: string;
}): string {
  return `<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(opts.title)} — ${escapeHtml(opts.blogTitle)}</title>
  <link rel="alternate" type="application/rss+xml" title="${escapeHtml(opts.blogTitle)} RSS" href="/world/feed.xml" />
  <style>
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: 'Newsreader', Georgia, 'Times New Roman', serif;
      background: #FAF8F5;
      color: #1C1917;
      line-height: 1.72;
      -webkit-font-smoothing: antialiased;
    }
    .wrap { max-width: 680px; margin: 0 auto; padding: 56px 24px 96px; }
    header { margin-bottom: 48px; padding-bottom: 24px; border-bottom: 1px solid #E7E2D8; }
    .brand { font-family: system-ui, -apple-system, sans-serif; font-size: 13px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #2557D6; text-decoration: none; }
    h1.site-title { margin: 8px 0 6px; font-size: 2.2rem; line-height: 1.15; letter-spacing: -0.02em; }
    .bio { margin: 0; color: #57534E; font-size: 1.05rem; }
    .meta-links { margin-top: 14px; font-family: system-ui, -apple-system, sans-serif; font-size: 13px; display: flex; gap: 16px; }
    .meta-links a { color: #2557D6; text-decoration: none; font-weight: 500; }
    .meta-links a:hover { text-decoration: underline; }
    article { margin-bottom: 44px; padding-bottom: 36px; border-bottom: 1px solid #EFECE5; }
    article:last-child { border-bottom: none; }
    article h2 { margin: 0 0 8px; font-size: 1.65rem; line-height: 1.25; letter-spacing: -0.015em; }
    article h2 a { color: inherit; text-decoration: none; }
    article h2 a:hover { color: #2557D6; }
    .date { font-family: system-ui, -apple-system, sans-serif; font-size: 13px; color: #78716C; margin-bottom: 16px; }
    .content { font-size: 1.12rem; }
    .content code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; background: #EFECE5; padding: 2px 6px; border-radius: 4px; }
    .subscribe-box { margin-top: 48px; padding: 24px; background: #FFFFFF; border: 1px solid #E7E2D8; border-radius: 14px; font-family: system-ui, -apple-system, sans-serif; }
    .subscribe-box h3 { margin: 0 0 6px; font-size: 1rem; }
    .subscribe-box p { margin: 0 0 14px; font-size: 0.9rem; color: #57534E; }
    .subscribe-form { display: flex; gap: 8px; flex-wrap: wrap; }
    .subscribe-form input { flex: 1; min-width: 200px; padding: 10px 14px; border: 1px solid #D6D0C4; border-radius: 8px; font-size: 0.95rem; }
    .subscribe-form button { padding: 10px 18px; border: none; border-radius: 8px; background: #2557D6; color: #fff; font-weight: 600; cursor: pointer; }
    footer { margin-top: 56px; font-family: system-ui, -apple-system, sans-serif; font-size: 12px; color: #78716C; }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <a class="brand" href="/world">HOI WORLD</a>
      <h1 class="site-title">${escapeHtml(opts.blogTitle)}</h1>
      <p class="bio">${escapeHtml(opts.bio)}</p>
      <div class="meta-links">
        <a href="/world">Alle Beiträge</a>
        <a href="/world/feed.xml">RSS-Feed</a>
        <a href="/">Zurück zu HOI</a>
      </div>
    </header>
    <main>${opts.bodyHtml}</main>
    <section class="subscribe-box">
      <h3>Per E-Mail abonnieren</h3>
      <p>Neue Beiträge direkt ins Postfach – komplett werbe- und trackerfrei.</p>
      <form class="subscribe-form" method="post" action="/api/world/subscribe">
        <input type="email" name="email" placeholder="deine@email.de" required />
        <button type="submit">Abonnieren</button>
      </form>
    </section>
    <footer>Veröffentlicht mit HOI — Self-hosted calm email.</footer>
  </div>
</body>
</html>`;
}

export function createWorldPublicRouter(db: DbClient): Router {
  const router = Router();

  router.get('/world/feed.xml', async (_req, res, next) => {
    try {
      const ownerRes = await db.query<{ world_title: string; world_bio: string }>(
        `SELECT world_title, world_bio FROM users ORDER BY created_at ASC LIMIT 1`
      );
      const owner = ownerRes.rows[0] || {
        world_title: 'HOI World',
        world_bio: 'Veröffentlicht per E-Mail mit HOI.',
      };

      const postsRes = await db.query<{
        slug: string;
        title: string;
        content_html: string;
        excerpt: string;
        published_at: string;
      }>(
        `SELECT slug, title, content_html, excerpt, published_at
         FROM world_posts WHERE published = TRUE
         ORDER BY published_at DESC LIMIT 30`
      );

      const itemsXml = postsRes.rows
        .map((p) => {
          const link = `${config.appOrigin}/world/${encodeURIComponent(p.slug)}`;
          const pubDate = new Date(p.published_at).toUTCString();
          return `    <item>
      <title>${escapeXml(p.title)}</title>
      <link>${escapeXml(link)}</link>
      <guid isPermaLink="true">${escapeXml(link)}</guid>
      <pubDate>${pubDate}</pubDate>
      <description><![CDATA[${p.content_html}]]></description>
    </item>`;
        })
        .join('\n');

      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(owner.world_title)}</title>
    <link>${escapeXml(`${config.appOrigin}/world`)}</link>
    <description>${escapeXml(owner.world_bio)}</description>
    <atom:link href="${escapeXml(`${config.appOrigin}/world/feed.xml`)}" rel="self" type="application/rss+xml" />
${itemsXml}
  </channel>
</rss>`;

      res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
      res.send(xml);
    } catch (err) {
      next(err);
    }
  });

  router.get('/world', async (_req, res, next) => {
    try {
      const ownerRes = await db.query<{ world_title: string; world_bio: string }>(
        `SELECT world_title, world_bio FROM users ORDER BY created_at ASC LIMIT 1`
      );
      const owner = ownerRes.rows[0] || {
        world_title: 'HOI World',
        world_bio: 'Gedanken & Updates – per E-Mail veröffentlicht.',
      };

      const postsRes = await db.query<{
        slug: string;
        title: string;
        content_html: string;
        published_at: string;
      }>(
        `SELECT slug, title, content_html, published_at
         FROM world_posts WHERE published = TRUE
         ORDER BY published_at DESC LIMIT 25`
      );

      const bodyHtml =
        postsRes.rows.length === 0
          ? `<p>Noch keine Beiträge veröffentlicht.</p>`
          : postsRes.rows
              .map((p) => {
                const dateStr = new Date(p.published_at).toLocaleDateString('de-DE', {
                  year: 'numeric',
                  month: 'long',
                  day: 'numeric',
                });
                return `<article>
  <h2><a href="/world/${encodeURIComponent(p.slug)}">${escapeHtml(p.title)}</a></h2>
  <div class="date">${escapeHtml(dateStr)}</div>
  <div class="content">${p.content_html}</div>
</article>`;
              })
              .join('\n');

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(
        renderWorldPage({
          title: 'Alle Beiträge',
          blogTitle: owner.world_title,
          bio: owner.world_bio,
          bodyHtml,
        })
      );
    } catch (err) {
      next(err);
    }
  });

  router.get('/world/:slug', async (req, res, next) => {
    try {
      const ownerRes = await db.query<{ world_title: string; world_bio: string }>(
        `SELECT world_title, world_bio FROM users ORDER BY created_at ASC LIMIT 1`
      );
      const owner = ownerRes.rows[0] || {
        world_title: 'HOI World',
        world_bio: 'Gedanken & Updates – per E-Mail veröffentlicht.',
      };

      const postRes = await db.query<{
        title: string;
        content_html: string;
        published_at: string;
      }>(
        `SELECT title, content_html, published_at
         FROM world_posts WHERE slug = $1 AND published = TRUE LIMIT 1`,
        [req.params.slug]
      );

      if (postRes.rows.length === 0) {
        res.status(404).send('Beitrag nicht gefunden.');
        return;
      }

      const p = postRes.rows[0];
      const dateStr = new Date(p.published_at).toLocaleDateString('de-DE', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      });

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(
        renderWorldPage({
          title: p.title,
          blogTitle: owner.world_title,
          bio: owner.world_bio,
          bodyHtml: `<article>
  <h2>${escapeHtml(p.title)}</h2>
  <div class="date">${escapeHtml(dateStr)}</div>
  <div class="content">${p.content_html}</div>
</article>`,
        })
      );
    } catch (err) {
      next(err);
    }
  });

  return router;
}
