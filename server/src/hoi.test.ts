import test from 'node:test';
import assert from 'node:assert/strict';

process.env.HOI_PGLITE_MEMORY = '1';
process.env.HOI_DEMO_MODE = 'true';

import { getDb, resetDbForTests } from './db/client.js';
import { runMigrations } from './db/schema.js';
import { getOrCreateDefaultUser } from './services/auth.js';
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

