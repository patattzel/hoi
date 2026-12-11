import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive, Trash2,
  BellRing,
  BookOpen,
  Calendar,
  Clock,
  Columns2,
  FileText,
  Globe,
  Hourglass,
  Inbox,
  Keyboard,
  Layers,
  Mail,
  Palette,
  PenSquare,
  Play,
  Receipt,
  Scissors,
  Search,
  Settings,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import type { LayoutMode, MailAccount, ThemeId, ThreadSummary, User, ViewMode } from '../types';
import { api } from '../api';
import { formatRelativeTime, strings, THEME_META } from '../i18n';

interface CommandPaletteProps {
  user: User;
  accounts?: MailAccount[];
  activeAccountId?: string;
  initialQuery?: string;
  layoutMode: LayoutMode;
  onClose: () => void;
  onNavigate: (view: ViewMode) => void;
  onSelectAccount?: (accountId: string) => void;
  onSearchImapArchive?: (q: string) => void;
  onOpenThread: (threadId: string) => void;
  onCompose: () => void;
  onSetTheme: (theme: ThemeId) => void;
  onToggleLayout: () => void;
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
  accounts = [],
  activeAccountId = 'all',
  initialQuery = '',
  layoutMode,
  onClose,
  onNavigate,
  onSelectAccount,
  onSearchImapArchive,
  onOpenThread,
  onCompose,
  onSetTheme,
  onToggleLayout,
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
      void api.threads('everything', q, activeAccountId).then((res) => {
        setThreads(res.threads.slice(0, 6));
      });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [query, activeAccountId]);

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
        id: 'nav-waiting-on',
        group: 'navigate',
        label: t.waitingOn,
        hint: '8',
        icon: <Hourglass size={15} />,
        run: () => {
          onNavigate('waiting_on');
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
        id: 'nav-trash',
        group: 'navigate',
        label: t.trash,
        icon: <Trash2 size={15} />,
        run: () => { onNavigate('trash'); onClose(); },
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
        id: 'act-layout',
        group: 'actions',
        label:
          layoutMode === 'split'
            ? user.locale === 'de'
              ? 'Zu Reading Desk wechseln'
              : 'Switch to Reading Desk'
            : user.locale === 'de'
            ? 'Zu Split View wechseln'
            : 'Switch to Split View',
        hint: 'V',
        icon: <Columns2 size={15} />,
        run: () => {
          onToggleLayout();
          onClose();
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
      ...THEME_META.map((m) => ({
        id: `act-theme-${m.id}`,
        group: 'actions' as const,
        label: `Theme: ${user.locale === 'de' ? m.labelDe : m.labelEn}`,
        hint: user.theme === m.id ? (user.locale === 'de' ? 'Aktiv' : 'Active') : undefined,
        icon: <Palette size={15} />,
        run: () => {
          onSetTheme(m.id);
          onClose();
        },
      })),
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
      ...(accounts.length > 1 && onSelectAccount
        ? [
            {
              id: 'acc-all',
              group: 'navigate' as const,
              label:
                user.locale === 'de'
                  ? `Postfach: Alle Postfächer (${accounts.length})`
                  : `Mailbox: All Mailboxes (${accounts.length})`,
              hint: activeAccountId === 'all' ? 'Aktiv' : undefined,
              icon: <Mail size={15} />,
              run: () => {
                onSelectAccount('all');
                onClose();
              },
            },
            ...accounts.map((acc) => ({
              id: `acc-${acc.id}`,
              group: 'navigate' as const,
              label: `${user.locale === 'de' ? 'Postfach' : 'Mailbox'}: ${acc.email_address}`,
              hint: activeAccountId === acc.id ? 'Aktiv' : undefined,
              icon: <Mail size={15} />,
              run: () => {
                onSelectAccount(acc.id);
                onClose();
              },
            })),
          ]
        : []),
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
          ...(onSearchImapArchive && accounts.length > 0
            ? [
                {
                  id: 'act-imap-search',
                  group: 'threads' as const,
                  label:
                    user.locale === 'de'
                      ? `Im gesamten IMAP-Serverarchiv (Cloudron Solr) nach „${query.trim()}“ suchen`
                      : `Search full IMAP server archive for "${query.trim()}"`,
                  icon: <Search size={15} />,
                  run: () => {
                    onSearchImapArchive(query.trim());
                    onClose();
                  },
                },
              ]
            : []),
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
    layoutMode,
    accounts,
    activeAccountId,
    t,
    onClose,
    onNavigate,
    onSelectAccount,
    onSearchImapArchive,
    onOpenThread,
    onCompose,
    onSetTheme,
    onToggleLayout,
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
                ? 'Mails und Notizen durchsuchen…'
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
