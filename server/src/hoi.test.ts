import http from 'node:http';
import net from 'node:net';
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.HOI_PGLITE_MEMORY = '1';
process.env.HOI_DEMO_MODE = 'true';

import { config, parseMailboxClient } from './config.js';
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
import { isAddressAllowedForAccount } from './services/smtpSender.js';
import { closeAllRealtimeConnections } from './services/realtimeHub.js';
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

    const headers = { 'Content-Type': 'application/json', Cookie: cookie };
    const note = await fetch(`${base}/api/notes`, {
      method: 'POST', headers,
      body: JSON.stringify({ threadId: first.threadId, content: 'Reisekosten prüfen' }),
    });
    assert.equal(note.status, 201);
    const found = await fetch(`${base}/api/threads?box=everything&q=Reisekosten`, { headers });
    const hits = (await found.json()).threads;
    assert.deepEqual(hits.map((h: { id: string }) => h.id), [first.threadId]);
    assert.equal(hits[0].note_preview, 'Reisekosten prüfen');
    assert.equal(hits[0].is_seen, false);
    const board = async () => (await (await fetch(`${base}/api/threads?box=board`, { headers })).json()).threads;
    assert.equal((await board()).length, 0);
    for (const marked of [true, false]) {
      await fetch(`${base}/api/threads/${first.threadId}`, {
        method: 'PATCH', headers, body: JSON.stringify({ is_set_aside: marked }),
      });
      assert.equal((await board()).length, Number(marked));
    }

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

  let denyExchange = false;
  let deniedRequests = 0;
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
      if (denyExchange) {
        deniedRequests++;
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'unauthorized_client', error_description: 'requested grant type is not allowed for this client' }));
        return;
      }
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

    denyExchange = true;
    clearBridgeTokenCache();
    const refused = await syncBridgeMailboxesForUser(db, user);
    assert.equal(refused.ok, false);
    assert.equal(refused.needsOidcReauth, false);
    assert.match(refused.error || '', /oidc-client.json/);
    assert.equal(deniedRequests, 1);
    assert.equal((await db.query('SELECT id FROM mail_accounts WHERE user_id = $1', [user.id])).rows.length, 2);
    denyExchange = false;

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

test('Unsubscribe shield extracts HTML links and RFC 2369 List-Unsubscribe headers', async () => {
  const html = `
    <p>Monatlicher Digest</p>
    <p><a href="https://news.example.org/unsubscribe?token=abc">Unsubscribe here</a></p>
    <p>Oder per Mail: <a href="mailto:leave@news.example.org">Abmelden</a></p>
  `;
  const clean = sanitizeEmailHtml(html, '', { blockSpyPixels: true, proxyImages: false });
  assert.equal(clean.unsubscribeUrl, 'https://news.example.org/unsubscribe?token=abc');
  assert.equal(clean.unsubscribeMailto, 'mailto:leave@news.example.org');

  await resetDbForTests();
  const db = await getDb();
  await runMigrations(db);
  try {
    const user = await getOrCreateDefaultUser(db);
    const { ingestRawMimeEmail } = await import('./services/ingestion.js');
    const rawMime = [
      'From: Studio Newsletter <digest@studio.example.ch>',
      `To: ${user.email}`,
      'Subject: Studio Ausgabe 42',
      'Message-ID: <mime-unsub-42@studio.example.ch>',
      'List-Unsubscribe: <https://studio.example.ch/unsub/42>, <mailto:unsub-42@studio.example.ch>',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<p>Kurze Notiz ohne eigenen Footer-Link.</p>',
    ].join('\r\n');

    const ingested = await ingestRawMimeEmail(db, user.id, rawMime);
    assert.ok(ingested);
    const msgRes = await db.query<{
      unsubscribe_url: string | null;
      unsubscribe_mailto: string | null;
    }>(`SELECT unsubscribe_url, unsubscribe_mailto FROM messages WHERE id = $1`, [
      ingested!.messageId,
    ]);
    assert.equal(msgRes.rows[0].unsubscribe_url, 'https://studio.example.ch/unsub/42');
    assert.equal(msgRes.rows[0].unsubscribe_mailto, 'mailto:unsub-42@studio.example.ch');
  } finally {
    await db.close();
  }
});

test('Waiting on Reply lifecycle, Bubble-Up scheduling, and inbound reply auto-clear', async () => {
  await resetDbForTests();
  const db = await getDb();
  await runMigrations(db);
  const user = await getOrCreateDefaultUser(db);
  const app = createApp(db, new ImapSyncWorker(db), new BubbleUpWorker(db));
  const server = app.listen(0);
  const port = (server.address() as import('node:net').AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  try {
    const meRes = await fetch(`${base}/api/auth/me`);
    const cookie = meRes.headers.get('set-cookie')?.split(';')[0] || '';

    const sendRes = await fetch(`${base}/api/messages/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        to: 'partner@atelier.ch',
        subject: 'Offerte Projekt Basel',
        body: 'Hallo, gib mir gern kurz Bescheid.',
        markWaitingOn: true,
        followUpDays: 3,
      }),
    });
    assert.equal(sendRes.status, 200);
    const sent = (await sendRes.json()) as { ok: boolean; threadId: string };
    assert.equal(sent.ok, true);

    const sumRes = (await (
      await fetch(`${base}/api/summary`, { headers: { Cookie: cookie } })
    ).json()) as { waitingOnCount: number };
    assert.equal(sumRes.waitingOnCount, 1);

    const waitingRes = (await (
      await fetch(`${base}/api/threads?box=waiting_on`, { headers: { Cookie: cookie } })
    ).json()) as {
      threads: Array<{
        id: string;
        is_waiting_on: boolean;
        waiting_since: string | null;
        bubble_up_at: string | null;
      }>;
    };
    assert.equal(waitingRes.threads.length, 1);
    assert.equal(waitingRes.threads[0].id, sent.threadId);
    assert.equal(waitingRes.threads[0].is_waiting_on, true);
    assert.ok(waitingRes.threads[0].waiting_since);
    assert.ok(waitingRes.threads[0].bubble_up_at);

    // Inbound reply on the same thread clears is_waiting_on automatically
    const msgRow = await db.query<{ rfc_message_id: string | null }>(
      `SELECT rfc_message_id FROM messages WHERE thread_id = $1 LIMIT 1`,
      [sent.threadId]
    );
    await ingestEmail(db, {
      userId: user.id,
      inReplyTo: msgRow.rows[0]?.rfc_message_id || undefined,
      from: { name: 'Partner', address: 'partner@atelier.ch' },
      to: [{ name: user.display_name, address: user.email }],
      subject: 'Re: Offerte Projekt Basel',
      text: 'Passt perfekt, legen wir los!',
      direction: 'inbound',
      forceBox: 'imbox',
    });

    const sumAfter = (await (
      await fetch(`${base}/api/summary`, { headers: { Cookie: cookie } })
    ).json()) as { waitingOnCount: number };
    assert.equal(sumAfter.waitingOnCount, 0);

    const waitingAfter = (await (
      await fetch(`${base}/api/threads?box=waiting_on`, { headers: { Cookie: cookie } })
    ).json()) as { threads: Array<{ id: string }> };
    assert.equal(waitingAfter.threads.length, 0);
  } finally {
    server.close();
    await db.close();
  }
});

test('Sender bundling, Dossier API, Snippets CRUD, and 5-theme settings work end-to-end', async () => {
  await resetDbForTests();
  const db = await getDb();
  await runMigrations(db);
  const user = await getOrCreateDefaultUser(db);
  const app = createApp(db, new ImapSyncWorker(db), new BubbleUpWorker(db));
  const server = app.listen(0);
  const port = (server.address() as import('node:net').AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  try {
    const meRes = await fetch(`${base}/api/auth/me`);
    const cookie = meRes.headers.get('set-cookie')?.split(';')[0] || '';

    await ingestEmail(db, {
      userId: user.id,
      from: { name: 'Cloud Billing', address: 'billing@cloud.example.ch' },
      to: [{ name: user.display_name, address: user.email }],
      subject: 'Rechnung November',
      text: 'Beleg #1',
      forceBox: 'paper_trail',
    });
    await ingestEmail(db, {
      userId: user.id,
      from: { name: 'Cloud Billing', address: 'billing@cloud.example.ch' },
      to: [{ name: user.display_name, address: user.email }],
      subject: 'Rechnung Dezember',
      text: 'Beleg #2',
      forceBox: 'paper_trail',
    });

    const sendersRes = (await (
      await fetch(`${base}/api/senders?status=paper_trail`, { headers: { Cookie: cookie } })
    ).json()) as { senders: Array<{ id: string; email: string }> };
    const sender = sendersRes.senders.find((s) => s.email === 'billing@cloud.example.ch');
    assert.ok(sender);

    const patchSender = await fetch(`${base}/api/senders/${sender!.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ is_bundled: true, notes: 'Monatliche Hosting-Rechnungen' }),
    });
    assert.equal(patchSender.status, 200);

    const dossier = (await (
      await fetch(`${base}/api/senders/${sender!.id}/dossier`, { headers: { Cookie: cookie } })
    ).json()) as {
      sender: { is_bundled: boolean; notes: string };
      threads: Array<{ id: string }>;
      stats: { thread_count: number; message_count: number };
    };
    assert.equal(dossier.sender.is_bundled, true);
    assert.equal(dossier.sender.notes, 'Monatliche Hosting-Rechnungen');
    assert.equal(dossier.threads.length, 2);
    assert.equal(dossier.stats.thread_count, 2);

    const listThreads = (await (
      await fetch(`${base}/api/threads?box=paper_trail`, { headers: { Cookie: cookie } })
    ).json()) as { threads: Array<{ sender_bundled?: boolean }> };
    assert.ok(listThreads.threads.some((th) => th.sender_bundled === true));

    // Snippets CRUD
    const initialSnippets = (await (
      await fetch(`${base}/api/snippets`, { headers: { Cookie: cookie } })
    ).json()) as { snippets: Array<{ id: string; shortcut: string }> };
    assert.ok(initialSnippets.snippets.length >= 3);

    const createdSnippetRes = await fetch(`${base}/api/snippets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ shortcut: '/danke', title: 'Kurz-Danke', body: 'Besten Dank!' }),
    });
    assert.ok(createdSnippetRes.ok);
    const createdSnippet = (await createdSnippetRes.json()) as { snippet: { id: string } };

    const delSnippet = await fetch(`${base}/api/snippets/${createdSnippet.snippet.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    assert.equal(delSnippet.status, 200);

    const afterSnippets = (await (
      await fetch(`${base}/api/snippets`, { headers: { Cookie: cookie } })
    ).json()) as { snippets: Array<{ id: string }> };
    assert.ok(!afterSnippets.snippets.some((s) => s.id === createdSnippet.snippet.id));

    // All 5 Omarchy themes persist cleanly
    for (const theme of ['light', 'nordic_sand', 'dark', 'tokyo_night', 'everforest'] as const) {
      const res = await fetch(`${base}/api/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ theme }),
      });
      assert.equal(res.status, 200);
      const data = (await res.json()) as { user: { theme: string } };
      assert.equal(data.user.theme, theme);
    }
  } finally {
    server.close();
    await db.close();
  }
});

test('Cloudron OIDC .well-known login, HTTP Basic callback, 3-mailbox/alias provisioning, and needsOidcReauth', async () => {
  await resetDbForTests();
  clearBridgeTokenCache();
  const db = await getDb();
  await runMigrations(db);

  const authHeadersSeen: string[] = [];
  const grantTypesSeen: string[] = [];
  const bridgeMailboxes = [
    {
      name: 'pat',
      domain: 'studio.ch',
      aliases: [
        { name: 'hello', domain: 'studio.ch' },
        { name: 'billing', domain: 'studio.ch' },
      ],
    },
    {
      name: 'team',
      domain: 'studio.ch',
      aliases: [],
    },
    {
      name: 'ops',
      domain: 'atelier.ch',
      aliases: [{ name: 'alerts', domain: 'atelier.ch' }],
    },
  ];

  const mockServer = http.createServer(async (req, res) => {
    const url = req.url || '';
    const addr = mockServer.address();
    const origin = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

    if (url === '/openid/.well-known/openid-configuration') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          issuer: `${origin}/openid`,
          authorization_endpoint: `${origin}/openid/auth`,
          token_endpoint: `${origin}/openid/token`,
          userinfo_endpoint: `${origin}/openid/userinfo`,
          end_session_endpoint: `${origin}/openid/logout`,
          revocation_endpoint: `${origin}/openid/revoke`,
          scopes_supported: ['openid', 'profile', 'email', 'offline_access', 'contacts'],
        })
      );
      return;
    }

    if (url === '/openid/token' && req.method === 'POST') {
      const authHeader = String(req.headers.authorization || '');
      authHeadersSeen.push(authHeader);
      assert.ok(authHeader.startsWith('Basic '), 'Expected HTTP Basic client auth at OIDC token endpoint');
      const expectedBasic = Buffer.from('hoi-oidc-id:hoi-oidc-secret').toString('base64');
      assert.equal(authHeader, `Basic ${expectedBasic}`);

      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.from(c));
      const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
      const grantType = params.get('grant_type') || '';
      grantTypesSeen.push(grantType);

      if (grantType === 'authorization_code') {
        assert.equal(params.get('code'), 'cloudron-auth-code');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            access_token: 'oidc-access-token-1',
            refresh_token: 'oidc-refresh-token-1',
            expires_in: 3600,
          })
        );
        return;
      }

      if (grantType === 'urn:ietf:params:oauth:grant-type:token-exchange') {
        const resource = params.get('resource') || '';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            access_token: resource === 'urn:cloudron:mail' ? 'mail-oidc-tok' : 'bridge-oidc-tok',
            expires_in: 600,
          })
        );
        return;
      }
    }

    if (url === '/openid/userinfo' && req.method === 'GET') {
      assert.equal(req.headers.authorization, 'Bearer oidc-access-token-1');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          sub: 'cloudron-sub-pat',
          username: 'pat',
          name: 'Patrik Studio',
          email: 'pat@studio.ch',
        })
      );
      return;
    }

    if (url === '/user/mailboxes' && req.method === 'GET') {
      assert.equal(req.headers.authorization, 'Bearer bridge-oidc-tok');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ mailboxes: bridgeMailboxes }));
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const mockAddr = mockServer.address();
  assert.ok(mockAddr && typeof mockAddr === 'object');
  const origin = `http://127.0.0.1:${mockAddr.port}`;

  const prevEnv = {
    CLOUDRON_OIDC_ISSUER: process.env.CLOUDRON_OIDC_ISSUER,
    CLOUDRON_OIDC_DISCOVERY_URL: process.env.CLOUDRON_OIDC_DISCOVERY_URL,
    CLOUDRON_OIDC_CLIENT_ID: process.env.CLOUDRON_OIDC_CLIENT_ID,
    CLOUDRON_OIDC_CLIENT_SECRET: process.env.CLOUDRON_OIDC_CLIENT_SECRET,
    CLOUDRON_APP_BRIDGE_ORIGIN: process.env.CLOUDRON_APP_BRIDGE_ORIGIN,
    CLOUDRON_EMAIL_IMAP_SERVER: process.env.CLOUDRON_EMAIL_IMAP_SERVER,
    CLOUDRON_EMAIL_IMAP_PORT: process.env.CLOUDRON_EMAIL_IMAP_PORT,
  };
  const prevOidcCfg = { ...config.cloudron.oidc };
  const prevBridgeCfg = { ...config.cloudron.appBridge };
  const prevEmailCfg = { ...config.cloudron.email };

  process.env.CLOUDRON_OIDC_ISSUER = `${origin}/openid`;
  process.env.CLOUDRON_OIDC_DISCOVERY_URL = `${origin}/openid/.well-known/openid-configuration`;
  const previousClient = config.mailboxClient;
  assert.throws(() => parseMailboxClient('{"clientId":"missing-secret"}'));
  config.mailboxClient = parseMailboxClient(JSON.stringify({
    clientId: 'hoi-oidc-id', clientSecret: 'hoi-oidc-secret', allowedUsers: ['cloudron-sub-pat'],
  }));
  process.env.CLOUDRON_OIDC_CLIENT_ID = 'addon-id';
  process.env.CLOUDRON_OIDC_CLIENT_SECRET = 'addon-secret';
  process.env.CLOUDRON_APP_BRIDGE_ORIGIN = origin;
  process.env.CLOUDRON_EMAIL_IMAP_SERVER = '127.0.0.1';
  process.env.CLOUDRON_EMAIL_IMAP_PORT = '1';

  config.cloudron.oidc.enabled = true;
  config.cloudron.oidc.issuer = `${origin}/openid`;
  config.cloudron.oidc.discoveryUrl = `${origin}/openid/.well-known/openid-configuration`;
  config.cloudron.oidc.clientId = 'hoi-oidc-id';
  config.cloudron.oidc.clientSecret = 'hoi-oidc-secret';
  config.cloudron.appBridge.enabled = true;
  config.cloudron.appBridge.origin = origin;
  config.cloudron.email.enabled = true;
  config.cloudron.email.imapHost = '127.0.0.1';
  config.cloudron.email.imapPort = 1;
  config.cloudron.email.imapSecure = false;

  const imapWorker = new ImapSyncWorker(db);
  const bubbleWorker = new BubbleUpWorker(db);
  const app = createApp(db, imapWorker, bubbleWorker);
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as import('node:net').AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Initiate OIDC login -> verify discovery scopes & state cookie
    const loginRes = await fetch(`${base}/api/auth/oidc/login`, { redirect: 'manual' });
    assert.equal(loginRes.status, 302);
    const location = loginRes.headers.get('location') || '';
    assert.ok(location.startsWith(`${origin}/openid/auth`));
    const authUrl = new URL(location);
    assert.ok(authUrl.searchParams.get('scope')?.includes('offline_access'));
    assert.equal(authUrl.searchParams.get('prompt'), 'consent');
    const state = authUrl.searchParams.get('state') || '';
    assert.ok(state.length > 10);
    const setCookies = loginRes.headers.getSetCookie?.() || [];
    const oidcStateCookie =
      setCookies.find((c) => c.startsWith('hoi_oidc_state='))?.split(';')[0] ||
      (loginRes.headers.get('set-cookie')?.split(';')[0] || '');
    assert.ok(oidcStateCookie.startsWith('hoi_oidc_state='));

    // 2. OIDC Callback -> HTTP Basic code exchange -> auto-provision all 3 mailboxes & aliases
    const cbRes = await fetch(
      `${base}/api/auth/oidc/callback?code=cloudron-auth-code&state=${encodeURIComponent(state)}`,
      {
        headers: { Cookie: oidcStateCookie },
        redirect: 'manual',
      }
    );
    assert.equal(cbRes.status, 302);
    assert.equal(cbRes.headers.get('location'), '/');
    const cbCookies = cbRes.headers.getSetCookie?.() || [];
    const sessionCookie =
      cbCookies.find((c) => c.startsWith('hoi_session='))?.split(';')[0] ||
      (cbRes.headers.get('set-cookie')?.split(';')[0] || '');
    assert.ok(sessionCookie.startsWith('hoi_session='));
    assert.ok(grantTypesSeen.includes('authorization_code'));
    assert.ok(grantTypesSeen.includes('urn:ietf:params:oauth:grant-type:token-exchange'));

    // 3. /api/auth/me exposes all 3 provisioned mailboxes, aliases & merged identities
    const meData = (await (
      await fetch(`${base}/api/auth/me`, { headers: { Cookie: sessionCookie } })
    ).json()) as {
      user: { id: string; email: string };
      accounts: Array<{
        id: string;
        email_address: string;
        aliases_json: string[];
        identities_json: Array<{ email: string; source: string; isPrimary: boolean }>;
      }>;
      cloudron: { bridgeActive: boolean; needsOidcReauth: boolean };
    };

    assert.equal(meData.user.email, 'pat@studio.ch');
    assert.equal(meData.accounts.length, 3);
    assert.equal(meData.cloudron.bridgeActive, true);
    assert.equal(meData.cloudron.needsOidcReauth, false);

    const patAcc = meData.accounts.find((a) => a.email_address === 'pat@studio.ch');
    assert.ok(patAcc);
    assert.deepEqual(patAcc!.aliases_json.sort(), ['billing@studio.ch', 'hello@studio.ch']);
    assert.equal(patAcc!.identities_json.length, 3);
    assert.ok(patAcc!.identities_json.some((i) => i.email === 'hello@studio.ch' && i.source === 'cloudron_alias'));

    // 4. /api/cloudron/mailboxes merges App Bridge aliases cleanly
    const mbList = (await (
      await fetch(`${base}/api/cloudron/mailboxes`, { headers: { Cookie: sessionCookie } })
    ).json()) as {
      bridgeActive: boolean;
      discoverySource: string;
      mailboxes: Array<{ email: string; aliases?: string[]; connected: boolean }>;
    };
    assert.equal(mbList.bridgeActive, true);
    assert.equal(mbList.discoverySource, 'cloudron-app-bridge');
    assert.equal(mbList.mailboxes.length, 3);
    const opsMb = mbList.mailboxes.find((m) => m.email === 'ops@atelier.ch');
    assert.ok(opsMb);
    assert.equal(opsMb!.connected, true);
    assert.deepEqual(opsMb!.aliases, ['alerts@atelier.ch']);

    // 5. Clearing stored OIDC tokens surfaces needsOidcReauth: true in /api/auth/me
    await db.query(
      `UPDATE users
       SET oidc_access_token = NULL, oidc_refresh_token = NULL, oidc_token_expires_at = NULL
       WHERE id = $1`,
      [meData.user.id]
    );
    clearBridgeTokenCache();
    const reauthMe = (await (
      await fetch(`${base}/api/auth/me`, { headers: { Cookie: sessionCookie } })
    ).json()) as { cloudron: { needsOidcReauth: boolean } };
    assert.equal(reauthMe.cloudron.needsOidcReauth, true);
    config.mailboxClient.allowedUsers = ['different-user'];
    assert.equal((await fetch(`${base}/api/auth/me`, { headers: { Cookie: sessionCookie } })).status, 401);
  } finally {
    config.mailboxClient = previousClient;
    Object.assign(config.cloudron.oidc, prevOidcCfg);
    Object.assign(config.cloudron.appBridge, prevBridgeCfg);
    Object.assign(config.cloudron.email, prevEmailCfg);
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    clearBridgeTokenCache();
    closeAllRealtimeConnections();
    await imapWorker.stop();
    server.closeAllConnections?.();
    server.close();
    mockServer.close();
    await db.close();
  }
});

test('Multi-mailbox account filtering, perAccount summary, alias/+tag validation, and contact autocomplete', async () => {
  await resetDbForTests();
  const db = await getDb();
  await runMigrations(db);
  const user = await getOrCreateDefaultUser(db);

  const accAId = 'acc-multi-a';
  const accBId = 'acc-multi-b';

  await db.query(
    `INSERT INTO mail_accounts (
       id, user_id, label, email_address, imap_host, imap_port, imap_secure, imap_user, imap_pass,
       smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass,
       is_primary, is_cloudron_default, auth_mode, aliases_json, identities_json, enabled
     ) VALUES
       ($1, $3, 'Studio Pat', 'pat@studio.ch', '', 993, FALSE, 'pat@studio.ch', '',
        '', 587, FALSE, 'pat@studio.ch', '', TRUE, FALSE, 'password',
        '["hello@studio.ch"]'::jsonb,
        '[{"id":"id-1","email":"pat@studio.ch","displayName":"Pat","signature":"","isPrimary":true,"isDefault":true,"source":"primary"},{"id":"id-2","email":"hello@studio.ch","displayName":"Studio Hello","signature":"","isPrimary":false,"isDefault":false,"source":"cloudron_alias"}]'::jsonb,
        TRUE),
       ($2, $3, 'Ops Atelier', 'ops@atelier.ch', '', 993, FALSE, 'ops@atelier.ch', '',
        '', 587, FALSE, 'ops@atelier.ch', '', FALSE, FALSE, 'password',
        '[]'::jsonb, '[]'::jsonb, TRUE)`,
    [accAId, accBId, user.id]
  );

  // Unit validation for primary, aliases, and +tag subaddressing
  assert.equal(
    isAddressAllowedForAccount('pat@studio.ch', 'pat@studio.ch', ['hello@studio.ch'], []),
    true
  );
  assert.equal(
    isAddressAllowedForAccount('hello@studio.ch', 'pat@studio.ch', ['hello@studio.ch'], []),
    true
  );
  assert.equal(
    isAddressAllowedForAccount('hello+projekt42@studio.ch', 'pat@studio.ch', ['hello@studio.ch'], []),
    true
  );
  assert.equal(
    isAddressAllowedForAccount('ops@atelier.ch', 'pat@studio.ch', ['hello@studio.ch'], []),
    false
  );
  assert.equal(
    isAddressAllowedForAccount('spoof@evil.org', 'pat@studio.ch', ['hello@studio.ch'], []),
    false
  );

  // Ingest 2 messages attributed to Account A and 1 attributed to Account B
  await ingestEmail(db, {
    userId: user.id,
    accountId: accAId,
    mailboxEmail: 'pat@studio.ch',
    deliveredTo: 'hello@studio.ch',
    from: { name: 'Lisa', address: 'lisa@client.ch' },
    to: [{ name: 'Hello', address: 'hello@studio.ch' }],
    subject: 'Projekt Alpha Brief',
    text: 'Bitte Feedback zu Alpha.',
    forceBox: 'imbox',
  });
  await ingestEmail(db, {
    userId: user.id,
    accountId: accAId,
    mailboxEmail: 'pat@studio.ch',
    deliveredTo: 'pat+shop@studio.ch',
    from: { name: 'Shop', address: 'bestellung@shop.ch' },
    to: [{ name: 'Pat', address: 'pat+shop@studio.ch' }],
    subject: 'Bestellung bestätigt',
    text: 'Paket ist unterwegs.',
    forceBox: 'imbox',
  });
  await ingestEmail(db, {
    userId: user.id,
    accountId: accBId,
    mailboxEmail: 'ops@atelier.ch',
    deliveredTo: 'ops@atelier.ch',
    from: { name: 'Monitor', address: 'ping@monitor.ch' },
    to: [{ name: 'Ops', address: 'ops@atelier.ch' }],
    subject: 'Node Status OK',
    text: 'Alle Dienste online.',
    forceBox: 'imbox',
  });

  const imapWorker = new ImapSyncWorker(db);
  const app = createApp(db, imapWorker, new BubbleUpWorker(db));
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as import('node:net').AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  try {
    const meRes = await fetch(`${base}/api/auth/me`);
    const cookie = meRes.headers.get('set-cookie')?.split(';')[0] || '';

    // 1. /api/summary perAccount totals + scoped ?accountId
    const sumAll = (await (
      await fetch(`${base}/api/summary`, { headers: { Cookie: cookie } })
    ).json()) as {
      imboxTotal: number;
      perAccount?: Array<{ accountId: string; mailboxEmail: string; imboxUnseen: number; totalCount: number }>;
    };
    assert.equal(sumAll.imboxTotal, 3);
    assert.equal(sumAll.perAccount?.length, 2);
    assert.equal(sumAll.perAccount?.find((p) => p.accountId === accAId)?.imboxUnseen, 2);
    assert.equal(sumAll.perAccount?.find((p) => p.accountId === accBId)?.imboxUnseen, 1);

    const sumB = (await (
      await fetch(`${base}/api/summary?accountId=${accBId}`, { headers: { Cookie: cookie } })
    ).json()) as { imboxTotal: number };
    assert.equal(sumB.imboxTotal, 1);

    // 2. /api/threads?accountId= filtering
    const threadsA = (await (
      await fetch(`${base}/api/threads?box=imbox&accountId=${accAId}`, {
        headers: { Cookie: cookie },
      })
    ).json()) as { threads: Array<{ account_id: string | null; mailbox_email?: string }> };
    assert.equal(threadsA.threads.length, 2);
    assert.ok(threadsA.threads.every((th) => th.account_id === accAId));

    const threadsB = (await (
      await fetch(`${base}/api/threads?box=imbox&accountId=${accBId}`, {
        headers: { Cookie: cookie },
      })
    ).json()) as { threads: Array<{ account_id: string | null; subject: string }> };
    assert.equal(threadsB.threads.length, 1);
    assert.equal(threadsB.threads[0].subject, 'Node Status OK');

    // 3. Send with +tag subaddress based on alias
    const sendPlusRes = await fetch(`${base}/api/messages/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        to: 'Klara <klara@kunde.ch>',
        subject: 'Subaddress Versand',
        body: 'Hallo Klara!',
        fromAccountId: accAId,
        fromAddress: 'hello+projekt42@studio.ch',
        fromName: 'Studio Projekt',
      }),
    });
    assert.equal(sendPlusRes.status, 200);
    const sendPlusData = (await sendPlusRes.json()) as {
      ok: boolean;
      fromAddress: string;
      threadId: string;
    };
    assert.equal(sendPlusData.fromAddress, 'hello+projekt42@studio.ch');

    const sentMsg = await db.query<{ from_email: string; account_id: string }>(
      `SELECT from_email, account_id FROM messages WHERE thread_id = $1 LIMIT 1`,
      [sendPlusData.threadId]
    );
    assert.equal(sentMsg.rows[0].from_email, 'hello+projekt42@studio.ch');
    assert.equal(sentMsg.rows[0].account_id, accAId);

    // 4. Reject unauthorized identity on /identities (400) & sanitize spoof attempt on /send
    const badIdRes = await fetch(`${base}/api/accounts/${accAId}/identities`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        identities: [{ email: 'attacker@evil.org', displayName: 'Spoof' }],
      }),
    });
    assert.equal(badIdRes.status, 400);

    const spoofSendRes = await fetch(`${base}/api/messages/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        to: 'klara@kunde.ch',
        subject: 'Spoof check',
        body: 'Test',
        fromAccountId: accAId,
        fromAddress: 'attacker@evil.org',
      }),
    });
    assert.equal(spoofSendRes.status, 200);
    const spoofSendData = (await spoofSendRes.json()) as { fromAddress: string };
    assert.equal(spoofSendData.fromAddress, 'pat@studio.ch');

    // 5. Recipient contact autocomplete suggests collected + screened contacts
    const suggestRes = (await (
      await fetch(`${base}/api/contacts/suggest?q=klara`, { headers: { Cookie: cookie } })
    ).json()) as { contacts: Array<{ email: string; name: string }> };
    assert.ok(suggestRes.contacts.some((c) => c.email === 'klara@kunde.ch'));
  } finally {
    await imapWorker.stop();
    server.closeAllConnections?.();
    server.close();
    await db.close();
  }
});

test('ManageSieve RFC 5804 end-to-end: Vacation, Forwarding, and Filter rules CRUD', async () => {
  await resetDbForTests();
  const db = await getDb();
  await runMigrations(db);
  const user = await getOrCreateDefaultUser(db);

  const scripts = new Map<string, { content: string; active: boolean }>();
  const sieveServer = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    let pendingLiteral: { cmdName: 'PUTSCRIPT' | 'CHECKSCRIPT'; scriptName: string; length: number } | null = null;

    sock.write(
      '"IMPLEMENTATION" "Dovecot Pigeonhole"\r\n' +
        '"SASL" "PLAIN"\r\n' +
        '"SIEVE" "fileinto vacation imap4flags body copy relational"\r\n' +
        'OK "Dovecot ready."\r\n'
    );

    const processBuf = () => {
      while (true) {
        if (pendingLiteral) {
          if (buf.length < pendingLiteral.length + 2) return;
          const bodyBuf = buf.subarray(0, pendingLiteral.length);
          buf = buf.subarray(pendingLiteral.length + 2);
          const { cmdName, scriptName } = pendingLiteral;
          pendingLiteral = null;
          if (cmdName === 'PUTSCRIPT') {
            const prev = scripts.get(scriptName);
            scripts.set(scriptName, {
              content: bodyBuf.toString('utf8'),
              active: prev?.active ?? false,
            });
            sock.write('OK "Putscript completed."\r\n');
          } else {
            sock.write('OK "Checkscript completed."\r\n');
          }
          continue;
        }

        const crlfIdx = buf.indexOf('\r\n');
        if (crlfIdx === -1) return;
        const line = buf.subarray(0, crlfIdx).toString('utf8');
        buf = buf.subarray(crlfIdx + 2);

        if (/^AUTHENTICATE\b/i.test(line)) {
          sock.write('OK "Logged in."\r\n');
        } else if (/^LISTSCRIPTS$/i.test(line)) {
          for (const [name, meta] of scripts.entries()) {
            sock.write(`"${name}"${meta.active ? ' ACTIVE' : ''}\r\n`);
          }
          sock.write('OK "Listscripts completed."\r\n');
        } else if (/^GETSCRIPT\s+"([^"]+)"$/i.test(line)) {
          const m = line.match(/^GETSCRIPT\s+"([^"]+)"$/i)!;
          const content = scripts.get(m[1])?.content || '';
          const bytes = Buffer.from(content, 'utf8');
          sock.write(`{${bytes.length}}\r\n`);
          sock.write(bytes);
          sock.write('\r\nOK "Getscript completed."\r\n');
        } else if (/^CHECKSCRIPT\s+\{(\d+)\+?\}$/i.test(line)) {
          const m = line.match(/^CHECKSCRIPT\s+\{(\d+)\+?\}$/i)!;
          pendingLiteral = {
            cmdName: 'CHECKSCRIPT',
            scriptName: '',
            length: parseInt(m[1], 10),
          };
        } else if (/^PUTSCRIPT\s+"([^"]+)"\s+\{(\d+)\+?\}$/i.test(line)) {
          const m = line.match(/^PUTSCRIPT\s+"([^"]+)"\s+\{(\d+)\+?\}$/i)!;
          pendingLiteral = {
            cmdName: 'PUTSCRIPT',
            scriptName: m[1],
            length: parseInt(m[2], 10),
          };
        } else if (/^SETACTIVE\s+"([^"]+)"$/i.test(line)) {
          const m = line.match(/^SETACTIVE\s+"([^"]+)"$/i)!;
          for (const [name, meta] of scripts.entries()) {
            meta.active = name === m[1];
          }
          sock.write('OK "Setactive completed."\r\n');
        } else if (/^LOGOUT$/i.test(line)) {
          sock.write('OK "Logout completed."\r\n');
          sock.end();
          return;
        } else {
          sock.write('NO "Unsupported command"\r\n');
        }
      }
    };

    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      processBuf();
    });
  });

  await new Promise<void>((resolve) => sieveServer.listen(0, '127.0.0.1', resolve));
  const sieveAddr = sieveServer.address();
  assert.ok(sieveAddr && typeof sieveAddr === 'object');

  const accId = 'acc-sieve-test';
  await db.query(
    `INSERT INTO mail_accounts (
       id, user_id, label, email_address,
       imap_host, imap_port, imap_secure, imap_user, imap_pass,
       sieve_host, sieve_port, sieve_secure, auth_mode, enabled
     ) VALUES (
       $1, $2, 'Sieve Box', 'pat@studio.ch',
       '127.0.0.1', 1, FALSE, 'pat@studio.ch', $3,
       '127.0.0.1', $4, FALSE, 'password', TRUE
     )`,
    [accId, user.id, encryptSecret('sieve-pass'), sieveAddr.port]
  );

  const imapWorker = new ImapSyncWorker(db);
  const app = createApp(db, imapWorker, new BubbleUpWorker(db));
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as import('node:net').AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  try {
    const meRes = await fetch(`${base}/api/auth/me`);
    const cookie = meRes.headers.get('set-cookie')?.split(';')[0] || '';

    // 1. Initial empty Sieve overview
    const initial = (await (
      await fetch(`${base}/api/accounts/${accId}/sieve`, { headers: { Cookie: cookie } })
    ).json()) as {
      available: boolean;
      vacation: { enabled: boolean };
      forwarding: { enabled: boolean };
      filters: unknown[];
    };
    assert.equal(initial.available, true);
    assert.equal(initial.vacation.enabled, false);
    assert.equal(initial.forwarding.enabled, false);
    assert.equal(initial.filters.length, 0);

    // 2. Save Vacation Responder
    const vacRes = await fetch(`${base}/api/accounts/${accId}/sieve/vacation`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        enabled: true,
        subject: 'Sommerferien',
        message: 'Bin in den Bergen bis Montag.',
        days: 5,
        startDate: '2026-07-01',
        endDate: '2026-07-15',
        addresses: ['pat@studio.ch'],
      }),
    });
    assert.equal(vacRes.status, 200);

    // 3. Save Forwarding
    const fwdRes = await fetch(`${base}/api/accounts/${accId}/sieve/forwarding`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ enabled: true, address: 'backup@studio.ch' }),
    });
    assert.equal(fwdRes.status, 200);

    // 4. Create Filter Rule
    const createFilterRes = await fetch(`${base}/api/accounts/${accId}/sieve/filters`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        name: 'Rechnungen sortieren',
        enabled: true,
        conditionJoin: 'allof',
        conditions: [{ field: 'subject', mode: 'contains', value: 'Rechnung' }],
        actions: [{ type: 'move', folder: 'Accounting' }],
        stop: true,
      }),
    });
    assert.equal(createFilterRes.status, 201);
    const createdFilter = (await createFilterRes.json()) as {
      filter: { id: string; name: string };
    };
    assert.ok(createdFilter.filter.id);

    // 5. Patch Filter Rule
    const patchFilterRes = await fetch(
      `${base}/api/accounts/${accId}/sieve/filters/${createdFilter.filter.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ name: 'Rechnungen Archiv', enabled: false }),
      }
    );
    assert.equal(patchFilterRes.status, 200);

    // 6. Verify round-trip readback and raw Cloudron Sieve block markers
    const updated = (await (
      await fetch(`${base}/api/accounts/${accId}/sieve`, { headers: { Cookie: cookie } })
    ).json()) as {
      available: boolean;
      vacation: { enabled: boolean; subject: string; startDate: string };
      forwarding: { enabled: boolean; address: string };
      filters: Array<{ id: string; name: string; enabled: boolean }>;
    };
    assert.equal(updated.vacation.enabled, true);
    assert.equal(updated.vacation.subject, 'Sommerferien');
    assert.equal(updated.forwarding.enabled, true);
    assert.equal(updated.forwarding.address, 'backup@studio.ch');
    assert.equal(updated.filters.length, 1);
    assert.equal(updated.filters[0].name, 'Rechnungen Archiv');
    assert.equal(updated.filters[0].enabled, false);

    const rawScript = scripts.get('cloudron-mail-filters')?.content || '';
    assert.ok(rawScript.includes('# BEGIN cloudron-mail-vacation'));
    assert.ok(rawScript.includes('# BEGIN cloudron-mail-forwarding'));
    assert.ok(rawScript.includes('# BEGIN cloudron-mail-filters'));

    // 7. Delete Filter Rule while preserving Vacation + Forwarding
    const delRes = await fetch(
      `${base}/api/accounts/${accId}/sieve/filters/${createdFilter.filter.id}`,
      { method: 'DELETE', headers: { Cookie: cookie } }
    );
    assert.equal(delRes.status, 200);

    const finalOverview = (await (
      await fetch(`${base}/api/accounts/${accId}/sieve`, { headers: { Cookie: cookie } })
    ).json()) as {
      vacation: { enabled: boolean };
      forwarding: { enabled: boolean };
      filters: unknown[];
    };
    assert.equal(finalOverview.filters.length, 0);
    assert.equal(finalOverview.vacation.enabled, true);
    assert.equal(finalOverview.forwarding.enabled, true);
  } finally {
    await imapWorker.stop();
    server.closeAllConnections?.();
    server.close();
    sieveServer.close();
    await db.close();
  }
});

test('Cloudron App Bridge Quota, AutoExpunge, and Spam Allowlist/Blocklist endpoints', async () => {
  await resetDbForTests();
  clearBridgeTokenCache();
  const db = await getDb();
  await runMigrations(db);
  const user = await getOrCreateDefaultUser(db);

  let allowlist = ['friend@atelier.ch'];
  let blocklist = ['promo@noise.org'];

  const mockBridge = http.createServer(async (req, res) => {
    const url = req.url || '';
    const addr = mockBridge.address();
    const origin = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

    if (url === '/openid/.well-known/openid-configuration') {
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
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ access_token: 'bridge-status-tok', expires_in: 600 }));
      return;
    }
    if (url === '/user/mailboxes/pat/studio.ch/usage' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ diskSize: 104857600, storageQuota: 536870912 }));
      return;
    }
    if (url === '/user/mailboxes/pat/studio.ch/spam_learn' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ learnedSpam: 19, learnedHam: 84 }));
      return;
    }
    if (url === '/user/mailboxes/pat/studio.ch/spam_allowlist') {
      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(Buffer.from(c));
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { allowlist: string[] };
        allowlist = body.allowlist || [];
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ allowlist }));
      return;
    }
    if (url === '/user/mailboxes/pat/studio.ch/spam_blocklist') {
      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(Buffer.from(c));
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { blocklist: string[] };
        blocklist = body.blocklist || [];
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ blocklist }));
      return;
    }
    if (url === '/mail/autoexpunge' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ spam: 30, trash: 14 }));
      return;
    }
    if (url === '/user/mailboxes' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ mailboxes: [{ name: 'pat', domain: 'studio.ch', aliases: [] }] }));
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise<void>((resolve) => mockBridge.listen(0, '127.0.0.1', resolve));
  const mockAddr = mockBridge.address();
  assert.ok(mockAddr && typeof mockAddr === 'object');
  const origin = `http://127.0.0.1:${mockAddr.port}`;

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

  await saveUserOidcTokens(db, user.id, {
    accessToken: 'user-oidc-token-for-status',
    refreshToken: 'user-oidc-refresh',
    expiresIn: 3600,
  });

  const accId = 'acc-cloudron-status';
  await db.query(
    `INSERT INTO mail_accounts (
       id, user_id, label, email_address, imap_host, imap_port, imap_user, imap_pass,
       is_cloudron_default, auth_mode, sync_spam_acl, enabled
     ) VALUES (
       $1, $2, 'Cloudron Pat', 'pat@studio.ch', '127.0.0.1', 1, 'pat@studio.ch', '',
       TRUE, 'cloudron_oidc', TRUE, TRUE
     )`,
    [accId, user.id]
  );

  const imapWorker = new ImapSyncWorker(db);
  const app = createApp(db, imapWorker, new BubbleUpWorker(db));
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as import('node:net').AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  try {
    const bcryptMod = await import('bcryptjs');
    const testPwdHash = await bcryptMod.default.hash('test-cloudron-pwd', 4);
    await db.query(`UPDATE users SET password_hash = $1 WHERE id = $2`, [testPwdHash, user.id]);
    const loginRes = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: user.email, password: 'test-cloudron-pwd' }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.headers.get('set-cookie')?.split(';')[0] || '';

    const statusBefore = (await (
      await fetch(`${base}/api/accounts/${accId}/cloudron-status`, {
        headers: { Cookie: cookie },
      })
    ).json()) as {
      supported: boolean;
      usage: { diskSize: number; storageQuota: number } | null;
      spamLearn: { learnedSpam?: number; learnedHam?: number } | null;
      allowlist: string[];
      blocklist: string[];
      autoexpunge: { spam: number; trash: number } | null;
    };
    assert.equal(statusBefore.supported, true);
    assert.equal(statusBefore.usage?.diskSize, 104857600);
    assert.equal(statusBefore.usage?.storageQuota, 536870912);
    assert.equal(statusBefore.spamLearn?.learnedSpam, 19);
    assert.equal(statusBefore.autoexpunge?.spam, 30);
    assert.deepEqual(statusBefore.allowlist, ['friend@atelier.ch']);
    assert.deepEqual(statusBefore.blocklist, ['promo@noise.org']);

    const aclUpdateRes = await fetch(`${base}/api/accounts/${accId}/spam-acl`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        allowlist: ['trusted@partner.ch'],
        blocklist: ['spammer@junk.biz'],
        syncSpamAcl: false,
      }),
    });
    assert.equal(aclUpdateRes.status, 200);

    const statusAfter = (await (
      await fetch(`${base}/api/accounts/${accId}/cloudron-status`, {
        headers: { Cookie: cookie },
      })
    ).json()) as {
      syncSpamAcl: boolean;
      allowlist: string[];
      blocklist: string[];
    };
    assert.equal(statusAfter.syncSpamAcl, false);
    assert.deepEqual(statusAfter.allowlist, ['trusted@partner.ch']);
    assert.deepEqual(statusAfter.blocklist, ['spammer@junk.biz']);
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    clearBridgeTokenCache();
    await imapWorker.stop();
    server.closeAllConnections?.();
    server.close();
    mockBridge.close();
    await db.close();
  }
});

test('CLOUDRON_OIDC_DISCOVERY_URL-only setup and id_token claims work completely passwordless without userinfo_endpoint', async () => {
  await resetDbForTests();
  clearBridgeTokenCache();
  const db = await getDb();
  await runMigrations(db);

  const jwtHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const jwtPayload = Buffer.from(
    JSON.stringify({
      sub: 'uid-elena-99',
      preferred_username: 'elena',
      name: 'Elena Zürich',
      email: 'elena@zurich.ch',
    })
  ).toString('base64url');
  const fakeIdToken = `${jwtHeader}.${jwtPayload}.sig`;

  const mockServer = http.createServer(async (req, res) => {
    const url = req.url || '';
    const addr = mockServer.address();
    const origin = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

    if (url === '/openid/.well-known/openid-configuration') {
      // Deliberately omit userinfo_endpoint to verify id_token claims path
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          issuer: `${origin}/openid`,
          authorization_endpoint: `${origin}/openid/auth`,
          token_endpoint: `${origin}/openid/token`,
          scopes_supported: ['openid', 'profile', 'email', 'offline_access'],
        })
      );
      return;
    }

    if (url === '/openid/token' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.from(c));
      const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
      const grantType = params.get('grant_type');
      if (grantType === 'authorization_code') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            access_token: 'elena-access-tok',
            refresh_token: 'elena-refresh-tok',
            expires_in: 3600,
            id_token: fakeIdToken,
          })
        );
        return;
      }
      if (grantType === 'urn:ietf:params:oauth:grant-type:token-exchange') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ access_token: 'elena-bridge-tok', expires_in: 600 }));
        return;
      }
    }

    if (url === '/user/mailboxes' && req.method === 'GET') {
      assert.equal(req.headers.authorization, 'Bearer elena-bridge-tok');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          mailboxes: [
            { name: 'elena', domain: 'zurich.ch', aliases: [] },
            { name: 'info', domain: 'zurich.ch', aliases: [{ name: 'kontakt', domain: 'zurich.ch' }] },
          ],
        })
      );
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const mockAddr = mockServer.address();
  assert.ok(mockAddr && typeof mockAddr === 'object');
  const origin = `http://127.0.0.1:${mockAddr.port}`;

  const prevEnv = {
    CLOUDRON_OIDC_ISSUER: process.env.CLOUDRON_OIDC_ISSUER,
    CLOUDRON_OIDC_DISCOVERY_URL: process.env.CLOUDRON_OIDC_DISCOVERY_URL,
    CLOUDRON_OIDC_CLIENT_ID: process.env.CLOUDRON_OIDC_CLIENT_ID,
    CLOUDRON_OIDC_CLIENT_SECRET: process.env.CLOUDRON_OIDC_CLIENT_SECRET,
    CLOUDRON_APP_BRIDGE_ORIGIN: process.env.CLOUDRON_APP_BRIDGE_ORIGIN,
    CLOUDRON_EMAIL_IMAP_SERVER: process.env.CLOUDRON_EMAIL_IMAP_SERVER,
    CLOUDRON_EMAIL_IMAP_PORT: process.env.CLOUDRON_EMAIL_IMAP_PORT,
  };
  const prevOidcCfg = { ...config.cloudron.oidc };
  const prevBridgeCfg = { ...config.cloudron.appBridge };
  const prevEmailCfg = { ...config.cloudron.email };

  delete process.env.CLOUDRON_OIDC_ISSUER;
  process.env.CLOUDRON_OIDC_DISCOVERY_URL = `${origin}/openid/.well-known/openid-configuration`;
  process.env.CLOUDRON_OIDC_CLIENT_ID = 'elena-client';
  process.env.CLOUDRON_OIDC_CLIENT_SECRET = 'elena-secret';
  process.env.CLOUDRON_APP_BRIDGE_ORIGIN = origin;
  process.env.CLOUDRON_EMAIL_IMAP_SERVER = '127.0.0.1';
  process.env.CLOUDRON_EMAIL_IMAP_PORT = '1';

  config.cloudron.oidc.enabled = true;
  config.cloudron.oidc.issuer = '';
  config.cloudron.oidc.discoveryUrl = `${origin}/openid/.well-known/openid-configuration`;
  config.cloudron.oidc.clientId = 'elena-client';
  config.cloudron.oidc.clientSecret = 'elena-secret';
  config.cloudron.appBridge.enabled = true;
  config.cloudron.appBridge.origin = origin;
  config.cloudron.email.enabled = true;
  config.cloudron.email.imapHost = '127.0.0.1';
  config.cloudron.email.imapPort = 1;
  config.cloudron.email.imapSecure = false;

  const imapWorker = new ImapSyncWorker(db);
  const app = createApp(db, imapWorker, new BubbleUpWorker(db));
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as import('node:net').AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  try {
    const loginRes = await fetch(`${base}/api/auth/oidc/login`, { redirect: 'manual' });
    assert.equal(loginRes.status, 302);
    const authUrl = new URL(loginRes.headers.get('location') || '');
    const state = authUrl.searchParams.get('state') || '';
    const oidcStateCookie =
      loginRes.headers.getSetCookie?.().find((c) => c.startsWith('hoi_oidc_state='))?.split(';')[0] ||
      '';

    const cbRes = await fetch(
      `${base}/api/auth/oidc/callback?code=c1&state=${encodeURIComponent(state)}`,
      { headers: { Cookie: oidcStateCookie }, redirect: 'manual' }
    );
    assert.equal(cbRes.status, 302);
    const sessionCookie =
      cbRes.headers.getSetCookie?.().find((c) => c.startsWith('hoi_session='))?.split(';')[0] || '';

    const me = (await (
      await fetch(`${base}/api/auth/me`, { headers: { Cookie: sessionCookie } })
    ).json()) as {
      user: { email: string; display_name: string };
      accounts: Array<{ email_address: string; auth_mode: string }>;
      cloudron: { bridgeActive: boolean; oidcEnabled: boolean };
    };
    assert.equal(me.user.email, 'elena@zurich.ch');
    assert.equal(me.user.display_name, 'Elena Zürich');
    assert.equal(me.cloudron.oidcEnabled, true);
    assert.equal(me.cloudron.bridgeActive, true);
    assert.equal(me.accounts.length, 2);
    assert.ok(me.accounts.every((a) => a.auth_mode === 'cloudron_oidc'));
  } finally {
    Object.assign(config.cloudron.oidc, prevOidcCfg);
    Object.assign(config.cloudron.appBridge, prevBridgeCfg);
    Object.assign(config.cloudron.email, prevEmailCfg);
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    clearBridgeTokenCache();
    closeAllRealtimeConnections();
    await imapWorker.stop();
    server.closeAllConnections?.();
    server.close();
    mockServer.closeAllConnections?.();
    mockServer.close();
    await db.close();
  }
});






test('Trash preserves notes, isolates accounts, rejects unknown IDs and keeps new replies visible', async () => {
  resetDbForTests();
  const db = await getDb();
  await runMigrations(db);
  const user = await getOrCreateDefaultUser(db);
  const worker = new ImapSyncWorker(db);
  const app = createApp(db, worker, new BubbleUpWorker(db));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const addr = server.address() as net.AddressInfo;
    const base = `http://127.0.0.1:${addr.port}/api`;
    const mail = {
      userId: user.id, from: { name: 'Test', address: 'a@example.test' },
      to: [{name: 'Test', address: user.email}], subject: 'A quiet morning',
      text: 'Test content', forceBox: 'imbox' as const,
    };
    const first = await ingestEmail(db, { ...mail, rfcMessageId: '<first@example.test>' });
    const second = await ingestEmail(db, { ...mail, subject: 'Another subject' });
    const cookie = (await fetch(base + '/auth/me')).headers.get('set-cookie')?.split(';')[0] || '';
    const headers = { 'Content-Type': 'application/json', Cookie: cookie };
    const post = (path: string, body: unknown) => fetch(base + path, {
      method: 'POST', headers, body: JSON.stringify(body),
    });
    const list = async (box: string) =>
      (await (await fetch(base + '/threads?box=' + box, {headers})).json()).threads.map((t: {id:string}) => t.id);
    const ids = [first.threadId, second.threadId];
    assert.equal((await post('/threads/trash', {ids})).status, 400);
    assert.deepEqual(await worker.moveTrash('someone-else', ids, false), {moved: [], failed: ids});
    await post('/notes', {threadId: first.threadId, content: 'Private'});
    const result = await (await post('/threads/trash', {ids: [...ids, first.threadId, 'missing'], restore:false})).json();
    assert.deepEqual(result, { moved: ids, failed: ['missing'] });
    assert.deepEqual(await list('imbox'), []);
    assert.deepEqual(await list('everything&q=Private'), []);
    assert.deepEqual((await list('trash')).sort(), [...ids].sort());
    const reply = await ingestEmail(db, { ...mail, inReplyTo:'<first@example.test>' });
    assert.notEqual(reply.threadId, first.threadId);
    assert.deepEqual(await list('imbox'), [reply.threadId]);
    assert.deepEqual((await (await post('/threads/trash', {ids, restore:true})).json()).moved, ids);
    assert.deepEqual(await list('trash'), []);
    assert.deepEqual(await list('everything&q=Private'), [first.threadId]);
    assert.equal((await fetch(base + '/threads/' + first.threadId, {headers,method:'DELETE'})).status, 200);
    assert.deepEqual(await list('trash'), [first.threadId]);
  } finally {
    server.close();
    await db.close();
  }
});

test('IMAP trash verifies identity, maps changed UIDs and refuses ambiguous or unsafe moves', async () => {
  const { moveMessage } = await import('./services/trash.js');
  const message = {
    id: 'local', account_id: 'account', imap_uid: 1, imap_folder: 'Archive',
    direction: 'inbound', rfc_message_id: '<original@example.test>', trash_origin: null,
  };
  let path = '';
  const moves: string[] = [];
  const capabilities = new Map([['MOVE', true]]);
  const client = {
    capabilities,
    async getMailboxLock(name: string) {
      assert.equal(path, '');
      path = name;
      return {release: () => { path = ''; }};
    },
    async fetchOne(uid: string) {
      return {envelope: {messageId: uid === '1' ? '<different@example.test>' : message.rfc_message_id}};
    },
    async search() { return [23]; },
    async messageMove(uid: string, target: string) {
      moves.push(`${path}:${uid}->${target}`);
      return {uidMap: new Map([[23,45], [45,78]])};
    },
  };
  const box = {client: client as unknown as import('imapflow').ImapFlow, trash:'Papierkorb', sent:'Sent'};
  const trashed = await moveMessage(box, message, false);
  assert.deepEqual(trashed, {imap_uid:45, imap_folder:'Papierkorb', trash_origin:'Archive'});
  const restored = await moveMessage(box, {...message, ...trashed}, true);
  assert.deepEqual(restored, {imap_uid:78, imap_folder:'Archive', trash_origin:null});
  client.search = async () => [23,24];
  await assert.rejects(moveMessage(box, message, false), /Ambiguous/);
  capabilities.clear();
  await assert.rejects(moveMessage(box, message, false), /MOVE unavailable/);
  assert.deepEqual(moves, ['Archive:23->Papierkorb', 'Papierkorb:45->Archive']);
  assert.equal(path, '');
});
