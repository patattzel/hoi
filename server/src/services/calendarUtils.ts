import ICAL from 'ical.js';

export interface ParsedQuickEvent {
  title: string;
  start_at: string;
  end_at: string;
  all_day: boolean;
  is_maybe: boolean;
  is_circled: boolean;
}

export interface IcsAttendee {
  email: string;
  name?: string;
  partstat?: string;
  role?: string;
}

export interface IcsEventInput {
  id: string;
  ical_uid?: string;
  title: string;
  notes?: string;
  location?: string;
  start_at: string;
  end_at: string;
  all_day: boolean;
  is_maybe?: boolean;
  is_circled?: boolean;
  show_countdown?: boolean;
  recurrence?: string;
  rrule?: string;
  timezone?: string;
}

export interface ParsedIcsEvent {
  uid: string;
  method: string;
  title: string;
  notes: string;
  location: string;
  start_at: string;
  end_at: string;
  all_day: boolean;
  timezone: string;
  rrule: string;
  is_maybe: boolean;
  is_circled: boolean;
  show_countdown: boolean;
  organizer_email: string;
  organizer_name: string;
  attendees: IcsAttendee[];
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function toDateKey(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function parseDateKey(dateKey: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return new Date();
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
}

export function addDays(d: Date, days: number): Date {
  const next = new Date(d.getTime());
  next.setDate(next.getDate() + days);
  return next;
}

/**
 * Monday-first ISO week start (Swiss/European calendar standard).
 */
export function getMondayOfWeek(d: Date): Date {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = copy.getDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  copy.setDate(copy.getDate() + diff);
  return copy;
}

const WEEKDAY_MAP: Record<string, number> = {
  montag: 1,
  mo: 1,
  monday: 1,
  mon: 1,
  dienstag: 2,
  di: 2,
  tuesday: 2,
  tue: 2,
  mittwoch: 3,
  mi: 3,
  wednesday: 3,
  wed: 3,
  donnerstag: 4,
  do: 4,
  thursday: 4,
  thu: 4,
  freitag: 5,
  fr: 5,
  friday: 5,
  fri: 5,
  samstag: 6,
  sa: 6,
  saturday: 6,
  sat: 6,
  sonntag: 0,
  so: 0,
  sunday: 0,
  sun: 0,
};

/**
 * Natural-language quick-add parser (DE & EN), inspired by Fantastical & Temporal:
 * Examples:
 * - "Kaffee mit Jonas morgen 14:00-15:00"
 * - "Zahnarzt 18.06 09:30"
 * - "Sommerferien Graubünden 15.07-22.07"
 * - "Konferenz Berlin 10.05-12.05 ?" (? = Maybe / vorgemerkt)
 * - "Release-Tag freitag !" (! = Circled / eingekreist)
 */
export function parseQuickEventInput(
  rawText: string,
  refDate = new Date()
): ParsedQuickEvent {
  let working = rawText.trim();
  let isMaybe = false;
  let isCircled = false;

  if (/\?$/.test(working) || /\s\?(?=\s|$)/.test(working) || /\b(vielleicht|maybe)\b/i.test(working)) {
    isMaybe = true;
    working = working.replace(/\s*\?(?=\s|$)/g, '').replace(/\b(vielleicht|maybe)\b/gi, '');
  }

  if (/!$/.test(working) || /\s!(?=\s|$)/.test(working)) {
    isCircled = true;
    working = working.replace(/\s*!(?=\s|$)/g, '');
  }

  const forceAllDay = /\b(ganzt[aä]gig|all[\s-]?day)\b/i.test(working);
  working = working.replace(/\b(ganzt[aä]gig|all[\s-]?day)\b/gi, '');

  const baseDate = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
  let startDay = new Date(baseDate.getTime());
  let endDay: Date | null = null;
  let dateExplicit = false;

  // 1. Multi-day numeric date range: DD.MM.-DD.MM. or DD.MM-DD.MM(.YYYY)
  const rangeMatch = working.match(
    /\b(\d{1,2})\.(\d{1,2})\.?(?:(\d{4}))?\s*(?:-|–|bis|to)\s*(\d{1,2})\.(\d{1,2})\.?(?:(\d{4}))?\b/i
  );
  if (rangeMatch) {
    const d1 = Number(rangeMatch[1]);
    const m1 = Number(rangeMatch[2]) - 1;
    const y1 = rangeMatch[3] ? Number(rangeMatch[3]) : baseDate.getFullYear();
    const d2 = Number(rangeMatch[4]);
    const m2 = Number(rangeMatch[5]) - 1;
    const y2 = rangeMatch[6] ? Number(rangeMatch[6]) : y1;
    startDay = new Date(y1, m1, d1);
    endDay = new Date(y2, m2, d2);
    if (endDay < startDay) {
      endDay = new Date(y1 + 1, m2, d2);
    }
    dateExplicit = true;
    working = working.replace(rangeMatch[0], '');
  }

  // 2. Single ISO date YYYY-MM-DD
  if (!dateExplicit) {
    const isoMatch = working.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
    if (isoMatch) {
      startDay = new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
      dateExplicit = true;
      working = working.replace(isoMatch[0], '');
    }
  }

  // 3. Single DD.MM.(YYYY)
  if (!dateExplicit) {
    const deDate = working.match(/\b(\d{1,2})\.(\d{1,2})\.(?:(\d{4}))?\b|\b(\d{1,2})\.(\d{1,2})\b/);
    if (deDate) {
      const dayNum = Number(deDate[1] || deDate[4]);
      const monNum = Number(deDate[2] || deDate[5]) - 1;
      const yearNum = deDate[3] ? Number(deDate[3]) : baseDate.getFullYear();
      if (dayNum >= 1 && dayNum <= 31 && monNum >= 0 && monNum <= 11) {
        startDay = new Date(yearNum, monNum, dayNum);
        dateExplicit = true;
        working = working.replace(deDate[0], '');
      }
    }
  }

  // 4. Relative words (heute, morgen, übermorgen, today, tomorrow)
  if (!dateExplicit) {
    if (/\b([uü]bermorgen)\b/i.test(working)) {
      startDay = addDays(baseDate, 2);
      dateExplicit = true;
      working = working.replace(/\b([uü]bermorgen)\b/gi, '');
    } else if (/\b(morgen|tomorrow)\b/i.test(working)) {
      startDay = addDays(baseDate, 1);
      dateExplicit = true;
      working = working.replace(/\b(morgen|tomorrow)\b/gi, '');
    } else if (/\b(heute|today)\b/i.test(working)) {
      startDay = new Date(baseDate.getTime());
      dateExplicit = true;
      working = working.replace(/\b(heute|today)\b/gi, '');
    }
  }

  // 5. Weekday names
  if (!dateExplicit) {
    const wdRegex =
      /\b(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i;
    const wdMatch = working.match(wdRegex);
    if (wdMatch) {
      const targetDow = WEEKDAY_MAP[wdMatch[1].toLowerCase()];
      const curDow = baseDate.getDay();
      let delta = (targetDow - curDow + 7) % 7;
      if (delta === 0) delta = 7;
      startDay = addDays(baseDate, delta);
      dateExplicit = true;
      working = working.replace(wdMatch[0], '');
    }
  }

  // 6. Time or time range: 14:00-15:30 or 14-15 or 14:30 or 9 Uhr
  let startHour = 10;
  let startMin = 0;
  let endHour = 11;
  let endMin = 0;
  let hasTime = false;

  const timeRange = working.match(
    /\b(\d{1,2})(?::(\d{2}))?\s*(?:-|–|bis)\s*(\d{1,2})(?::(\d{2}))?\s*(?:uhr)?\b/i
  );
  if (timeRange) {
    const sh = Number(timeRange[1]);
    const sm = Number(timeRange[2] || 0);
    const eh = Number(timeRange[3]);
    const em = Number(timeRange[4] || 0);
    if (sh <= 23 && eh <= 23 && sm <= 59 && em <= 59) {
      startHour = sh;
      startMin = sm;
      endHour = eh;
      endMin = em;
      hasTime = true;
      working = working.replace(timeRange[0], '');
    }
  }

  if (!hasTime) {
    const singleTime = working.match(/\b(?:um\s+|at\s+)?(\d{1,2}):(\d{2})\s*(?:uhr)?\b/i);
    if (singleTime) {
      const sh = Number(singleTime[1]);
      const sm = Number(singleTime[2]);
      if (sh <= 23 && sm <= 59) {
        startHour = sh;
        startMin = sm;
        endHour = Math.min(23, sh + 1);
        endMin = sm;
        hasTime = true;
        working = working.replace(singleTime[0], '');
      }
    }
  }

  if (!hasTime) {
    const uhrTime = working.match(/\b(?:um\s+)?(\d{1,2})\s*uhr\b/i);
    if (uhrTime) {
      const sh = Number(uhrTime[1]);
      if (sh <= 23) {
        startHour = sh;
        startMin = 0;
        endHour = Math.min(23, sh + 1);
        endMin = 0;
        hasTime = true;
        working = working.replace(uhrTime[0], '');
      }
    }
  }

  const allDay = forceAllDay || Boolean(endDay) || !hasTime;
  const cleanTitle = working
    .replace(/\b(am|um|von|at|on)\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  let startAt: Date;
  let endAt: Date;

  if (allDay) {
    startAt = new Date(startDay.getFullYear(), startDay.getMonth(), startDay.getDate(), 0, 0, 0, 0);
    const finalEndDay = endDay || startDay;
    endAt = new Date(
      finalEndDay.getFullYear(),
      finalEndDay.getMonth(),
      finalEndDay.getDate(),
      23,
      59,
      59,
      0
    );
  } else {
    startAt = new Date(
      startDay.getFullYear(),
      startDay.getMonth(),
      startDay.getDate(),
      startHour,
      startMin,
      0,
      0
    );
    endAt = new Date(
      startDay.getFullYear(),
      startDay.getMonth(),
      startDay.getDate(),
      endHour,
      endMin,
      0,
      0
    );
    if (endAt <= startAt) {
      endAt = new Date(startAt.getTime() + 60 * 60 * 1000);
    }
  }

  return {
    title: cleanTitle || rawText.trim() || 'Neuer Termin',
    start_at: startAt.toISOString(),
    end_at: endAt.toISOString(),
    all_day: allDay,
    is_maybe: isMaybe,
    is_circled: isCircled,
  };
}

function escapeIcsText(str: string): string {
  return str
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function formatIcsUtc(iso: string): string {
  const d = new Date(iso);
  return `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}T${pad2(
    d.getUTCHours()
  )}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`;
}

function formatIcsDateOnly(iso: string, addExtraDay = false): string {
  const d = new Date(iso);
  if (addExtraDay) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
}

export function generateIcsFeed(events: IcsEventInput[], calName = 'HOI Calendar'): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//HOI//HOI Calendar//DE',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(calName)}`,
  ];

  const stamp = formatIcsUtc(new Date().toISOString());

  for (const ev of events) {
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${ev.ical_uid || `${ev.id}@hoi.local`}`);
    lines.push(`DTSTAMP:${stamp}`);
    if (ev.all_day) {
      lines.push(`DTSTART;VALUE=DATE:${formatIcsDateOnly(ev.start_at, false)}`);
      lines.push(`DTEND;VALUE=DATE:${formatIcsDateOnly(ev.end_at, true)}`);
    } else {
      lines.push(`DTSTART:${formatIcsUtc(ev.start_at)}`);
      lines.push(`DTEND:${formatIcsUtc(ev.end_at)}`);
    }
    lines.push(`SUMMARY:${escapeIcsText(ev.title)}`);
    if (ev.location) lines.push(`LOCATION:${escapeIcsText(ev.location)}`);
    if (ev.notes) lines.push(`DESCRIPTION:${escapeIcsText(ev.notes)}`);
    if (ev.is_maybe) {
      lines.push('STATUS:TENTATIVE');
      lines.push('X-HOI-MAYBE:TRUE');
    }
    if (ev.is_circled) lines.push('X-HOI-CIRCLED:TRUE');
    if (ev.show_countdown) lines.push('X-HOI-COUNTDOWN:TRUE');
    if (ev.rrule) {
      lines.push(`RRULE:${ev.rrule.replace(/^RRULE:/i, '')}`);
    } else if (ev.recurrence === 'weekly') {
      lines.push('RRULE:FREQ=WEEKLY');
    } else if (ev.recurrence === 'monthly') {
      lines.push('RRULE:FREQ=MONTHLY');
    } else if (ev.recurrence === 'yearly') {
      lines.push('RRULE:FREQ=YEARLY');
    }
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

export function generateSingleVeventIcs(ev: IcsEventInput): string {
  return generateIcsFeed([ev], 'HOI Calendar');
}

export function buildImipReplyIcs(params: {
  uid: string;
  summary: string;
  startAt: string;
  endAt: string;
  allDay?: boolean;
  organizerEmail: string;
  attendeeEmail: string;
  attendeeName?: string;
  partstat: 'ACCEPTED' | 'DECLINED' | 'TENTATIVE';
  comment?: string;
}): string {
  const stamp = formatIcsUtc(new Date().toISOString());
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//HOI Calendar//iMIP//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:REPLY',
    'BEGIN:VEVENT',
    `UID:${params.uid}`,
    `DTSTAMP:${stamp}`,
    params.allDay
      ? `DTSTART;VALUE=DATE:${formatIcsDateOnly(params.startAt, false)}`
      : `DTSTART:${formatIcsUtc(params.startAt)}`,
    params.allDay
      ? `DTEND;VALUE=DATE:${formatIcsDateOnly(params.endAt, true)}`
      : `DTEND:${formatIcsUtc(params.endAt)}`,
    `SUMMARY:${escapeIcsText(params.summary)}`,
    `ORGANIZER:mailto:${params.organizerEmail}`,
    `ATTENDEE;PARTSTAT=${params.partstat}${params.attendeeName ? `;CN=${escapeIcsText(params.attendeeName)}` : ''}:mailto:${params.attendeeEmail}`,
  ];
  if (params.comment) {
    lines.push(`COMMENT:${escapeIcsText(params.comment)}`);
  }
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

/**
 * Maps common Microsoft Outlook / Exchange Windows timezone names to IANA TZ identifiers.
 */
const WINDOWS_TO_IANA_TZ: Record<string, string> = {
  'w. europe standard time': 'Europe/Zurich',
  'central europe standard time': 'Europe/Budapest',
  'central european standard time': 'Europe/Warsaw',
  'romance standard time': 'Europe/Paris',
  'gmt standard time': 'Europe/London',
  'greenwich standard time': 'Atlantic/Reykjavik',
  'utc': 'UTC',
  'coordinated universal time': 'UTC',
  'eastern standard time': 'America/New_York',
  'central standard time': 'America/Chicago',
  'mountain standard time': 'America/Denver',
  'pacific standard time': 'America/Los_Angeles',
  'alaskan standard time': 'America/Anchorage',
  'hawaiian standard time': 'Pacific/Honolulu',
  'gtb standard time': 'Europe/Bucharest',
  'fle standard time': 'Europe/Kiev',
  'russian standard time': 'Europe/Moscow',
  'turkey standard time': 'Europe/Istanbul',
  'israel standard time': 'Asia/Jerusalem',
  'arabian standard time': 'Asia/Dubai',
  'india standard time': 'Asia/Kolkata',
  'china standard time': 'Asia/Shanghai',
  'singapore standard time': 'Asia/Singapore',
  'tokyo standard time': 'Asia/Tokyo',
  'korea standard time': 'Asia/Seoul',
  'aus eastern standard time': 'Australia/Sydney',
  'new zealand standard time': 'Pacific/Auckland',
  'e. south america standard time': 'America/Sao_Paulo',
  'south africa standard time': 'Africa/Johannesburg',
};

export function resolveTimezoneName(rawTzid?: string | null): string | null {
  if (!rawTzid) return null;
  const cleaned = rawTzid.replace(/^"|"$/g, '').trim();
  if (!cleaned) return null;
  const mapped = WINDOWS_TO_IANA_TZ[cleaned.toLowerCase()];
  const candidate = mapped || cleaned;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return null;
  }
}

/**
 * Converts a wall-clock date/time (year, month 1-12, day, hour, minute, second)
 * in a specific IANA timezone to the exact UTC Date instant (handles DST).
 */
export function zonedWallTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  ianaTz: string
): Date {
  // Initial guess: treat wall-clock components as UTC
  const utcGuessMs = Date.UTC(year, month - 1, day, hour, minute, second);
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: ianaTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const getOffsetMs = (instantMs: number): number => {
    const parts = formatter.formatToParts(new Date(instantMs));
    const map: Record<string, number> = {};
    for (const p of parts) {
      if (p.type !== 'literal') map[p.type] = Number(p.value);
    }
    const h = map.hour === 24 ? 0 : map.hour;
    const tzWallMs = Date.UTC(map.year, map.month - 1, map.day, h, map.minute, map.second);
    return tzWallMs - instantMs;
  };

  // Two-pass refinement handles DST transitions accurately
  const offset1 = getOffsetMs(utcGuessMs);
  const refinedMs = utcGuessMs - offset1;
  const offset2 = getOffsetMs(refinedMs);
  return new Date(utcGuessMs - offset2);
}

function convertIcalTimeToDate(
  icalTime: ICAL.Time,
  tzidParam?: string | null
): { date: Date; allDay: boolean; timezone: string } {
  if (icalTime.isDate) {
    return {
      date: new Date(Date.UTC(icalTime.year, icalTime.month - 1, icalTime.day, 0, 0, 0, 0)),
      allDay: true,
      timezone: 'UTC',
    };
  }

  // If already UTC ('Z')
  if (icalTime.zone === ICAL.Timezone.utcTimezone) {
    return {
      date: icalTime.toJSDate(),
      allDay: false,
      timezone: 'UTC',
    };
  }

  // Resolve TZID (IANA or Windows timezone name)
  const rawTz = tzidParam || icalTime.zone?.tzid || null;
  const iana = resolveTimezoneName(rawTz);
  if (iana) {
    return {
      date: zonedWallTimeToUtc(
        icalTime.year,
        icalTime.month,
        icalTime.day,
        icalTime.hour,
        icalTime.minute,
        icalTime.second,
        iana
      ),
      allDay: false,
      timezone: iana,
    };
  }

  // Fallback to ical.js VTIMEZONE conversion or floating time
  return {
    date: icalTime.toJSDate(),
    allDay: false,
    timezone: rawTz || 'UTC',
  };
}

/**
 * Parses RFC 5545 .ics VEVENT blocks using ical.js with full VTIMEZONE,
 * IANA/Windows TZID resolution, RRULE, iMIP attendees, and X-HOI-* properties.
 */
export function parseIcsEvents(icsText: string): ParsedIcsEvent[] {
  if (!icsText || !icsText.trim()) return [];
  const results: ParsedIcsEvent[] = [];

  try {
    const jcal = ICAL.parse(icsText);
    const comp = new ICAL.Component(jcal);
    const method = String(comp.getFirstPropertyValue('method') || '').toUpperCase();

    // Register any embedded VTIMEZONE definitions
    for (const vtz of comp.getAllSubcomponents('vtimezone')) {
      try {
        const tz = new ICAL.Timezone(vtz);
        if (tz.tzid) {
          ICAL.TimezoneService.register(tz);
        }
      } catch {
        // Ignore malformed VTIMEZONE; IANA/Windows map still handles TZID
      }
    }

    for (const vevent of comp.getAllSubcomponents('vevent')) {
      const event = new ICAL.Event(vevent);
      const title = String(event.summary || '').trim();
      const dtstartProp = vevent.getFirstProperty('dtstart');
      if (!title || !dtstartProp) continue;

      const dtstartVal = dtstartProp.getFirstValue() as ICAL.Time;
      const startTzid = dtstartProp.getParameter('tzid') as string | null;
      const startConv = convertIcalTimeToDate(dtstartVal, startTzid);

      const dtendProp = vevent.getFirstProperty('dtend');
      let endAt: Date;
      if (dtendProp) {
        const dtendVal = dtendProp.getFirstValue() as ICAL.Time;
        const endTzid = (dtendProp.getParameter('tzid') as string | null) || startTzid;
        const endConv = convertIcalTimeToDate(dtendVal, endTzid);
        if (startConv.allDay && endConv.allDay) {
          const inclusiveMs = endConv.date.getTime() - 1000;
          endAt = inclusiveMs >= startConv.date.getTime()
            ? new Date(inclusiveMs)
            : new Date(startConv.date.getTime() + 24 * 60 * 60 * 1000 - 1000);
        } else {
          endAt = endConv.date;
        }
      } else if (startConv.allDay) {
        endAt = new Date(startConv.date.getTime() + 24 * 60 * 60 * 1000 - 1000);
      } else {
        const dur = event.duration;
        const durSec = dur ? dur.toSeconds() : 3600;
        endAt = new Date(startConv.date.getTime() + Math.max(60, durSec) * 1000);
      }

      const rruleProp = vevent.getFirstProperty('rrule');
      const rrule = rruleProp ? String(rruleProp.getFirstValue() || '').trim() : '';

      const status = String(vevent.getFirstPropertyValue('status') || '').toUpperCase();
      const xMaybe = String(vevent.getFirstPropertyValue('x-hoi-maybe') || '').toUpperCase();
      const xCircled = String(vevent.getFirstPropertyValue('x-hoi-circled') || '').toUpperCase();
      const xCountdown = String(vevent.getFirstPropertyValue('x-hoi-countdown') || '').toUpperCase();

      const orgProp = vevent.getFirstProperty('organizer');
      const organizerEmail = orgProp
        ? String(orgProp.getFirstValue() || '').replace(/^mailto:/i, '').trim().toLowerCase()
        : '';
      const organizerName = orgProp ? String(orgProp.getParameter('cn') || '').trim() : '';

      const attendees: IcsAttendee[] = vevent.getAllProperties('attendee').map((attProp) => ({
        email: String(attProp.getFirstValue() || '').replace(/^mailto:/i, '').trim().toLowerCase(),
        name: String(attProp.getParameter('cn') || '').trim() || undefined,
        partstat: String(attProp.getParameter('partstat') || 'NEEDS-ACTION').toUpperCase(),
        role: String(attProp.getParameter('role') || 'REQ-PARTICIPANT').toUpperCase(),
      })).filter((a) => a.email.includes('@'));

      results.push({
        uid: String(event.uid || '').trim(),
        method,
        title,
        notes: String(event.description || '').trim(),
        location: String(event.location || '').trim(),
        start_at: startConv.date.toISOString(),
        end_at: endAt.toISOString(),
        all_day: startConv.allDay,
        timezone: startConv.timezone,
        rrule,
        is_maybe: status === 'TENTATIVE' || xMaybe === 'TRUE',
        is_circled: xCircled === 'TRUE',
        show_countdown: xCountdown === 'TRUE',
        organizer_email: organizerEmail,
        organizer_name: organizerName,
        attendees,
      });
    }
  } catch {
    return results;
  }

  return results;
}

/**
 * Expands an RFC 5545 RRULE within [rangeStart, rangeEnd] using ical.js.
 */
export function expandRruleOccurrences(
  startIso: string,
  endIso: string,
  rruleStr: string,
  rangeStart: Date,
  rangeEnd: Date,
  maxOccurrences = 200
): Array<{ start_at: string; end_at: string }> {
  const cleanRule = rruleStr.replace(/^RRULE:/i, '').trim();
  if (!cleanRule) return [];

  const startDate = new Date(startIso);
  const endDate = new Date(endIso);
  const durationMs = Math.max(0, endDate.getTime() - startDate.getTime());

  try {
    const recur = ICAL.Recur.fromString(cleanRule);
    const dtstart = ICAL.Time.fromJSDate(startDate, true);
    const iter = recur.iterator(dtstart);
    const occurrences: Array<{ start_at: string; end_at: string }> = [];

    let safety = 0;
    let next = iter.next();
    while (next && safety < 2000 && occurrences.length < maxOccurrences) {
      safety++;
      const occStart = next.toJSDate();
      if (occStart > rangeEnd) break;
      const occEnd = new Date(occStart.getTime() + durationMs);
      if (occEnd >= rangeStart) {
        occurrences.push({
          start_at: occStart.toISOString(),
          end_at: occEnd.toISOString(),
        });
      }
      next = iter.next();
    }
    return occurrences;
  } catch {
    return [];
  }
}

