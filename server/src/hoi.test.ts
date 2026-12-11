import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.HOI_PGLITE_MEMORY = '1';
process.env.HOI_DEMO_MODE = 'true';

import { getDb, resetDbForTests } from './db/client.js';
import { runMigrations } from './db/schema.js';
import { createPkcePair, getOrCreateDefaultUser } from './services/auth.js';
import { decryptSecret, encryptSecret } from './services/crypto.js';
import {
  clearBridgeTokenCache,
  exchangeOidcToken,
  saveUserOidcTokens,
  syncBridgeMailboxesForUser,
} from './services/cloudronBridge.js';
import {
  formatComposedTextToHtml,
  sanitizeEmailHtml,
  verifyProxySignature,
} from './services/sanitizer.js';
import { ingestEmail } from './services/ingestion.js';
import { BubbleUpWorker } from './services/bubbleUpWorker.js';
import { ImapSyncWorker } from './services/imapWorker.js';
import { createApp } from './app.js';

test('Spy-Pixel Blocker strips trackers, XSS scripts, and signs remote images', () => {
  const html = `
    <p>Hello world</p>
    <script>alert('xss')</script>
    <img src="https://track.hubspot.com/open/123.gif" width="1" height="1" />
    <img src="https://pixel.mailchimp.com/beacon.png" />
    <img src="https://cdn.example.org/photo.jpg" alt="Photo" width="600" />
  `;

  const result = sanitizeEmailHtml(html, '', { blockSpyPixels: true, proxyImages: true });

  assert.equal(result.spyPixelsBlocked.length, 2);
  assert.ok(!result.html.includes('<script>'), 'Script tag should be stripped');
  assert.ok(!result.html.includes('hubspot'), 'HubSpot pixel should be stripped');
  assert.ok(!result.html.includes('mailchimp'), 'Mailchimp pixel should be stripped');
  assert.equal(result.hasRemoteImages, true);

  const match = result.html.match(/\/api\/proxy\/image\?url=([^&"]+)&amp;sig=([a-f0-9]+)/);
  assert.ok(match, 'Legitimate image should be rewritten through signed proxy');
  const decodedUrl = decodeURIComponent(match[1]);
  assert.equal(decodedUrl, 'https://cdn.example.org/photo.jpg');
  assert.equal(verifyProxySignature(decodedUrl, match[2]), true);
});

test('End-to-end Screener, Threading, Merge, Bubble Up, and HOI World API flow', async () => {
  resetDbForTests();
  const db = await getDb();
  await runMigrations(db);
  const user = await getOrCreateDefaultUser(db);

  // 1. New sender enters The Screener as pending
  const first = await ingestEmail(db, {
    userId: user.id,
    from: { name: 'Ada Lovelace', address: 'ada@analytical.engine' },
    to: [{ name: user.display_name, address: user.email }],
    subject: 'Notes on the Engine',
    html: '<p>Let us build calm email.</p>',
  });

  const t1 = await db.query<{ box: string }>(`SELECT box FROM threads WHERE id = $1`, [
    first.threadId,
  ]);
  assert.equal(t1.rows[0].box, 'pending');

  // 2. Start Express app on ephemeral port to test REST routes
  const imapWorker = new ImapSyncWorker(db);
  const bubbleWorker = new BubbleUpWorker(db);
  const app = createApp(db, imapWorker, bubbleWorker);
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const base = `http://127.0.0.1:${addr.port}`;

    // Health check
    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { status: string };
    assert.equal(health.status, 'ok');

    // Screener list
    const screenerRes = await fetch(`${base}/api/screener`);
    const cookie = screenerRes.headers.get('set-cookie')?.split(';')[0] || '';
    const screenerData = (await screenerRes.json()) as { items: Array<{ id: string; email: string }> };
    assert.equal(screenerData.items.length, 1);
    assert.equal(screenerData.items[0].email, 'ada@analytical.engine');

    // Approve sender to Imbox
    const decideRes = await fetch(`${base}/api/screener/${screenerData.items[0].id}/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ decision: 'imbox' }),
    });
    assert.equal(decideRes.status, 200);

    // Verify thread moved to Imbox
    const imboxRes = await fetch(`${base}/api/threads?box=imbox`, {
      headers: { Cookie: cookie },
    });
    const imbox = (await imboxRes.json()) as { threads: Array<{ id: string; subject: string }> };
    assert.equal(imbox.threads.length, 1);
    assert.equal(imbox.threads[0].id, first.threadId);

    // Rename subject & schedule Bubble Up in the past to test resurfacing
    await fetch(`${base}/api/threads/${first.threadId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        subject: 'Analytical Engine Specs (Renamed)',
        bubble_up_at: new Date(Date.now() - 5000).toISOString(),
      }),
    });

    const resurfaced = await bubbleWorker.processDue();
    assert.equal(resurfaced, 1);

    const detailRes = await fetch(`${base}/api/threads/${first.threadId}`, {
      headers: { Cookie: cookie },
    });
    const detail = (await detailRes.json()) as {
      thread: { subject: string; is_seen: boolean; bubbled_up: boolean };
    };
    assert.equal(detail.thread.subject, 'Analytical Engine Specs (Renamed)');
    assert.equal(detail.thread.is_seen, false);
    assert.equal(detail.thread.bubbled_up, true);

    // Merge a second thread into the first
    const second = await ingestEmail(db, {
      userId: user.id,
      from: { name: 'Ada Lovelace', address: 'ada@analytical.engine' },
      to: [{ name: user.display_name, address: user.email }],
      subject: 'Follow-up Addendum',
      html: '<p>Here is another note.</p>',
    });

    const mergeRes = await fetch(`${base}/api/threads/${first.threadId}/merge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ sourceThreadId: second.threadId }),
    });
    assert.equal(mergeRes.status, 200);

    const afterMerge = (await (
      await fetch(`${base}/api/threads/${first.threadId}`, { headers: { Cookie: cookie } })
    ).json()) as { messages: unknown[] };
    assert.equal(afterMerge.messages.length, 2);

    // HOI World: sending to world@ auto-publishes & serves RSS
    const worldIngest = await ingestEmail(db, {
      userId: user.id,
      from: { name: user.display_name, address: user.email },
      to: [{ name: 'HOI World', address: 'world@hoi.local' }],
      subject: 'First Public Post via Email',
      html: '<p>Hello RSS readers!</p>',
      direction: 'outbound',
      forceBox: 'sent',
    });
    assert.ok(worldIngest.worldPostId);

    const rssRes = await fetch(`${base}/world/feed.xml`);
    assert.equal(rssRes.status, 200);
    const rssXml = await rssRes.text();
    assert.ok(rssXml.includes('First Public Post via Email'));
    assert.ok(rssXml.includes('<rss version="2.0"'));

    // Future Bubble Up hides thread from Imbox and surfaces in bubble_up box
    await fetch(`${base}/api/threads/${first.threadId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        bubble_up_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      }),
    });

    const imboxWhileSnoozed = (await (
      await fetch(`${base}/api/threads?box=imbox`, { headers: { Cookie: cookie } })
    ).json()) as { threads: Array<{ id: string }> };
    assert.equal(imboxWhileSnoozed.threads.some((t) => t.id === first.threadId), false);

    const bubbleBox = (await (
      await fetch(`${base}/api/threads?box=bubble_up`, { headers: { Cookie: cookie } })
    ).json()) as { threads: Array<{ id: string }> };
    assert.equal(bubbleBox.threads.some((t) => t.id === first.threadId), true);

    // Bulk triage endpoint updates threads cleanly
    const bulkRes = await fetch(`${base}/api/threads/bulk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        threadIds: [first.threadId],
        patch: { is_set_aside: true, bubble_up_at: null, is_golden: true },
      }),
    });
    assert.equal(bulkRes.status, 200);
    const bulkData = (await bulkRes.json()) as { ok: boolean; updated: number };
    assert.equal(bulkData.ok, true);
    assert.equal(bulkData.updated, 1);

    // Fizzy Steps CRUD inside thread
    const stepCreateRes = await fetch(`${base}/api/threads/${first.threadId}/steps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ title: 'Review Cloudron manifest' }),
    });
    assert.equal(stepCreateRes.status, 201);
    const stepCreated = (await stepCreateRes.json()) as {
      step: { id: string; title: string; completed: boolean };
    };
    assert.equal(stepCreated.step.completed, false);

    const stepToggleRes = await fetch(`${base}/api/steps/${stepCreated.step.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ completed: true }),
    });
    assert.equal(stepToggleRes.status, 200);
    const stepToggled = (await stepToggleRes.json()) as { step: { completed: boolean } };
    assert.equal(stepToggled.step.completed, true);

    // Verify steps counts and Golden Ticket appear in Imbox listing
    const imboxGolden = (await (
      await fetch(`${base}/api/threads?box=imbox`, { headers: { Cookie: cookie } })
    ).json()) as {
      threads: Array<{ id: string; is_golden: boolean; steps_total: number; steps_done: number }>;
    };
    const goldenRow = imboxGolden.threads.find((t) => t.id === first.threadId);
    assert.ok(goldenRow);
    assert.equal(goldenRow.is_golden, true);
    assert.equal(goldenRow.steps_total, 1);
    assert.equal(goldenRow.steps_done, 1);

    // Message Reactions toggle
    const detailForMsg = (await (
      await fetch(`${base}/api/threads/${first.threadId}`, { headers: { Cookie: cookie } })
    ).json()) as { messages: Array<{ id: string }>; steps: Array<{ id: string }> };
    assert.equal(detailForMsg.steps.length, 1);
    const msgId = detailForMsg.messages[0].id;

    const reactAdd = (await (
      await fetch(`${base}/api/messages/${msgId}/reactions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ emoji: '🔥' }),
      })
    ).json()) as { reactions: string[] };
    assert.deepEqual(reactAdd.reactions, ['🔥']);

    const reactRemove = (await (
      await fetch(`${base}/api/messages/${msgId}/reactions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ emoji: '🔥' }),
      })
    ).json()) as { reactions: string[] };
    assert.deepEqual(reactRemove.reactions, []);

    const stepDel = await fetch(`${base}/api/steps/${stepCreated.step.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    assert.equal(stepDel.status, 200);
  } finally {
    server.close();
    await db.close();
  }
});

test('formatComposedTextToHtml renders clean semantic email HTML with XSS safety', () => {
  const html = formatComposedTextToHtml(
    'Hallo **Pat**,\n\n> Zitat\n\n- Punkt `eins`\n- Punkt *zwei*\n\n--\nViele Grüße\nAda'
  );
  assert.ok(html.includes('<strong>Pat</strong>'));
  assert.ok(html.includes('<blockquote>Zitat</blockquote>'));
  assert.ok(html.includes('<ul><li>Punkt <code>eins</code></li><li>Punkt <em>zwei</em></li></ul>'));
  assert.ok(html.includes('<div class="hoi-signature">--<br />Viele Grüße<br />Ada</div>'));
});

test('HOI Calendar natural-language quick-add & ICS roundtrip', async () => {
  const { parseQuickEventInput, generateIcsFeed, parseIcsEvents } = await import(
    './services/calendarUtils.js'
  );

  const ref = new Date(2026, 4, 10, 9, 0, 0); // 10 May 2026
  const timed = parseQuickEventInput('Kaffee mit Mira morgen 14:00-15:30', ref);
  assert.equal(timed.title, 'Kaffee mit Mira');
  assert.equal(timed.all_day, false);
  assert.equal(timed.is_maybe, false);
  assert.equal(new Date(timed.start_at).getDate(), 11);
  assert.equal(new Date(timed.start_at).getHours(), 14);
  assert.equal(new Date(timed.end_at).getMinutes(), 30);

  const trip = parseQuickEventInput('Sommerferien Graubünden 15.07-22.07 ? !', ref);
  assert.equal(trip.title, 'Sommerferien Graubünden');
  assert.equal(trip.all_day, true);
  assert.equal(trip.is_maybe, true);
  assert.equal(trip.is_circled, true);
  assert.equal(new Date(trip.start_at).getMonth(), 6); // July
  assert.equal(new Date(trip.end_at).getDate(), 22);

  const ics = generateIcsFeed([
    {
      id: 'ev-1',
      title: 'HOI Release',
      location: 'Zürich',
      notes: 'Go live!',
      start_at: timed.start_at,
      end_at: timed.end_at,
      all_day: false,
    },
  ]);
  assert.ok(ics.includes('BEGIN:VCALENDAR'));
  const parsedBack = parseIcsEvents(ics);
  assert.equal(parsedBack.length, 1);
  assert.equal(parsedBack[0].title, 'HOI Release');
  assert.equal(parsedBack[0].location, 'Zürich');
});

test('HOI Calendar REST API: Quick-Add, Year View, Sometime This Week, Habits, Time Track & ICS', async () => {
  resetDbForTests();
  const db = await getDb();
  await runMigrations(db);
  await getOrCreateDefaultUser(db);

  const imapWorker = new ImapSyncWorker(db);
  const bubbleWorker = new BubbleUpWorker(db);
  const app = createApp(db, imapWorker, bubbleWorker);
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const base = `http://127.0.0.1:${addr.port}`;

    const initRes = await fetch(`${base}/api/calendar/overview?view=week&date=2026-06-10`);
    const cookie = initRes.headers.get('set-cookie')?.split(';')[0] || '';
    assert.equal(initRes.status, 200);
    const initData = (await initRes.json()) as { calendars: Array<{ id: string }> };
    assert.equal(initData.calendars.length, 3);

    // Create event via natural-language quickText
    const quickRes = await fetch(`${base}/api/calendar/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        quickText: 'Team Retreat 14.07-18.07 !',
        show_countdown: true,
      }),
    });
    assert.equal(quickRes.status, 201);

    // Linear Year View returns the multi-day event
    const yearRes = await fetch(`${base}/api/calendar/overview?view=year&date=2026-06-10`, {
      headers: { Cookie: cookie },
    });
    const yearData = (await yearRes.json()) as {
      events: Array<{ title: string; all_day: boolean; is_circled: boolean }>;
    };
    assert.equal(yearData.events.length, 1);
    assert.equal(yearData.events[0].title, 'Team Retreat');
    assert.equal(yearData.events[0].all_day, true);
    assert.equal(yearData.events[0].is_circled, true);

    // Day Label & Journal upsert
    const dayRes = await fetch(`${base}/api/calendar/days/2026-06-10`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ label: 'Fokus-Tag', journal: 'Klarer Kopf.' }),
    });
    assert.equal(dayRes.status, 200);

    // Sometime This Week -> Schedule onto day
    const todoRes = await fetch(`${base}/api/calendar/weekly-todos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ title: 'Steuerbelege sortieren', week_start: '2026-06-08' }),
    });
    const { todo } = (await todoRes.json()) as { todo: { id: string } };
    const schedRes = await fetch(`${base}/api/calendar/weekly-todos/${todo.id}/schedule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ day_date: '2026-06-10', hour: 11 }),
    });
    assert.equal(schedRes.status, 201);

    // Habit creation & toggle
    const habitRes = await fetch(`${base}/api/calendar/habits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name: 'Lesen', emoji: '📖' }),
    });
    const { habit } = (await habitRes.json()) as { habit: { id: string } };
    const toggleRes = await fetch(`${base}/api/calendar/habits/${habit.id}/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ day_date: '2026-06-10' }),
    });
    const toggled = (await toggleRes.json()) as { completed: boolean };
    assert.equal(toggled.completed, true);

    // One-Tap Time Tracker start & stop
    const timeStartRes = await fetch(`${base}/api/calendar/time/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ title: 'Design Review', category: 'Fokus' }),
    });
    const { entry } = (await timeStartRes.json()) as { entry: { id: string } };
    const timeStopRes = await fetch(`${base}/api/calendar/time/${entry.id}/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({}),
    });
    assert.equal(timeStopRes.status, 200);

    // ICS Feed Export
    const icsRes = await fetch(`${base}/api/calendar/feed.ics`, { headers: { Cookie: cookie } });
    assert.equal(icsRes.status, 200);
    const icsBody = await icsRes.text();
    assert.ok(icsBody.includes('SUMMARY:Team Retreat'));
    assert.ok(icsBody.includes('SUMMARY:Steuerbelege sortieren'));
  } finally {
    server.close();
    await db.close();
  }
});

test('Cloudron OIDC PKCE S256 & AES-256-GCM mailbox credential encryption', () => {
  const pkce = createPkcePair();
  assert.ok(pkce.verifier.length >= 40);
  assert.ok(pkce.challenge.length >= 40);
  assert.notEqual(pkce.verifier, pkce.challenge);

  const secret = 'cloudron-app-token-super-secret-2026!';
  const encrypted = encryptSecret(secret);
  assert.ok(encrypted.startsWith('enc:v1:'));
  assert.notEqual(encrypted, secret);
  assert.equal(decryptSecret(encrypted), secret);

  // Legacy plaintext passthrough
  assert.equal(decryptSecret('legacy-plain'), 'legacy-plain');
});

test('Cloudron multi-mailbox discovery, connect, encrypted storage & primary switch', async () => {
  resetDbForTests();
  const db = await getDb();
  await runMigrations(db);
  await getOrCreateDefaultUser(db);

  const imapWorker = new ImapSyncWorker(db);
  const bubbleWorker = new BubbleUpWorker(db);
  const app = createApp(db, imapWorker, bubbleWorker);
  const server = app.listen(0);

  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const base = `http://127.0.0.1:${addr.port}`;

    const meRes = await fetch(`${base}/api/auth/me`);
    assert.equal(meRes.status, 200);
    const cookie = meRes.headers.get('set-cookie')?.split(';')[0] || '';
    const meBody = (await meRes.json()) as {
      user: { email: string };
      accounts: unknown[];
      cloudron: { emailAddon: { enabled: boolean } };
    };
    assert.ok(Array.isArray(meBody.accounts));
    assert.equal(typeof meBody.cloudron.emailAddon.enabled, 'boolean');

    // Discover assigned Cloudron mailboxes (OIDC profile fallback in local mode)
    const mbRes = await fetch(`${base}/api/cloudron/mailboxes`, { headers: { Cookie: cookie } });
    assert.equal(mbRes.status, 200);
    const mbBody = (await mbRes.json()) as {
      mailboxes: Array<{ email: string; connected: boolean }>;
    };
    assert.ok(mbBody.mailboxes.some((m) => m.email === meBody.user.email));

    // Connect two assigned Cloudron mailboxes (primary + group mailbox)
    const connectRes = await fetch(`${base}/api/cloudron/mailboxes/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        mailboxes: ['pat@example.ch', 'team@example.ch'],
        password: 'cloudron-email-app-password',
        skipVerify: true,
      }),
    });
    assert.equal(connectRes.status, 201);
    const connectBody = (await connectRes.json()) as {
      ok: boolean;
      connected: Array<{ id: string; email_address: string }>;
    };
    assert.equal(connectBody.ok, true);
    assert.equal(connectBody.connected.length, 2);

    // Verify password is encrypted at rest in DB
    const rawRow = await db.query<{ imap_pass: string; smtp_pass: string; is_primary: boolean }>(
      `SELECT imap_pass, smtp_pass, is_primary FROM mail_accounts WHERE email_address = 'pat@example.ch'`
    );
    assert.equal(rawRow.rows.length, 1);
    assert.ok(rawRow.rows[0].imap_pass.startsWith('enc:v1:'));
    assert.equal(decryptSecret(rawRow.rows[0].imap_pass), 'cloudron-email-app-password');
    assert.equal(rawRow.rows[0].is_primary, true);

    // Switch primary sending mailbox to team@example.ch
    const teamAcc = connectBody.connected.find((c) => c.email_address === 'team@example.ch');
    assert.ok(teamAcc);
    const primRes = await fetch(`${base}/api/settings/accounts/${teamAcc.id}/primary`, {
      method: 'PATCH',
      headers: { Cookie: cookie },
    });
    assert.equal(primRes.status, 200);

    const afterMe = (await (
      await fetch(`${base}/api/auth/me`, { headers: { Cookie: cookie } })
    ).json()) as { accounts: Array<{ id: string; email_address: string; is_primary: boolean }> };
    assert.equal(afterMe.accounts[0].email_address, 'team@example.ch');
    assert.equal(afterMe.accounts[0].is_primary, true);
  } finally {
    server.close();
    await db.close();
  }
});

test('Cloudron App Bridge /user/mailboxes & RFC 8693 OIDC token exchange (urn:cloudron:mail)', async () => {
  resetDbForTests();
  clearBridgeTokenCache();
  const db = await getDb();
  await runMigrations(db);
  const user = await getOrCreateDefaultUser(db);

  let bridgeMailboxes = [
    {
      name: 'pat',
      domain: 'example.ch',
      aliases: [{ name: 'hallo', domain: 'example.ch' }],
    },
    {
      name: 'support',
      domain: 'team.ch',
      aliases: [],
    },
  ];

  const exchangedAudiences: string[] = [];

  // Mock Cloudron OIDC + App Bridge server
  const mockServer = http.createServer(async (req, res) => {
    const url = req.url || '';
    if (url === '/openid/.well-known/openid-configuration') {
      const addr = mockServer.address();
      const origin = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          issuer: `${origin}/openid`,
          token_endpoint: `${origin}/openid/token`,
        })
      );
      return;
    }

    if (url === '/openid/token' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.from(c));
      const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
      const grantType = params.get('grant_type');
      const resource = params.get('resource') || '';
      assert.equal(grantType, 'urn:ietf:params:oauth:grant-type:token-exchange');
      exchangedAudiences.push(resource);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          access_token: resource === 'urn:cloudron:mail' ? 'mail-jwt-token-xyz' : 'bridge-jwt-token-abc',
          expires_in: 600,
        })
      );
      return;
    }

    if (url === '/user/mailboxes' && req.method === 'GET') {
      assert.equal(req.headers.authorization, 'Bearer bridge-jwt-token-abc');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ mailboxes: bridgeMailboxes }));
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const addr = mockServer.address();
  assert.ok(addr && typeof addr === 'object');
  const origin = `http://127.0.0.1:${addr.port}`;

  const prevEnv = {
    CLOUDRON_OIDC_ISSUER: process.env.CLOUDRON_OIDC_ISSUER,
    CLOUDRON_OIDC_DISCOVERY_URL: process.env.CLOUDRON_OIDC_DISCOVERY_URL,
    CLOUDRON_OIDC_CLIENT_ID: process.env.CLOUDRON_OIDC_CLIENT_ID,
    CLOUDRON_OIDC_CLIENT_SECRET: process.env.CLOUDRON_OIDC_CLIENT_SECRET,
    CLOUDRON_APP_BRIDGE_ORIGIN: process.env.CLOUDRON_APP_BRIDGE_ORIGIN,
  };

  process.env.CLOUDRON_OIDC_ISSUER = `${origin}/openid`;
  process.env.CLOUDRON_OIDC_DISCOVERY_URL = `${origin}/openid/.well-known/openid-configuration`;
  process.env.CLOUDRON_OIDC_CLIENT_ID = 'hoi-test-client';
  process.env.CLOUDRON_OIDC_CLIENT_SECRET = 'hoi-test-secret';
  process.env.CLOUDRON_APP_BRIDGE_ORIGIN = origin;

  try {
    await saveUserOidcTokens(db, user.id, {
      accessToken: 'user-oidc-access-token',
      refreshToken: 'user-oidc-refresh-token',
      expiresIn: 3600,
    });

    // 1. Exchange mail token (urn:cloudron:mail)
    const mailToken = await exchangeOidcToken(db, user.id, 'mail');
    assert.equal(mailToken, 'mail-jwt-token-xyz');

    // 2. Auto-discover & sync assigned Cloudron mailboxes from App Bridge
    const sync1 = await syncBridgeMailboxesForUser(db, user);
    assert.equal(sync1.ok, true);
    assert.equal(sync1.added, 2);
    assert.equal(sync1.mailboxes.length, 2);
    assert.ok(exchangedAudiences.includes('urn:cloudron:mail'));
    assert.ok(exchangedAudiences.includes(origin));

    const accounts1 = await db.query<{
      email_address: string;
      auth_mode: string;
      aliases_json: string[];
    }>(`SELECT email_address, auth_mode, aliases_json FROM mail_accounts WHERE user_id = $1 ORDER BY email_address`, [
      user.id,
    ]);
    assert.equal(accounts1.rows.length, 2);
    assert.equal(accounts1.rows[0].email_address, 'pat@example.ch');
    assert.equal(accounts1.rows[0].auth_mode, 'cloudron_oidc');
    assert.deepEqual(accounts1.rows[0].aliases_json, ['hallo@example.ch']);
    assert.equal(accounts1.rows[1].email_address, 'support@team.ch');

    // 3. Remove support@team.ch from Cloudron -> stale cloudron_oidc row is cleaned up
    bridgeMailboxes = [bridgeMailboxes[0]];
    const sync2 = await syncBridgeMailboxesForUser(db, user);
    assert.equal(sync2.ok, true);
    const accounts2 = await db.query<{ email_address: string }>(
      `SELECT email_address FROM mail_accounts WHERE user_id = $1`,
      [user.id]
    );
    assert.deepEqual(
      accounts2.rows.map((r) => r.email_address),
      ['pat@example.ch']
    );
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    clearBridgeTokenCache();
    mockServer.close();
    await db.close();
  }
});



