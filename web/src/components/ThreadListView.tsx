import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  BellRing,
  BookOpen,
  Check,
  Clock,
  Eye,
  FileText,
  GitMerge,
  Layers,
  ListChecks,
  Paperclip,
  Play,
  Receipt,
  ShieldCheck,
  StickyNote,
  VolumeX,
  X,
} from 'lucide-react';
import type { AttachmentItem, Summary, ThreadSummary, ViewMode } from '../types';
import {
  estimateReadingMinutes,
  formatRelativeTime,
  getMonogramPalette,
  Locale,
  strings,
} from '../i18n';

interface ThreadListViewProps {
  view: ViewMode;
  threads: ThreadSummary[];
  summary: Summary;
  locale: Locale;
  isDark: boolean;
  searchQuery: string;
  onOpenThread: (threadId: string) => void;
  onQuickPatch: (threadId: string, patch: Record<string, unknown>, toast?: string) => void;
  onBulkPatch: (threadIds: string[], patch: Record<string, unknown>, toast?: string) => void;
  onMergeTwo: (targetId: string, sourceId: string) => void;
  onPreviewFile: (file: AttachmentItem) => void;
  onLaunchFocusReply: () => void;
  onSelectView: (v: ViewMode) => void;
}

export const ThreadListView: React.FC<ThreadListViewProps> = ({
  view,
  threads,
  summary,
  locale,
  isDark,
  searchQuery,
  onOpenThread,
  onQuickPatch,
  onBulkPatch,
  onMergeTwo,
  onPreviewFile,
  onLaunchFocusReply,
  onSelectView,
}) => {
  const t = strings[locale];
  const [focusedIndex, setFocusedIndex] = useState(-1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [paperOnlyWithFiles, setPaperOnlyWithFiles] = useState(false);

  const indexMap = useMemo(() => {
    const map = new Map<string, number>();
    threads.forEach((th, idx) => map.set(th.id, idx));
    return map;
  }, [threads]);

  useEffect(() => {
    setFocusedIndex(-1);
    setSelectedIds([]);
  }, [view, searchQuery]);

  // Keyboard navigation in list views (j/k, Enter, x, e, l, s, t)
  useEffect(() => {
    const listModes: ViewMode[] = [
      'imbox',
      'paper_trail',
      'bubble_up',
      'reply_later',
      'set_aside',
      'everything',
      'sent',
      'ignored',
    ];
    if (!listModes.includes(view)) return;

    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.metaKey || e.ctrlKey) {
        return;
      }
      if (threads.length === 0) return;

      if (e.key === 'j' || e.key === 'ArrowDown') {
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
      } else if ((e.key === 't' || e.key === 'T') && focusedIndex >= 0 && threads[focusedIndex]) {
        e.preventDefault();
        const th = threads[focusedIndex];
        onQuickPatch(
          th.id,
          { is_golden: !th.is_golden },
          th.is_golden ? `${t.goldenTicket} entfernt` : t.goldenTicket
        );
      }
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, threads, focusedIndex, onOpenThread, onQuickPatch, t]);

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
                ? 'Leite Newsletter im Screener in „The Feed“ weiter, um sie hier entspannt aufgeklappt zu lesen.'
                : 'Route newsletters to The Feed in The Screener to read them open here.'}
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

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {blocked > 0 && (
                        <span className="quiet-shield-link" title={t.spyPixelsBlocked(blocked)}>
                          <ShieldCheck size={13} color="var(--sage)" /> {blocked}
                        </span>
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
                      dangerouslySetInnerHTML={{ __html: htmlBody }}
                    />
                  </div>

                  <div className="feed-card-footer">
                    <button
                      type="button"
                      className="btn btn-xs btn-ghost"
                      onClick={() => onOpenThread(thread.id)}
                    >
                      {locale === 'de' ? 'Diskutieren & Notizen →' : 'Open thread & notes →'}
                    </button>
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

          <div className="hoi-nav-tabs">
            <button
              type="button"
              className={`nav-tab ${!paperOnlyWithFiles ? 'active' : ''}`}
              onClick={() => setPaperOnlyWithFiles(false)}
            >
              Alle
            </button>
            <button
              type="button"
              className={`nav-tab ${paperOnlyWithFiles ? 'active' : ''}`}
              onClick={() => setPaperOnlyWithFiles(true)}
            >
              Mit Beleg-PDF
            </button>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="empty-state">
            <Receipt size={36} color="var(--ink-3)" />
            <h2>{t.noThreads}</h2>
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
              Stelle beliebige Threads über „Bubble Up“ auf einen späteren Zeitpunkt – sie
              verschwinden aus der Imbox und melden sich pünktlich zurück.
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
                          ? 'Jetzt aktiv in der Imbox'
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
                    {!th.bubbled_up && (
                      <button
                        type="button"
                        className="btn btn-xs btn-stamp"
                        onClick={() =>
                          onQuickPatch(
                            th.id,
                            { bubble_up_at: null, bubbled_up: true, is_seen: false },
                            'Sofort in die Imbox hochgeholt'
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
    const initials = (thread.primary_sender_name || thread.primary_sender_email || '?')
      .slice(0, 2)
      .toUpperCase();
    const stamp = getMonogramPalette(thread.primary_sender_email, isDark);

    const stepsTotal = thread.steps_total || 0;
    const stepsDone = thread.steps_done || 0;

    return (
      <div
        key={thread.id}
        className={`thread-row ${thread.is_seen ? 'seen' : 'unseen'} ${
          thread.is_golden ? 'golden' : ''
        } ${isFocused ? 'focused' : ''} ${isSelected ? 'selected' : ''}`}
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
              <span className="hoi-stamp" title={t.goldenTicket}>
                <Award size={10} /> {t.goldenBadge}
              </span>
            )}
            {thread.message_count > 1 && (
              <span className="thread-count-pill">({thread.message_count})</span>
            )}
            <span className="thread-markers">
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
                <span className="marker-dot bubbled" title={t.bubbledUpBadge} />
              )}
              {thread.is_reply_later && (
                <span className="marker-dot reply-later" title={t.replyLater} />
              )}
              {thread.is_set_aside && (
                <span className="marker-dot set-aside" title={t.setAside} />
              )}
              {thread.has_attachments && <Paperclip size={12} />}
              {(thread.note_count || 0) > 0 && <StickyNote size={12} color="var(--stamp)" />}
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
          <div className="thread-subject">{thread.subject}</div>
          <div className="thread-snippet">{thread.snippet}</div>
        </div>

        <div className="thread-right" onClick={(e) => e.stopPropagation()}>
          <span className="thread-time">{formatRelativeTime(thread.last_message_at, locale)}</span>

          <div className="thread-hover-actions">
            <button
              type="button"
              className="btn btn-icon btn-ghost"
              title={`${t.goldenTicket} (T)`}
              onClick={() =>
                onQuickPatch(
                  thread.id,
                  { is_golden: !thread.is_golden },
                  thread.is_golden ? `${t.goldenTicket} entfernt` : t.goldenTicket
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
                  thread.is_set_aside ? 'Aus „Zurückgestellt“ entfernt' : t.setAside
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
          </div>
        </div>
      </div>
    );
  };

  // =========================================================================
  // IMBOX (Bubbled Up Stage + New For You + Horizon Divider + Previously Seen)
  // =========================================================================
  if (view === 'imbox' && !searchQuery) {
    const bubbledThreads = threads.filter((x) => x.bubbled_up);
    const newThreads = threads.filter((x) => !x.is_seen && !x.bubbled_up);
    const seenThreads = threads.filter((x) => x.is_seen && !x.bubbled_up);

    return (
      <div>
        <div className="imbox-top-bar">
          <span className="section-label">
            {t.newForYou}
            <span className="count">{newThreads.length}</span>
          </span>

          {summary.spyPixelsBlockedTotal > 0 && (
            <button
              type="button"
              className="quiet-shield-link"
              onClick={() => onSelectView('settings')}
              title="Datenschutz & Spy-Pixel-Blocker"
            >
              <ShieldCheck size={13} color="var(--sage)" />
              {t.spyPixelsBlocked(summary.spyPixelsBlockedTotal)}
            </button>
          )}
        </div>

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
                <button
                  type="button"
                  className="btn btn-xs btn-ghost"
                  onClick={(e) => {
                    e.stopPropagation();
                    onQuickPatch(th.id, { bubbled_up: false, is_seen: true }, t.markSeen);
                  }}
                >
                  <Check size={12} /> Erledigt
                </button>
              </div>
            ))}
          </div>
        )}

        {newThreads.length > 0 ? (
          <section className="sheet">{newThreads.map(renderRow)}</section>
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
            <div className="horizon-divider">
              <span>{t.previouslySeen}</span>
            </div>
            <section className="sheet">{seenThreads.map(renderRow)}</section>
          </>
        )}

        {selectedIds.length > 0 && (
          <BulkActionBar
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
  // OTHER LIST VIEWS (Reply Later, Set Aside, Everything, Sent, Ignored, Search)
  // =========================================================================
  const headerMeta: Record<string, { title: string; subtitle: string }> = {
    reply_later: { title: t.replyLater, subtitle: t.replyLaterSubtitle },
    set_aside: { title: t.setAside, subtitle: t.setAsideSubtitle },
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
      <div className="page-header">
        <div className="page-title-wrap">
          <h1>{searchQuery ? `Suche: „${searchQuery}“` : meta.title}</h1>
          <p className="page-subtitle">{meta.subtitle}</p>
        </div>

        {view === 'reply_later' && threads.length > 0 && (
          <button type="button" className="btn btn-clay btn-sm" onClick={onLaunchFocusReply}>
            <Play size={13} /> {t.focusAndReply}
          </button>
        )}
      </div>

      {threads.length === 0 ? (
        <div className="empty-state">
          <h2>{t.noThreads}</h2>
          <p>{meta.subtitle}</p>
        </div>
      ) : (
        <section className="sheet">{threads.map(renderRow)}</section>
      )}

      {selectedIds.length > 0 && (
        <BulkActionBar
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
  onMerge?: () => void;
}> = ({ count, onClear, onMarkSeen, onReplyLater, onSetAside, onMerge }) => (
  <div id="bulk-action-bar" className="bulk-bar">
    <span style={{ fontSize: 13, fontWeight: 700, paddingLeft: 6 }} className="tabular-nums">
      {count} ausgewählt
    </span>
    <button type="button" className="btn-bulk" onClick={onMarkSeen}>
      <Check size={13} /> Gesehen
    </button>
    <button type="button" className="btn-bulk" onClick={onReplyLater}>
      <Clock size={13} /> Später
    </button>
    <button type="button" className="btn-bulk" onClick={onSetAside}>
      <Layers size={13} /> Zurückstellen
    </button>
    {onMerge && (
      <button type="button" className="btn-bulk" onClick={onMerge}>
        <GitMerge size={13} /> Zusammenführen
      </button>
    )}
    <button type="button" className="btn-bulk" onClick={onClear} aria-label="Auswahl aufheben">
      <X size={13} />
    </button>
  </div>
);
