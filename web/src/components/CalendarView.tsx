import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  Layers,
  Mail,
  MapPin,
  Play,
  Plus,
  Square,
  Tag,
  Timer,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  CalendarEvent,
  CalendarOverviewResponse,
  CalendarSubView,
  CalendarTimeEntry,
} from '../types';
import { Locale, strings } from '../i18n';

interface CalendarViewProps {
  locale: Locale;
  onOpenThread: (threadId: string) => void;
  onToast: (msg: string) => void;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const toDateKey = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const parseDateKey = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
};
const addDays = (d: Date, days: number) => {
  const next = new Date(d.getTime());
  next.setDate(next.getDate() + days);
  return next;
};
const getMonday = (d: Date) => {
  const c = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = c.getDay();
  c.setDate(c.getDate() + (day === 0 ? -6 : 1 - day));
  return c;
};
const fmtTime = (iso: string) => {
  const d = new Date(iso);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
const fmtDuration = (ms: number) => {
  const totalMin = Math.max(1, Math.round(ms / 60000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m} Min.`;
  if (m === 0) return `${h} Std.`;
  return `${h} Std. ${m} Min.`;
};
const fmtLiveClock = (startedIso: string, nowMs: number) => {
  const sec = Math.max(0, Math.floor((nowMs - new Date(startedIso).getTime()) / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
};

interface EventDraft {
  id?: string;
  title: string;
  calendar_id: string;
  start_date: string;
  start_time: string;
  end_date: string;
  end_time: string;
  all_day: boolean;
  is_maybe: boolean;
  is_circled: boolean;
  show_countdown: boolean;
  recurrence: 'none' | 'weekly' | 'monthly' | 'yearly';
  location: string;
  notes: string;
  thread_id?: string | null;
  thread_subject?: string | null;
}

const MONTH_LABELS_DE = ['JAN', 'FEB', 'MÄR', 'APR', 'MAI', 'JUN', 'JUL', 'AUG', 'SEP', 'OKT', 'NOV', 'DEZ'];
const MONTH_LABELS_EN = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const WEEKDAY_SHORT_DE = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const WEEKDAY_SHORT_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const CalendarView: React.FC<CalendarViewProps> = ({
  locale,
  onOpenThread,
  onToast,
}) => {
  const t = strings[locale];
  const de = locale === 'de';
  const todayKey = toDateKey(new Date());

  const [subView, setSubView] = useState<CalendarSubView>('week');
  const [anchorDate, setAnchorDate] = useState<string>(todayKey);
  const [data, setData] = useState<CalendarOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const [quickText, setQuickText] = useState('');
  const [layersOpen, setLayersOpen] = useState(false);
  const [icsModalOpen, setIcsModalOpen] = useState(false);
  const [icsInput, setIcsInput] = useState('');
  const [eventModal, setEventModal] = useState<EventDraft | null>(null);

  const [newTodoTitle, setNewTodoTitle] = useState('');
  const [newHabitName, setNewHabitName] = useState('');
  const [newHabitEmoji, setNewHabitEmoji] = useState('✨');
  const [habitAddOpen, setHabitAddOpen] = useState(false);

  const [editingLabelDay, setEditingLabelDay] = useState<string | null>(null);
  const [labelDraft, setLabelDraft] = useState('');
  const [journalDraft, setJournalDraft] = useState('');
  const [journalSaved, setJournalSaved] = useState(true);

  const [timeTitleInput, setTimeTitleInput] = useState('');
  const [timeStarterOpen, setTimeStarterOpen] = useState(false);
  const [nowMs, setNowMs] = useState(Date.now());

  const layersRef = useRef<HTMLDivElement>(null);
  const quickInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.calendarOverview(subView, anchorDate);
      setData(res);
      setJournalDraft(res.dayMeta[anchorDate]?.journal || '');
      setJournalSaved(true);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Kalender konnte nicht geladen werden');
    } finally {
      setLoading(false);
    }
  }, [subView, anchorDate, onToast]);

  useEffect(() => {
    void load();
  }, [load]);

  // Live ticker for running time tracker & horizontal day timeline Now-needle
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (layersRef.current && !layersRef.current.contains(e.target as Node)) {
        setLayersOpen(false);
      }
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const shiftPeriod = useCallback(
    (dir: -1 | 1) => {
      const cur = parseDateKey(anchorDate);
      if (subView === 'day') {
        setAnchorDate(toDateKey(addDays(cur, dir)));
      } else if (subView === 'week') {
        setAnchorDate(toDateKey(addDays(cur, dir * 7)));
      } else {
        setAnchorDate(toDateKey(new Date(cur.getFullYear() + dir, cur.getMonth(), 1)));
      }
    },
    [anchorDate, subView]
  );

  // Calendar keyboard shortcuts: D (Day), W (Week), Y (Year), H (Today), Left/Right arrows
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.metaKey || e.ctrlKey) {
        return;
      }
      if (eventModal || icsModalOpen) return;

      if (e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        setSubView('day');
      } else if (e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        setSubView('week');
      } else if (e.key === 'y' || e.key === 'Y') {
        e.preventDefault();
        setSubView('year');
      } else if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        setAnchorDate(todayKey);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        shiftPeriod(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        shiftPeriod(1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [eventModal, icsModalOpen, shiftPeriod, todayKey]);

  const runningTimer: CalendarTimeEntry | undefined = useMemo(
    () => data?.timeEntries.find((e) => !e.ended_at),
    [data]
  );

  const weekDays = useMemo(() => {
    const mon = getMonday(parseDateKey(anchorDate));
    return Array.from({ length: 7 }, (_, i) => {
      const date = addDays(mon, i);
      return { date, key: toDateKey(date), dowIndex: i };
    });
  }, [anchorDate]);

  const habitLogSet = useMemo(() => {
    const s = new Set<string>();
    for (const log of data?.habitLogs || []) {
      s.add(`${log.habit_id}::${log.day_date}`);
    }
    return s;
  }, [data]);

  const defaultCalId = data?.calendars.find((c) => c.is_default)?.id || data?.calendars[0]?.id || '';

  const openNewEventModal = (opts?: {
    date?: string;
    startTime?: string;
    endTime?: string;
    allDay?: boolean;
  }) => {
    const d = opts?.date || anchorDate;
    setEventModal({
      title: '',
      calendar_id: defaultCalId,
      start_date: d,
      start_time: opts?.startTime || '10:00',
      end_date: d,
      end_time: opts?.endTime || '11:00',
      all_day: opts?.allDay ?? subView === 'year',
      is_maybe: false,
      is_circled: false,
      show_countdown: false,
      recurrence: 'none',
      location: '',
      notes: '',
    });
  };

  const openEditEventModal = (ev: CalendarEvent) => {
    const s = new Date(ev.start_at);
    const e = new Date(ev.end_at);
    setEventModal({
      id: ev.source_event_id || ev.id,
      title: ev.title,
      calendar_id: ev.calendar_id,
      start_date: toDateKey(s),
      start_time: `${pad2(s.getHours())}:${pad2(s.getMinutes())}`,
      end_date: toDateKey(e),
      end_time: `${pad2(e.getHours())}:${pad2(e.getMinutes())}`,
      all_day: ev.all_day,
      is_maybe: ev.is_maybe,
      is_circled: ev.is_circled,
      show_countdown: ev.show_countdown,
      recurrence: ev.recurrence,
      location: ev.location || '',
      notes: ev.notes || '',
      thread_id: ev.thread_id,
      thread_subject: ev.thread_subject,
    });
  };

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickText.trim()) return;
    await api.createCalendarEvent({
      quickText: quickText.trim(),
      referenceDate: anchorDate,
      calendar_id: defaultCalId,
    });
    setQuickText('');
    onToast(de ? 'Termin eingetragen' : 'Event added');
    await load();
  };

  const handleSaveEventModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eventModal || !eventModal.title.trim()) return;

    const startDateObj = parseDateKey(eventModal.start_date);
    const endDateObj = parseDateKey(eventModal.end_date || eventModal.start_date);
    let startAt: Date;
    let endAt: Date;

    if (eventModal.all_day) {
      startAt = new Date(
        startDateObj.getFullYear(),
        startDateObj.getMonth(),
        startDateObj.getDate(),
        0,
        0,
        0
      );
      endAt = new Date(
        endDateObj.getFullYear(),
        endDateObj.getMonth(),
        endDateObj.getDate(),
        23,
        59,
        59
      );
      if (endAt < startAt) {
        endAt = new Date(
          startDateObj.getFullYear(),
          startDateObj.getMonth(),
          startDateObj.getDate(),
          23,
          59,
          59
        );
      }
    } else {
      const [sh, sm] = eventModal.start_time.split(':').map(Number);
      const [eh, em] = eventModal.end_time.split(':').map(Number);
      startAt = new Date(
        startDateObj.getFullYear(),
        startDateObj.getMonth(),
        startDateObj.getDate(),
        sh || 0,
        sm || 0,
        0
      );
      endAt = new Date(
        endDateObj.getFullYear(),
        endDateObj.getMonth(),
        endDateObj.getDate(),
        eh || 0,
        em || 0,
        0
      );
      if (endAt <= startAt) {
        endAt = new Date(startAt.getTime() + 60 * 60 * 1000);
      }
    }

    const payload = {
      title: eventModal.title.trim(),
      calendar_id: eventModal.calendar_id || defaultCalId,
      start_at: startAt.toISOString(),
      end_at: endAt.toISOString(),
      all_day: eventModal.all_day,
      is_maybe: eventModal.is_maybe,
      is_circled: eventModal.is_circled,
      show_countdown: eventModal.show_countdown,
      recurrence: eventModal.recurrence,
      location: eventModal.location.trim(),
      notes: eventModal.notes.trim(),
    };

    if (eventModal.id) {
      await api.updateCalendarEvent(eventModal.id, payload);
      onToast(de ? 'Termin aktualisiert' : 'Event updated');
    } else {
      await api.createCalendarEvent(payload);
      onToast(de ? 'Termin erstellt' : 'Event created');
    }
    setEventModal(null);
    await load();
  };

  const handleDeleteEvent = async (id: string) => {
    await api.deleteCalendarEvent(id);
    setEventModal(null);
    onToast(de ? 'Termin gelöscht' : 'Event deleted');
    await load();
  };

  const handleSaveDayLabel = async (dayKey: string) => {
    await api.updateCalendarDay(dayKey, { label: labelDraft });
    setEditingLabelDay(null);
    await load();
  };

  const handleSaveJournal = async () => {
    await api.updateCalendarDay(anchorDate, { journal: journalDraft });
    setJournalSaved(true);
    onToast(de ? 'Tages-Journal gespeichert' : 'Daily journal saved');
    await load();
  };

  const handleAddWeeklyTodo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTodoTitle.trim() || !data) return;
    await api.addWeeklyTodo(newTodoTitle.trim(), data.weekStart);
    setNewTodoTitle('');
    await load();
  };

  const handleScheduleTodo = async (todoId: string, dayDate: string) => {
    await api.scheduleWeeklyTodo(todoId, dayDate, 10, false);
    onToast(de ? 'Auf den Kalender gelegt' : 'Scheduled onto calendar');
    await load();
  };

  const handleAddHabit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newHabitName.trim()) return;
    await api.addHabit(newHabitName.trim(), newHabitEmoji || '✓');
    setNewHabitName('');
    setHabitAddOpen(false);
    await load();
  };

  const handleStartTimer = async (e: React.FormEvent) => {
    e.preventDefault();
    await api.startTimeEntry(timeTitleInput.trim() || 'Fokus-Session', 'Fokus');
    setTimeTitleInput('');
    setTimeStarterOpen(false);
    onToast(de ? 'Zeiterfassung gestartet' : 'Time tracking started');
    await load();
  };

  const handleStopTimer = async () => {
    if (!runningTimer) return;
    await api.stopTimeEntry(runningTimer.id);
    onToast(de ? 'Zeitblock gespeichert' : 'Time entry saved');
    await load();
  };

  const handleImportIcs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!icsInput.trim()) return;
    const res = await api.importIcs({ icsText: icsInput });
    setIcsInput('');
    setIcsModalOpen(false);
    onToast(de ? `${res.count} Termin(e) aus .ics importiert` : `Imported ${res.count} event(s)`);
    await load();
  };

  // Period Headline
  const anchorObj = parseDateKey(anchorDate);
  const periodTitle = useMemo(() => {
    if (subView === 'day') {
      return anchorObj.toLocaleDateString(de ? 'de-DE' : 'en-US', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
      });
    }
    if (subView === 'year') {
      return de ? `Jahreskalender ${anchorObj.getFullYear()}` : `Year ${anchorObj.getFullYear()}`;
    }
    const mon = weekDays[0].date;
    const sun = weekDays[6].date;
    const mStr = mon.toLocaleDateString(de ? 'de-DE' : 'en-US', { day: 'numeric', month: 'short' });
    const sStr = sun.toLocaleDateString(de ? 'de-DE' : 'en-US', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    return `${mStr} – ${sStr}`;
  }, [anchorObj, de, subView, weekDays]);

  // =========================================================================
  // DAY VIEW DATA (Horizontal Flowing Timeline 07:00 - 22:00 + Focus Gaps!)
  // =========================================================================
  const dayData = useMemo(() => {
    if (!data) return { allDayEvents: [], timedEvents: [], gaps: [], startHour: 7, endHour: 22 };
    const dayStartMs = parseDateKey(anchorDate).getTime();
    const dayEndMs = dayStartMs + 24 * 60 * 60 * 1000 - 1;

    const matching = data.events.filter((ev) => {
      const s = new Date(ev.start_at).getTime();
      const e = new Date(ev.end_at).getTime();
      return e >= dayStartMs && s <= dayEndMs;
    });

    const allDayEvents = matching.filter((ev) => ev.all_day);
    const timedEvents = matching
      .filter((ev) => !ev.all_day)
      .sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime());

    let startHour = 7;
    let endHour = 21;
    for (const ev of timedEvents) {
      const sh = new Date(ev.start_at).getHours();
      const eh = new Date(ev.end_at).getHours() + (new Date(ev.end_at).getMinutes() > 0 ? 1 : 0);
      if (sh < startHour) startHour = Math.max(0, sh);
      if (eh > endHour) endHour = Math.min(24, eh);
    }

    // Compute explicit Free-Time / Focus-Window gaps (>= 45 min between timed events in workday 08:00-19:00)
    const gaps: Array<{ startMin: number; endMin: number; label: string }> = [];
    const dayOrigin = parseDateKey(anchorDate);
    const toMin = (iso: string) => {
      const d = new Date(iso);
      return (d.getTime() - dayOrigin.getTime()) / 60000;
    };

    let cursor = Math.max(startHour * 60, 8 * 60);
    for (const ev of timedEvents) {
      const sMin = Math.max(startHour * 60, toMin(ev.start_at));
      const eMin = Math.min(endHour * 60, toMin(ev.end_at));
      if (sMin - cursor >= 45) {
        gaps.push({
          startMin: cursor,
          endMin: sMin,
          label: `${fmtDuration((sMin - cursor) * 60000)} ${de ? 'frei' : 'free'}`,
        });
      }
      cursor = Math.max(cursor, eMin);
    }
    const workEnd = Math.min(endHour * 60, 19 * 60);
    if (workEnd - cursor >= 60 && timedEvents.length > 0) {
      gaps.push({
        startMin: cursor,
        endMin: workEnd,
        label: `${fmtDuration((workEnd - cursor) * 60000)} ${de ? 'frei' : 'free'}`,
      });
    }

    return { allDayEvents, timedEvents, gaps, startHour, endHour };
  }, [anchorDate, data, de]);

  // =========================================================================
  // WEEK VIEW MULTI-DAY SPANS + PER-DAY TIMED EVENTS
  // =========================================================================
  const weekData = useMemo(() => {
    if (!data) return { spanned: [], byDay: {} as Record<string, CalendarEvent[]> };
    const monMs = weekDays[0].date.getTime();
    const sunEndMs = addDays(weekDays[6].date, 1).getTime() - 1;

    const spanned: Array<{
      event: CalendarEvent;
      startCol: number;
      spanCols: number;
    }> = [];
    const byDay: Record<string, CalendarEvent[]> = {};
    for (const wd of weekDays) byDay[wd.key] = [];

    for (const ev of data.events) {
      const s = new Date(ev.start_at);
      const e = new Date(ev.end_at);
      if (e.getTime() < monMs || s.getTime() > sunEndMs) continue;

      const sKey = toDateKey(s);
      const eKey = toDateKey(e);
      if (ev.all_day || sKey !== eKey) {
        const clampedStart = s.getTime() < monMs ? weekDays[0].date : new Date(s.getFullYear(), s.getMonth(), s.getDate());
        const clampedEnd = e.getTime() > sunEndMs ? weekDays[6].date : new Date(e.getFullYear(), e.getMonth(), e.getDate());
        const startCol = Math.max(
          0,
          Math.min(6, Math.round((clampedStart.getTime() - monMs) / 86400000))
        );
        const endCol = Math.max(
          startCol,
          Math.min(6, Math.round((clampedEnd.getTime() - monMs) / 86400000))
        );
        spanned.push({ event: ev, startCol, spanCols: endCol - startCol + 1 });
      } else if (byDay[sKey]) {
        byDay[sKey].push(ev);
      }
    }

    return { spanned, byDay };
  }, [data, weekDays]);

  // =========================================================================
  // LINEAR YEAR VIEW DATA (All 12 Months on One Continuous Wall-Planner Surface!)
  // =========================================================================
  const yearData = useMemo(() => {
    const yr = anchorObj.getFullYear();
    const months = Array.from({ length: 12 }, (_, mIdx) => {
      const daysInMonth = new Date(yr, mIdx + 1, 0).getDate();
      const monthStart = new Date(yr, mIdx, 1, 0, 0, 0);
      const monthEnd = new Date(yr, mIdx, daysInMonth, 23, 59, 59);

      // Spanned / all-day / multi-day events for this month (just like HEY Calendar Year View!)
      const monthEvents: Array<{
        event: CalendarEvent;
        startDay: number;
        endDay: number;
        lane: number;
      }> = [];

      const raw = (data?.events || []).filter((ev) => {
        const s = new Date(ev.start_at);
        const e = new Date(ev.end_at);
        const isMultiDay = toDateKey(s) !== toDateKey(e);
        if (!ev.all_day && !isMultiDay) return false;
        return e >= monthStart && s <= monthEnd;
      });

      const laneEnds: number[] = [];
      for (const ev of raw) {
        const s = new Date(ev.start_at);
        const e = new Date(ev.end_at);
        const startDay = s < monthStart ? 1 : s.getDate();
        const endDay = e > monthEnd ? daysInMonth : e.getDate();

        let lane = 0;
        while (lane < laneEnds.length && laneEnds[lane] >= startDay) {
          lane++;
        }
        laneEnds[lane] = endDay;
        monthEvents.push({ event: ev, startDay, endDay, lane });
      }

      return {
        monthIndex: mIdx,
        label: (de ? MONTH_LABELS_DE : MONTH_LABELS_EN)[mIdx],
        daysInMonth,
        laneCount: Math.max(1, laneEnds.length),
        events: monthEvents,
      };
    });

    return { year: yr, months };
  }, [anchorObj, data, de]);

  if (loading && !data) {
    return (
      <div className="empty-state">
        <CalendarIcon size={28} color="var(--ink-3)" />
        <h2>{de ? 'Kalender wird geladen…' : 'Loading calendar…'}</h2>
      </div>
    );
  }

  const todayTimeMin =
    (new Date(nowMs).getHours() * 60 + new Date(nowMs).getMinutes());

  return (
    <div className="cal-shell">
      {/* ===================================================================
          TOP BAR: View Switcher (Tag / Woche / Jahr), Navigation, Time Tracker & Layers
          =================================================================== */}
      <div className="cal-header">
        <div className="cal-header-left">
          <div className="hoi-nav-tabs" role="tablist" aria-label="Kalender-Ansicht">
            <button
              id="cal-view-day"
              type="button"
              className={`nav-tab ${subView === 'day' ? 'active' : ''}`}
              onClick={() => setSubView('day')}
            >
              <span>{t.calDay}</span>
              <kbd className="cal-mini-kbd">D</kbd>
            </button>
            <button
              id="cal-view-week"
              type="button"
              className={`nav-tab ${subView === 'week' ? 'active' : ''}`}
              onClick={() => setSubView('week')}
            >
              <span>{t.calWeek}</span>
              <kbd className="cal-mini-kbd">W</kbd>
            </button>
            <button
              id="cal-view-year"
              type="button"
              className={`nav-tab ${subView === 'year' ? 'active' : ''}`}
              onClick={() => setSubView('year')}
            >
              <span>{t.calYear}</span>
              <kbd className="cal-mini-kbd">Y</kbd>
            </button>
          </div>

          <div className="cal-nav-step">
            <button
              type="button"
              className="btn btn-icon btn-sm"
              aria-label="Zurück"
              onClick={() => shiftPeriod(-1)}
            >
              <ChevronLeft size={15} />
            </button>
            <button
              id="cal-btn-today"
              type="button"
              className="btn btn-sm"
              onClick={() => setAnchorDate(todayKey)}
            >
              {t.calToday}
            </button>
            <button
              type="button"
              className="btn btn-icon btn-sm"
              aria-label="Weiter"
              onClick={() => shiftPeriod(1)}
            >
              <ChevronRight size={15} />
            </button>
          </div>

          <h1 className="cal-period-title">{periodTitle}</h1>
        </div>

        <div className="cal-header-right">
          {/* One-Tap HEY Time Tracker */}
          {runningTimer ? (
            <button
              id="cal-btn-stop-timer"
              type="button"
              className="cal-timer-pill running"
              onClick={handleStopTimer}
              title={de ? 'Zeiterfassung stoppen' : 'Stop time tracking'}
            >
              <Square size={11} fill="currentColor" />
              <span className="tabular-nums">{fmtLiveClock(runningTimer.started_at, nowMs)}</span>
              <span className="cal-timer-title">{runningTimer.title}</span>
            </button>
          ) : timeStarterOpen ? (
            <form className="cal-timer-form" onSubmit={handleStartTimer}>
              <input
                autoFocus
                placeholder={de ? 'Woran arbeitest du?' : 'What are you working on?'}
                value={timeTitleInput}
                onChange={(e) => setTimeTitleInput(e.target.value)}
              />
              <button type="submit" className="btn btn-xs btn-clay">
                <Play size={11} fill="currentColor" /> Start
              </button>
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                onClick={() => setTimeStarterOpen(false)}
              >
                <X size={13} />
              </button>
            </form>
          ) : (
            <button
              id="cal-btn-start-timer"
              type="button"
              className="btn btn-sm"
              onClick={() => setTimeStarterOpen(true)}
              title={t.calTimeTrack}
            >
              <span className="cal-rec-dot" aria-hidden="true" />
              <span>{de ? 'Zeit erfassen' : 'Track time'}</span>
            </button>
          )}

          {/* Calendar Layers & .ics Menu */}
          <div className="dropdown-wrap" ref={layersRef}>
            <button
              id="cal-btn-layers"
              type="button"
              className="btn btn-sm"
              onClick={() => setLayersOpen((o) => !o)}
            >
              <Layers size={14} /> {de ? 'Ebenen & .ics' : 'Calendars & .ics'}
            </button>
            {layersOpen && data && (
              <div className="dropdown-menu" style={{ minWidth: 255 }}>
                <div
                  style={{
                    padding: '4px 10px 6px',
                    fontSize: 11.5,
                    fontWeight: 700,
                    color: 'var(--ink-3)',
                  }}
                >
                  {de ? 'Sichtbare Kalender' : 'Visible calendars'}
                </div>
                {data.calendars.map((cal) => (
                  <button
                    key={cal.id}
                    type="button"
                    className="dropdown-item"
                    onClick={async () => {
                      await api.updateCalendar(cal.id, { visible: !cal.visible });
                      await load();
                    }}
                  >
                    <span className="dropdown-item-left">
                      <span
                        className="cal-layer-dot"
                        style={{
                          backgroundColor: cal.visible ? cal.color : 'transparent',
                          borderColor: cal.color,
                        }}
                      />
                      <span style={{ opacity: cal.visible ? 1 : 0.48 }}>{cal.name}</span>
                    </span>
                    {cal.visible && <Check size={13} color="var(--sage)" />}
                  </button>
                ))}
                <div className="dropdown-sep" />
                <a
                  href="/api/calendar/feed.ics"
                  className="dropdown-item"
                  style={{ textDecoration: 'none' }}
                  onClick={() => setLayersOpen(false)}
                >
                  <span className="dropdown-item-left">
                    <Download size={14} /> {de ? '.ics Feed exportieren' : 'Export .ics feed'}
                  </span>
                </a>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setLayersOpen(false);
                    setIcsModalOpen(true);
                  }}
                >
                  <span className="dropdown-item-left">
                    <Upload size={14} /> {de ? '.ics Datei importieren' : 'Import .ics file'}
                  </span>
                </button>
              </div>
            )}
          </div>

          <button
            id="cal-btn-new-event"
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => openNewEventModal()}
          >
            <Plus size={14} /> {de ? 'Termin' : 'Event'}
          </button>
        </div>
      </div>

      {/* ===================================================================
          NATURAL-LANGUAGE QUICK-ADD BAR (Fantastical / Temporal UX)
          =================================================================== */}
      <form className="cal-quick-bar" onSubmit={handleQuickAdd}>
        <CalendarIcon size={15} color="var(--ink-3)" />
        <input
          ref={quickInputRef}
          id="cal-quick-input"
          type="text"
          value={quickText}
          onChange={(e) => setQuickText(e.target.value)}
          placeholder={
            de
              ? 'Schnell eintragen: z. B. „Kaffee mit Mira morgen 14:00“ oder „Urlaub 15.07-22.07 !“ (? = Vielleicht, ! = Einkreisen)'
              : 'Quick add: e.g. "Coffee with Mira tomorrow 14:00" or "Alps Trip 15.07-22.07 !" (? = Maybe, ! = Circle)'
          }
        />
        {quickText.trim() && (
          <button id="cal-quick-submit" type="submit" className="btn btn-primary btn-xs">
            {de ? 'Eintragen ↵' : 'Add ↵'}
          </button>
        )}
      </form>

      {/* ===================================================================
          ACTIVE COUNTDOWNS STRIP (HEY Calendar signature!)
          =================================================================== */}
      {data && data.countdowns.length > 0 && (
        <div className="cal-countdown-strip">
          {data.countdowns.map((cd) => (
            <button
              key={cd.id}
              type="button"
              className="cal-countdown-chip"
              style={{ borderLeftColor: cd.calendar_color }}
              onClick={() => {
                const targetKey = toDateKey(new Date(cd.start_at));
                setAnchorDate(targetKey);
                if (subView === 'year') setSubView('week');
              }}
            >
              <span className="cal-countdown-days tabular-nums">
                {cd.days_until === 0
                  ? de
                    ? 'Heute'
                    : 'Today'
                  : cd.days_until === 1
                  ? de
                    ? 'Morgen'
                    : 'Tomorrow'
                  : de
                  ? `in ${cd.days_until} Tagen`
                  : `in ${cd.days_until}d`}
              </span>
              <span className="cal-countdown-title">{cd.title}</span>
            </button>
          ))}
        </div>
      )}

      {/* ===================================================================
          VIEW 1: TAG — HEY HORIZONTAL FLOWING TIMELINE + JOURNAL + HABITS
          =================================================================== */}
      {subView === 'day' && data && (
        <div className="cal-day-layout">
          {/* Day Label + All-Day Events */}
          <div className="cal-day-banner">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              {editingLabelDay === anchorDate ? (
                <form
                  style={{ display: 'inline-flex', gap: 6 }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSaveDayLabel(anchorDate);
                  }}
                >
                  <input
                    autoFocus
                    className="cal-inline-input"
                    value={labelDraft}
                    onChange={(e) => setLabelDraft(e.target.value)}
                    placeholder={de ? 'z. B. Fokus-Tag, Zürich…' : 'e.g. Focus Day, Zurich…'}
                  />
                  <button type="submit" className="btn btn-xs btn-primary">
                    OK
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  className="cal-day-label-pill"
                  onClick={() => {
                    setEditingLabelDay(anchorDate);
                    setLabelDraft(data.dayMeta[anchorDate]?.label || '');
                  }}
                >
                  <Tag size={12} />
                  <span>
                    {data.dayMeta[anchorDate]?.label ||
                      (de ? 'Tag benennen…' : 'Name this day…')}
                  </span>
                </button>
              )}

              {dayData.allDayEvents.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  className={`cal-pill-event ${ev.is_circled ? 'circled' : ''} ${
                    ev.is_maybe ? 'maybe' : ''
                  }`}
                  style={{ '--ev-color': ev.calendar_color || '#1d4ed8' } as React.CSSProperties}
                  onClick={() => openEditEventModal(ev)}
                >
                  <span>{ev.title}</span>
                  {ev.is_maybe && <span className="cal-maybe-q">?</span>}
                </button>
              ))}
            </div>

            <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>
              {de ? 'Horizontale Tageslinie · Klick auf freie Lücke erstellt Termin' : 'Horizontal timeline · Click any free gap to schedule'}
            </span>
          </div>

          {/* HEY Horizontal Timeline Track */}
          <section className="cal-htimeline-card" aria-label="Horizontale Tages-Timeline">
            <div className="cal-htimeline-scroll">
              <div
                className="cal-htimeline-canvas"
                style={{
                  minWidth: `${Math.max(1140, (dayData.endHour - dayData.startHour) * 122)}px`,
                }}
              >
                {/* Hour Ruler */}
                <div className="cal-htimeline-ruler">
                  {Array.from(
                    { length: dayData.endHour - dayData.startHour + 1 },
                    (_, i) => dayData.startHour + i
                  ).map((h) => {
                    const pct = ((h - dayData.startHour) / (dayData.endHour - dayData.startHour)) * 100;
                    return (
                      <div key={h} className="cal-htick" style={{ left: `${pct}%` }}>
                        <span className="tabular-nums">{pad2(h)}:00</span>
                      </div>
                    );
                  })}
                </div>

                {/* Main Track with Focus Gaps + Event Cards */}
                <div className="cal-htimeline-track">
                  {/* Subtle hourly guide lines */}
                  {Array.from(
                    { length: dayData.endHour - dayData.startHour },
                    (_, i) => dayData.startHour + i
                  ).map((h) => {
                    const pct = ((h - dayData.startHour) / (dayData.endHour - dayData.startHour)) * 100;
                    return <div key={h} className="cal-hgrid-line" style={{ left: `${pct}%` }} />;
                  })}

                  {/* Explicit Free-Time / Focus-Window Gaps */}
                  {dayData.gaps.map((gap, idx) => {
                    const totalMin = (dayData.endHour - dayData.startHour) * 60;
                    const leftPct = ((gap.startMin - dayData.startHour * 60) / totalMin) * 100;
                    const widthPct = ((gap.endMin - gap.startMin) / totalMin) * 100;
                    const startH = Math.floor(gap.startMin / 60);
                    const startM = Math.round(gap.startMin % 60);
                    const endH = Math.min(23, startH + 1);
                    return (
                      <button
                        key={idx}
                        type="button"
                        className="cal-focus-gap"
                        style={{
                          left: `calc(${leftPct}% + 5px)`,
                          width: `calc(${widthPct}% - 10px)`,
                        }}
                        onClick={() =>
                          openNewEventModal({
                            date: anchorDate,
                            startTime: `${pad2(startH)}:${pad2(startM)}`,
                            endTime: `${pad2(endH)}:${pad2(startM)}`,
                            allDay: false,
                          })
                        }
                        title={de ? 'In dieses Fokusfenster eintragen' : 'Schedule in this free slot'}
                      >
                        <span>{gap.label}</span>
                      </button>
                    );
                  })}

                  {/* Live Now Needle */}
                  {anchorDate === todayKey &&
                    todayTimeMin >= dayData.startHour * 60 &&
                    todayTimeMin <= dayData.endHour * 60 && (
                      <div
                        className="cal-now-needle"
                        style={{
                          left: `${
                            ((todayTimeMin - dayData.startHour * 60) /
                              ((dayData.endHour - dayData.startHour) * 60)) *
                            100
                          }%`,
                        }}
                      />
                    )}

                  {/* Timed Event Cards */}
                  {dayData.timedEvents.map((ev) => {
                    const dayOrigin = parseDateKey(anchorDate).getTime();
                    const totalMin = (dayData.endHour - dayData.startHour) * 60;
                    const sMin = Math.max(
                      dayData.startHour * 60,
                      (new Date(ev.start_at).getTime() - dayOrigin) / 60000
                    );
                    const eMin = Math.min(
                      dayData.endHour * 60,
                      Math.max(sMin + 35, (new Date(ev.end_at).getTime() - dayOrigin) / 60000)
                    );
                    const leftPct = ((sMin - dayData.startHour * 60) / totalMin) * 100;
                    const widthPct = Math.max(6, ((eMin - sMin) / totalMin) * 100);

                    return (
                      <div
                        key={ev.id}
                        className={`cal-hevent ${ev.is_circled ? 'circled' : ''} ${
                          ev.is_maybe ? 'maybe' : ''
                        }`}
                        style={
                          {
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                            '--ev-color': ev.calendar_color || '#1d4ed8',
                          } as React.CSSProperties
                        }
                        onClick={() => openEditEventModal(ev)}
                      >
                        <div className="cal-hevent-time tabular-nums">
                          <span>
                            {fmtTime(ev.start_at)} – {fmtTime(ev.end_at)}
                            {ev.is_maybe && <span className="cal-maybe-tag">?</span>}
                          </span>
                          {ev.thread_id && (
                            <button
                              type="button"
                              className="cal-thread-link"
                              style={{ marginTop: 0 }}
                              title={de ? 'Verknüpfte E-Mail öffnen' : 'Open linked email'}
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenThread(ev.thread_id!);
                              }}
                            >
                              <Mail size={10} />
                            </button>
                          )}
                        </div>
                        <div className="cal-hevent-title">{ev.title}</div>
                        <div className="cal-hevent-meta">
                          {ev.location && (
                            <span>
                              <MapPin size={10} /> {ev.location}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Tracked Time Ribbon underneath the Day Timeline */}
                {data.timeEntries.length > 0 && (
                  <div className="cal-timetrack-strip">
                    <span className="cal-timetrack-label">
                      <Timer size={12} /> {t.calTimeTrack}:
                    </span>
                    <div className="cal-timetrack-chips">
                      {data.timeEntries.map((entry) => {
                        const endMs = entry.ended_at ? new Date(entry.ended_at).getTime() : nowMs;
                        const dur = fmtDuration(endMs - new Date(entry.started_at).getTime());
                        return (
                          <span
                            key={entry.id}
                            className={`cal-time-chip ${!entry.ended_at ? 'live' : ''}`}
                          >
                            <strong>{entry.title}</strong>
                            <span className="tabular-nums">
                              {fmtTime(entry.started_at)} · {dur}
                            </span>
                            <button
                              type="button"
                              className="cal-chip-x"
                              title={t.delete}
                              onClick={async () => {
                                await api.deleteTimeEntry(entry.id);
                                await load();
                              }}
                            >
                              <X size={11} />
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Day Companion Deck: Daily Journal (left) + Today's Habits & Weekly Tasks (right) */}
          <div className="cal-companion-grid">
            <section className="cal-paper-card">
              <div className="cal-card-head">
                <span className="cal-card-title">
                  <BookOpen size={14} color="var(--accent)" /> {t.calJournal}
                </span>
                {!journalSaved && (
                  <button
                    id="cal-btn-save-journal"
                    type="button"
                    className="btn btn-xs btn-primary"
                    onClick={handleSaveJournal}
                  >
                    {t.save}
                  </button>
                )}
              </div>
              <textarea
                id="cal-journal-textarea"
                className="cal-journal-input"
                placeholder={
                  de
                    ? 'Gedanken, Meeting-Notizen oder ein kurzer Rückblick auf den Tag…'
                    : 'Thoughts, meeting notes, or a quiet reflection on the day…'
                }
                value={journalDraft}
                onChange={(e) => {
                  setJournalDraft(e.target.value);
                  setJournalSaved(false);
                }}
                onBlur={() => {
                  if (!journalSaved) void handleSaveJournal();
                }}
              />
            </section>

            <section className="cal-paper-card">
              <div className="cal-card-head">
                <span className="cal-card-title">{t.calHabits} · {t.calToday}</span>
              </div>
              <div className="cal-day-habits">
                {data.habits.map((h) => {
                  const done = habitLogSet.has(`${h.id}::${anchorDate}`);
                  return (
                    <button
                      key={h.id}
                      type="button"
                      className={`cal-habit-chip ${done ? 'done' : ''}`}
                      onClick={async () => {
                        await api.toggleHabit(h.id, anchorDate);
                        await load();
                      }}
                    >
                      <span>{h.emoji}</span>
                      <span>{h.name}</span>
                      {done && <Check size={12} strokeWidth={3} />}
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* ===================================================================
          VIEW 2: WOCHE — HEY 7-DAY CALM SPREAD + SOMETIME THIS WEEK + HABITS
          =================================================================== */}
      {subView === 'week' && data && (
        <div className="cal-week-layout">
          <section className="cal-week-sheet">
            {/* Multi-Day & All-Day Spanned Ribbon */}
            {weekData.spanned.length > 0 && (
              <div className="cal-week-spans">
                {weekData.spanned.map(({ event, startCol, spanCols }) => (
                  <button
                    key={event.id}
                    type="button"
                    className={`cal-span-bar ${event.is_circled ? 'circled' : ''} ${
                      event.is_maybe ? 'maybe' : ''
                    }`}
                    style={
                      {
                        gridColumn: `${startCol + 1} / span ${spanCols}`,
                        '--ev-color': event.calendar_color || '#1d4ed8',
                      } as React.CSSProperties
                    }
                    onClick={() => openEditEventModal(event)}
                  >
                    <span>{event.title}</span>
                    {event.is_maybe && <span className="cal-maybe-q">?</span>}
                  </button>
                ))}
              </div>
            )}

            {/* 7 Day Columns (Mon-Sun) */}
            <div className="cal-week-grid">
              {weekDays.map(({ date, key, dowIndex }) => {
                const isToday = key === todayKey;
                const isWeekend = dowIndex >= 5;
                const meta = data.dayMeta[key];
                const events = weekData.byDay[key] || [];

                return (
                  <div
                    key={key}
                    className={`cal-day-col ${isToday ? 'is-today' : ''} ${
                      isWeekend ? 'is-weekend' : ''
                    }`}
                  >
                    <div className="cal-day-col-head">
                      <button
                        type="button"
                        className="cal-day-date-btn"
                        onClick={() => {
                          setAnchorDate(key);
                          setSubView('day');
                        }}
                        title={de ? 'Tagesansicht öffnen' : 'Open day view'}
                      >
                        <span className="cal-dow">
                          {(de ? WEEKDAY_SHORT_DE : WEEKDAY_SHORT_EN)[dowIndex]}
                        </span>
                        <span className={`cal-dom tabular-nums ${isToday ? 'today-pill' : ''}`}>
                          {date.getDate()}
                        </span>
                      </button>

                      <button
                        type="button"
                        className="btn btn-icon btn-ghost cal-day-add-btn"
                        title={de ? 'Termin an diesem Tag' : 'Add event'}
                        onClick={() => openNewEventModal({ date: key, allDay: false })}
                      >
                        <Plus size={13} />
                      </button>
                    </div>

                    {/* Editable HEY Day Label */}
                    {editingLabelDay === key ? (
                      <form
                        className="cal-label-edit-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleSaveDayLabel(key);
                        }}
                      >
                        <input
                          autoFocus
                          value={labelDraft}
                          onChange={(e) => setLabelDraft(e.target.value)}
                          onBlur={() => void handleSaveDayLabel(key)}
                          placeholder={de ? 'Tages-Label…' : 'Day label…'}
                        />
                      </form>
                    ) : (
                      <button
                        type="button"
                        className={`cal-col-label ${meta?.label ? 'filled' : ''}`}
                        onClick={() => {
                          setEditingLabelDay(key);
                          setLabelDraft(meta?.label || '');
                        }}
                      >
                        {meta?.label || (de ? '+ Label' : '+ Label')}
                      </button>
                    )}

                    {/* Chronological Event Cards */}
                    <div className="cal-day-events">
                      {events.map((ev) => (
                        <div
                          key={ev.id}
                          className={`cal-event-card ${ev.is_circled ? 'circled' : ''} ${
                            ev.is_maybe ? 'maybe' : ''
                          }`}
                          style={
                            { '--ev-color': ev.calendar_color || '#1d4ed8' } as React.CSSProperties
                          }
                          onClick={() => openEditEventModal(ev)}
                        >
                          <div className="cal-ev-time tabular-nums">
                            {fmtTime(ev.start_at)}
                            {ev.is_maybe && <span className="cal-maybe-q">?</span>}
                          </div>
                          <div className="cal-ev-title">{ev.title}</div>
                          {ev.location && <div className="cal-ev-loc">{ev.location}</div>}
                          {ev.thread_id && (
                            <button
                              type="button"
                              className="cal-thread-link"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenThread(ev.thread_id!);
                              }}
                            >
                              <Mail size={10} /> Thread
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Companion Deck: Sometime This Week (left) + Habits Weekly Matrix (right) */}
          <div className="cal-companion-grid">
            {/* HEY Sometime This Week */}
            <section id="cal-sometime-card" className="cal-paper-card">
              <div className="cal-card-head">
                <span className="cal-card-title">
                  <Clock size={14} color="var(--stamp)" /> {t.calSometimeThisWeek}
                </span>
                <span className="steps-pill">
                  {data.weeklyTodos.filter((x) => x.completed).length}/{data.weeklyTodos.length}
                </span>
              </div>

              <div className="steps-list">
                {data.weeklyTodos.map((todo) => (
                  <div key={todo.id} className={`step-row ${todo.completed ? 'done' : ''}`}>
                    <button
                      type="button"
                      className={`step-check-btn ${todo.completed ? 'done' : ''}`}
                      onClick={async () => {
                        await api.updateWeeklyTodo(todo.id, { completed: !todo.completed });
                        await load();
                      }}
                    >
                      <Check size={11} strokeWidth={3} />
                    </button>
                    <span className="step-title">
                      {todo.title}
                      {todo.carried_over && (
                        <span className="cal-carry-badge">
                          {de ? 'Übernommen' : 'Carried over'}
                        </span>
                      )}
                    </span>
                    {!todo.completed && (
                      <button
                        type="button"
                        className="btn btn-xs btn-ghost cal-schedule-btn"
                        title={de ? 'Auf heute 10:00 legen' : 'Schedule for today 10:00'}
                        onClick={() => handleScheduleTodo(todo.id, todayKey)}
                      >
                        → {t.calToday}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-icon btn-ghost step-delete-btn"
                      onClick={async () => {
                        await api.deleteWeeklyTodo(todo.id);
                        await load();
                      }}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>

              <form className="step-add-form" onSubmit={handleAddWeeklyTodo}>
                <Plus size={14} color="var(--ink-3)" />
                <input
                  id="cal-input-weekly-todo"
                  type="text"
                  value={newTodoTitle}
                  onChange={(e) => setNewTodoTitle(e.target.value)}
                  placeholder={
                    de
                      ? 'Aufgabe ohne feste Uhrzeit hinzufügen…'
                      : 'Add a flexible task for this week…'
                  }
                />
                {newTodoTitle.trim() && (
                  <button type="submit" className="btn btn-xs btn-primary">
                    {t.save}
                  </button>
                )}
              </form>
            </section>

            {/* HEY Habits 7-Day Matrix */}
            <section id="cal-habits-card" className="cal-paper-card">
              <div className="cal-card-head">
                <span className="cal-card-title">{t.calHabits}</span>
                <button
                  type="button"
                  className="btn btn-xs btn-ghost"
                  onClick={() => setHabitAddOpen((o) => !o)}
                >
                  <Plus size={12} /> {de ? 'Neu' : 'New'}
                </button>
              </div>

              {habitAddOpen && (
                <form className="cal-habit-add-form" onSubmit={handleAddHabit}>
                  <input
                    style={{ width: 44, textAlign: 'center' }}
                    value={newHabitEmoji}
                    onChange={(e) => setNewHabitEmoji(e.target.value)}
                    aria-label="Emoji"
                  />
                  <input
                    autoFocus
                    style={{ flex: 1 }}
                    placeholder={de ? 'z. B. Meditation, Laufen…' : 'e.g. Run, Read…'}
                    value={newHabitName}
                    onChange={(e) => setNewHabitName(e.target.value)}
                  />
                  <button type="submit" className="btn btn-xs btn-primary">
                    OK
                  </button>
                </form>
              )}

              <div className="cal-habit-matrix">
                <div className="cal-habit-header-row">
                  <span />
                  {weekDays.map((wd) => (
                    <span
                      key={wd.key}
                      className={`cal-habit-dow ${wd.key === todayKey ? 'today' : ''}`}
                    >
                      {(de ? WEEKDAY_SHORT_DE : WEEKDAY_SHORT_EN)[wd.dowIndex]}
                    </span>
                  ))}
                </div>

                {data.habits.map((h) => (
                  <div key={h.id} className="cal-habit-row">
                    <span className="cal-habit-name">
                      <span>{h.emoji}</span>
                      <span>{h.name}</span>
                    </span>
                    {weekDays.map((wd) => {
                      const done = habitLogSet.has(`${h.id}::${wd.key}`);
                      return (
                        <button
                          key={wd.key}
                          type="button"
                          className={`cal-habit-dot ${done ? 'done' : ''}`}
                          style={{ '--habit-color': h.color } as React.CSSProperties}
                          title={`${h.name} (${wd.key})`}
                          onClick={async () => {
                            await api.toggleHabit(h.id, wd.key);
                            await load();
                          }}
                        >
                          {done && <Check size={10} strokeWidth={3} />}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* ===================================================================
          VIEW 3: JAHR — LINEAR WALL-PLANNER YEAR VIEW (HEY Jan 2026 + AnnuCal)
          =================================================================== */}
      {subView === 'year' && data && (
        <section id="cal-year-canvas" className="cal-year-sheet">
          <div className="cal-year-subhead">
            <span>
              {de
                ? 'Das gesamte Jahr auf einer Fläche – Mehrtages- & Ganztagstermine im Überblick. Klick auf einen Tag zum Eintragen.'
                : 'Your entire year on one continuous surface — multi-day & all-day arcs at a glance. Click any day to add.'}
            </span>
            <span className="cal-year-legend">
              <span>
                <span className="cal-legend-swatch today" /> {t.calToday}
              </span>
              <span>
                <span className="cal-legend-swatch weekend" /> {de ? 'Wochenende' : 'Weekend'}
              </span>
              <span>
                <span className="cal-legend-swatch maybe" /> {de ? 'Vielleicht (?)' : 'Maybe (?)'}
              </span>
            </span>
          </div>

          <div className="cal-year-scroll">
            <div className="cal-year-grid">
              {/* Day numbers 1..31 header */}
              <div className="cal-year-row cal-year-head-row">
                <div className="cal-year-month-flag head">{yearData.year}</div>
                <div className="cal-year-days-track">
                  {Array.from({ length: 31 }, (_, i) => (
                    <div key={i} className="cal-year-day-num tabular-nums">
                      {i + 1}
                    </div>
                  ))}
                </div>
              </div>

              {/* 12 Months Linearly Stacked */}
              {yearData.months.map((m) => (
                <div
                  key={m.monthIndex}
                  className="cal-year-row"
                  style={{ minHeight: `${Math.max(54, 28 + m.laneCount * 24)}px` }}
                >
                  <div className="cal-year-month-flag">{m.label}</div>

                  <div className="cal-year-days-track">
                    {/* Background Day Cells (1..31) */}
                    {Array.from({ length: 31 }, (_, idx) => {
                      const dayNum = idx + 1;
                      const valid = dayNum <= m.daysInMonth;
                      if (!valid) {
                        return <div key={idx} className="cal-year-cell invalid" />;
                      }
                      const cellDate = new Date(yearData.year, m.monthIndex, dayNum);
                      const cellKey = toDateKey(cellDate);
                      const dow = cellDate.getDay();
                      const isWeekend = dow === 0 || dow === 6;
                      const isToday = cellKey === todayKey;
                      const isPast = cellKey < todayKey;

                      return (
                        <div
                          key={idx}
                          className={`cal-year-cell ${isWeekend ? 'weekend' : ''} ${
                            isToday ? 'today' : ''
                          } ${isPast ? 'past' : ''}`}
                          onClick={() => openNewEventModal({ date: cellKey, allDay: true })}
                          title={`${dayNum}. ${m.label} ${yearData.year}`}
                        >
                          <button
                            type="button"
                            className={`cal-year-cell-num tabular-nums ${isToday ? 'today' : ''}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setAnchorDate(cellKey);
                              setSubView('day');
                            }}
                          >
                            {dayNum}
                          </button>
                        </div>
                      );
                    })}

                    {/* Continuous Multi-Day / All-Day Spanned Event Bars */}
                    <div className="cal-year-bars-layer">
                      {m.events.map(({ event, startDay, endDay, lane }) => {
                        const leftPct = ((startDay - 1) / 31) * 100;
                        const widthPct = ((endDay - startDay + 1) / 31) * 100;
                        const isPast = toDateKey(new Date(event.end_at)) < todayKey;
                        return (
                          <button
                            key={`${event.id}-${m.monthIndex}`}
                            type="button"
                            className={`cal-year-bar ${event.is_circled ? 'circled' : ''} ${
                              event.is_maybe ? 'maybe' : ''
                            } ${isPast ? 'past' : ''}`}
                            style={
                              {
                                left: `calc(${leftPct}% + 2px)`,
                                width: `calc(${widthPct}% - 4px)`,
                                top: `${22 + lane * 23}px`,
                                '--ev-color': event.calendar_color || '#1d4ed8',
                              } as React.CSSProperties
                            }
                            title={event.title}
                            onClick={(e) => {
                              e.stopPropagation();
                              openEditEventModal(event);
                            }}
                          >
                            <span className="cal-year-bar-text">{event.title}</span>
                            {event.is_maybe && <span className="cal-maybe-q">?</span>}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* ===================================================================
          EVENT CREATE / EDIT MODAL
          =================================================================== */}
      {eventModal && data && (
        <div className="modal-backdrop" onClick={() => setEventModal(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>
                {eventModal.id
                  ? de
                    ? 'Termin bearbeiten'
                    : 'Edit event'
                  : de
                  ? 'Neuer Termin'
                  : 'New event'}
              </h2>
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                onClick={() => setEventModal(null)}
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveEventModal}>
              <div className="modal-body">
                <div className="field">
                  <label>{de ? 'Titel' : 'Title'}</label>
                  <input
                    autoFocus
                    required
                    value={eventModal.title}
                    onChange={(e) => setEventModal({ ...eventModal, title: e.target.value })}
                    placeholder={de ? 'z. B. Kaffee mit Mira' : 'e.g. Coffee with Mira'}
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div className="field">
                    <label>{de ? 'Kalender' : 'Calendar'}</label>
                    <select
                      value={eventModal.calendar_id}
                      onChange={(e) => setEventModal({ ...eventModal, calendar_id: e.target.value })}
                    >
                      {data.calendars.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="field">
                    <label>{de ? 'Wiederholung' : 'Repeat'}</label>
                    <select
                      value={eventModal.recurrence}
                      onChange={(e) =>
                        setEventModal({
                          ...eventModal,
                          recurrence: e.target.value as EventDraft['recurrence'],
                        })
                      }
                    >
                      <option value="none">{de ? 'Einmalig' : 'Does not repeat'}</option>
                      <option value="weekly">{de ? 'Wöchentlich' : 'Weekly'}</option>
                      <option value="monthly">{de ? 'Monatlich' : 'Monthly'}</option>
                      <option value="yearly">{de ? 'Jährlich' : 'Yearly'}</option>
                    </select>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div className="field">
                    <label>{de ? 'Startdatum' : 'Start date'}</label>
                    <input
                      type="date"
                      value={eventModal.start_date}
                      onChange={(e) =>
                        setEventModal({
                          ...eventModal,
                          start_date: e.target.value,
                          end_date:
                            eventModal.end_date < e.target.value
                              ? e.target.value
                              : eventModal.end_date,
                        })
                      }
                    />
                  </div>
                  <div className="field">
                    <label>{de ? 'Enddatum' : 'End date'}</label>
                    <input
                      type="date"
                      value={eventModal.end_date}
                      onChange={(e) => setEventModal({ ...eventModal, end_date: e.target.value })}
                    />
                  </div>
                </div>

                {!eventModal.all_day && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    <div className="field">
                      <label>{de ? 'Beginn' : 'Start time'}</label>
                      <input
                        type="time"
                        value={eventModal.start_time}
                        onChange={(e) =>
                          setEventModal({ ...eventModal, start_time: e.target.value })
                        }
                      />
                    </div>
                    <div className="field">
                      <label>{de ? 'Ende' : 'End time'}</label>
                      <input
                        type="time"
                        value={eventModal.end_time}
                        onChange={(e) => setEventModal({ ...eventModal, end_time: e.target.value })}
                      />
                    </div>
                  </div>
                )}

                {/* HEY Signature Event Flags */}
                <div className="cal-flag-row">
                  <label className="cal-flag-toggle">
                    <input
                      type="checkbox"
                      checked={eventModal.all_day}
                      onChange={(e) => setEventModal({ ...eventModal, all_day: e.target.checked })}
                    />
                    <span>{de ? 'Ganztägig' : 'All day'}</span>
                  </label>
                  <label className="cal-flag-toggle">
                    <input
                      type="checkbox"
                      checked={eventModal.is_circled}
                      onChange={(e) =>
                        setEventModal({ ...eventModal, is_circled: e.target.checked })
                      }
                    />
                    <span>{de ? 'Einkreisen (Highlight)' : 'Circle event'}</span>
                  </label>
                  <label className="cal-flag-toggle">
                    <input
                      type="checkbox"
                      checked={eventModal.is_maybe}
                      onChange={(e) => setEventModal({ ...eventModal, is_maybe: e.target.checked })}
                    />
                    <span>{de ? 'Vielleicht (?)' : 'Maybe (?)'}</span>
                  </label>
                  <label className="cal-flag-toggle">
                    <input
                      type="checkbox"
                      checked={eventModal.show_countdown}
                      onChange={(e) =>
                        setEventModal({ ...eventModal, show_countdown: e.target.checked })
                      }
                    />
                    <span>Countdown</span>
                  </label>
                </div>

                <div className="field">
                  <label>{de ? 'Ort / Link' : 'Location'}</label>
                  <input
                    value={eventModal.location}
                    onChange={(e) => setEventModal({ ...eventModal, location: e.target.value })}
                    placeholder={de ? 'z. B. Café Viadukt oder Jitsi' : 'e.g. Zurich or Jitsi'}
                  />
                </div>

                <div className="field">
                  <label>{de ? 'Notizen' : 'Notes'}</label>
                  <textarea
                    rows={3}
                    value={eventModal.notes}
                    onChange={(e) => setEventModal({ ...eventModal, notes: e.target.value })}
                  />
                </div>

                {eventModal.thread_id && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      const tid = eventModal.thread_id!;
                      setEventModal(null);
                      onOpenThread(tid);
                    }}
                  >
                    <Mail size={14} />
                    <span>
                      {de ? 'Verknüpfte E-Mail öffnen' : 'Open linked email'}
                      {eventModal.thread_subject ? `: ${eventModal.thread_subject}` : ''}
                    </span>
                    <ExternalLink size={12} />
                  </button>
                )}
              </div>

              <div className="modal-footer">
                <div>
                  {eventModal.id && (
                    <button
                      type="button"
                      className="btn btn-sm btn-clay"
                      onClick={() => handleDeleteEvent(eventModal.id!)}
                    >
                      <Trash2 size={13} /> {t.delete}
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="btn btn-sm" onClick={() => setEventModal(null)}>
                    {t.cancel}
                  </button>
                  <button type="submit" className="btn btn-primary btn-sm">
                    {t.save}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================
          .ICS IMPORT MODAL
          =================================================================== */}
      {icsModalOpen && (
        <div className="modal-backdrop" onClick={() => setIcsModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>{de ? '.ics Kalenderdatei importieren' : 'Import .ics file'}</h2>
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                onClick={() => setIcsModalOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleImportIcs}>
              <div className="modal-body">
                <label className="btn btn-sm" style={{ cursor: 'pointer', alignSelf: 'flex-start' }}>
                  <Upload size={14} />
                  <span>{de ? '.ics Datei wählen…' : 'Choose .ics file…'}</span>
                  <input
                    type="file"
                    accept=".ics,text/calendar"
                    hidden
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (f) setIcsInput(await f.text());
                    }}
                  />
                </label>
                <div className="field">
                  <label>{de ? 'Oder .ics-Inhalt direkt einfügen' : 'Or paste .ics content'}</label>
                  <textarea
                    rows={7}
                    placeholder="BEGIN:VCALENDAR..."
                    value={icsInput}
                    onChange={(e) => setIcsInput(e.target.value)}
                  />
                </div>
              </div>
              <div className="modal-footer">
                <a href="/api/calendar/feed.ics" className="btn btn-xs btn-ghost">
                  <Download size={13} /> {de ? 'Eigenen .ics Feed laden' : 'Download my .ics feed'}
                </a>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setIcsModalOpen(false)}
                  >
                    {t.cancel}
                  </button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={!icsInput.trim()}>
                    {de ? 'Importieren' : 'Import'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
