import React, { useEffect, useRef, useState } from 'react';
import { Calendar, Clock, Plus, Sparkles, Trash2 } from 'lucide-react';
import type { CalendarEvent, SnippetItem } from '../types';
import { api } from '../api';
import { Locale, strings } from '../i18n';

interface ComposerAssistBarProps {
  locale: Locale;
  currentText: string;
  onInsertText: (text: string) => void;
  showWaitingOption?: boolean;
  markWaitingOn?: boolean;
  onToggleWaitingOn?: (next: boolean) => void;
  followUpDays?: number;
  onChangeFollowUpDays?: (days: number) => void;
  onToast?: (msg: string) => void;
}

function toDateKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function computeFreeSlots(events: CalendarEvent[], locale: Locale): string[] {
  const de = locale === 'de';
  const now = new Date();
  const slots: string[] = [];

  for (let offset = 0; offset < 8 && slots.length < 3; offset++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    const dow = day.getDay();
    if (dow === 0 || dow === 6) continue; // Business days Mon-Fri

    const startHour = offset === 0 ? Math.max(9, now.getHours() + 1) : 9;
    if (startHour >= 17) continue;

    const dayEvents = events
      .filter((ev) => !ev.all_day)
      .map((ev) => ({
        start: new Date(ev.start_at).getTime(),
        end: new Date(ev.end_at).getTime(),
      }))
      .sort((a, b) => a.start - b.start);

    // Candidate 60-min windows at 09:30, 11:00, 14:00, 16:00
    const candidateHours = [9.5, 11, 14, 16];
    for (const h of candidateHours) {
      if (slots.length >= 3) break;
      const wholeH = Math.floor(h);
      const mins = Math.round((h - wholeH) * 60);
      const slotStart = new Date(day.getFullYear(), day.getMonth(), day.getDate(), wholeH, mins, 0);
      const slotEnd = new Date(slotStart.getTime() + 60 * 60 * 1000);
      if (slotStart.getTime() <= now.getTime() + 30 * 60 * 1000) continue;

      const overlaps = dayEvents.some(
        (ev) => ev.start < slotEnd.getTime() && ev.end > slotStart.getTime()
      );
      if (!overlaps) {
        const dayStr = slotStart.toLocaleDateString(de ? 'de-DE' : 'en-US', {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
        });
        const pad = (n: number) => String(n).padStart(2, '0');
        const t1 = `${pad(slotStart.getHours())}:${pad(slotStart.getMinutes())}`;
        const t2 = `${pad(slotEnd.getHours())}:${pad(slotEnd.getMinutes())}`;
        slots.push(de ? `– ${dayStr}, ${t1}–${t2} Uhr` : `– ${dayStr}, ${t1}–${t2}`);
        break; // Max 1 preferred slot per day so options span multiple days
      }
    }
  }

  return slots;
}

export const ComposerAssistBar: React.FC<ComposerAssistBarProps> = ({
  locale,
  currentText,
  onInsertText,
  showWaitingOption = true,
  markWaitingOn = false,
  onToggleWaitingOn,
  followUpDays = 0,
  onChangeFollowUpDays,
  onToast,
}) => {
  const t = strings[locale];
  const de = locale === 'de';
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const [snippets, setSnippets] = useState<SnippetItem[]>([]);
  const [filter, setFilter] = useState('');
  const [creating, setCreating] = useState(false);
  const [newShortcut, setNewShortcut] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newBody, setNewBody] = useState('');
  const [loadingSlots, setLoadingSlots] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setSnippetsOpen(false);
      }
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const openSnippets = async () => {
    const next = !snippetsOpen;
    setSnippetsOpen(next);
    if (next) {
      const res = await api.snippets();
      setSnippets(res.snippets);
    }
  };

  const handleInsertFreeSlots = async () => {
    setSnippetsOpen(false);
    setLoadingSlots(true);
    try {
      const today = new Date();
      const nextWeek = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 7);
      const [w1, w2] = await Promise.all([
        api.calendarOverview('week', toDateKey(today)),
        api.calendarOverview('week', toDateKey(nextWeek)),
      ]);
      const merged = [...w1.events, ...w2.events];
      const slots = computeFreeSlots(merged, locale);
      if (slots.length === 0) {
        onToast?.(de ? 'Keine freien Zeitfenster gefunden' : 'No open calendar slots found');
        return;
      }
      const header = de ? 'Folgende Termine würden bei mir gut passen:' : 'Here are a few times that work for me:';
      onInsertText(`${header}\n${slots.join('\n')}`);
      onToast?.(de ? 'Freie Kalender-Zeiten eingefügt' : 'Inserted free calendar slots');
    } finally {
      setLoadingSlots(false);
    }
  };

  const handleSaveSnippet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newShortcut.trim() || !newTitle.trim() || !newBody.trim()) return;
    const res = await api.saveSnippet({
      shortcut: newShortcut.trim(),
      title: newTitle.trim(),
      body: newBody.trim(),
    });
    setSnippets((prev) => {
      const filtered = prev.filter((s) => s.shortcut !== res.snippet.shortcut);
      return [...filtered, res.snippet].sort((a, b) => a.shortcut.localeCompare(b.shortcut));
    });
    setCreating(false);
    setNewShortcut('');
    setNewTitle('');
    setNewBody('');
    onToast?.(de ? `Textbaustein /${res.snippet.shortcut} gespeichert` : `Saved /${res.snippet.shortcut}`);
  };

  const filteredSnippets = snippets.filter((s) => {
    const q = filter.trim().toLowerCase().replace(/^\/+/, '');
    if (!q) return true;
    return (
      s.shortcut.toLowerCase().includes(q) ||
      s.title.toLowerCase().includes(q) ||
      s.body.toLowerCase().includes(q)
    );
  });

  return (
    <div className="composer-assist-bar" ref={barRef}>
      <button
        type="button"
        className={`assist-chip ${snippetsOpen ? 'active' : ''}`}
        onClick={() => void openSnippets()}
        title={t.snippets}
      >
        <Sparkles size={12} />
        <span>/ {t.snippets}</span>
      </button>

      <button
        type="button"
        className="assist-chip"
        disabled={loadingSlots}
        onClick={() => void handleInsertFreeSlots()}
        title={de ? 'Freie Slots aus HOI Kalender einfügen' : 'Insert open slots from HOI Calendar'}
      >
        <Calendar size={12} />
        <span>{loadingSlots ? '…' : t.insertFreeSlots}</span>
      </button>

      {showWaitingOption && onToggleWaitingOn && (
        <>
          <button
            type="button"
            className={`assist-chip ${markWaitingOn ? 'active' : ''}`}
            onClick={() => {
              setSnippetsOpen(false);
              onToggleWaitingOn(!markWaitingOn);
            }}
            title={
              de
                ? 'Nach dem Senden in „Warten auf Antwort“ ablegen'
                : 'Track in Awaiting Reply after sending'
            }
          >
            <Clock size={12} />
            <span>{t.waitingOn}</span>
          </button>

          {markWaitingOn && onChangeFollowUpDays && (
            <select
              className="assist-followup-select"
              aria-label={de ? 'Erinnerung' : 'Follow-up reminder'}
              value={followUpDays}
              onChange={(e) => onChangeFollowUpDays(Number(e.target.value))}
            >
              <option value={0}>{de ? 'Ohne Erinnerung' : 'No reminder'}</option>
              <option value={3}>{de ? 'Erinnern in 3 Tagen' : 'Remind in 3d'}</option>
              <option value={7}>{de ? 'Erinnern in 7 Tagen' : 'Remind in 7d'}</option>
            </select>
          )}
        </>
      )}

      {snippetsOpen && (
        <div className="snippets-popover">
          <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
            <input
              autoFocus
              placeholder={de ? 'Kürzel suchen (/danke)…' : 'Filter snippets…'}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              style={{
                flex: 1,
                height: 30,
                padding: '0 9px',
                borderRadius: 'var(--r-sm)',
                border: '1px solid var(--hairline-strong)',
                background: 'var(--bg-desk)',
                fontSize: 12.5,
                outline: 'none',
              }}
            />
            <button
              type="button"
              className="btn btn-xs"
              onClick={() => {
                setCreating((c) => !c);
                if (!creating && currentText.trim()) setNewBody(currentText.trim());
              }}
            >
              <Plus size={12} /> {de ? 'Neu' : 'New'}
            </button>
          </div>

          {creating ? (
            <form
              onSubmit={handleSaveSnippet}
              style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 4 }}
            >
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  required
                  placeholder={de ? 'Kürzel (z. B. angebot)' : 'Shortcut'}
                  value={newShortcut}
                  onChange={(e) => setNewShortcut(e.target.value)}
                  style={{
                    width: 120,
                    padding: '5px 8px',
                    borderRadius: 'var(--r-sm)',
                    border: '1px solid var(--hairline-strong)',
                    background: 'var(--bg-desk)',
                    fontSize: 12,
                  }}
                />
                <input
                  required
                  placeholder={de ? 'Titel' : 'Title'}
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  style={{
                    flex: 1,
                    padding: '5px 8px',
                    borderRadius: 'var(--r-sm)',
                    border: '1px solid var(--hairline-strong)',
                    background: 'var(--bg-desk)',
                    fontSize: 12,
                  }}
                />
              </div>
              <textarea
                required
                rows={3}
                placeholder={de ? 'Baustein-Text…' : 'Snippet body…'}
                value={newBody}
                onChange={(e) => setNewBody(e.target.value)}
                style={{
                  width: '100%',
                  padding: '6px 8px',
                  borderRadius: 'var(--r-sm)',
                  border: '1px solid var(--hairline-strong)',
                  background: 'var(--bg-desk)',
                  fontSize: 12.5,
                }}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                <button type="button" className="btn btn-xs" onClick={() => setCreating(false)}>
                  {t.cancel}
                </button>
                <button type="submit" className="btn btn-xs btn-primary">
                  {t.save}
                </button>
              </div>
            </form>
          ) : (
            <div style={{ maxHeight: 230, overflowY: 'auto' }}>
              {filteredSnippets.length === 0 ? (
                <div style={{ padding: 12, textAlign: 'center', fontSize: 12.5, color: 'var(--ink-3)' }}>
                  {de ? 'Keine Textbausteine gefunden.' : 'No snippets found.'}
                </div>
              ) : (
                filteredSnippets.map((s) => (
                  <div
                    key={s.id}
                    className="snippet-row"
                    onClick={() => {
                      onInsertText(s.body);
                      setSnippetsOpen(false);
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <kbd>/{s.shortcut}</kbd>
                        <span style={{ fontWeight: 600, fontSize: 12.5 }}>{s.title}</span>
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          color: 'var(--ink-3)',
                          marginTop: 2,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          maxWidth: 270,
                        }}
                      >
                        {s.body}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-icon btn-ghost"
                      title={t.delete}
                      onClick={(e) => {
                        e.stopPropagation();
                        void api.deleteSnippet(s.id).then(() => {
                          setSnippets((prev) => prev.filter((item) => item.id !== s.id));
                        });
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
