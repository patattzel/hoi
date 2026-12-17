import { MailRound } from './MailRound';
import { Pinboard } from './Pinboard';
import { SandboxedMailFrame } from './SandboxedMailFrame';
import { PanelsTopLeft, ArrowRight, Inbox } from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Trash2, Undo2, Award,
  BellRing,
  BookOpen,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Columns2,
  Eye,
  FileText,
  GitMerge,
  Hourglass,
  Layers,
  ListChecks,
  MailMinus,
  Paperclip,
  Play,
  Receipt,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  StickyNote,
  UserRound,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AttachmentItem,
  CalendarEvent,
  LayoutMode,
  MailAccount,
  Summary,
  ThreadSummary,
  ViewMode,
} from '../types';
import { api } from '../api';
import {
  estimateReadingMinutes,
  formatRelativeTime,
  getMonogramPalette,
  Locale,
  strings,
} from '../i18n';

function localTodayKey(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

interface ThreadListViewProps {
  onRefresh: () => Promise<void>;
  view: ViewMode;
  threads: ThreadSummary[];
  summary: Summary;
  accounts?: MailAccount[];
  activeAccountId?: string;
  locale: Locale;
  isDark: boolean;
  searchQuery: string;
  activeSplitThreadId?: string | null;
  layoutMode?: LayoutMode;
  onOpenThread: (threadId: string) => void;
  onTrash: (ids: string[], restore: boolean) => void;
  movingTrash: boolean;
  onQuickPatch: (threadId: string, patch: Record<string, unknown>, toast?: string) => void;
  onBulkPatch: (threadIds: string[], patch: Record<string, unknown>, toast?: string) => void;
  onMergeTwo: (targetId: string, sourceId: string) => void;
  onPreviewFile: (file: AttachmentItem) => void;
  onLaunchFocusReply: () => void;
  onSelectView: (v: ViewMode) => void;
  onToggleLayout?: () => void;
  onOpenSenderDossier?: (senderId: string) => void;
  onFollowUpThread?: (threadId: string) => void;
  onUnsubscribeSuccess?: () => void;
  onSearchImapArchive?: (query: string) => void;
}

export const ThreadListView: React.FC<ThreadListViewProps> = ({
  view,
  onRefresh,
  threads: source,
  summary,
  accounts = [],
  activeAccountId = 'all',
  locale,
  isDark,
  searchQuery,
  activeSplitThreadId,
  layoutMode = 'desk',
  onOpenThread,
  onTrash, movingTrash, onQuickPatch,
  onBulkPatch,
  onMergeTwo,
  onPreviewFile,
  onLaunchFocusReply,
  onSelectView,
  onToggleLayout,
  onOpenSenderDossier,
  onFollowUpThread,
  onUnsubscribeSuccess,
  onSearchImapArchive,
}) => {
  const t = strings[locale];
  const de = locale === 'de';
  const [filter, setFilter] = useState<'all' | 'files' | 'notes' | 'board'>('all');
  const [round, setRound] = useState<{queue: ThreadSummary[]; noteOnly: boolean}>();
  const showNote = (thread: ThreadSummary) => setRound({queue: [thread], noteOnly: true});
  const [board, setBoard] = useState<ThreadSummary[]>();
  const [boardError, setBoardError] = useState(false);
  const refreshBoard = () => {
    void onRefresh().catch(() => setBoardError(true));
  };
  useEffect(() => {
    if (filter !== 'board') return;
    let live = true;
    setBoardError(false);
    api.threads('board', '', activeAccountId).then(result => {
      if (live) setBoard(result.threads);
    }).catch(() => { if (live) setBoardError(true); });
    return () => { live = false; };
  }, [activeAccountId, filter, source]);
  const threads = useMemo(() => {
    if (filter === 'board') return [];
    if (filter === 'notes') return source.filter(th => th.note_count);
    if (filter === 'files') return source.filter(th => th.has_attachments);
    if (view !== 'imbox' || searchQuery) return source;
    return [...source].sort((a,b) => Number(a.is_seen) - Number(b.is_seen));
  }, [source, filter, view, searchQuery]);
  const [focusedIndex, setFocusedIndex] = useState(-1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [paperOnlyWithFiles, setPaperOnlyWithFiles] = useState(false);
  const [bundleMode, setBundleMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('hoi_bundle_mode_v1') === '1';
    } catch {
      return false;
    }
  });
  const [expandedBundles, setExpandedBundles] = useState<Record<string, boolean>>({});
  const [briefCollapsed, setBriefCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('hoi_brief_collapsed_v1') === '1';
    } catch {
      return false;
    }
  });
  const [todayEvents, setTodayEvents] = useState<CalendarEvent[]>([]);
  const [unsubConfirmId, setUnsubConfirmId] = useState<string | null>(null);

  const toggleBundleMode = () => {
    setBundleMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('hoi_bundle_mode_v1', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const toggleBriefCollapsed = () => {
    setBriefCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('hoi_brief_collapsed_v1', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  useEffect(() => {
    if (view !== 'imbox' || searchQuery) return;
    let alive = true;
    void api
      .calendarOverview('day', localTodayKey())
      .then((res) => {
        if (alive) setTodayEvents(res.events || []);
      })
      .catch(() => {
        if (alive) setTodayEvents([]);
      });
    return () => {
      alive = false;
    };
  }, [view, searchQuery]);

  const indexMap = useMemo(() => {
    const map = new Map<string, number>();
    threads.forEach((th, idx) => map.set(th.id, idx));
    return map;
  }, [threads]);

  useEffect(() => {
    setFocusedIndex(-1);
    setSelectedIds([]);
    setUnsubConfirmId(null);
  }, [view, searchQuery]);

  useEffect(() => {
    if (focusedIndex >= 0) document.querySelector('.thread-row.focused')?.scrollIntoView({block: 'nearest'});
  }, [focusedIndex]);

  const restoring = view === 'trash' && !searchQuery;
  const swipe = React.useRef<{x: number; y: number; id: string} | null>(null);
  const moveSelection = (ids: string[]) => {
    if (!ids.length || movingTrash) return;
    setSelectedIds([]);
    setFocusedIndex(-1);
    onTrash(ids, restoring);
  };
  const moveButton = (th: ThreadSummary) => (
    <button type="button" className="row-note trash-action" disabled={movingTrash}
      title={restoring ? t.restore : t.toTrash}
      aria-label={(restoring ? t.restore : t.toTrash) + ' · ' + th.subject}
      onClick={e => { e.stopPropagation(); moveSelection([th.id]); }}>
      {restoring ? <><Undo2 size={16}/>{t.restore}</> : <Trash2 size={16}/>}
    </button>
  );

  // Keyboard navigation in list views (j/k, Enter, x, e, l, s, t, w, i)
  useEffect(() => {
    const listModes: ViewMode[] = [
      'imbox',
      'paper_trail',
      'bubble_up',
      'reply_later',
      'set_aside',
      'waiting_on',
      'everything',
      'sent',
      'ignored', 'trash',
    ];
    if (!listModes.includes(view)) return;

    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const deleteSelection = e.key === 'Delete' && (e.target as HTMLElement)?.matches('.row-checkbox');
      if ((tag === 'INPUT' && !deleteSelection) || tag === 'TEXTAREA' || tag === 'SELECT' || e.metaKey || e.ctrlKey) {
        return;
      }
      if (!threads.length || document.querySelector('dialog[open]') || e.defaultPrevented ||
          (tag === 'BUTTON' && e.key === 'Enter')) return;

      if (e.key === 'Delete') {
        if (restoring || e.repeat || e.altKey || e.shiftKey || movingTrash ||
            (e.target as HTMLElement)?.isContentEditable || document.querySelector('.modal-backdrop, .hoi-launcher-menu')) return;
        const rowId = (e.target as HTMLElement)?.closest<HTMLElement>('[data-row-id]')?.dataset.rowId;
        const focused = document.querySelector<HTMLElement>('.thread-row.focused')?.dataset.rowId;
        const id = rowId || focused || (window.innerWidth >= 980 ? activeSplitThreadId : null);
        const ids = selectedIds.length ? selectedIds.filter(id => indexMap.has(id)) : id ? [id] : [];
        if (ids.length) {
          e.preventDefault();
          moveSelection(ids);
        }
        return;
      }
      if (restoring && !['j','k','ArrowDown','ArrowUp','Enter','x','X'].includes(e.key)) return;
      if (e.key === 'n' && !activeSplitThreadId && threads[focusedIndex] &&
          (view === 'imbox' || searchQuery || !['bubble_up', 'paper_trail'].includes(view))) {
        e.preventDefault();
        showNote(threads[focusedIndex]);
      } else if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        setFocusedIndex((i) => Math.min(threads.length - 1, i + 1));
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        setFocusedIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && focusedIndex >= 0 && threads[focusedIndex]) {
        e.preventDefault();
        onOpenThread(threads[focusedIndex].id);
      } else if ((e.key === 'x' || e.key === 'X') && focusedIndex >= 0 && threads[focusedIndex]) {
        e.preventDefault();
        const id = threads[focusedIndex].id;
        setSelectedIds((prev) =>
          prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]
        );
      } else if ((e.key === 'e' || e.key === 'E') && focusedIndex >= 0 && threads[focusedIndex]) {
        e.preventDefault();
        const th = threads[focusedIndex];
        onQuickPatch(th.id, { is_seen: !th.is_seen }, th.is_seen ? t.markUnseen : t.markSeen);
      } else if ((e.key === 'l' || e.key === 'L') && focusedIndex >= 0 && threads[focusedIndex]) {
        e.preventDefault();
        const th = threads[focusedIndex];
        onQuickPatch(th.id, { is_reply_later: !th.is_reply_later }, t.replyLater);
      } else if ((e.key === 's' || e.key === 'S') && focusedIndex >= 0 && threads[focusedIndex]) {
        e.preventDefault();
        const th = threads[focusedIndex];
        onQuickPatch(th.id, { is_set_aside: !th.is_set_aside }, t.setAside);
      } else if ((e.key === 'w' || e.key === 'W') && focusedIndex >= 0 && threads[focusedIndex]) {
        e.preventDefault();
        const th = threads[focusedIndex];
        onQuickPatch(
          th.id,
          { is_waiting_on: !th.is_waiting_on },
          th.is_waiting_on
            ? locale === 'de'
              ? 'Warten beendet'
              : 'Cleared waiting status'
            : t.waitingOn
        );
      } else if ((e.key === 'i' || e.key === 'I') && focusedIndex >= 0 && threads[focusedIndex]) {
        const th = threads[focusedIndex];
        if (th.sender_id && onOpenSenderDossier) {
          e.preventDefault();
          onOpenSenderDossier(th.sender_id);
        }
      } else if ((e.key === 't' || e.key === 'T') && focusedIndex >= 0 && threads[focusedIndex]) {
        e.preventDefault();
        const th = threads[focusedIndex];
        onQuickPatch(
          th.id,
          { is_golden: !th.is_golden },
          th.is_golden ? t.unpinned : t.pinned
        );
      }
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, threads, focusedIndex, selectedIds, movingTrash, onTrash, activeSplitThreadId, searchQuery, locale, onOpenThread, onQuickPatch, onOpenSenderDossier, t]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  // =========================================================================
  // THE FEED — Calm 66ch Editorial Reading Stream
  // =========================================================================
  if (view === 'feed') {
    return (
      <div>
        <div className="page-header">
          <div className="page-title-wrap">
            <h1>{t.feed}</h1>
            <p className="page-subtitle">{t.feedSubtitle}</p>
          </div>
        </div>

        {threads.length === 0 ? (
          <div className="empty-state">
            <BookOpen size={36} color="var(--sage)" />
            <h2>{t.noThreads}</h2>
            <p>
              {locale === 'de'
                ? 'Wähle unter „Neue Absender“ für Newsletter die Option „Lesestoff“.'
                : 'Choose Reading for newsletters under New senders.'}
            </p>
          </div>
        ) : (
          <div className="feed-stream">
            {threads.map((thread) => {
              const initials = (thread.primary_sender_name || thread.primary_sender_email)
                .slice(0, 2)
                .toUpperCase();
              const stamp = getMonogramPalette(thread.primary_sender_email, isDark);
              const blocked =
                thread.latestMessage?.spy_pixels_blocked?.length ||
                thread.spy_pixels_blocked_total;
              const htmlBody =
                thread.latestMessage?.html_sanitized || `<p>${thread.snippet}</p>`;
              const mins = estimateReadingMinutes(htmlBody);

              return (
                <article key={thread.id} className="feed-card">
                  <div className="feed-card-header">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                      <div
                        className="avatar avatar-sm"
                        style={{
                          backgroundColor: stamp.bg,
                          color: stamp.fg,
                          borderColor: stamp.border,
                        }}
                      >
                        {initials}
                      </div>
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 14 }}>
                          {thread.primary_sender_name || thread.primary_sender_email}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>
                          {formatRelativeTime(thread.last_message_at, locale)} · {mins} Min. Lesezeit
                        </div>
                      </div>
                    </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        {blocked > 0 && (
                          <span className="quiet-shield-link" title={t.spyPixelsBlocked(blocked)}>
                            <ShieldCheck size={13} color="var(--sage)" /> {blocked}
                          </span>
                        )}
                        {(thread.latestMessage?.unsubscribe_url ||
                          thread.latestMessage?.unsubscribe_mailto) && (
                          <button
                            type="button"
                            className="unsub-pill"
                            onClick={() =>
                              setUnsubConfirmId((cur) => (cur === thread.id ? null : thread.id))
                            }
                          >
                            <MailMinus size={12} /> {t.unsubscribe}
                          </button>
                        )}
                        {!thread.is_seen && (
                          <button
                            type="button"
                            className="btn btn-xs"
                            onClick={() => onQuickPatch(thread.id, { is_seen: true }, t.markSeen)}
                          >
                            <Check size={12} /> {t.markSeen}
                          </button>
                        )}
                      </div>
                    </div>

                    {unsubConfirmId === thread.id &&
                      (thread.latestMessage?.unsubscribe_url ||
                        thread.latestMessage?.unsubscribe_mailto) && (
                        <div
                          style={{
                            padding: '10px 18px',
                            background: 'var(--bg-desk)',
                            borderBottom: '1px solid var(--hairline)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                            flexWrap: 'wrap',
                            fontSize: 12.5,
                          }}
                        >
                          <span style={{ color: 'var(--ink-2)' }}>
                            {locale === 'de'
                              ? `Newsletter von ${thread.primary_sender_name || thread.primary_sender_email} abbestellen:`
                              : `Unsubscribe from ${thread.primary_sender_name || thread.primary_sender_email}:`}
                          </span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <a
                              href={
                                thread.latestMessage?.unsubscribe_url ||
                                thread.latestMessage?.unsubscribe_mailto ||
                                '#'
                              }
                              target="_blank"
                              rel="noopener noreferrer"
                              className="unsub-pill"
                              onClick={() => setUnsubConfirmId(null)}
                            >
                              <MailMinus size={12} />{' '}
                              {locale === 'de' ? 'Abmelde-Link öffnen' : 'Open unsubscribe link'}
                            </a>
                            {thread.sender_id && (
                              <button
                                type="button"
                                className="btn btn-xs btn-clay"
                                onClick={async () => {
                                  await api.updateSender(thread.sender_id!, { status: 'blocked' });
                                  setUnsubConfirmId(null);
                                  onUnsubscribeSuccess?.();
                                }}
                              >
                                {t.blockSender}
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-xs btn-ghost"
                              onClick={() => setUnsubConfirmId(null)}
                            >
                              <X size={12} />
                            </button>
                          </div>
                        </div>
                      )}

                    <div className="feed-card-body">
                      <h2 className="feed-card-title" onClick={() => onOpenThread(thread.id)}>
                        {thread.subject}
                      </h2>
                      <div
                        className="feed-prose"
                        data-clip-scope="1"
                        data-thread-id={thread.id}
                        data-message-id={thread.latestMessage?.id}
                        data-sender-name={thread.primary_sender_name}
                        data-sender-email={thread.primary_sender_email}
                        data-thread-subject={thread.subject}
                      >
                        <SandboxedMailFrame
                          html={htmlBody}
                          title={thread.subject}
                          maxHeight={520}
                        />
                      </div>
                    </div>

                    <div className="feed-card-footer">
                      {moveButton(thread)}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-xs btn-ghost"
                          onClick={() => onOpenThread(thread.id)}
                        >
                          {locale === 'de' ? 'Diskutieren & Notizen →' : 'Open thread & notes →'}
                        </button>
                        {thread.sender_id && onOpenSenderDossier && (
                          <button
                            type="button"
                            className="btn btn-xs btn-ghost"
                            onClick={() => onOpenSenderDossier(thread.sender_id!)}
                          >
                            <UserRound size={12} /> {t.senderDossier}
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        className="btn btn-xs btn-ghost"
                        onClick={() =>
                          onQuickPatch(
                            thread.id,
                            { is_set_aside: !thread.is_set_aside },
                            t.setAside
                          )
                        }
                      >
                        <Layers size={13} /> {t.setAside}
                      </button>
                    </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // PAPER TRAIL — Monthly Receipt & Document Ledger with In-App Previews
  // =========================================================================
  if (view === 'paper_trail') {
    const filtered = paperOnlyWithFiles
      ? threads.filter((x) => (x.attachments?.length || 0) > 0)
      : threads;

    const grouped = new Map<string, ThreadSummary[]>();
    for (const th of filtered) {
      const label = new Date(th.last_message_at).toLocaleDateString(
        locale === 'de' ? 'de-DE' : 'en-US',
        { month: 'long', year: 'numeric' }
      );
      const arr = grouped.get(label) || [];
      arr.push(th);
      grouped.set(label, arr);
    }

    return (
      <div>
        <div className="page-header">
          <div className="page-title-wrap">
            <h1>{t.paperTrail}</h1>
            <p className="page-subtitle">{t.paperTrailSubtitle}</p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div className="hoi-nav-tabs">
              <button
                type="button"
                className={`nav-tab ${!paperOnlyWithFiles ? 'active' : ''}`}
                onClick={() => setPaperOnlyWithFiles(false)}
              >
                {locale === 'de' ? 'Alle' : 'All'}
              </button>
              <button
                type="button"
                className={`nav-tab ${paperOnlyWithFiles ? 'active' : ''}`}
                onClick={() => setPaperOnlyWithFiles(true)}
              >
                {locale === 'de' ? 'Mit Beleg-PDF' : 'With PDF'}
              </button>
            </div>
            <button
              type="button"
              id="btn-paper-bundle"
              className={`assist-chip ${bundleMode ? 'active' : ''}`}
              onClick={toggleBundleMode}
            >
              <Layers size={13} /> {t.bundleSenders}
            </button>
            {onToggleLayout && (
              <button
                type="button"
                className={`assist-chip ${layoutMode === 'split' ? 'active' : ''}`}
                onClick={onToggleLayout}
                title="Split / Reading Desk (V)"
              >
                <Columns2 size={13} /> {layoutMode === 'split' ? t.splitMode : t.deskMode}
              </button>
            )}
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="empty-state">
            <Receipt size={36} color="var(--ink-3)" />
            <h2>{t.noThreads}</h2>
          </div>
        ) : bundleMode ? (
          <div className="sheet">
            {Array.from(
              filtered
                .reduce((map, th) => {
                  const key = (th.primary_sender_email || th.id).toLowerCase();
                  const arr = map.get(key) || [];
                  arr.push(th);
                  map.set(key, arr);
                  return map;
                }, new Map<string, ThreadSummary[]>())
                .entries()
            ).map(([senderKey, group]) => {
              const renderPaperItem = (thread: ThreadSummary) => (
                <div
                  key={thread.id}
                  className="paper-row"
                  onClick={() => onOpenThread(thread.id)}
                >
                  <div className="paper-left">
                    <span className="paper-date">
                      {new Date(thread.last_message_at).toLocaleDateString(
                        locale === 'de' ? 'de-DE' : 'en-US',
                        { day: '2-digit', month: 'short' }
                      )}
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>
                        {thread.primary_sender_name || thread.primary_sender_email}
                      </div>
                      <div
                        style={{
                          fontSize: 13.5,
                          color: 'var(--ink-2)',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {thread.subject}
                      </div>
                    </div>
                  </div>

                  <div className="paper-chips" onClick={(e) => e.stopPropagation()}>
                      {moveButton(thread)}
                    {(thread.attachments || []).map((att) => (
                      <button
                        key={att.id}
                        type="button"
                        className="att-chip"
                        onClick={() => onPreviewFile(att)}
                        title={`${att.filename} ansehen`}
                      >
                        <FileText size={12} />
                        <span>{att.filename}</span>
                      </button>
                    ))}
                  </div>
                </div>
              );

              if (group.length < 2) {
                return group.map(renderPaperItem);
              }

              const bundleKey = `paper:${senderKey}`;
              const isExpanded = Boolean(expandedBundles[bundleKey]);
              const latest = group[0];
              const stamp = getMonogramPalette(latest.primary_sender_email, isDark);
              const initials = (latest.primary_sender_name || latest.primary_sender_email || '?')
                .slice(0, 2)
                .toUpperCase();

              return (
                <div key={bundleKey} className="bundle-row">
                  <div
                    className="bundle-row-head"
                    onClick={() =>
                      setExpandedBundles((prev) => ({ ...prev, [bundleKey]: !prev[bundleKey] }))
                    }
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                      {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                      <div
                        className="avatar"
                        style={{
                          backgroundColor: stamp.bg,
                          color: stamp.fg,
                          borderColor: stamp.border,
                        }}
                      >
                        {initials}
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontSize: 14, fontWeight: 600 }}>
                            {latest.primary_sender_name || latest.primary_sender_email}
                          </span>
                          <span className="bundle-stack-badge">
                            <Layers size={11} /> {group.length}{' '}
                            {locale === 'de' ? 'Belege' : 'receipts'}
                          </span>
                        </div>
                        <div
                          style={{
                            fontSize: 13,
                            color: 'var(--ink-2)',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {latest.subject}
                        </div>
                      </div>
                    </div>
                    <span className="thread-time">
                      {formatRelativeTime(latest.last_message_at, locale)}
                    </span>
                  </div>
                  {isExpanded && <div className="bundle-children">{group.map(renderPaperItem)}</div>}
                </div>
              );
            })}
          </div>
        ) : (
          Array.from(grouped.entries()).map(([monthLabel, monthThreads]) => (
            <div key={monthLabel}>
              <div className="paper-month-label">{monthLabel}</div>
              <div className="sheet">
                {monthThreads.map((thread) => (
                  <div
                    key={thread.id}
                    className="paper-row"
                    onClick={() => onOpenThread(thread.id)}
                  >
                    <div className="paper-left">
                      <span className="paper-date">
                        {new Date(thread.last_message_at).toLocaleDateString(
                          locale === 'de' ? 'de-DE' : 'en-US',
                          { day: '2-digit', month: 'short' }
                        )}
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 14 }}>
                          {thread.primary_sender_name || thread.primary_sender_email}
                        </div>
                        <div
                          style={{
                            fontSize: 13.5,
                            color: 'var(--ink-2)',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {thread.subject}
                        </div>
                      </div>
                    </div>

                    <div className="paper-chips" onClick={(e) => e.stopPropagation()}>
                      {moveButton(thread)}
                      {(thread.attachments || []).map((att) => (
                        <button
                          key={att.id}
                          type="button"
                          className="att-chip"
                          onClick={() => onPreviewFile(att)}
                          title={`${att.filename} ansehen`}
                        >
                          <FileText size={12} />
                          <span>{att.filename}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))
        )}
      </div>
    );
  }

  // =========================================================================
  // BUBBLE UP / WIEDERVORLAGE VIEW
  // =========================================================================
  if (view === 'bubble_up') {
    return (
      <div>
        <div className="page-header">
          <div className="page-title-wrap">
            <h1>{t.bubbleUpView}</h1>
            <p className="page-subtitle">{t.bubbleUpSubtitle}</p>
          </div>
        </div>

        {threads.length === 0 ? (
          <div className="empty-state">
            <BellRing size={36} color="var(--stamp)" />
            <h2>Keine Wiedervorlagen geplant</h2>
            <p>
              Stelle beliebige Threads über „Wiedervorlage“ auf einen späteren Zeitpunkt – sie
              verschwinden aus dem Posteingang und melden sich pünktlich zurück.
            </p>
          </div>
        ) : (
          <section className="sheet">
            {threads.map((th) => {
              const stamp = getMonogramPalette(th.primary_sender_email, isDark);
              const initials = (th.primary_sender_name || th.primary_sender_email)
                .slice(0, 2)
                .toUpperCase();

              return (
                <div
                  key={th.id}
                  className="paper-row"
                  onClick={() => onOpenThread(th.id)}
                >
                  <div className="paper-left">
                    <div
                      className="avatar avatar-sm"
                      style={{
                        backgroundColor: stamp.bg,
                        color: stamp.fg,
                        borderColor: stamp.border,
                      }}
                    >
                      {initials}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>
                        {th.primary_sender_name} ·{' '}
                        <span style={{ fontWeight: 500, color: 'var(--ink-2)' }}>{th.subject}</span>
                      </div>
                      <div style={{ fontSize: 12.5, color: 'var(--stamp)' }}>
                        {th.bubbled_up
                          ? 'Jetzt aktiv im Posteingang'
                          : th.bubble_up_at
                          ? `Geplant für ${new Date(th.bubble_up_at).toLocaleString(
                              locale === 'de' ? 'de-DE' : 'en-US',
                              { dateStyle: 'medium', timeStyle: 'short' }
                            )}`
                          : ''}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 6 }} onClick={(e) => e.stopPropagation()}>
                    {moveButton(th)}
                    {!th.bubbled_up && (
                      <button
                        type="button"
                        className="btn btn-xs btn-stamp"
                        onClick={() =>
                          onQuickPatch(
                            th.id,
                            { bubble_up_at: null, bubbled_up: true, is_seen: false },
                            'Sofort in den Posteingang hochgeholt'
                          )
                        }
                      >
                        Jetzt hochholen
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-xs btn-ghost"
                      onClick={() =>
                        onQuickPatch(
                          th.id,
                          { bubble_up_at: null, bubbled_up: false },
                          'Wiedervorlage entfernt'
                        )
                      }
                    >
                      Entfernen
                    </button>
                  </div>
                </div>
              );
            })}
          </section>
        )}
      </div>
    );
  }

  // =========================================================================
  // THREAD ROW RENDERER (Imbox, Reply Later, Set Aside, Everything, Sent, Ignored)
  // =========================================================================
  const renderRow = (thread: ThreadSummary) => {
    const idx = indexMap.get(thread.id) ?? -1;
    const isFocused = idx === focusedIndex;
    const isSelected = selectedIds.includes(thread.id);
    const names = (thread.primary_sender_name || thread.primary_sender_email || '?').trim().split(/\s+/);
    const initials = (names.length > 1 ? names[0][0] + names.at(-1)![0] : names[0].slice(0,2)).toUpperCase();
    const stamp = getMonogramPalette(thread.primary_sender_email, isDark);

    const stepsTotal = thread.steps_total || 0;
    const stepsDone = thread.steps_done || 0;

    const isActiveSplit = activeSplitThreadId === thread.id;

    return (
      <div
        key={thread.id}
        data-row-id={thread.id}
        onTouchStart={e => {
          const touch = e.touches[0];
          swipe.current = e.touches.length === 1 && !movingTrash &&
            !(e.target as HTMLElement).closest('input,.thread-right') ?
            {x:touch.clientX, y:touch.clientY, id:thread.id} : null;
        }}
        onTouchMove={e => {
          const start = swipe.current;
          if (!start) return;
          const point = e.touches[0];
          if (e.touches.length !== 1 || Math.abs(point.clientY - start.y) > 32) {
            swipe.current = null;
            e.currentTarget.removeAttribute('data-swipe');
          } else if (start.x - point.clientX > 85) {
            e.currentTarget.dataset.swipe = restoring ? t.restore : t.delete;
          } else e.currentTarget.removeAttribute('data-swipe');
        }}
        onTouchCancel={e => { swipe.current = null; e.currentTarget.removeAttribute('data-swipe'); }}
        onTouchEnd={e => {
          const start = swipe.current;
          swipe.current = null;
          e.currentTarget.removeAttribute('data-swipe');
          const end = e.changedTouches[0];
          if (start?.id === thread.id && start.x - end.clientX > 85 && Math.abs(start.y - end.clientY) < 32) {
            moveSelection([thread.id]);
          }
        }}
        className={`thread-row ${thread.is_seen ? 'seen' : 'unseen'} ${
          thread.is_golden ? 'golden' : ''
        } ${isFocused ? 'focused' : ''} ${isSelected || isActiveSplit ? 'selected' : ''}`}
        onClick={() => onOpenThread(thread.id)}
      >
        {!thread.is_seen && <span className="unseen-dot" aria-hidden="true" />}

        <div className="row-check-wrap" onClick={(e) => e.stopPropagation()}>
          <input
            type="checkbox"
            className="row-checkbox"
            checked={isSelected}
            onChange={() => toggleSelect(thread.id)}
            aria-label={`Thread ${thread.subject} auswählen`}
          />
        </div>

        <div
          className="avatar"
          style={{
            backgroundColor: stamp.bg,
            color: stamp.fg,
            borderColor: stamp.border,
          }}
        >
          {initials}
        </div>

        <div className="thread-main">
          <div className="thread-top">
            <span className="thread-sender">
              {thread.primary_sender_name || thread.primary_sender_email}
            </span>
            {thread.is_golden && (
              <span className="hoi-stamp" title={t.pinned}>
                <Award size={10} /> {t.goldenBadge}
              </span>
            )}
            {thread.message_count > 1 && (
              <span className="thread-count-pill">({thread.message_count})</span>
            )}
            <span className="thread-markers">
              {accounts.length > 1 && activeAccountId === 'all' && thread.mailbox_email && (
                <span className="mailbox-chip-pill" title={thread.mailbox_email}>
                  {thread.mailbox_email}
                </span>
              )}
              {stepsTotal > 0 && (
                <span
                  className={`steps-pill ${stepsDone === stepsTotal ? 'all-done' : ''}`}
                  title={`${t.stepsTitle}: ${stepsDone}/${stepsTotal}`}
                >
                  <ListChecks size={10} />
                  {stepsDone}/{stepsTotal}
                </span>
              )}
              {thread.bubbled_up && (
                <span className="status-micro-pill bubbled">{t.bubbledUpBadge}</span>
              )}
              {thread.is_reply_later && (
                <span className="status-micro-pill reply-later">{t.replyLater}</span>
              )}
              {thread.is_set_aside && (
                <span className="status-micro-pill set-aside">{t.setAside}</span>
              )}
              {thread.is_waiting_on && (
                <span className="status-micro-pill waiting-on">{t.waitingOn}</span>
              )}
              {thread.has_attachments && <Paperclip size={12} />}

              {thread.spy_pixels_blocked_total > 0 && (
                <span
                  title={t.spyPixelsBlocked(thread.spy_pixels_blocked_total)}
                  style={{ display: 'inline-flex', alignItems: 'center', color: 'var(--sage)' }}
                >
                  <ShieldCheck size={12} />
                </span>
              )}
            </span>
          </div>
          <button className="thread-subject" onClick={e => {
            e.stopPropagation();
            onOpenThread(thread.id);
          }}>{thread.subject}</button>
          <div className="thread-snippet">{thread.snippet}</div>
          {thread.note_preview && <button className="note-slip" onClick={e => {
            e.stopPropagation();
            showNote(thread);
          }}><StickyNote size={13}/><span>{thread.note_preview}</span></button>}
        </div>

        <div className="thread-right" onClick={(e) => e.stopPropagation()}>
          {view === 'waiting_on' ? (
            <span className="waiting-since-pill">
              <Hourglass size={11} />
              {formatRelativeTime(thread.waiting_since || thread.last_message_at, locale)}
            </span>
          ) : (
            <span className="thread-time">{formatRelativeTime(thread.last_message_at, locale)}</span>
          )}

          {view === 'waiting_on' && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              {onFollowUpThread && (
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={() => onFollowUpThread(thread.id)}
                >
                  <Send size={11} /> {locale === 'de' ? 'Nachfassen' : 'Follow up'}
                </button>
              )}
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                onClick={() =>
                  onQuickPatch(
                    thread.id,
                    { is_waiting_on: false },
                    locale === 'de' ? 'Antwort als erhalten markiert' : 'Marked reply received'
                  )
                }
              >
                <Check size={12} /> {locale === 'de' ? 'Erledigt' : 'Done'}
              </button>
            </div>
          )}

          <div className="mail-row-tools">
          {!restoring && <button className="row-note" title={t.addNote} aria-label={t.addNote + ' · ' + thread.subject}
            onClick={() => showNote(thread)}><StickyNote size={16}/></button>}
          {moveButton(thread)}
          </div>
          {!restoring && <div className="thread-hover-actions">
            {thread.sender_id && onOpenSenderDossier && (
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                title={`${t.senderDossier} (I)`}
                onClick={() => onOpenSenderDossier(thread.sender_id!)}
              >
                <UserRound size={14} />
              </button>
            )}
            <button
              type="button"
              className="btn btn-icon btn-ghost"
              title={`${t.waitingOn} (W)`}
              onClick={() =>
                onQuickPatch(
                  thread.id,
                  { is_waiting_on: !thread.is_waiting_on },
                  thread.is_waiting_on
                    ? locale === 'de'
                      ? 'Warten beendet'
                      : 'Cleared waiting status'
                    : t.waitingOn
                )
              }
            >
              <Hourglass size={14} color={thread.is_waiting_on ? 'var(--accent)' : undefined} />
            </button>
            <button
              type="button"
              className="btn btn-icon btn-ghost"
              title={`${thread.is_golden ? t.unpin : t.goldenTicket} (T)`}
              onClick={() =>
                onQuickPatch(
                  thread.id,
                  { is_golden: !thread.is_golden },
                  thread.is_golden ? t.unpinned : t.pinned
                )
              }
            >
              <Award size={14} color={thread.is_golden ? 'var(--gold)' : undefined} />
            </button>
            <button
              type="button"
              className="btn btn-icon btn-ghost"
              title={`${t.replyLater} (L)`}
              onClick={() =>
                onQuickPatch(
                  thread.id,
                  { is_reply_later: !thread.is_reply_later },
                  thread.is_reply_later ? 'Aus „Später antworten“ entfernt' : t.replyLater
                )
              }
            >
              <Clock size={14} color={thread.is_reply_later ? 'var(--clay)' : undefined} />
            </button>
            <button
              type="button"
              className="btn btn-icon btn-ghost"
              title={`${t.setAside} (S)`}
              onClick={() =>
                onQuickPatch(
                  thread.id,
                  { is_set_aside: !thread.is_set_aside },
                  thread.is_set_aside ? 'Nicht mehr gemerkt' : t.setAside
                )
              }
            >
              <Layers size={14} color={thread.is_set_aside ? 'var(--slate-blue)' : undefined} />
            </button>
            <button
              type="button"
              className="btn btn-icon btn-ghost"
              title={`${thread.is_seen ? t.markUnseen : t.markSeen} (E)`}
              onClick={() =>
                onQuickPatch(
                  thread.id,
                  { is_seen: !thread.is_seen },
                  thread.is_seen ? t.markUnseen : t.markSeen
                )
              }
            >
              {thread.is_seen ? <Eye size={14} /> : <Check size={14} />}
            </button>
            <button
              type="button"
              className="btn btn-icon btn-ghost"
              title={thread.is_ignored ? t.unignoreThread : t.ignoreThread}
              onClick={() =>
                onQuickPatch(
                  thread.id,
                  { is_ignored: !thread.is_ignored },
                  thread.is_ignored ? t.unignoreThread : t.ignoreThread
                )
              }
            >
              <VolumeX size={14} />
            </button>
          </div>}
        </div>
      </div>
    );
  };

  const renderBundledList = (list: ThreadSummary[]) => {
    const groups = new Map<string, ThreadSummary[]>();
    for (const th of list) {
      const key = (th.primary_sender_email || th.id).toLowerCase();
      const arr = groups.get(key) || [];
      arr.push(th);
      groups.set(key, arr);
    }

    return Array.from(groups.entries()).map(([senderKey, group]) => {
      const shouldBundle =
        group.length >= 2 && (bundleMode || group.some((g) => Boolean(g.sender_bundled)));
      if (!shouldBundle) {
        return group.map(renderRow);
      }

      const bundleKey = `${view}:${senderKey}`;
      const isExpanded = Boolean(expandedBundles[bundleKey]);
      const latest = group[0];
      const hasUnseen = group.some((g) => !g.is_seen);
      const stamp = getMonogramPalette(latest.primary_sender_email, isDark);
      const initials = (latest.primary_sender_name || latest.primary_sender_email || '?')
        .slice(0, 2)
        .toUpperCase();

      return (
        <div key={bundleKey} className="bundle-row">
          <div
            className="bundle-row-head"
            onClick={() =>
              setExpandedBundles((prev) => ({ ...prev, [bundleKey]: !prev[bundleKey] }))
            }
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              <div
                className="avatar"
                style={{
                  backgroundColor: stamp.bg,
                  color: stamp.fg,
                  borderColor: stamp.border,
                }}
              >
                {initials}
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span
                    style={{
                      fontSize: 14,
                      fontWeight: hasUnseen ? 700 : 600,
                      color: 'var(--ink-1)',
                    }}
                  >
                    {latest.primary_sender_name || latest.primary_sender_email}
                  </span>
                  <span className="bundle-stack-badge">
                    <Layers size={11} /> {group.length} {locale === 'de' ? 'Mails' : 'emails'}
                  </span>
                </div>
                <div
                  style={{
                    fontSize: 13,
                    color: 'var(--ink-2)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {latest.subject}
                </div>
              </div>
            </div>

            <div
              style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}
              onClick={(e) => e.stopPropagation()}
            >
              <span className="thread-time">
                {formatRelativeTime(latest.last_message_at, locale)}
              </span>
              {hasUnseen && (
                <button
                  type="button"
                  className="btn btn-xs btn-ghost"
                  onClick={() =>
                    onBulkPatch(
                      group.filter((g) => !g.is_seen).map((g) => g.id),
                      { is_seen: true },
                      t.markSeen
                    )
                  }
                >
                  <Check size={12} /> {locale === 'de' ? 'Alle gesehen' : 'Mark all seen'}
                </button>
              )}
            </div>
          </div>

          {isExpanded && <div className="bundle-children">{group.map(renderRow)}</div>}
        </div>
      );
    });
  };

  // =========================================================================
  // IMBOX (Morning Briefing + Bubbled Up Stage + New For You + Previously Seen)
  // =========================================================================
  if (view === 'imbox' && !searchQuery) {
    const bubbledThreads = threads.filter((x) => x.bubbled_up);
    const newThreads = threads.filter((x) => !x.is_seen && !x.bubbled_up);
    const seenThreads = threads.filter((x) => x.is_seen && !x.bubbled_up);

    const dateLabel = new Date().toLocaleDateString(locale === 'de' ? 'de-DE' : 'en-US', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    });
    const nextEvent = todayEvents.find(event => !event.all_day && Date.parse(event.start_at) >= Date.now())
      || todayEvents.find(event => event.all_day);
    const nextEventText = nextEvent
      ? nextEvent.all_day
        ? nextEvent.title
        : `${new Date(nextEvent.start_at).toLocaleTimeString(locale === 'de' ? 'de-DE' : 'en-US', {
            hour: '2-digit',
            minute: '2-digit',
          })} · ${nextEvent.title}`
      : locale === 'de'
      ? 'Kalender öffnen'
      : 'Today’s calendar';

    const filters = [
      ['all', de ? 'Alle' : 'All', Inbox],
      ['files', de ? 'Mit Anhang' : 'Attachments', Paperclip],
      ['notes', de ? 'Mit Notiz' : 'With notes', StickyNote],
      ['board', de ? 'Pinnwand' : 'Board', PanelsTopLeft],
    ] as const;
    const unread = source.filter(x => !x.is_seen && !x.bubbled_up);
    return (
      <div className="inbox">
        {round && <MailRound {...round} locale={locale} onClose={id => {
          setRound(undefined);
          if (id) onOpenThread(id);
          else refreshBoard();
        }}/>}
        <header className="post-header">
          <div className="post-date">{dateLabel}</div>
          <h1>{t.imbox}</h1>
          {unread.length > 0 && <button className="btn btn-primary" onClick={() => setRound({queue: unread, noteOnly: false})}>
            {de ? 'Postrunde starten' : 'Start mail round'} · {unread.length} <ArrowRight size={16}/>
          </button>}
        </header>
        <div className="agenda">
          {!briefCollapsed && <>
            <button onClick={() => onSelectView('calendar')}><Calendar size={15}/><span>{nextEventText}</span></button>
            {summary.waitingOnCount > 0 && <button onClick={() => onSelectView('waiting_on')}>
              <Hourglass size={15}/> {summary.waitingOnCount} {de ? 'ausstehend' : 'waiting'}
            </button>}
            {summary.spyPixelsBlockedTotal > 0 && <button onClick={() => onSelectView('settings')}>
              <ShieldCheck size={15} color="var(--sage)"/>{t.spyPixelsBlocked(summary.spyPixelsBlockedTotal)}
            </button>}
          </>}
          <button onClick={toggleBriefCollapsed} aria-expanded={!briefCollapsed}
            aria-label={de ? 'Tagesüberblick' : 'Daily overview'}>
            {briefCollapsed ? <><ChevronDown size={15}/>{de ? 'Tagesüberblick' : 'Daily overview'}</> : <X size={15}/>}
          </button>
        </div>
        <div className="inbox-tools">
          {filters.map(([key, label, Icon]) => <button key={key} aria-pressed={filter === key}
            onClick={() => { setFilter(key); setFocusedIndex(-1); setSelectedIds([]); }}>
            <Icon size={15}/>{label}
          </button>)}
          {filter !== 'board' && <div>
            <button id="btn-imbox-bundle" aria-pressed={bundleMode} aria-label={t.bundleSenders}
              title={t.bundleSenders} onClick={toggleBundleMode}><Layers size={17}/></button>
            {onToggleLayout && <button id="btn-imbox-layout" aria-pressed={layoutMode === 'split'}
              title={t.splitMode + ' (V)'} aria-label={t.splitMode} onClick={onToggleLayout}><Columns2 size={17}/></button>}
          </div>}
        </div>
        {filter === 'board' ? (
          boardError ? <button className="btn" onClick={refreshBoard}>{de ? 'Pinnwand erneut laden' : 'Retry board'}</button>
          : board ? <Pinboard items={board} locale={locale} open={onOpenThread} note={showNote} refresh={refreshBoard}/>
          : <p role="status">{de ? 'Lädt…' : 'Loading…'}</p>
        ) : filter !== 'all' ? (
          threads.length ? <section className="sheet">{threads.map(renderRow)}</section>
          : <div className="imbox-caught-up">{de ? 'Keine passenden Mails in dieser Liste.' : 'No matches in this list.'}
            <button className="btn btn-sm" onClick={() => setFilter('all')}>{t.imbox}</button>
          </div>
        ) : <>
        {bubbledThreads.length > 0 && (
          <div className="bubbled-banner">
            <div className="bubbled-banner-head">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <BellRing size={14} /> {t.bubbledUpSection}
              </span>
            </div>
            {bubbledThreads.map((th) => (
              <div
                key={th.id}
                className="bubbled-banner-row"
                onClick={() => onOpenThread(th.id)}
              >
                <div style={{ minWidth: 0 }}>
                  <span style={{ fontWeight: 700, fontSize: 13.5 }}>{th.primary_sender_name}</span>{' '}
                  <span style={{ fontSize: 13.5, color: 'var(--ink-2)' }}>— {th.subject}</span>
                </div>
                {moveButton(th)}
                <button
                  type="button"
                  className="btn btn-xs btn-ghost"
                  onClick={(e) => {
                    e.stopPropagation();
                    onQuickPatch(th.id, { bubbled_up: false, is_seen: true }, t.markSeen);
                  }}
                >
                  <Check size={12} /> {locale === 'de' ? 'Erledigt' : 'Done'}
                </button>
              </div>
            ))}
          </div>
        )}

        {newThreads.length > 0 && <h2 className="mail-divider">{t.newForYou} · {newThreads.length}</h2>}
        {newThreads.length > 0 ? (
          <section className="sheet">{renderBundledList(newThreads)}</section>
        ) : (
          <div className="imbox-caught-up">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M3 16h18M6 16a6 6 0 0 1 12 0M12 4v3M6.3 6.3l2.1 2.1M17.7 6.3l-2.1 2.1"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
            <span>{t.imboxAllCaughtUp}</span>
          </div>
        )}

        {seenThreads.length > 0 && (
          <>
            <h2 className="mail-divider">{t.previouslySeen}</h2>
            <section className="sheet">{renderBundledList(seenThreads)}</section>
          </>
        )}

        </>}

        {selectedIds.length > 0 && (
          <BulkActionBar
            locale={locale} restore={restoring} label={restoring ? t.restore : t.delete} busy={movingTrash}
            onMove={() => moveSelection(selectedIds.filter(id => indexMap.has(id)))}
            count={selectedIds.length}
            onClear={() => setSelectedIds([])}
            onMarkSeen={() => {
              onBulkPatch(selectedIds, { is_seen: true }, t.markSeen);
              setSelectedIds([]);
            }}
            onReplyLater={() => {
              onBulkPatch(selectedIds, { is_reply_later: true }, t.replyLater);
              setSelectedIds([]);
            }}
            onSetAside={() => {
              onBulkPatch(selectedIds, { is_set_aside: true }, t.setAside);
              setSelectedIds([]);
            }}
            onMerge={
              selectedIds.length === 2
                ? () => {
                    onMergeTwo(selectedIds[0], selectedIds[1]);
                    setSelectedIds([]);
                  }
                : undefined
            }
          />
        )}
      </div>
    );
  }

  // =========================================================================
  // OTHER LIST VIEWS (Reply Later, Set Aside, Waiting On, Everything, Sent, Ignored)
  // =========================================================================
  const headerMeta: Record<string, { title: string; subtitle: string }> = {
    reply_later: { title: t.replyLater, subtitle: t.replyLaterSubtitle },
    set_aside: { title: t.setAside, subtitle: t.setAsideSubtitle },
    waiting_on: { title: t.waitingOn, subtitle: t.waitingOnSubtitle },
    everything: {
      title: t.everything,
      subtitle:
        locale === 'de'
          ? 'Alle Konversationen an einem Ort.'
          : 'All conversations in one place.',
    },
    sent: {
      title: t.sent,
      subtitle: locale === 'de' ? 'Nachrichten, die du verschickt hast.' : 'Messages you sent.',
    },
    trash: {
      title: t.trash,
      subtitle: de ? 'Beim Wiederherstellen kehren die Nachrichten in ihre ursprünglichen Ordner zurück.' : 'Restore messages to their original folders.',
    },
    ignored: {
      title: t.ignored,
      subtitle:
        locale === 'de'
          ? 'Stummgeschaltete Threads – neue Antworten landen leise hier.'
          : 'Muted threads — replies stay quietly here.',
    },
  };
  const meta = headerMeta[view] || { title: view, subtitle: '' };

  return (
    <div>
      {round && <MailRound {...round} locale={locale} onClose={() => {
        setRound(undefined);
        void onRefresh();
      }}/>}
      <div className="page-header">
        <div className="page-title-wrap">
          <h1>{searchQuery ? `Suche: „${searchQuery}“` : meta.title}</h1>
          <p className="page-subtitle">{meta.subtitle}</p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {searchQuery.trim() && onSearchImapArchive && (
            <button
              type="button"
              className="assist-chip"
              onClick={() => onSearchImapArchive(searchQuery.trim())}
            >
              <Search size={13} />{' '}
              {locale === 'de' ? 'Im IMAP-Serverarchiv suchen' : 'Search IMAP archive'}
            </button>
          )}
          {onToggleLayout && (
            <button
              type="button"
              className={`assist-chip ${layoutMode === 'split' ? 'active' : ''}`}
              onClick={onToggleLayout}
              title="Split / Reading Desk (V)"
            >
              <Columns2 size={13} /> {layoutMode === 'split' ? t.splitMode : t.deskMode}
            </button>
          )}
          {view === 'reply_later' && threads.length > 0 && (
            <button type="button" className="btn btn-clay btn-sm" onClick={onLaunchFocusReply}>
              <Play size={13} /> {t.focusAndReply}
            </button>
          )}
        </div>
      </div>

      {threads.length === 0 ? (
        <div className="empty-state">
          <h2>{t.noThreads}</h2>
          <p>{meta.subtitle}</p>
          {searchQuery.trim() && onSearchImapArchive && (
            <div style={{ marginTop: 14 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => onSearchImapArchive(searchQuery.trim())}
              >
                <Search size={13} />{' '}
                {locale === 'de'
                  ? `„${searchQuery.trim()}“ direkt auf dem IMAP-Server suchen`
                  : `Search "${searchQuery.trim()}" on IMAP server`}
              </button>
            </div>
          )}
        </div>
      ) : (
        <section className="sheet">
          {view === 'everything' || view === 'sent'
            ? renderBundledList(threads)
            : threads.map(renderRow)}
        </section>
      )}

      {selectedIds.length > 0 && (
        <BulkActionBar
            locale={locale} restore={restoring} label={restoring ? t.restore : t.delete} busy={movingTrash}
            onMove={() => moveSelection(selectedIds.filter(id => indexMap.has(id)))}
          count={selectedIds.length}
          onClear={() => setSelectedIds([])}
          onMarkSeen={() => {
            onBulkPatch(selectedIds, { is_seen: true }, t.markSeen);
            setSelectedIds([]);
          }}
          onReplyLater={() => {
            onBulkPatch(selectedIds, { is_reply_later: true }, t.replyLater);
            setSelectedIds([]);
          }}
          onSetAside={() => {
            onBulkPatch(selectedIds, { is_set_aside: true }, t.setAside);
            setSelectedIds([]);
          }}
          onMerge={
            selectedIds.length === 2
              ? () => {
                  onMergeTwo(selectedIds[0], selectedIds[1]);
                  setSelectedIds([]);
                }
              : undefined
          }
        />
      )}
    </div>
  );
};

const BulkActionBar: React.FC<{
  count: number;
  onClear: () => void;
  onMarkSeen: () => void;
  onReplyLater: () => void;
  onSetAside: () => void;
  locale: Locale;
  label: string;
  restore: boolean;
  busy: boolean;
  onMove: () => void;
  onMerge?: () => void;
}> = ({ count, onClear, onMarkSeen, onReplyLater, onSetAside, onMerge, onMove, label, restore, busy, locale }) => (
  <div id="bulk-action-bar" className="bulk-bar">
    <span style={{ fontSize: 13, fontWeight: 700, paddingLeft: 6 }} className="tabular-nums">
      {count} {locale === 'de' ? 'ausgewählt' : 'selected'}
    </span>
    <button type="button" className="btn-bulk" disabled={busy} onClick={onMove}>
      {restore ? <Undo2 size={14}/> : <Trash2 size={14}/>} {label}
    </button>
    {!restore && <>
    <button type="button" className="btn-bulk" onClick={onMarkSeen}>
      <Check size={13} /> {locale === 'de' ? 'Gesehen' : 'Read'}
    </button>
    <button type="button" className="btn-bulk" onClick={onReplyLater}>
      <Clock size={13} /> {locale === 'de' ? 'Später' : 'Later'}
    </button>
    <button type="button" className="btn-bulk" onClick={onSetAside}>
      <Layers size={13} /> {locale === 'de' ? 'Merken' : 'Keep'}
    </button>
    {onMerge && (
      <button type="button" className="btn-bulk" onClick={onMerge}>
        <GitMerge size={13} /> {locale === 'de' ? 'Zusammenführen' : 'Merge'}
      </button>
    )}
    </>}
    <button type="button" className="btn-bulk" onClick={onClear} aria-label={locale === 'de' ? 'Auswahl aufheben' : 'Clear selection'}>
      <X size={13} />
    </button>
  </div>
);
