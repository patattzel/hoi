import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Response, Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { DbClient } from '../db/client.js';
import { config } from '../config.js';
import { AuthedRequest } from '../services/auth.js';
import { encryptSecret } from '../services/crypto.js';
import {
  discoverCaldavCalendars,
  pushEventToCaldav,
  syncCaldavCalendar,
} from '../services/caldavClient.js';
import {
  addDays,
  buildImipReplyIcs,
  expandRruleOccurrences,
  generateIcsFeed,
  getMondayOfWeek,
  parseDateKey,
  parseIcsEvents,
  parseQuickEventInput,
  toDateKey,
} from '../services/calendarUtils.js';
import { sendOutboundEmail } from '../services/smtpSender.js';

export interface CalendarRow {
  id: string;
  user_id: string;
  name: string;
  color: string;
  visible: boolean;
  is_default: boolean;
  position: number;
}

export interface CalendarEventRow {
  id: string;
  calendar_id: string;
  calendar_name?: string;
  calendar_color?: string;
  thread_id: string | null;
  thread_subject?: string | null;
  title: string;
  notes: string;
  location: string;
  start_at: string;
  end_at: string;
  all_day: boolean;
  is_maybe: boolean;
  is_circled: boolean;
  show_countdown: boolean;
  recurrence: 'none' | 'weekly' | 'monthly' | 'yearly';
  is_occurrence?: boolean;
  source_event_id?: string;
}

export async function ensureDefaultCalendars(
  db: DbClient,
  userId: string
): Promise<CalendarRow[]> {
  const existing = await db.query<CalendarRow>(
    `SELECT id, user_id, name, color, visible, is_default, position
     FROM calendars WHERE user_id = $1 ORDER BY position ASC, created_at ASC`,
    [userId]
  );
  if (existing.rows.length > 0) return existing.rows;

  const defaults = [
    { name: 'Persönlich', color: '#1d4ed8', isDefault: true, pos: 0 },
    { name: 'Arbeit', color: '#246a49', isDefault: false, pos: 1 },
    { name: 'Reisen & Highlights', color: '#b85d14', isDefault: false, pos: 2 },
  ];

  const created: CalendarRow[] = [];
  for (const item of defaults) {
    const id = uuidv4();
    const res = await db.query<CalendarRow>(
      `INSERT INTO calendars (id, user_id, name, color, visible, is_default, position)
       VALUES ($1, $2, $3, $4, TRUE, $5, $6)
       RETURNING id, user_id, name, color, visible, is_default, position`,
      [id, userId, item.name, item.color, item.isDefault, item.pos]
    );
    created.push(res.rows[0]);
  }
  return created;
}

function expandRecurringEvents(
  events: CalendarEventRow[],
  rangeStart: Date,
  rangeEnd: Date
): CalendarEventRow[] {
  const out: CalendarEventRow[] = [];

  for (const ev of events) {
    const evStart = new Date(ev.start_at);
    const evEnd = new Date(ev.end_at);
    const durationMs = Math.max(60_000, evEnd.getTime() - evStart.getTime());

    if (ev.recurrence === 'none') {
      if (evEnd >= rangeStart && evStart <= rangeEnd) {
        out.push(ev);
      }
      continue;
    }

    // Generate recurring occurrences overlapping [rangeStart, rangeEnd]
    if (ev.recurrence === 'yearly') {
      const startYear = Math.max(evStart.getFullYear(), rangeStart.getFullYear() - 1);
      const endYear = rangeEnd.getFullYear() + 1;
      for (let y = startYear; y <= endYear; y++) {
        const occStart = new Date(evStart.getTime());
        occStart.setFullYear(y);
        const occEnd = new Date(occStart.getTime() + durationMs);
        if (occEnd >= rangeStart && occStart <= rangeEnd) {
          out.push({
            ...ev,
            id: y === evStart.getFullYear() ? ev.id : `${ev.id}::${y}`,
            source_event_id: ev.id,
            is_occurrence: y !== evStart.getFullYear(),
            start_at: occStart.toISOString(),
            end_at: occEnd.toISOString(),
          });
        }
      }
    } else if (ev.recurrence === 'monthly') {
      let cur = new Date(evStart.getTime());
      let safety = 0;
      while (cur <= rangeEnd && safety < 120) {
        const occEnd = new Date(cur.getTime() + durationMs);
        if (occEnd >= rangeStart) {
          const same = cur.getTime() === evStart.getTime();
          out.push({
            ...ev,
            id: same ? ev.id : `${ev.id}::${toDateKey(cur)}`,
            source_event_id: ev.id,
            is_occurrence: !same,
            start_at: cur.toISOString(),
            end_at: occEnd.toISOString(),
          });
        }
        cur = new Date(cur.getTime());
        cur.setMonth(cur.getMonth() + 1);
        safety++;
      }
    } else if (ev.recurrence === 'weekly') {
      let cur = new Date(evStart.getTime());
      if (cur < rangeStart) {
        const diffWeeks = Math.floor(
          (rangeStart.getTime() - cur.getTime()) / (7 * 24 * 60 * 60 * 1000)
        );
        if (diffWeeks > 0) cur = addDays(cur, diffWeeks * 7);
      }
      let safety = 0;
      while (cur <= rangeEnd && safety < 60) {
        const occEnd = new Date(cur.getTime() + durationMs);
        if (occEnd >= rangeStart) {
          const same = cur.getTime() === evStart.getTime();
          out.push({
            ...ev,
            id: same ? ev.id : `${ev.id}::${toDateKey(cur)}`,
            source_event_id: ev.id,
            is_occurrence: !same,
            start_at: cur.toISOString(),
            end_at: occEnd.toISOString(),
          });
        }
        cur = addDays(cur, 7);
        safety++;
      }
    }
  }

  out.sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime());
  return out;
}

export function createCalendarRouter(db: DbClient): Router {
  const router = Router();

  // =========================================================================
  // OVERVIEW (Day, Week, or Linear Year View + Habits + Sometime This Week + Time Track)
  // =========================================================================
  router.get('/overview', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const view = String(req.query.view || 'week');
      const dateParam = String(req.query.date || toDateKey(new Date()));
      const anchor = parseDateKey(dateParam);
      const calendars = await ensureDefaultCalendars(db, userId);

      const weekMonday = getMondayOfWeek(anchor);
      const weekSunday = addDays(weekMonday, 6);
      const weekStartKey = toDateKey(weekMonday);
      const weekEndKey = toDateKey(weekSunday);

      let rangeStart: Date;
      let rangeEnd: Date;
      if (view === 'day') {
        rangeStart = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate(), 0, 0, 0, 0);
        rangeEnd = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate(), 23, 59, 59, 999);
      } else if (view === 'year') {
        rangeStart = new Date(anchor.getFullYear(), 0, 1, 0, 0, 0, 0);
        rangeEnd = new Date(anchor.getFullYear(), 11, 31, 23, 59, 59, 999);
      } else {
        rangeStart = new Date(
          weekMonday.getFullYear(),
          weekMonday.getMonth(),
          weekMonday.getDate(),
          0,
          0,
          0,
          0
        );
        rangeEnd = new Date(
          weekSunday.getFullYear(),
          weekSunday.getMonth(),
          weekSunday.getDate(),
          23,
          59,
          59,
          999
        );
      }

      const [eventsRes, dayMetaRes, todosRes, habitsRes, habitLogsRes, timeRes] = await Promise.all([
        db.query<CalendarEventRow>(
          `SELECT e.id, e.calendar_id, c.name AS calendar_name, c.color AS calendar_color,
                  e.thread_id, t.subject AS thread_subject,
                  e.title, e.notes, e.location, e.start_at, e.end_at,
                  e.all_day, e.is_maybe, e.is_circled, e.show_countdown, e.recurrence
           FROM calendar_events e
           JOIN calendars c ON c.id = e.calendar_id
           LEFT JOIN threads t ON t.id = e.thread_id
           WHERE e.user_id = $1 AND c.visible = TRUE
           ORDER BY e.start_at ASC`,
          [userId]
        ),
        db.query<{ day_date: string; label: string; journal: string }>(
          `SELECT day_date, label, journal
           FROM calendar_day_meta
           WHERE user_id = $1 AND day_date >= $2 AND day_date <= $3`,
          [userId, toDateKey(rangeStart), toDateKey(rangeEnd)]
        ),
        db.query<{
          id: string;
          week_start: string;
          title: string;
          completed: boolean;
          position: number;
          created_at: string;
        }>(
          `SELECT id, week_start, title, completed, position, created_at
           FROM calendar_weekly_todos
           WHERE user_id = $1
             AND (week_start = $2 OR (week_start < $2 AND completed = FALSE))
           ORDER BY completed ASC, position ASC, created_at ASC`,
          [userId, weekStartKey]
        ),
        db.query<{ id: string; name: string; emoji: string; color: string; position: number }>(
          `SELECT id, name, emoji, color, position
           FROM calendar_habits
           WHERE user_id = $1
           ORDER BY position ASC, created_at ASC`,
          [userId]
        ),
        db.query<{ habit_id: string; day_date: string }>(
          `SELECT habit_id, day_date
           FROM calendar_habit_logs
           WHERE user_id = $1 AND day_date >= $2 AND day_date <= $3`,
          [userId, weekStartKey, weekEndKey]
        ),
        db.query<{
          id: string;
          title: string;
          category: string;
          started_at: string;
          ended_at: string | null;
          notes: string;
        }>(
          `SELECT id, title, category, started_at, ended_at, notes
           FROM calendar_time_entries
           WHERE user_id = $1
             AND (ended_at IS NULL OR (started_at >= $2 AND started_at <= $3))
           ORDER BY started_at ASC`,
          [userId, rangeStart.toISOString(), rangeEnd.toISOString()]
        ),
      ]);

      const expanded = expandRecurringEvents(eventsRes.rows, rangeStart, rangeEnd);

      // Compute active upcoming Countdowns (HEY Calendar signature!)
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const nextYearEnd = addDays(todayStart, 365);
      const countdownCandidates = expandRecurringEvents(
        eventsRes.rows.filter((e) => e.show_countdown),
        todayStart,
        nextYearEnd
      );
      const countdowns = countdownCandidates
        .map((ev) => {
          const evDay = new Date(ev.start_at);
          evDay.setHours(0, 0, 0, 0);
          const daysUntil = Math.round(
            (evDay.getTime() - todayStart.getTime()) / (24 * 60 * 60 * 1000)
          );
          return {
            id: ev.id,
            title: ev.title,
            start_at: ev.start_at,
            calendar_color: ev.calendar_color || '#1d4ed8',
            days_until: daysUntil,
          };
        })
        .filter((c) => c.days_until >= 0)
        .slice(0, 5);

      const dayMeta: Record<string, { label: string; journal: string }> = {};
      for (const row of dayMetaRes.rows) {
        dayMeta[row.day_date] = { label: row.label, journal: row.journal };
      }

      const weeklyTodos = todosRes.rows.map((item) => ({
        ...item,
        carried_over: item.week_start < weekStartKey && !item.completed,
      }));

      res.json({
        view,
        date: toDateKey(anchor),
        weekStart: weekStartKey,
        calendars,
        events: expanded,
        countdowns,
        dayMeta,
        weeklyTodos,
        habits: habitsRes.rows,
        habitLogs: habitLogsRes.rows,
        timeEntries: timeRes.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // CALENDARS (Sub-calendars / Layers)
  // =========================================================================
  router.post('/calendars', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const name = String(req.body?.name || '').trim();
      const color = String(req.body?.color || '#1d4ed8');
      if (!name) {
        res.status(400).json({ error: 'Kalendername erforderlich' });
        return;
      }
      const posRes = await db.query<{ next_pos: number }>(
        `SELECT COALESCE(MAX(position), -1)::int + 1 AS next_pos FROM calendars WHERE user_id = $1`,
        [userId]
      );
      const created = await db.query<CalendarRow>(
        `INSERT INTO calendars (id, user_id, name, color, visible, is_default, position)
         VALUES ($1, $2, $3, $4, TRUE, FALSE, $5)
         RETURNING id, user_id, name, color, visible, is_default, position`,
        [uuidv4(), userId, name.slice(0, 80), color, posRes.rows[0]?.next_pos ?? 0]
      );
      res.status(201).json({ calendar: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/calendars/:id', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const b = req.body || {};
      const sets: string[] = [];
      const params: unknown[] = [];

      if (typeof b.visible === 'boolean') {
        params.push(b.visible);
        sets.push(`visible = $${params.length}`);
      }
      if (typeof b.name === 'string' && b.name.trim()) {
        params.push(b.name.trim().slice(0, 80));
        sets.push(`name = $${params.length}`);
      }
      if (typeof b.color === 'string' && b.color.trim()) {
        params.push(b.color.trim());
        sets.push(`color = $${params.length}`);
      }
      if (sets.length === 0) {
        res.status(400).json({ error: 'Keine Änderungen angegeben' });
        return;
      }
      params.push(req.params.id, userId);
      const updated = await db.query<CalendarRow>(
        `UPDATE calendars SET ${sets.join(', ')}
         WHERE id = $${params.length - 1} AND user_id = $${params.length}
         RETURNING id, user_id, name, color, visible, is_default, position`,
        params
      );
      if (updated.rows.length === 0) {
        res.status(404).json({ error: 'Kalender nicht gefunden' });
        return;
      }
      res.json({ calendar: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // EVENTS (Structured OR Natural-Language quickText)
  // =========================================================================
  router.post('/events', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const calendars = await ensureDefaultCalendars(db, userId);
      const defaultCalId = (calendars.find((c) => c.is_default) || calendars[0]).id;
      const b = req.body || {};

      let title = String(b.title || '').trim();
      let startAt = b.start_at ? new Date(String(b.start_at)).toISOString() : '';
      let endAt = b.end_at ? new Date(String(b.end_at)).toISOString() : '';
      let allDay = Boolean(b.all_day);
      let isMaybe = Boolean(b.is_maybe);
      let isCircled = Boolean(b.is_circled);

      if (typeof b.quickText === 'string' && b.quickText.trim()) {
        const refDate = b.referenceDate ? parseDateKey(String(b.referenceDate)) : new Date();
        const parsed = parseQuickEventInput(b.quickText, refDate);
        title = title || parsed.title;
        startAt = startAt || parsed.start_at;
        endAt = endAt || parsed.end_at;
        allDay = b.all_day !== undefined ? Boolean(b.all_day) : parsed.all_day;
        isMaybe = b.is_maybe !== undefined ? Boolean(b.is_maybe) : parsed.is_maybe;
        isCircled = b.is_circled !== undefined ? Boolean(b.is_circled) : parsed.is_circled;
      }

      if (!title || !startAt) {
        res.status(400).json({ error: 'Titel und Startzeit erforderlich' });
        return;
      }
      if (!endAt) {
        const s = new Date(startAt);
        endAt = allDay
          ? new Date(s.getFullYear(), s.getMonth(), s.getDate(), 23, 59, 59, 0).toISOString()
          : new Date(s.getTime() + 60 * 60 * 1000).toISOString();
      }

      const calendarId =
        b.calendar_id && calendars.some((c) => c.id === b.calendar_id)
          ? String(b.calendar_id)
          : defaultCalId;
      const threadId = b.thread_id ? String(b.thread_id) : null;
      const recurrence = ['none', 'weekly', 'monthly', 'yearly'].includes(String(b.recurrence))
        ? String(b.recurrence)
        : 'none';

      const created = await db.query(
        `INSERT INTO calendar_events (
           id, user_id, calendar_id, thread_id, title, notes, location,
           start_at, end_at, all_day, is_maybe, is_circled, show_countdown, recurrence
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         RETURNING *`,
        [
          uuidv4(),
          userId,
          calendarId,
          threadId,
          title.slice(0, 200),
          String(b.notes || ''),
          String(b.location || ''),
          startAt,
          endAt,
          allDay,
          isMaybe,
          isCircled,
          Boolean(b.show_countdown),
          recurrence,
        ]
      );
      res.status(201).json({ event: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/events/:id', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const rawId = String(req.params.id).split('::')[0];
      const b = req.body || {};
      const sets: string[] = [];
      const params: unknown[] = [];

      const assign = (col: string, val: unknown) => {
        params.push(val);
        sets.push(`${col} = $${params.length}`);
      };

      if (typeof b.title === 'string' && b.title.trim()) assign('title', b.title.trim().slice(0, 200));
      if (typeof b.notes === 'string') assign('notes', b.notes);
      if (typeof b.location === 'string') assign('location', b.location);
      if (typeof b.calendar_id === 'string' && b.calendar_id) assign('calendar_id', b.calendar_id);
      if (b.start_at) assign('start_at', new Date(String(b.start_at)).toISOString());
      if (b.end_at) assign('end_at', new Date(String(b.end_at)).toISOString());
      if (typeof b.all_day === 'boolean') assign('all_day', b.all_day);
      if (typeof b.is_maybe === 'boolean') assign('is_maybe', b.is_maybe);
      if (typeof b.is_circled === 'boolean') assign('is_circled', b.is_circled);
      if (typeof b.show_countdown === 'boolean') assign('show_countdown', b.show_countdown);
      if (
        typeof b.recurrence === 'string' &&
        ['none', 'weekly', 'monthly', 'yearly'].includes(b.recurrence)
      ) {
        assign('recurrence', b.recurrence);
      }

      if (sets.length === 0) {
        res.status(400).json({ error: 'Keine Änderungen angegeben' });
        return;
      }

      sets.push('updated_at = NOW()');
      params.push(rawId, userId);

      const updated = await db.query(
        `UPDATE calendar_events SET ${sets.join(', ')}
         WHERE id = $${params.length - 1} AND user_id = $${params.length}
         RETURNING *`,
        params
      );
      if (updated.rows.length === 0) {
        res.status(404).json({ error: 'Termin nicht gefunden' });
        return;
      }
      res.json({ event: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/events/:id', async (req: AuthedRequest, res, next) => {
    try {
      const rawId = String(req.params.id).split('::')[0];
      await db.query(`DELETE FROM calendar_events WHERE id = $1 AND user_id = $2`, [
        rawId,
        req.user!.id,
      ]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // DAY META (Day Labels & Daily Journal)
  // =========================================================================
  router.put('/days/:date', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const dayDate = String(req.params.date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dayDate)) {
        res.status(400).json({ error: 'Ungültiges Datumsformat (YYYY-MM-DD)' });
        return;
      }
      const existing = await db.query<{ id: string; label: string; journal: string }>(
        `SELECT id, label, journal FROM calendar_day_meta WHERE user_id = $1 AND day_date = $2`,
        [userId, dayDate]
      );
      const nextLabel =
        req.body?.label !== undefined
          ? String(req.body.label).trim().slice(0, 80)
          : existing.rows[0]?.label || '';
      const nextJournal =
        req.body?.journal !== undefined
          ? String(req.body.journal)
          : existing.rows[0]?.journal || '';

      if (existing.rows.length > 0) {
        await db.query(
          `UPDATE calendar_day_meta SET label = $1, journal = $2, updated_at = NOW()
           WHERE id = $3`,
          [nextLabel, nextJournal, existing.rows[0].id]
        );
      } else {
        await db.query(
          `INSERT INTO calendar_day_meta (id, user_id, day_date, label, journal)
           VALUES ($1, $2, $3, $4, $5)`,
          [uuidv4(), userId, dayDate, nextLabel, nextJournal]
        );
      }

      res.json({ day_date: dayDate, label: nextLabel, journal: nextJournal });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // SOMETIME THIS WEEK (Flexible Weekly Tasks with Carry-Over + Schedule-to-Day)
  // =========================================================================
  router.post('/weekly-todos', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const title = String(req.body?.title || '').trim();
      const weekStart = String(req.body?.week_start || toDateKey(getMondayOfWeek(new Date())));
      if (!title) {
        res.status(400).json({ error: 'Aufgabe darf nicht leer sein' });
        return;
      }
      const posRes = await db.query<{ next_pos: number }>(
        `SELECT COALESCE(MAX(position), -1)::int + 1 AS next_pos
         FROM calendar_weekly_todos WHERE user_id = $1 AND week_start = $2`,
        [userId, weekStart]
      );
      const created = await db.query(
        `INSERT INTO calendar_weekly_todos (id, user_id, week_start, title, completed, position)
         VALUES ($1, $2, $3, $4, FALSE, $5)
         RETURNING *`,
        [uuidv4(), userId, weekStart, title.slice(0, 200), posRes.rows[0]?.next_pos ?? 0]
      );
      res.status(201).json({ todo: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/weekly-todos/:id', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const b = req.body || {};
      const sets: string[] = [];
      const params: unknown[] = [];

      if (typeof b.completed === 'boolean') {
        params.push(b.completed);
        sets.push(`completed = $${params.length}`);
      }
      if (typeof b.title === 'string' && b.title.trim()) {
        params.push(b.title.trim().slice(0, 200));
        sets.push(`title = $${params.length}`);
      }
      if (typeof b.week_start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.week_start)) {
        params.push(b.week_start);
        sets.push(`week_start = $${params.length}`);
      }
      if (sets.length === 0) {
        res.status(400).json({ error: 'Keine Änderungen angegeben' });
        return;
      }
      params.push(req.params.id, userId);
      const updated = await db.query(
        `UPDATE calendar_weekly_todos SET ${sets.join(', ')}
         WHERE id = $${params.length - 1} AND user_id = $${params.length}
         RETURNING *`,
        params
      );
      if (updated.rows.length === 0) {
        res.status(404).json({ error: 'Aufgabe nicht gefunden' });
        return;
      }
      res.json({ todo: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/weekly-todos/:id', async (req: AuthedRequest, res, next) => {
    try {
      await db.query(`DELETE FROM calendar_weekly_todos WHERE id = $1 AND user_id = $2`, [
        req.params.id,
        req.user!.id,
      ]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Promote a "Sometime This Week" task onto a concrete day (marks todo complete & creates event)
  router.post('/weekly-todos/:id/schedule', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const todoRes = await db.query<{ id: string; title: string }>(
        `SELECT id, title FROM calendar_weekly_todos WHERE id = $1 AND user_id = $2`,
        [req.params.id, userId]
      );
      if (todoRes.rows.length === 0) {
        res.status(404).json({ error: 'Aufgabe nicht gefunden' });
        return;
      }

      const dayKey = String(req.body?.day_date || toDateKey(new Date()));
      const hour = Number(req.body?.hour ?? 10);
      const allDay = Boolean(req.body?.all_day);
      const day = parseDateKey(dayKey);

      const startAt = allDay
        ? new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, 0, 0, 0)
        : new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, 0, 0, 0);
      const endAt = allDay
        ? new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59, 0)
        : new Date(startAt.getTime() + 60 * 60 * 1000);

      const calendars = await ensureDefaultCalendars(db, userId);
      const defaultCalId = (calendars.find((c) => c.is_default) || calendars[0]).id;

      const created = await db.query(
        `INSERT INTO calendar_events (
           id, user_id, calendar_id, title, start_at, end_at, all_day
         ) VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [
          uuidv4(),
          userId,
          defaultCalId,
          todoRes.rows[0].title,
          startAt.toISOString(),
          endAt.toISOString(),
          allDay,
        ]
      );

      await db.query(
        `UPDATE calendar_weekly_todos SET completed = TRUE WHERE id = $1 AND user_id = $2`,
        [req.params.id, userId]
      );

      res.status(201).json({ event: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // HABITS (Icon-based Daily Rhythm Check-in)
  // =========================================================================
  router.post('/habits', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const name = String(req.body?.name || '').trim();
      const emoji = String(req.body?.emoji || '✓').trim().slice(0, 8);
      const color = String(req.body?.color || '#246a49');
      if (!name) {
        res.status(400).json({ error: 'Habit-Name erforderlich' });
        return;
      }
      const posRes = await db.query<{ next_pos: number }>(
        `SELECT COALESCE(MAX(position), -1)::int + 1 AS next_pos FROM calendar_habits WHERE user_id = $1`,
        [userId]
      );
      const created = await db.query(
        `INSERT INTO calendar_habits (id, user_id, name, emoji, color, position)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [uuidv4(), userId, name.slice(0, 60), emoji, color, posRes.rows[0]?.next_pos ?? 0]
      );
      res.status(201).json({ habit: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/habits/:id', async (req: AuthedRequest, res, next) => {
    try {
      await db.query(`DELETE FROM calendar_habits WHERE id = $1 AND user_id = $2`, [
        req.params.id,
        req.user!.id,
      ]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/habits/:id/toggle', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const habitId = req.params.id;
      const dayDate = String(req.body?.day_date || toDateKey(new Date()));

      const existing = await db.query<{ id: string }>(
        `SELECT id FROM calendar_habit_logs WHERE user_id = $1 AND habit_id = $2 AND day_date = $3`,
        [userId, habitId, dayDate]
      );

      if (existing.rows.length > 0) {
        await db.query(`DELETE FROM calendar_habit_logs WHERE id = $1`, [existing.rows[0].id]);
        res.json({ completed: false, day_date: dayDate });
      } else {
        await db.query(
          `INSERT INTO calendar_habit_logs (id, user_id, habit_id, day_date)
           VALUES ($1, $2, $3, $4)`,
          [uuidv4(), userId, habitId, dayDate]
        );
        res.json({ completed: true, day_date: dayDate });
      }
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // ONE-TAP TIME TRACKER (HEY Calendar signature)
  // =========================================================================
  router.post('/time/start', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const title = String(req.body?.title || 'Fokus-Session').trim().slice(0, 140);
      const category = String(req.body?.category || 'Fokus').trim().slice(0, 40);

      // Stop any previous running timer cleanly
      await db.query(
        `UPDATE calendar_time_entries SET ended_at = NOW()
         WHERE user_id = $1 AND ended_at IS NULL`,
        [userId]
      );

      const created = await db.query(
        `INSERT INTO calendar_time_entries (id, user_id, title, category, started_at, notes)
         VALUES ($1, $2, $3, $4, NOW(), $5)
         RETURNING *`,
        [uuidv4(), userId, title, category, String(req.body?.notes || '')]
      );
      res.status(201).json({ entry: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.post('/time/:id/stop', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const title = typeof req.body?.title === 'string' ? req.body.title.trim() : null;
      const updated = await db.query(
        `UPDATE calendar_time_entries
         SET ended_at = NOW(),
             title = COALESCE($1, title)
         WHERE id = $2 AND user_id = $3
         RETURNING *`,
        [title || null, req.params.id, userId]
      );
      if (updated.rows.length === 0) {
        res.status(404).json({ error: 'Zeiteintrag nicht gefunden' });
        return;
      }
      res.json({ entry: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/time/:id', async (req: AuthedRequest, res, next) => {
    try {
      await db.query(`DELETE FROM calendar_time_entries WHERE id = $1 AND user_id = $2`, [
        req.params.id,
        req.user!.id,
      ]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // RFC 5545 .ICS FEED EXPORT & IMPORT (Direct Email Invite Bridge!)
  // =========================================================================
  router.get('/feed.ics', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const eventsRes = await db.query<CalendarEventRow>(
        `SELECT e.id, e.title, e.notes, e.location, e.start_at, e.end_at,
                e.all_day, e.is_maybe, e.recurrence
         FROM calendar_events e
         JOIN calendars c ON c.id = e.calendar_id
         WHERE e.user_id = $1 AND c.visible = TRUE
         ORDER BY e.start_at ASC`,
        [userId]
      );

      const ics = generateIcsFeed(eventsRes.rows, `${req.user!.display_name} — HOI Calendar`);
      res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
      res.setHeader('Content-Disposition', 'inline; filename="hoi-calendar.ics"');
      res.send(ics);
    } catch (err) {
      next(err);
    }
  });

  router.post('/import-ics', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      let icsText = String(req.body?.icsText || '');
      let threadId: string | null = req.body?.threadId ? String(req.body.threadId) : null;

      if (!icsText && req.body?.attachmentId) {
        const attRes = await db.query<{ storage_path: string; thread_id: string }>(
          `SELECT storage_path, thread_id FROM attachments WHERE id = $1 AND user_id = $2`,
          [String(req.body.attachmentId), userId]
        );
        if (attRes.rows.length === 0) {
          res.status(404).json({ error: 'Anhang nicht gefunden' });
          return;
        }
        const rawPath = attRes.rows[0].storage_path;
        const fullPath = path.isAbsolute(rawPath)
          ? rawPath
          : path.join(config.attachmentsDir, rawPath);
        icsText = await fs.readFile(fullPath, 'utf8');
        threadId = threadId || attRes.rows[0].thread_id;
      }

      const parsed = parseIcsEvents(icsText);
      if (parsed.length === 0) {
        res.status(400).json({ error: 'Keine gültigen Kalendereinträge (.ics) gefunden' });
        return;
      }

      const calendars = await ensureDefaultCalendars(db, userId);
      const defaultCalId = (calendars.find((c) => c.is_default) || calendars[0]).id;
      const imported: unknown[] = [];

      for (const ev of parsed) {
        const legacyRecurrence = ev.rrule.includes('FREQ=WEEKLY')
          ? 'weekly'
          : ev.rrule.includes('FREQ=MONTHLY')
          ? 'monthly'
          : ev.rrule.includes('FREQ=YEARLY')
          ? 'yearly'
          : 'none';
        const created = await db.query(
          `INSERT INTO calendar_events (
             id, user_id, calendar_id, thread_id, title, notes, location,
             start_at, end_at, all_day, is_maybe, is_circled, show_countdown,
             recurrence, rrule, timezone, ical_uid, organizer_email, attendees_json
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
           RETURNING *`,
          [
            uuidv4(),
            userId,
            defaultCalId,
            threadId,
            ev.title.slice(0, 200),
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
            ev.uid,
            ev.organizer_email,
            JSON.stringify(ev.attendees),
          ]
        );
        imported.push(created.rows[0]);
      }

      res.status(201).json({ ok: true, count: imported.length, events: imported });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // SUBSCRIBABLE TOKEN FEED URL (Works in Apple Calendar, iPhone, Thunderbird)
  // =========================================================================
  router.get('/feed-token', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const row = await db.query<{ calendar_feed_token: string | null }>(
        `SELECT calendar_feed_token FROM users WHERE id = $1 LIMIT 1`,
        [userId]
      );
      let token = row.rows[0]?.calendar_feed_token || '';
      if (!token) {
        token = crypto.randomBytes(24).toString('base64url');
        await db.query(`UPDATE users SET calendar_feed_token = $1 WHERE id = $2`, [token, userId]);
      }
      res.json({
        token,
        feedUrl: `${config.appOrigin}/api/calendar/feed/${token}.ics`,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/feed-token/rotate', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const token = crypto.randomBytes(24).toString('base64url');
      await db.query(`UPDATE users SET calendar_feed_token = $1 WHERE id = $2`, [token, userId]);
      res.json({
        token,
        feedUrl: `${config.appOrigin}/api/calendar/feed/${token}.ics`,
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // CALDAV INTEGRATION (RFC 4791 — kalender.tzel.ch, Cloudron, Radicale, etc.)
  // =========================================================================
  router.post('/caldav/discover', async (req: AuthedRequest, res, next) => {
    try {
      const url = String(req.body?.url || '').trim();
      const username = String(req.body?.username || '').trim();
      const password = String(req.body?.password || '');
      if (!url || !/^https?:\/\//i.test(url)) {
        res.status(400).json({ error: 'Gültige CalDAV-URL (https://...) erforderlich' });
        return;
      }
      const calendars = await discoverCaldavCalendars(url, username, password);
      res.json({ ok: true, calendars });
    } catch (err) {
      next(err);
    }
  });

  router.post('/caldav/connect', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const url = String(req.body?.url || '').trim();
      const username = String(req.body?.username || '').trim();
      const password = String(req.body?.password || '');
      const name = String(req.body?.name || 'CalDAV Kalender').trim();
      const color = String(req.body?.color || '#1d4ed8').trim();
      if (!url || !/^https?:\/\//i.test(url)) {
        res.status(400).json({ error: 'Gültige CalDAV-URL erforderlich' });
        return;
      }

      const id = uuidv4();
      const encPass = password ? encryptSecret(password) : '';
      const created = await db.query(
        `INSERT INTO calendars (
           id, user_id, name, color, visible, is_default, position,
           caldav_url, caldav_username, caldav_password_enc
         ) VALUES ($1, $2, $3, $4, TRUE, FALSE, 10, $5, $6, $7)
         RETURNING id, user_id, name, color, visible, is_default, position, caldav_url, caldav_username, last_synced_at`,
        [id, userId, name, color, url, username, encPass]
      );

      let syncResult = null;
      if (req.body?.syncNow !== false) {
        try {
          syncResult = await syncCaldavCalendar(db, userId, id);
        } catch (syncErr) {
          syncResult = { error: syncErr instanceof Error ? syncErr.message : String(syncErr) };
        }
      }

      res.status(201).json({ ok: true, calendar: created.rows[0], sync: syncResult });
    } catch (err) {
      next(err);
    }
  });

  router.post('/caldav/:calendarId/sync', async (req: AuthedRequest, res, next) => {
    try {
      const result = await syncCaldavCalendar(db, req.user!.id, String(req.params.calendarId));
      res.json({ ok: true, sync: result });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // CONFLICT DETECTION & POSTRUNDE "ZEIT DAFÜR EINPLANEN" SLOT FINDER
  // =========================================================================
  router.get('/conflicts', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const start = String(req.query.start || '');
      const end = String(req.query.end || '');
      const startDate = new Date(start);
      const endDate = new Date(end);
      if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
        res.status(400).json({ error: 'Ungültiger Zeitraum (start, end ISO erforderlich)' });
        return;
      }

      const overlapping = await db.query<CalendarEventRow>(
        `SELECT e.id, e.calendar_id, c.name AS calendar_name, c.color AS calendar_color,
                e.title, e.start_at, e.end_at, e.all_day, e.location, e.is_maybe
         FROM calendar_events e
         JOIN calendars c ON c.id = e.calendar_id
         WHERE e.user_id = $1 AND c.visible = TRUE AND e.all_day = FALSE
           AND e.start_at < $3 AND e.end_at > $2
         ORDER BY e.start_at ASC`,
        [userId, startDate.toISOString(), endDate.toISOString()]
      );

      res.json({
        hasConflicts: overlapping.rows.length > 0,
        conflicts: overlapping.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/find-slot', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const durationMinutes = Math.max(10, Math.min(240, Number(req.body?.durationMinutes || 25)));
      const workStartHour = Number(req.body?.workStartHour ?? 9);
      const workEndHour = Number(req.body?.workEndHour ?? 18);
      const fromDate = req.body?.from ? new Date(String(req.body.from)) : new Date();
      const searchStart = Number.isNaN(fromDate.getTime()) ? new Date() : fromDate;
      const searchEnd = new Date(searchStart.getTime() + 7 * 24 * 60 * 60 * 1000);

      const busyRes = await db.query<{ start_at: string; end_at: string; rrule: string }>(
        `SELECT e.start_at, e.end_at, COALESCE(e.rrule, '') AS rrule
         FROM calendar_events e
         JOIN calendars c ON c.id = e.calendar_id
         WHERE e.user_id = $1 AND c.visible = TRUE AND e.all_day = FALSE
           AND ((e.start_at < $3 AND e.end_at > $2) OR COALESCE(e.rrule, '') != '')`,
        [userId, searchStart.toISOString(), searchEnd.toISOString()]
      );

      const busyIntervals: Array<{ start: number; end: number }> = [];
      for (const row of busyRes.rows) {
        if (row.rrule) {
          for (const occ of expandRruleOccurrences(row.start_at, row.end_at, row.rrule, searchStart, searchEnd)) {
            busyIntervals.push({ start: new Date(occ.start_at).getTime(), end: new Date(occ.end_at).getTime() });
          }
        } else {
          busyIntervals.push({ start: new Date(row.start_at).getTime(), end: new Date(row.end_at).getTime() });
        }
      }

      const slots: Array<{ start_at: string; end_at: string }> = [];
      const durMs = durationMinutes * 60 * 1000;
      const stepMs = 15 * 60 * 1000;

      // Round up to next 15-min boundary
      let cursor = Math.ceil(searchStart.getTime() / stepMs) * stepMs;
      while (cursor + durMs <= searchEnd.getTime() && slots.length < 5) {
        const d = new Date(cursor);
        const dayOfWeek = d.getUTCDay();
        const hour = d.getUTCHours();
        const endHour = new Date(cursor + durMs).getUTCHours() + new Date(cursor + durMs).getUTCMinutes() / 60;

        if (dayOfWeek >= 1 && dayOfWeek <= 5 && hour >= workStartHour && endHour <= workEndHour) {
          const overlaps = busyIntervals.some((b) => cursor < b.end && cursor + durMs > b.start);
          if (!overlaps) {
            slots.push({
              start_at: new Date(cursor).toISOString(),
              end_at: new Date(cursor + durMs).toISOString(),
            });
            // Jump at least 60 min so we offer distinct choices
            cursor += Math.max(durMs, 60 * 60 * 1000);
            continue;
          }
        }
        cursor += stepMs;
      }

      res.json({ durationMinutes, slots });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // END-TO-END iMIP INVITATION RSVP (METHOD:REPLY + CalDAV Write-Back)
  // =========================================================================
  router.post('/rsvp', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.user!;
      const partstat = String(req.body?.partstat || '').toUpperCase() as
        | 'ACCEPTED'
        | 'DECLINED'
        | 'TENTATIVE';
      if (!['ACCEPTED', 'DECLINED', 'TENTATIVE'].includes(partstat)) {
        res.status(400).json({ error: 'Ungültiger RSVP-Status (ACCEPTED, DECLINED, TENTATIVE)' });
        return;
      }

      let icsText = String(req.body?.icsText || '');
      const messageId = req.body?.messageId ? String(req.body.messageId) : null;
      const threadId = req.body?.threadId ? String(req.body.threadId) : null;
      const calendarId = req.body?.calendarId ? String(req.body.calendarId) : null;
      const comment = String(req.body?.comment || '').trim();

      if (!icsText && req.body?.attachmentId) {
        const attRes = await db.query<{ storage_path: string }>(
          `SELECT storage_path FROM attachments WHERE id = $1 AND user_id = $2 LIMIT 1`,
          [String(req.body.attachmentId), user.id]
        );
        if (attRes.rows[0]) {
          const rawPath = attRes.rows[0].storage_path;
          const fullPath = path.isAbsolute(rawPath)
            ? rawPath
            : path.join(config.attachmentsDir, rawPath);
          icsText = await fs.readFile(fullPath, 'utf8');
        }
      } else if (!icsText && messageId) {
        const msgRes = await db.query<{ ical_raw: string | null }>(
          `SELECT ical_raw FROM messages WHERE id = $1 AND user_id = $2 LIMIT 1`,
          [messageId, user.id]
        );
        icsText = msgRes.rows[0]?.ical_raw || '';
      }

      const parsed = parseIcsEvents(icsText);
      if (parsed.length === 0) {
        res.status(400).json({ error: 'Keine gültige Kalendereinladung gefunden' });
        return;
      }
      const invite = parsed[0];
      const uid = invite.uid || uuidv4();

      // Resolve replying identity: prefer explicit fromAddress, else matching attendee, else user.email
      const accountRes = await db.query<{ id: string; email_address: string }>(
        `SELECT id, email_address FROM mail_accounts WHERE user_id = $1`,
        [user.id]
      );
      const ownEmails = new Set([
        user.email.toLowerCase(),
        ...accountRes.rows.map((a) => a.email_address.toLowerCase()),
      ]);
      const requestedFrom = String(req.body?.fromAddress || '').trim().toLowerCase();
      const matchedAttendee = invite.attendees.find((a) => ownEmails.has(a.email.toLowerCase()));
      const replyIdentity =
        (requestedFrom && ownEmails.has(requestedFrom) ? requestedFrom : '') ||
        matchedAttendee?.email ||
        user.email;

      const replyIcs = buildImipReplyIcs({
        uid,
        summary: invite.title,
        startAt: invite.start_at,
        endAt: invite.end_at,
        allDay: invite.all_day,
        organizerEmail: invite.organizer_email || replyIdentity,
        attendeeEmail: replyIdentity,
        attendeeName: user.display_name,
        partstat,
        comment: comment || undefined,
      });

      // Upsert event in local (and CalDAV if connected) calendar
      const calendars = await ensureDefaultCalendars(db, user.id);
      const targetCalId = calendarId || (calendars.find((c) => c.is_default) || calendars[0]).id;

      let savedEvent: Record<string, unknown> | null = null;
      const existing = await db.query<{ id: string; caldav_href: string; caldav_etag: string }>(
        `SELECT id, caldav_href, caldav_etag FROM calendar_events
         WHERE user_id = $1 AND ical_uid = $2 LIMIT 1`,
        [user.id, uid]
      );

      if (existing.rows.length > 0) {
        const upd = await db.query(
          `UPDATE calendar_events
           SET rsvp_status = $1, is_maybe = $2, start_at = $3, end_at = $4,
               title = $5, location = $6, notes = $7, updated_at = NOW()
           WHERE id = $8 RETURNING *`,
          [
            partstat,
            partstat === 'TENTATIVE',
            invite.start_at,
            invite.end_at,
            invite.title,
            invite.location,
            invite.notes,
            existing.rows[0].id,
          ]
        );
        savedEvent = upd.rows[0];
      } else if (partstat !== 'DECLINED') {
        const ins = await db.query(
          `INSERT INTO calendar_events (
             id, user_id, calendar_id, thread_id, source_message_id, title, notes, location,
             start_at, end_at, all_day, is_maybe, rrule, timezone, ical_uid,
             rsvp_status, organizer_email, attendees_json
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
           RETURNING *`,
          [
            uuidv4(),
            user.id,
            targetCalId,
            threadId,
            messageId,
            invite.title,
            invite.notes,
            invite.location,
            invite.start_at,
            invite.end_at,
            invite.all_day,
            partstat === 'TENTATIVE',
            invite.rrule,
            invite.timezone,
            uid,
            partstat,
            invite.organizer_email,
            JSON.stringify(invite.attendees),
          ]
        );
        savedEvent = ins.rows[0];
      }

      // Write back to CalDAV if the target calendar is CalDAV-backed
      if (savedEvent && savedEvent.id) {
        await pushEventToCaldav(db, targetCalId, {
          id: String(savedEvent.id),
          ical_uid: uid,
          title: invite.title,
          notes: invite.notes,
          location: invite.location,
          start_at: invite.start_at,
          end_at: invite.end_at,
          all_day: invite.all_day,
          is_maybe: partstat === 'TENTATIVE',
          rrule: invite.rrule,
          caldav_href: String(savedEvent.caldav_href || ''),
          caldav_etag: String(savedEvent.caldav_etag || ''),
        }).catch(() => {});
      }

      // Send iMIP METHOD:REPLY email to organizer (best-effort if organizer is present)
      let emailSent = false;
      if (invite.organizer_email && invite.organizer_email !== replyIdentity) {
        const statusLabel =
          partstat === 'ACCEPTED'
            ? 'Zugesagt'
            : partstat === 'TENTATIVE'
            ? 'Mit Vorbehalt'
            : 'Abgesagt';
        const sendRes = await sendOutboundEmail(db, {
          userId: user.id,
          from: { name: user.display_name, address: replyIdentity },
          to: [{ name: invite.organizer_name, address: invite.organizer_email }],
          subject: `${statusLabel}: ${invite.title}`,
          text: `${user.display_name} hat geantwortet: ${statusLabel}${comment ? `\n\n${comment}` : ''}`,
          html: `<p><strong>${user.display_name}</strong> hat geantwortet: <strong>${statusLabel}</strong></p>${comment ? `<p>${comment}</p>` : ''}`,
          attachments: [
            {
              filename: 'invite.ics',
              contentType: 'text/calendar; charset=utf-8; method=REPLY',
              content: Buffer.from(replyIcs, 'utf8'),
            },
          ],
        }).catch(() => ({ delivered: false }));
        emailSent = Boolean(sendRes && 'delivered' in sendRes && sendRes.delivered);
      }

      res.json({
        ok: true,
        partstat,
        replyIdentity,
        emailSent,
        replyIcs,
        event: savedEvent,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

/**
 * Public (token-authenticated) RFC 5545 calendar feed so external calendar apps
 * (Apple Calendar, Thunderbird, iPhone, Google Calendar) can subscribe without a session cookie.
 */
export async function serveTokenCalendarFeed(
  db: DbClient,
  token: string,
  res: Response
): Promise<void> {
  if (!token || token.length < 16) {
    res.status(404).send('Feed nicht gefunden');
    return;
  }
  const userRes = await db.query<{ id: string; display_name: string }>(
    `SELECT id, display_name FROM users WHERE calendar_feed_token = $1 LIMIT 1`,
    [token]
  );
  if (userRes.rows.length === 0) {
    res.status(404).send('Feed nicht gefunden');
    return;
  }
  const user = userRes.rows[0];
  const eventsRes = await db.query<
    CalendarEventRow & { ical_uid?: string; rrule?: string }
  >(
    `SELECT e.id, e.ical_uid, e.title, e.notes, e.location, e.start_at, e.end_at,
            e.all_day, e.is_maybe, e.is_circled, e.show_countdown, e.recurrence, e.rrule
     FROM calendar_events e
     JOIN calendars c ON c.id = e.calendar_id
     WHERE e.user_id = $1 AND c.visible = TRUE
     ORDER BY e.start_at ASC`,
    [user.id]
  );

  const ics = generateIcsFeed(eventsRes.rows, `${user.display_name} — HOI Calendar`);
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', 'inline; filename="hoi-calendar.ics"');
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.send(ics);
}

