export interface ParsedQuickEvent {
  title: string;
  start_at: string;
  end_at: string;
  all_day: boolean;
  is_maybe: boolean;
  is_circled: boolean;
}

export interface IcsEventInput {
  id: string;
  title: string;
  notes?: string;
  location?: string;
  start_at: string;
  end_at: string;
  all_day: boolean;
  is_maybe?: boolean;
  recurrence?: string;
}

export interface ParsedIcsEvent {
  title: string;
  notes: string;
  location: string;
  start_at: string;
  end_at: string;
  all_day: boolean;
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
    lines.push(`UID:${ev.id}@hoi.local`);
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
    if (ev.is_maybe) lines.push('STATUS:TENTATIVE');
    if (ev.recurrence === 'weekly') lines.push('RRULE:FREQ=WEEKLY');
    if (ev.recurrence === 'monthly') lines.push('RRULE:FREQ=MONTHLY');
    if (ev.recurrence === 'yearly') lines.push('RRULE:FREQ=YEARLY');
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

function unescapeIcsText(str: string): string {
  return str
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function parseIcsDateValue(raw: string): { date: Date; allDay: boolean } | null {
  const clean = raw.trim();
  // YYYYMMDD (all-day)
  const dOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(clean);
  if (dOnly) {
    return {
      date: new Date(Number(dOnly[1]), Number(dOnly[2]) - 1, Number(dOnly[3]), 0, 0, 0, 0),
      allDay: true,
    };
  }
  // YYYYMMDDTHHMMSSZ or local YYYYMMDDTHHMMSS
  const dt = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i.exec(clean);
  if (dt) {
    const [, y, mo, d, h, mi, s, z] = dt;
    if (z) {
      return {
        date: new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s))),
        allDay: false,
      };
    }
    return {
      date: new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)),
      allDay: false,
    };
  }
  return null;
}

/**
 * Parses RFC 5545 .ics VEVENT blocks (handles line unfolding per RFC 5545 Section 3.1).
 */
export function parseIcsEvents(icsText: string): ParsedIcsEvent[] {
  const unfolded = icsText.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
  const blocks = unfolded.split(/BEGIN:VEVENT/i).slice(1);
  const results: ParsedIcsEvent[] = [];

  for (const rawBlock of blocks) {
    const block = rawBlock.split(/END:VEVENT/i)[0] || '';
    const lines = block.split(/\r?\n/);
    let title = '';
    let notes = '';
    let location = '';
    let startParsed: { date: Date; allDay: boolean } | null = null;
    let endParsed: { date: Date; allDay: boolean } | null = null;

    for (const line of lines) {
      const idx = line.indexOf(':');
      if (idx === -1) continue;
      const key = line.slice(0, idx).toUpperCase();
      const val = line.slice(idx + 1);

      if (key === 'SUMMARY' || key.startsWith('SUMMARY;')) {
        title = unescapeIcsText(val);
      } else if (key === 'DESCRIPTION' || key.startsWith('DESCRIPTION;')) {
        notes = unescapeIcsText(val);
      } else if (key === 'LOCATION' || key.startsWith('LOCATION;')) {
        location = unescapeIcsText(val);
      } else if (key === 'DTSTART' || key.startsWith('DTSTART;')) {
        startParsed = parseIcsDateValue(val);
      } else if (key === 'DTEND' || key.startsWith('DTEND;')) {
        endParsed = parseIcsDateValue(val);
      }
    }

    if (!title || !startParsed) continue;

    let endAt: Date;
    if (endParsed) {
      if (startParsed.allDay && endParsed.allDay) {
        // RFC 5545 DTEND for VALUE=DATE is exclusive -> convert to inclusive end-of-day
        const inclusive = addDays(endParsed.date, -1);
        endAt = new Date(
          inclusive.getFullYear(),
          inclusive.getMonth(),
          inclusive.getDate(),
          23,
          59,
          59,
          0
        );
        if (endAt < startParsed.date) {
          endAt = new Date(
            startParsed.date.getFullYear(),
            startParsed.date.getMonth(),
            startParsed.date.getDate(),
            23,
            59,
            59,
            0
          );
        }
      } else {
        endAt = endParsed.date;
      }
    } else if (startParsed.allDay) {
      endAt = new Date(
        startParsed.date.getFullYear(),
        startParsed.date.getMonth(),
        startParsed.date.getDate(),
        23,
        59,
        59,
        0
      );
    } else {
      endAt = new Date(startParsed.date.getTime() + 60 * 60 * 1000);
    }

    results.push({
      title,
      notes,
      location,
      start_at: startParsed.date.toISOString(),
      end_at: endAt.toISOString(),
      all_day: startParsed.allDay,
    });
  }

  return results;
}
