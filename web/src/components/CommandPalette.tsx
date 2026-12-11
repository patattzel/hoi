import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  BellRing,
  BookOpen,
  Calendar,
  Clock,
  FileText,
  Globe,
  Inbox,
  Keyboard,
  Layers,
  Moon,
  PenSquare,
  Play,
  Receipt,
  Scissors,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  Users,
  X,
} from 'lucide-react';
import type { ThreadSummary, User, ViewMode } from '../types';
import { api } from '../api';
import { formatRelativeTime, strings } from '../i18n';

interface CommandPaletteProps {
  user: User;
  initialQuery?: string;
  onClose: () => void;
  onNavigate: (view: ViewMode) => void;
  onOpenThread: (threadId: string) => void;
  onCompose: () => void;
  onToggleTheme: () => void;
  onToggleLocale: () => void;
  onOpenShortcuts: () => void;
  onApplySearchFilter: (q: string) => void;
}

interface PaletteEntry {
  id: string;
  group: 'threads' | 'navigate' | 'actions';
  label: string;
  hint?: string;
  icon: React.ReactNode;
  run: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  user,
  initialQuery = '',
  onClose,
  onNavigate,
  onOpenThread,
  onCompose,
  onToggleTheme,
  onToggleLocale,
  onOpenShortcuts,
  onApplySearchFilter,
}) => {
  const t = strings[user.locale];
  const [query, setQuery] = useState(initialQuery);
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setThreads([]);
      return;
    }
    const timer = window.setTimeout(() => {
      void api.threads('everything', q).then((res) => {
        setThreads(res.threads.slice(0, 6));
      });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [query]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const q = query.trim().toLowerCase();

    const navItems: PaletteEntry[] = [
      {
        id: 'nav-imbox',
        group: 'navigate',
        label: t.imbox,
        hint: '1',
        icon: <Inbox size={15} />,
        run: () => {
          onNavigate('imbox');
          onClose();
        },
      },
      {
        id: 'nav-feed',
        group: 'navigate',
        label: t.feed,
        hint: '2',
        icon: <BookOpen size={15} />,
        run: () => {
          onNavigate('feed');
          onClose();
        },
      },
      {
        id: 'nav-paper',
        group: 'navigate',
        label: t.paperTrail,
        hint: '3',
        icon: <Receipt size={15} />,
        run: () => {
          onNavigate('paper_trail');
          onClose();
        },
      },
      {
        id: 'nav-calendar',
        group: 'navigate',
        label: `HOI ${t.calendar}`,
        hint: '7',
        icon: <Calendar size={15} />,
        run: () => {
          onNavigate('calendar');
          onClose();
        },
      },
      {
        id: 'nav-reply-later',
        group: 'navigate',
        label: t.replyLater,
        hint: '4',
        icon: <Clock size={15} />,
        run: () => {
          onNavigate('reply_later');
          onClose();
        },
      },
      {
        id: 'nav-set-aside',
        group: 'navigate',
        label: t.setAside,
        hint: '5',
        icon: <Layers size={15} />,
        run: () => {
          onNavigate('set_aside');
          onClose();
        },
      },
      {
        id: 'nav-bubble-up',
        group: 'navigate',
        label: t.bubbleUpView,
        hint: '6',
        icon: <BellRing size={15} />,
        run: () => {
          onNavigate('bubble_up');
          onClose();
        },
      },
      {
        id: 'nav-screener',
        group: 'navigate',
        label: t.screener,
        hint: 'G S',
        icon: <ShieldCheck size={15} />,
        run: () => {
          onNavigate('screener');
          onClose();
        },
      },
      {
        id: 'nav-files',
        group: 'navigate',
        label: t.files,
        icon: <FileText size={15} />,
        run: () => {
          onNavigate('files');
          onClose();
        },
      },
      {
        id: 'nav-clips',
        group: 'navigate',
        label: t.clips,
        icon: <Scissors size={15} />,
        run: () => {
          onNavigate('clips');
          onClose();
        },
      },
      {
        id: 'nav-world',
        group: 'navigate',
        label: t.world,
        icon: <Globe size={15} />,
        run: () => {
          onNavigate('world');
          onClose();
        },
      },
      {
        id: 'nav-senders',
        group: 'navigate',
        label: t.senders,
        icon: <Users size={15} />,
        run: () => {
          onNavigate('senders');
          onClose();
        },
      },
      {
        id: 'nav-everything',
        group: 'navigate',
        label: t.everything,
        icon: <Archive size={15} />,
        run: () => {
          onNavigate('everything');
          onClose();
        },
      },
      {
        id: 'nav-settings',
        group: 'navigate',
        label: t.settings,
        icon: <Settings size={15} />,
        run: () => {
          onNavigate('settings');
          onClose();
        },
      },
    ];

    const actionItems: PaletteEntry[] = [
      {
        id: 'act-compose',
        group: 'actions',
        label: user.locale === 'de' ? 'Neue E-Mail schreiben' : 'Write new email',
        hint: 'C',
        icon: <PenSquare size={15} />,
        run: () => {
          onClose();
          onCompose();
        },
      },
      {
        id: 'act-focus',
        group: 'actions',
        label: `${t.focusAndReply} starten`,
        icon: <Play size={15} />,
        run: () => {
          onNavigate('focus_reply');
          onClose();
        },
      },
      {
        id: 'act-theme',
        group: 'actions',
        label:
          user.theme === 'dark'
            ? user.locale === 'de'
              ? 'Zu hellem Papier wechseln'
              : 'Switch to light paper'
            : user.locale === 'de'
            ? 'Zu dunklem Schreibtisch wechseln'
            : 'Switch to dark desk',
        icon: user.theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />,
        run: () => {
          onToggleTheme();
          onClose();
        },
      },
      {
        id: 'act-locale',
        group: 'actions',
        label: `Sprache wechseln (${user.locale === 'de' ? 'English' : 'Deutsch'})`,
        icon: <Globe size={15} />,
        run: () => {
          onToggleLocale();
          onClose();
        },
      },
      {
        id: 'act-shortcuts',
        group: 'actions',
        label: t.shortcuts,
        hint: '?',
        icon: <Keyboard size={15} />,
        run: () => {
          onClose();
          onOpenShortcuts();
        },
      },
    ];

    const threadEntries: PaletteEntry[] = threads.map((th) => ({
      id: `th-${th.id}`,
      group: 'threads',
      label: th.subject,
      hint: `${th.primary_sender_name || th.primary_sender_email} · ${formatRelativeTime(
        th.last_message_at,
        user.locale
      )}`,
      icon: <Inbox size={15} />,
      run: () => {
        onOpenThread(th.id);
        onClose();
      },
    }));

    const filterOption: PaletteEntry[] = q
      ? [
          {
            id: 'act-filter-list',
            group: 'threads',
            label:
              user.locale === 'de'
                ? `Alle Treffer zu „${query.trim()}“ in Liste öffnen`
                : `Show all results for "${query.trim()}"`,
            hint: 'Enter',
            icon: <Search size={15} />,
            run: () => {
              onApplySearchFilter(query.trim());
              onClose();
            },
          },
        ]
      : [];

    const filteredStatic = [...actionItems, ...navItems].filter((item) =>
      !q ? true : item.label.toLowerCase().includes(q)
    );

    return [...threadEntries, ...filterOption, ...filteredStatic];
  }, [
    query,
    threads,
    user.locale,
    user.theme,
    t,
    onClose,
    onNavigate,
    onOpenThread,
    onCompose,
    onToggleTheme,
    onToggleLocale,
    onOpenShortcuts,
    onApplySearchFilter,
  ]);

  useEffect(() => {
    setCursor(0);
  }, [entries.length, query]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCursor((c) => (entries.length === 0 ? 0 : (c + 1) % entries.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor((c) => (entries.length === 0 ? 0 : (c - 1 + entries.length) % entries.length));
    } else if (e.key === 'Enter' && entries[cursor]) {
      e.preventDefault();
      entries[cursor].run();
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        id="command-palette"
        className="palette-card"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="palette-input-row">
          <Search size={16} color="var(--ink-3)" />
          <input
            ref={inputRef}
            id="palette-search-input"
            placeholder={
              user.locale === 'de'
                ? 'Nach Mails suchen oder direkt springen…'
                : 'Search emails or jump anywhere…'
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="btn btn-icon btn-ghost"
              onClick={() => setQuery('')}
              aria-label="Suche leeren"
            >
              <X size={14} />
            </button>
          )}
          <kbd>Esc</kbd>
        </div>

        <div className="palette-list">
          {entries.length === 0 ? (
            <div style={{ padding: 20, textAlign: 'center', color: 'var(--ink-3)', fontSize: 13.5 }}>
              {user.locale === 'de' ? 'Keine Treffer gefunden.' : 'No matches found.'}
            </div>
          ) : (
            entries.map((entry, idx) => (
              <button
                key={entry.id}
                type="button"
                className={`palette-item ${idx === cursor ? 'active' : ''}`}
                onMouseEnter={() => setCursor(idx)}
                onClick={entry.run}
              >
                <span className="dropdown-item-left" style={{ minWidth: 0 }}>
                  <span style={{ color: 'var(--ink-3)', display: 'inline-flex' }}>{entry.icon}</span>
                  <span
                    style={{
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {entry.label}
                  </span>
                </span>
                {entry.hint && (
                  <span style={{ fontSize: 12, color: 'var(--ink-3)', flexShrink: 0 }}>
                    {entry.hint.length <= 3 ? <kbd>{entry.hint}</kbd> : entry.hint}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
