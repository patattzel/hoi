import { v4 as uuidv4 } from 'uuid';
import { DbClient } from '../db/client.js';
import { decryptSecret } from './crypto.js';
import {
  IcsEventInput,
  generateSingleVeventIcs,
  parseIcsEvents,
} from './calendarUtils.js';

export interface DiscoveredCaldavCalendar {
  url: string;
  displayName: string;
  color: string;
  ctag: string;
}

export interface CaldavSyncResult {
  calendarId: string;
  created: number;
  updated: number;
  deleted: number;
  totalRemote: number;
}

function buildAuthHeader(username: string, password: string): string {
  return `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function extractXmlBlocks(xml: string, localTag: string): string[] {
  const re = new RegExp(`<(?:[a-z0-9_-]+:)?${localTag}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-z0-9_-]+:)?${localTag}>`, 'gi');
  const results: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    results.push(m[1]);
  }
  return results;
}

function extractXmlText(xml: string, localTag: string): string {
  const re = new RegExp(`<(?:[a-z0-9_-]+:)?${localTag}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-z0-9_-]+:)?${localTag}>`, 'i');
  const m = re.exec(xml);
  if (!m) return '';
  return decodeXmlEntities(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).trim();
}

function resolveHref(baseUrl: string, href: string): string {
  try {
    return new URL(href, baseUrl).toString();
  } catch {
    return href;
  }
}

async function davFetch(
  url: string,
  method: string,
  username: string,
  password: string,
  body?: string,
  extraHeaders: Record<string, string> = {}
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    return await fetch(url, {
      method,
      signal: controller.signal,
      headers: {
        Authorization: buildAuthHeader(username, password),
        'User-Agent': 'HOI-CalDAV/1.0',
        ...(body ? { 'Content-Type': 'application/xml; charset=utf-8' } : {}),
        ...extraHeaders,
      },
      body,
    });
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Discovers CalDAV calendars (supports direct calendar URL, calendar-home-set, or principal URL).
 */
export async function discoverCaldavCalendars(
  baseUrl: string,
  username: string,
  password: string
): Promise<DiscoveredCaldavCalendar[]> {
  const propfindBody = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/" xmlns:ic="http://apple.com/ns/ical/">
  <d:prop>
    <d:resourcetype/>
    <d:displayname/>
    <c:calendar-home-set/>
    <d:current-user-principal/>
    <cs:getctag/>
    <ic:calendar-color/>
  </d:prop>
</d:propfind>`;

  const parseCalendarResponses = (xml: string, refUrl: string): DiscoveredCaldavCalendar[] => {
    const responses = extractXmlBlocks(xml, 'response');
    const cals: DiscoveredCaldavCalendar[] = [];
    for (const block of responses) {
      const resourceType = extractXmlText(block, 'resourcetype');
      const isCalendar = /<(?:[a-z0-9_-]+:)?calendar\b/i.test(block) || /calendar/i.test(resourceType);
      if (!isCalendar) continue;
      const href = extractXmlText(block, 'href');
      if (!href) continue;
      const fullUrl = resolveHref(refUrl, href);
      const displayName = extractXmlText(block, 'displayname') || 'CalDAV Kalender';
      const rawColor = extractXmlText(block, 'calendar-color');
      const color = /^#[0-9a-f]{6}/i.test(rawColor) ? rawColor.slice(0, 7) : '#1d4ed8';
      const ctag = extractXmlText(block, 'getctag');
      cals.push({ url: fullUrl, displayName, color, ctag });
    }
    return cals;
  };

  // Step 1: PROPFIND Depth:1 on baseUrl
  const res1 = await davFetch(baseUrl, 'PROPFIND', username, password, propfindBody, { Depth: '1' });
  if (!res1.ok && res1.status !== 207) {
    throw new Error(`CalDAV PROPFIND fehlgeschlagen (HTTP ${res1.status})`);
  }
  const xml1 = await res1.text();
  const directCals = parseCalendarResponses(xml1, baseUrl);
  if (directCals.length > 0) return directCals;

  // Step 2: Follow calendar-home-set or current-user-principal if present
  const homeBlock = extractXmlBlocks(xml1, 'calendar-home-set')[0];
  let homeHref = homeBlock ? extractXmlText(homeBlock, 'href') : '';
  if (!homeHref) {
    const principalBlock = extractXmlBlocks(xml1, 'current-user-principal')[0];
    const principalHref = principalBlock ? extractXmlText(principalBlock, 'href') : '';
    if (principalHref) {
      const principalUrl = resolveHref(baseUrl, principalHref);
      const resP = await davFetch(principalUrl, 'PROPFIND', username, password, propfindBody, { Depth: '0' });
      if (resP.ok || resP.status === 207) {
        const xmlP = await resP.text();
        const hb = extractXmlBlocks(xmlP, 'calendar-home-set')[0];
        if (hb) homeHref = extractXmlText(hb, 'href');
      }
    }
  }

  if (homeHref) {
    const homeUrl = resolveHref(baseUrl, homeHref);
    const res2 = await davFetch(homeUrl, 'PROPFIND', username, password, propfindBody, { Depth: '1' });
    if (res2.ok || res2.status === 207) {
      const xml2 = await res2.text();
      return parseCalendarResponses(xml2, homeUrl);
    }
  }

  return [];
}

/**
 * Syncs all VEVENT resources from a CalDAV calendar into HOI's calendar_events table.
 */
export async function syncCaldavCalendar(
  db: DbClient,
  userId: string,
  calendarId: string
): Promise<CaldavSyncResult> {
  const calRes = await db.query<{
    id: string;
    caldav_url: string;
    caldav_username: string;
    caldav_password_enc: string;
  }>(
    `SELECT id, caldav_url, caldav_username, caldav_password_enc
     FROM calendars WHERE id = $1 AND user_id = $2 LIMIT 1`,
    [calendarId, userId]
  );
  if (calRes.rows.length === 0 || !calRes.rows[0].caldav_url) {
    throw new Error('CalDAV-Kalender nicht gefunden oder nicht konfiguriert');
  }
  const cal = calRes.rows[0];
  const password = cal.caldav_password_enc ? decryptSecret(cal.caldav_password_enc) : '';

  const reportBody = `<?xml version="1.0" encoding="utf-8"?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop>
    <d:getetag/>
    <c:calendar-data/>
  </d:prop>
  <c:filter>
    <c:comp-filter name="VCALENDAR">
      <c:comp-filter name="VEVENT"/>
    </c:comp-filter>
  </c:filter>
</c:calendar-query>`;

  const res = await davFetch(cal.caldav_url, 'REPORT', cal.caldav_username, password, reportBody, {
    Depth: '1',
  });
  if (!res.ok && res.status !== 207) {
    throw new Error(`CalDAV REPORT fehlgeschlagen (HTTP ${res.status})`);
  }

  const xml = await res.text();
  const responses = extractXmlBlocks(xml, 'response');

  let created = 0;
  let updated = 0;
  const seenHrefs = new Set<string>();

  for (const block of responses) {
    const href = extractXmlText(block, 'href');
    const etag = extractXmlText(block, 'getetag').replace(/^"|"$/g, '');
    const calData = extractXmlText(block, 'calendar-data');
    if (!href || !calData) continue;

    const fullHref = resolveHref(cal.caldav_url, href);
    seenHrefs.add(fullHref);

    const parsedEvents = parseIcsEvents(calData);
    for (const ev of parsedEvents) {
      const uid = ev.uid || fullHref;
      const existing = await db.query<{ id: string; caldav_etag: string }>(
        `SELECT id, caldav_etag FROM calendar_events
         WHERE user_id = $1 AND calendar_id = $2 AND (ical_uid = $3 OR caldav_href = $4)
         LIMIT 1`,
        [userId, calendarId, uid, fullHref]
      );

      const legacyRecurrence = ev.rrule.includes('FREQ=WEEKLY')
        ? 'weekly'
        : ev.rrule.includes('FREQ=MONTHLY')
        ? 'monthly'
        : ev.rrule.includes('FREQ=YEARLY')
        ? 'yearly'
        : 'none';

      if (existing.rows.length > 0) {
        if (etag && existing.rows[0].caldav_etag === etag) {
          continue; // Unchanged
        }
        await db.query(
          `UPDATE calendar_events
           SET title = $1, notes = $2, location = $3, start_at = $4, end_at = $5,
               all_day = $6, is_maybe = $7, is_circled = $8, show_countdown = $9,
               recurrence = $10, rrule = $11, timezone = $12, ical_uid = $13,
               caldav_href = $14, caldav_etag = $15, organizer_email = $16,
               attendees_json = $17, updated_at = NOW()
           WHERE id = $18`,
          [
            ev.title,
            ev.notes,
            ev.location,
            ev.start_at,
            ev.end_at,
            ev.all_day,
            ev.is_maybe,
            ev.is_circled,
            ev.show_countdown,
            legacyRecurrence,
            ev.rrule,
            ev.timezone,
            uid,
            fullHref,
            etag,
            ev.organizer_email,
            JSON.stringify(ev.attendees),
            existing.rows[0].id,
          ]
        );
        updated++;
      } else {
        await db.query(
          `INSERT INTO calendar_events (
             id, user_id, calendar_id, title, notes, location, start_at, end_at,
             all_day, is_maybe, is_circled, show_countdown, recurrence, rrule,
             timezone, ical_uid, caldav_href, caldav_etag, organizer_email, attendees_json
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)`,
          [
            uuidv4(),
            userId,
            calendarId,
            ev.title,
            ev.notes,
            ev.location,
            ev.start_at,
            ev.end_at,
            ev.all_day,
            ev.is_maybe,
            ev.is_circled,
            ev.show_countdown,
            legacyRecurrence,
            ev.rrule,
            ev.timezone,
            uid,
            fullHref,
            etag,
            ev.organizer_email,
            JSON.stringify(ev.attendees),
          ]
        );
        created++;
      }
    }
  }

  // Delete locally cached CalDAV events that no longer exist on the server
  let deleted = 0;
  const localCaldav = await db.query<{ id: string; caldav_href: string }>(
    `SELECT id, caldav_href FROM calendar_events
     WHERE user_id = $1 AND calendar_id = $2 AND caldav_href != ''`,
    [userId, calendarId]
  );
  for (const row of localCaldav.rows) {
    if (!seenHrefs.has(row.caldav_href)) {
      await db.query(`DELETE FROM calendar_events WHERE id = $1`, [row.id]);
      deleted++;
    }
  }

  await db.query(
    `UPDATE calendars SET last_synced_at = NOW() WHERE id = $1`,
    [calendarId]
  );

  return {
    calendarId,
    created,
    updated,
    deleted,
    totalRemote: seenHrefs.size,
  };
}

/**
 * Pushes a created/updated event back to its CalDAV calendar via HTTP PUT,
 * preserving HOI extras (X-HOI-CIRCLED, X-HOI-MAYBE, X-HOI-COUNTDOWN).
 */
export async function pushEventToCaldav(
  db: DbClient,
  calendarId: string,
  event: IcsEventInput & { caldav_href?: string; caldav_etag?: string }
): Promise<{ href: string; etag: string } | null> {
  const calRes = await db.query<{
    caldav_url: string;
    caldav_username: string;
    caldav_password_enc: string;
  }>(
    `SELECT caldav_url, caldav_username, caldav_password_enc FROM calendars WHERE id = $1 LIMIT 1`,
    [calendarId]
  );
  const cal = calRes.rows[0];
  if (!cal || !cal.caldav_url) return null;

  const password = cal.caldav_password_enc ? decryptSecret(cal.caldav_password_enc) : '';
  const uid = event.ical_uid || `${event.id}@hoi.local`;
  const targetUrl =
    event.caldav_href ||
    `${cal.caldav_url.replace(/\/$/, '')}/${encodeURIComponent(uid)}.ics`;

  const icsBody = generateSingleVeventIcs({ ...event, ical_uid: uid });
  const headers: Record<string, string> = {
    'Content-Type': 'text/calendar; charset=utf-8',
  };
  if (event.caldav_etag) {
    headers['If-Match'] = `"${event.caldav_etag.replace(/^"|"$/g, '')}"`;
  }

  const res = await davFetch(targetUrl, 'PUT', cal.caldav_username, password, icsBody, headers);
  if (!res.ok) {
    throw new Error(`CalDAV PUT fehlgeschlagen (HTTP ${res.status})`);
  }
  const etag = (res.headers.get('etag') || '').replace(/^"|"$/g, '');
  await db.query(
    `UPDATE calendar_events SET ical_uid = $1, caldav_href = $2, caldav_etag = $3 WHERE id = $4`,
    [uid, targetUrl, etag, event.id]
  );
  return { href: targetUrl, etag };
}

export async function deleteEventFromCaldav(
  db: DbClient,
  calendarId: string,
  caldavHref: string,
  etag?: string
): Promise<void> {
  if (!caldavHref) return;
  const calRes = await db.query<{
    caldav_url: string;
    caldav_username: string;
    caldav_password_enc: string;
  }>(
    `SELECT caldav_url, caldav_username, caldav_password_enc FROM calendars WHERE id = $1 LIMIT 1`,
    [calendarId]
  );
  const cal = calRes.rows[0];
  if (!cal || !cal.caldav_url) return;
  const password = cal.caldav_password_enc ? decryptSecret(cal.caldav_password_enc) : '';
  const headers: Record<string, string> = {};
  if (etag) headers['If-Match'] = `"${etag.replace(/^"|"$/g, '')}"`;
  await davFetch(caldavHref, 'DELETE', cal.caldav_username, password, undefined, headers).catch(
    () => {}
  );
}
