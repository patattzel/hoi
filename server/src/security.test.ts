import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.HOI_PGLITE_MEMORY = '1';
process.env.HOI_DEMO_MODE = 'true';

import { config } from './config.js';
import { getDb, resetDbForTests } from './db/client.js';
import { runMigrations } from './db/schema.js';
import { getOrCreateDefaultUser, resetLoginRateLimit } from './services/auth.js';
import { isPrivateIp } from './services/imageProxy.js';
import { ingestEmail } from './services/ingestion.js';
import { sanitizeEmailHtml } from './services/sanitizer.js';
import { BubbleUpWorker } from './services/bubbleUpWorker.js';
import { ImapSyncWorker } from './services/imapWorker.js';
import { createApp } from './app.js';

test('Security: CORS rejects foreign origins and global security headers are set', async () => {
  resetDbForTests();
  const db = await getDb();
  await runMigrations(db);
  const app = createApp(db, new ImapSyncWorker(db), new BubbleUpWorker(db));
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const base = `http://127.0.0.1:${addr.port}`;

    const res = await fetch(`${base}/api/health`, {
      headers: { Origin: 'https://evil-subdomain.tzel.ch' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    const csp = res.headers.get('content-security-policy') || '';
    assert.ok(csp.includes("default-src 'self'"), 'CSP default-src self missing');
    assert.ok(csp.includes("frame-ancestors 'none'"), 'CSP frame-ancestors none missing');
  } finally {
    server.close();
  }
});

test('Security: Sanitizer strips class attribute, preserves safe newsletter styles, blocks CSS trackers', () => {
  const html = `
    <div class="btn btn-primary modal-backdrop" style="color: #222; padding: 12px; background-image: url(https://evil.com/track.gif); width: expression(alert(1))">
      <p style="font-size: 16px; line-height: 1.5">Newsletter paragraph</p>
    </div>
  `;
  const result = sanitizeEmailHtml(html);
  assert.ok(!result.html.includes('btn-primary'), 'class attribute must be stripped');
  assert.ok(result.html.includes('color: #222'), 'safe inline style should be preserved');
  assert.ok(result.html.includes('padding: 12px'), 'safe padding style should be preserved');
  assert.ok(!result.html.includes('evil.com'), 'CSS url() tracker must be stripped');
  assert.ok(!result.html.includes('expression'), 'CSS expression() must be stripped');
});

test('Security: Image proxy isPrivateIp blocks CGNAT, metadata, and IPv4-mapped IPv6 ranges', () => {
  const blocked = [
    '10.0.0.1',
    '127.0.0.1',
    '0.0.0.0',
    '100.64.0.1',
    '100.127.255.254',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.254',
    '192.168.1.1',
    '224.0.0.1',
    '::1',
    '::',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '::ffff:172.16.0.1',
    '::ffff:100.64.0.1',
    '::ffff:169.254.169.254',
    '::ffff:ac10:0001', // 172.16.0.1 in hex
  ];
  for (const ip of blocked) {
    assert.equal(isPrivateIp(ip), true, `Expected ${ip} to be blocked as private`);
  }

  const allowed = ['93.184.216.34', '1.1.1.1', '8.8.8.8', '2606:2800:220:1:248:1893:25c8:1946'];
  for (const ip of allowed) {
    assert.equal(isPrivateIp(ip), false, `Expected ${ip} to be allowed as public`);
  }
});

test('Security: Attachment download enforces inline allowlist, CSP sandbox, and RFC 6266 UTF-8 filenames', async () => {
  resetDbForTests();
  const db = await getDb();
  await runMigrations(db);
  const user = await getOrCreateDefaultUser(db);

  const ingested = await ingestEmail(db, {
    userId: user.id,
    from: { name: 'Sender', address: 'sender@example.com' },
    to: [{ name: user.display_name, address: user.email }],
    subject: 'Attachments Test',
    text: 'Files attached',
    attachments: [
      {
        filename: 'exploit.html',
        contentType: 'text/html',
        content: Buffer.from('<script>alert(1)</script>'),
      },
      {
        filename: 'vector.svg',
        contentType: 'image/svg+xml',
        content: Buffer.from('<svg onload="alert(1)"/>'),
      },
      {
        filename: 'Offerte – 2026.pdf',
        contentType: 'application/pdf',
        content: Buffer.from('%PDF-1.4 test'),
      },
    ],
  });

  const atts = await db.query<{ id: string; filename: string }>(
    `SELECT id, filename FROM attachments WHERE message_id = $1`,
    [ingested.messageId]
  );
  const byName = new Map(atts.rows.map((a) => [a.filename, a.id]));

  const app = createApp(db, new ImapSyncWorker(db), new BubbleUpWorker(db));
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const base = `http://127.0.0.1:${addr.port}`;

    // HTML attachment with ?inline=1 must be forced to octet-stream + attachment + CSP sandbox
    const htmlRes = await fetch(`${base}/api/files/${byName.get('exploit.html')}/download?inline=1`);
    assert.equal(htmlRes.status, 200);
    assert.equal(htmlRes.headers.get('content-type'), 'application/octet-stream');
    assert.ok((htmlRes.headers.get('content-disposition') || '').startsWith('attachment;'));
    assert.ok((htmlRes.headers.get('content-security-policy') || '').includes('sandbox'));

    // SVG attachment with ?inline=1 must also be forced to octet-stream + attachment
    const svgRes = await fetch(`${base}/api/files/${byName.get('vector.svg')}/download?inline=1`);
    assert.equal(svgRes.status, 200);
    assert.equal(svgRes.headers.get('content-type'), 'application/octet-stream');
    assert.ok((svgRes.headers.get('content-disposition') || '').startsWith('attachment;'));

    // PDF with Unicode en-dash (U+2013) must succeed with 200 and RFC 6266 filename*
    const pdfRes = await fetch(
      `${base}/api/files/${byName.get('Offerte – 2026.pdf')}/download?inline=1`
    );
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');
    const disp = pdfRes.headers.get('content-disposition') || '';
    assert.ok(disp.startsWith('inline;'));
    assert.ok(disp.includes("filename*=UTF-8''Offerte%20%E2%80%93%202026.pdf"));
  } finally {
    server.close();
    // Clean up test attachment files
    await fs.rm(path.join(config.attachmentsDir), { recursive: true, force: true }).catch(() => {});
  }
});

test('Security: World blocks external senders, drafts inbound own emails, and login has no default password + rate limit', async () => {
  resetDbForTests();
  resetLoginRateLimit();
  const db = await getDb();
  await runMigrations(db);
  const user = await getOrCreateDefaultUser(db);

  // Verify no hardcoded default password exists
  const pwdRow = await db.query<{ password_hash: string | null }>(
    `SELECT password_hash FROM users WHERE id = $1`,
    [user.id]
  );
  assert.equal(pwdRow.rows[0].password_hash, null, 'Default user must not have hardcoded password');

  // External sender emailing world@ must NOT create a world post
  const externalWorld = await ingestEmail(db, {
    userId: user.id,
    from: { name: 'Attacker', address: 'attacker@evil.example' },
    to: [{ name: 'World', address: 'world@hoi.local' }],
    subject: 'Injected Blog Post',
    html: '<p>Unauthorized post</p>',
    direction: 'inbound',
  });
  assert.equal(externalWorld.worldPostId, undefined);

  // Inbound email from own verified sender (DKIM pass) creates a DRAFT (published = false)
  const ownInbound = await ingestEmail(db, {
    userId: user.id,
    from: { name: user.display_name, address: user.email },
    to: [{ name: 'World', address: 'world@hoi.local' }],
    subject: 'Inbound Draft Post',
    html: '<p>Draft content</p>',
    direction: 'inbound',
    dkimVerified: true,
  });
  assert.ok(ownInbound.worldPostId, 'Own verified inbound email should create a draft post');
  const postRow = await db.query<{ published: boolean }>(
    `SELECT published FROM world_posts WHERE id = $1`,
    [ownInbound.worldPostId]
  );
  assert.equal(postRow.rows[0].published, false, 'Inbound World post must start as draft');

  // Login rate limit: 11th attempt returns 429
  const app = createApp(db, new ImapSyncWorker(db), new BubbleUpWorker(db));
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const base = `http://127.0.0.1:${addr.port}`;

    for (let i = 0; i < 10; i++) {
      const res = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: user.email, password: 'hoi-local-admin' }),
      });
      assert.equal(res.status, 401);
    }
    const blockedRes = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: user.email, password: 'hoi-local-admin' }),
    });
    assert.equal(blockedRes.status, 429);
    assert.ok(blockedRes.headers.get('retry-after'));
  } finally {
    server.close();
    resetLoginRateLimit();
  }
});
