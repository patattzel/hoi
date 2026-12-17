import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.HOI_PGLITE_MEMORY = '1';
process.env.HOI_DEMO_MODE = 'true';

import { getDb, resetDbForTests } from './db/client.js';
import { MIGRATIONS, runMigrations } from './db/schema.js';
import { getOrCreateDefaultUser } from './services/auth.js';
import {
  expandRruleOccurrences,
  parseIcsEvents,
} from './services/calendarUtils.js';
import { ingestEmail } from './services/ingestion.js';
import { BubbleUpWorker } from './services/bubbleUpWorker.js';
import { ImapSyncWorker } from './services/imapWorker.js';
import { createApp } from './app.js';

test('Migrations: schema_migrations tracks all versions idempotently', async () => {
  resetDbForTests();
  const db = await getDb();
  await runMigrations(db);
  await runMigrations(db); // Idempotent second run

  const rows = await db.query<{ version: number; name: string }>(
    `SELECT version, name FROM schema_migrations ORDER BY version ASC`
  );
  assert.equal(rows.rows.length, MIGRATIONS.length);
  assert.equal(rows.rows[0].version, 1);
  assert.equal(rows.rows[rows.rows.length - 1].version, MIGRATIONS[MIGRATIONS.length - 1].version);
});

test('Calendar Standards: TZID Europe/Zurich, Outlook Windows TZID, X-HOI-* and RRULE expansion', () => {
  // Winter time in Zurich (CET = UTC+1): 10:00 Zurich = 09:00 UTC
  const zurichWinterIcs = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'METHOD:REQUEST',
    'BEGIN:VEVENT',
    'UID:zurich-winter-1@example.ch',
    'DTSTART;TZID=Europe/Zurich:20260115T100000',
    'DTEND;TZID=Europe/Zurich:20260115T110000',
    'SUMMARY:Zürich Winter Meeting',
    'X-HOI-CIRCLED:TRUE',
    'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4',
    'ORGANIZER;CN="Boss":mailto:boss@example.ch',
    'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:pat@hoi.local',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const winterEvents = parseIcsEvents(zurichWinterIcs);
  assert.equal(winterEvents.length, 1);
  assert.equal(winterEvents[0].start_at, '2026-01-15T09:00:00.000Z');
  assert.equal(winterEvents[0].end_at, '2026-01-15T10:00:00.000Z');
  assert.equal(winterEvents[0].timezone, 'Europe/Zurich');
  assert.equal(winterEvents[0].is_circled, true);
  assert.equal(winterEvents[0].method, 'REQUEST');
  assert.equal(winterEvents[0].organizer_email, 'boss@example.ch');
  assert.equal(winterEvents[0].attendees.length, 1);

  // Summer time in Zurich (CEST = UTC+2): 10:00 Zurich = 08:00 UTC
  // Outlook Windows timezone name: "W. Europe Standard Time"
  const outlookSummerIcs = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:outlook-summer-1@contoso.com',
    'DTSTART;TZID="W. Europe Standard Time":20260715T100000',
    'DTEND;TZID="W. Europe Standard Time":20260715T113000',
    'SUMMARY:Outlook Summer Invite',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const summerEvents = parseIcsEvents(outlookSummerIcs);
  assert.equal(summerEvents.length, 1);
  assert.equal(summerEvents[0].start_at, '2026-07-15T08:00:00.000Z');
  assert.equal(summerEvents[0].end_at, '2026-07-15T09:30:00.000Z');
  assert.equal(summerEvents[0].timezone, 'Europe/Zurich');

  // RRULE expansion
  const occurrences = expandRruleOccurrences(
    '2026-01-05T09:00:00.000Z',
    '2026-01-05T10:00:00.000Z',
    'FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4',
    new Date('2026-01-01T00:00:00.000Z'),
    new Date('2026-02-01T00:00:00.000Z')
  );
  assert.equal(occurrences.length, 4);
});

test('CalDAV discovery & sync, Token Feed, iMIP RSVP, Conflicts, and Postrunde Slot Finder', async () => {
  resetDbForTests();
  const db = await getDb();
  await runMigrations(db);
  await getOrCreateDefaultUser(db);

  // Mock RFC 4791 CalDAV server
  const caldavServer = http.createServer((req, res) => {
    if (req.method === 'PROPFIND') {
      res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' });
      res.end(`<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/" xmlns:ic="http://apple.com/ns/ical/">
  <d:response>
    <d:href>/calendars/pat/work/</d:href>
    <d:propstat>
      <d:prop>
        <d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
        <d:displayname>Arbeit (kalender.tzel.ch)</d:displayname>
        <ic:calendar-color>#246a49</ic:calendar-color>
        <cs:getctag>ctag-101</cs:getctag>
      </d:prop>
    </d:propstat>
  </d:response>
</d:multistatus>`);
      return;
    }
    if (req.method === 'REPORT') {
      res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' });
      res.end(`<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:response>
    <d:href>/calendars/pat/work/ev-1.ics</d:href>
    <d:propstat>
      <d:prop>
        <d:getetag>"etag-ev-1"</d:getetag>
        <c:calendar-data>BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:caldav-ev-1@tzel.ch
DTSTART;TZID=Europe/Zurich:20260119T100000
DTEND;TZID=Europe/Zurich:20260119T110000
SUMMARY:CalDAV Team Sync
X-HOI-CIRCLED:TRUE
END:VEVENT
END:VCALENDAR</c:calendar-data>
      </d:prop>
    </d:propstat>
  </d:response>
</d:multistatus>`);
      return;
    }
    if (req.method === 'PUT') {
      res.writeHead(201, { ETag: '"etag-put-1"' });
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => caldavServer.listen(0, '127.0.0.1', () => resolve()));
  const caldavPort = (caldavServer.address() as import('node:net').AddressInfo).port;
  const caldavBase = `http://127.0.0.1:${caldavPort}/calendars/pat/`;

  const app = createApp(db, new ImapSyncWorker(db), new BubbleUpWorker(db));
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const port = (server.address() as import('node:net').AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    const meRes = await fetch(`${base}/api/auth/me`);
    const cookie = meRes.headers.get('set-cookie')?.split(';')[0] || '';
    const headers = { 'Content-Type': 'application/json', Cookie: cookie };

    // 1. Discover CalDAV calendars
    const discRes = await fetch(`${base}/api/calendar/caldav/discover`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ url: caldavBase, username: 'pat', password: 'secret' }),
    });
    assert.equal(discRes.status, 200);
    const disc = (await discRes.json()) as { calendars: Array<{ url: string; displayName: string }> };
    assert.equal(disc.calendars.length, 1);
    assert.equal(disc.calendars[0].displayName, 'Arbeit (kalender.tzel.ch)');

    // 2. Connect & sync CalDAV calendar
    const connRes = await fetch(`${base}/api/calendar/caldav/connect`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        url: disc.calendars[0].url,
        username: 'pat',
        password: 'secret',
        name: disc.calendars[0].displayName,
      }),
    });
    assert.equal(connRes.status, 201);
    const conn = (await connRes.json()) as { sync: { created: number } };
    assert.equal(conn.sync.created, 1);

    // 3. Token-authenticated feed works WITHOUT cookie
    const tokRes = await fetch(`${base}/api/calendar/feed-token`, { headers });
    const tokData = (await tokRes.json()) as { token: string };
    assert.ok(tokData.token.length >= 16);

    const publicFeedRes = await fetch(`${base}/api/calendar/feed/${tokData.token}.ics`);
    assert.equal(publicFeedRes.status, 200);
    const feedText = await publicFeedRes.text();
    assert.ok(feedText.includes('SUMMARY:CalDAV Team Sync'));
    assert.ok(feedText.includes('X-HOI-CIRCLED:TRUE'));

    const badFeedRes = await fetch(`${base}/api/calendar/feed/invalidtoken1234567890.ics`);
    assert.equal(badFeedRes.status, 404);

    // 4. Conflict detection detects overlap with 2026-01-19 09:00-10:00 UTC (10:00-11:00 Zurich)
    const confRes = await fetch(
      `${base}/api/calendar/conflicts?start=2026-01-19T09:30:00.000Z&end=2026-01-19T10:30:00.000Z`,
      { headers }
    );
    const conf = (await confRes.json()) as { hasConflicts: boolean; conflicts: Array<{ title: string }> };
    assert.equal(conf.hasConflicts, true);
    assert.equal(conf.conflicts[0].title, 'CalDAV Team Sync');

    // 5. Postrunde free-slot finder avoids the busy slot
    const slotRes = await fetch(`${base}/api/calendar/find-slot`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        from: '2026-01-19T09:00:00.000Z',
        durationMinutes: 30,
        workStartHour: 9,
        workEndHour: 17,
      }),
    });
    const slotData = (await slotRes.json()) as { slots: Array<{ start_at: string; end_at: string }> };
    assert.ok(slotData.slots.length > 0);
    assert.equal(slotData.slots[0].start_at, '2026-01-19T10:00:00.000Z');

    // 6. iMIP RSVP generates valid METHOD:REPLY and saves event
    const inviteIcs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'METHOD:REQUEST',
      'BEGIN:VEVENT',
      'UID:imip-rsvp-1@partner.ch',
      'DTSTART;TZID=Europe/Zurich:20260120T140000',
      'DTEND;TZID=Europe/Zurich:20260120T150000',
      'SUMMARY:Architektur-Review',
      'ORGANIZER;CN="Anna":mailto:anna@partner.ch',
      'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:hallo@hoi.local',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const rsvpRes = await fetch(`${base}/api/calendar/rsvp`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ icsText: inviteIcs, partstat: 'ACCEPTED' }),
    });
    assert.equal(rsvpRes.status, 200);
    const rsvp = (await rsvpRes.json()) as { ok: boolean; replyIcs: string; event: { rsvp_status: string } };
    assert.equal(rsvp.ok, true);
    assert.ok(rsvp.replyIcs.includes('METHOD:REPLY'));
    assert.ok(rsvp.replyIcs.includes('PARTSTAT=ACCEPTED'));
    assert.equal(rsvp.event.rsvp_status, 'ACCEPTED');
  } finally {
    server.close();
    caldavServer.close();
  }
});

test('Domain & Subject Screener rules, FTS attachment search, and server-side Drafts', async () => {
  resetDbForTests();
  const db = await getDb();
  await runMigrations(db);
  const user = await getOrCreateDefaultUser(db);

  const app = createApp(db, new ImapSyncWorker(db), new BubbleUpWorker(db));
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const port = (server.address() as import('node:net').AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    const meRes = await fetch(`${base}/api/auth/me`);
    const cookie = meRes.headers.get('set-cookie')?.split(';')[0] || '';
    const headers = { 'Content-Type': 'application/json', Cookie: cookie };

    // Create domain rule (bank.ch -> paper_trail) and subject rule (Sicherheitswarnung -> imbox)
    await fetch(`${base}/api/screener/rules`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ matchType: 'domain', matchValue: 'bank.ch', decision: 'paper_trail' }),
    });
    await fetch(`${base}/api/screener/rules`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ matchType: 'subject', matchValue: 'Sicherheitswarnung', decision: 'imbox' }),
    });

    // Two emails from same sender: marketing/statement -> paper_trail; security alert -> imbox!
    const statement = await ingestEmail(db, {
      userId: user.id,
      from: { name: 'Meine Bank', address: 'noreply@bank.ch' },
      to: [{ name: user.display_name, address: user.email }],
      subject: 'Ihr Monatsauszug Januar',
      text: 'Im Anhang Ihr Auszug.',
      attachments: [
        { filename: 'Kontoauszug_2026_Q1.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF') },
      ],
    });
    const alert = await ingestEmail(db, {
      userId: user.id,
      from: { name: 'Meine Bank', address: 'noreply@bank.ch' },
      to: [{ name: user.display_name, address: user.email }],
      subject: 'Wichtige Sicherheitswarnung zu Ihrem Login',
      text: 'Neues Gerät erkannt.',
    });

    const tStatement = await db.query<{ box: string }>(`SELECT box FROM threads WHERE id = $1`, [statement.threadId]);
    const tAlert = await db.query<{ box: string }>(`SELECT box FROM threads WHERE id = $1`, [alert.threadId]);
    assert.equal(tStatement.rows[0].box, 'paper_trail');
    assert.equal(tAlert.rows[0].box, 'imbox');

    // Full-text search finds thread by attachment filename!
    const searchRes = await fetch(`${base}/api/threads?box=everything&q=Kontoauszug_2026_Q1`, { headers });
    const searchData = (await searchRes.json()) as { threads: Array<{ id: string }> };
    assert.equal(searchData.threads.length, 1);
    assert.equal(searchData.threads[0].id, statement.threadId);

    // Server-side Drafts CRUD
    const draftCreate = await fetch(`${base}/api/drafts`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ to: ['ada@example.ch'], subject: 'Entwurf', bodyText: 'Hallo Ada' }),
    });
    assert.equal(draftCreate.status, 201);
    const created = (await draftCreate.json()) as { draft: { id: string } };

    const listRes = await fetch(`${base}/api/drafts`, { headers });
    const listed = (await listRes.json()) as { drafts: Array<{ id: string; subject: string }> };
    assert.equal(listed.drafts.length, 1);
    assert.equal(listed.drafts[0].id, created.draft.id);

    const delRes = await fetch(`${base}/api/drafts/${created.draft.id}`, { method: 'DELETE', headers });
    assert.equal(delRes.status, 200);
  } finally {
    server.close();
  }
});

test('Local Ollama AI (with source citations) and JMAP RFC 8620/8621 sync', async () => {
  resetDbForTests();
  const db = await getDb();
  await runMigrations(db);
  const user = await getOrCreateDefaultUser(db);

  // Mock local Ollama server
  const ollamaServer = http.createServer((req, res) => {
    if (req.url === '/api/tags') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: [{ name: 'llama3.2' }] }));
      return;
    }
    if (req.url === '/api/generate') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ response: '• Wichtige Anfrage zum Projektstart [1]' }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => ollamaServer.listen(0, '127.0.0.1', () => resolve()));
  const ollamaPort = (ollamaServer.address() as import('node:net').AddressInfo).port;

  // Mock JMAP server (Stalwart / Fastmail compatible)
  const jmapServer = http.createServer((req, res) => {
    const addr = jmapServer.address() as import('node:net').AddressInfo;
    if (req.url === '/.well-known/jmap') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          username: 'pat@stalwart.ch',
          apiUrl: `http://127.0.0.1:${addr.port}/jmap`,
          primaryAccounts: { 'urn:ietf:params:jmap:mail': 'acc-jmap-1' },
          capabilities: { 'urn:ietf:params:jmap:core': {}, 'urn:ietf:params:jmap:mail': {} },
        })
      );
      return;
    }
    if (req.url === '/jmap' && req.method === 'POST') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          methodResponses: [
            ['Email/query', { ids: ['em-1'] }, 'q0'],
            [
              'Email/get',
              {
                list: [
                  {
                    id: 'em-1',
                    messageId: ['jmap-msg-1@stalwart.ch'],
                    from: [{ name: 'Stalwart User', email: 'colleague@stalwart.ch' }],
                    to: [{ name: 'Pat', email: 'pat@stalwart.ch' }],
                    subject: 'JMAP Sync Test',
                    receivedAt: new Date().toISOString(),
                    keywords: { $HoiReplyLater: true },
                    textBody: [{ partId: 'p1' }],
                    bodyValues: { p1: { value: 'Hallo über JMAP!' } },
                  },
                ],
              },
              'g0',
            ],
          ],
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => jmapServer.listen(0, '127.0.0.1', () => resolve()));
  const jmapPort = (jmapServer.address() as import('node:net').AddressInfo).port;

  const app = createApp(db, new ImapSyncWorker(db), new BubbleUpWorker(db));
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const port = (server.address() as import('node:net').AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    const meRes = await fetch(`${base}/api/auth/me`);
    const cookie = meRes.headers.get('set-cookie')?.split(';')[0] || '';
    const headers = { 'Content-Type': 'application/json', Cookie: cookie };

    // 1. Enable local Ollama AI via settings
    await fetch(`${base}/api/settings`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        ollama_url: `http://127.0.0.1:${ollamaPort}`,
        ollama_model: 'llama3.2',
        features_json: { world: false, habits: false, timeTracking: false, clips: true, ai: true },
      }),
    });

    const aiStatus = (await (await fetch(`${base}/api/ai/status`, { headers })).json()) as {
      enabled: boolean;
      reachable: boolean;
    };
    assert.equal(aiStatus.enabled, true);
    assert.equal(aiStatus.reachable, true);

    // 2. Connect JMAP account and sync
    const jmapConn = await fetch(`${base}/api/jmap/connect`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sessionUrl: `http://127.0.0.1:${jmapPort}`,
        token: 'jmap-bearer-secret',
        label: 'Stalwart JMAP',
      }),
    });
    assert.equal(jmapConn.status, 201);
    const jmapData = (await jmapConn.json()) as { sync: { synced: number } };
    assert.equal(jmapData.sync.synced, 1);

    // Verify JMAP $HoiReplyLater keyword was mapped to thread.is_reply_later
    const replyLaterThreads = (await (
      await fetch(`${base}/api/threads?box=reply_later`, { headers })
    ).json()) as { threads: Array<{ id: string; subject: string }> };
    assert.equal(replyLaterThreads.threads.length, 1);
    assert.equal(replyLaterThreads.threads[0].subject, 'JMAP Sync Test');

    // 3. Summarize the synced thread with local Ollama + verify source citation
    const sumRes = await fetch(`${base}/api/ai/summarize`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ threadId: replyLaterThreads.threads[0].id }),
    });
    assert.equal(sumRes.status, 200);
    const sumData = (await sumRes.json()) as { summary: string; sources: Array<{ messageId: string }> };
    assert.ok(sumData.summary.includes('[1]'));
    assert.equal(sumData.sources.length, 1);
  } finally {
    server.close();
    ollamaServer.close();
    jmapServer.close();
  }
});
