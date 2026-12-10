import React from 'react';
import {
  BellRing,
  BookOpen,
  Check,
  Clock,
  Download,
  Inbox,
  Layers,
  Paperclip,
  Receipt,
  ShieldCheck,
  StickyNote,
  VolumeX,
} from 'lucide-react';
import type { Summary, ThreadSummary, ViewMode } from '../types';
import { formatRelativeTime, Locale, strings } from '../i18n';

interface ThreadListViewProps {
  view: ViewMode;
  threads: ThreadSummary[];
  summary: Summary;
  locale: Locale;
  searchQuery: string;
  onOpenThread: (threadId: string) => void;
  onQuickPatch: (threadId: string, patch: Record<string, unknown>, toast?: string) => void;
}

export const ThreadListView: React.FC<ThreadListViewProps> = ({
  view,
  threads,
  summary,
  locale,
  searchQuery,
  onOpenThread,
  onQuickPatch,
}) => {
  const t = strings[locale];

  const headerMeta: Record<string, { title: string; subtitle: string }> = {
    imbox: { title: t.imbox, subtitle: t.imboxSubtitle },
    feed: { title: t.feed, subtitle: t.feedSubtitle },
    paper_trail: { title: t.paperTrail, subtitle: t.paperTrailSubtitle },
    everything: {
      title: t.everything,
      subtitle:
        locale === 'de'
          ? 'Alle Konversationen an einem Ort – durchsuchbar und geordnet.'
          : 'All conversations in one searchable place.',
    },
    sent: {
      title: t.sent,
      subtitle: locale === 'de' ? 'Alle Nachrichten, die du verschickt hast.' : 'Emails you sent.',
    },
    ignored: {
      title: t.ignored,
      subtitle:
        locale === 'de'
          ? 'Stummgeschaltete Threads – neue Antworten landen leise hier.'
          : 'Muted threads — future replies stay quietly here.',
    },
  };

  const meta = headerMeta[view] || { title: view, subtitle: '' };

  // =========================================================================
  // THE FEED — Expanded magazine reading stream!
  // =========================================================================
  if (view === 'feed') {
    return (
      <div>
        <div className="page-header">
          <div className="page-title-wrap">
            <h1>
              <BookOpen size={27} color="var(--teal)" />
              {meta.title}
            </h1>
            <p className="page-subtitle">{meta.subtitle}</p>
          </div>
          {summary.spyPixelsBlockedTotal > 0 && (
            <span className="shield-summary">
              <ShieldCheck size={15} />
              {t.spyPixelsBlocked(summary.spyPixelsBlockedTotal)}
            </span>
          )}
        </div>

        {threads.length === 0 ? (
          <div className="empty-state">
            <BookOpen size={40} color="var(--teal)" />
            <h2>{t.noThreads}</h2>
            <p>
              {locale === 'de'
                ? 'Leite Newsletter im Screener nach „The Feed“ weiter, um sie hier entspannt aufgeklappt zu lesen.'
                : 'Route newsletters to The Feed in The Screener to read them already opened here.'}
            </p>
          </div>
        ) : (
          <div className="feed-stream">
            {threads.map((thread) => {
              const initials = (thread.primary_sender_name || thread.primary_sender_email)
                .slice(0, 2)
                .toUpperCase();
              const blocked = thread.latestMessage?.spy_pixels_blocked?.length || thread.spy_pixels_blocked_total;

              return (
                <article key={thread.id} className="feed-card">
                  <div className="feed-card-header">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                      <div
                        className="avatar avatar-sm"
                        style={{ backgroundColor: thread.avatar_color || '#0F766E' }}
                      >
                        {initials}
                      </div>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 14.5 }}>
                          {thread.primary_sender_name || thread.primary_sender_email}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                          {formatRelativeTime(thread.last_message_at, locale)}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {blocked > 0 && (
                        <span className="badge badge-emerald">
                          <ShieldCheck size={12} /> {t.spyPixelsBlocked(blocked)}
                        </span>
                      )}
                      {!thread.is_seen && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() =>
                            onQuickPatch(thread.id, { is_seen: true }, t.markSeen)
                          }
                        >
                          <Check size={13} /> {t.markSeen}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="feed-card-body">
                    <h2
                      className="feed-card-title"
                      onClick={() => onOpenThread(thread.id)}
                    >
                      {thread.subject}
                    </h2>
                    <div
                      className="feed-prose"
                      dangerouslySetInnerHTML={{
                        __html: thread.latestMessage?.html_sanitized || `<p>${thread.snippet}</p>`,
                      }}
                    />
                  </div>

                  <div className="feed-card-footer">
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => onOpenThread(thread.id)}
                    >
                      {locale === 'de' ? 'Im Vollbild öffnen & Clippen →' : 'Open thread & Clip →'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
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
  // PAPER TRAIL — Compact chronological receipt & invoice ledger
  // =========================================================================
  if (view === 'paper_trail') {
    return (
      <div>
        <div className="page-header">
          <div className="page-title-wrap">
            <h1>
              <Receipt size={27} color="var(--ink-secondary)" />
              {meta.title}
            </h1>
            <p className="page-subtitle">{meta.subtitle}</p>
          </div>
        </div>

        {threads.length === 0 ? (
          <div className="empty-state">
            <Receipt size={40} color="var(--ink-muted)" />
            <h2>{t.noThreads}</h2>
          </div>
        ) : (
          <div className="sheet">
            {threads.map((thread) => (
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
                    <div style={{ fontWeight: 700, fontSize: 14.5 }}>
                      {thread.primary_sender_name || thread.primary_sender_email}
                    </div>
                    <div
                      style={{
                        fontSize: 14,
                        color: 'var(--ink-secondary)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {thread.subject}
                    </div>
                  </div>
                </div>

                <div
                  className="paper-chips"
                  onClick={(e) => e.stopPropagation()}
                >
                  {(thread.attachments || []).map((att) => (
                    <a
                      key={att.id}
                      href={`/api/files/${att.id}/download`}
                      className="att-chip"
                      title={att.filename}
                    >
                      <Download size={12} />
                      <span>{att.filename}</span>
                    </a>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // IMBOX (New For You + Previously Seen) & EVERYTHING / SENT / IGNORED
  // =========================================================================
  const renderRow = (thread: ThreadSummary) => {
    const initials = (thread.primary_sender_name || thread.primary_sender_email || '?')
      .slice(0, 2)
      .toUpperCase();

    return (
      <div
        key={thread.id}
        className={`thread-row ${thread.is_seen ? 'seen' : 'unseen'}`}
        onClick={() => onOpenThread(thread.id)}
      >
        {!thread.is_seen ? <span className="unseen-dot" /> : <span style={{ width: 8 }} />}
        <div
          className="avatar"
          style={{ backgroundColor: thread.avatar_color || '#2557D6' }}
        >
          {initials}
        </div>

        <div className="thread-main">
          <div className="thread-top">
            <span className="thread-sender">
              {thread.primary_sender_name || thread.primary_sender_email}
            </span>
            {thread.message_count > 1 && (
              <span className="thread-count-pill">{thread.message_count}</span>
            )}
            {thread.bubbled_up && (
              <span className="badge badge-amber">
                <BellRing size={11} /> {t.bubbledUpBadge}
              </span>
            )}
            {thread.is_reply_later && (
              <span className="badge badge-coral">{t.replyLater}</span>
            )}
            {thread.is_set_aside && (
              <span className="badge badge-sky">{t.setAside}</span>
            )}
            {thread.spy_pixels_blocked_total > 0 && (
              <span
                className="badge badge-emerald"
                title={t.spyPixelsBlocked(thread.spy_pixels_blocked_total)}
              >
                <ShieldCheck size={11} /> {thread.spy_pixels_blocked_total}
              </span>
            )}
            {thread.has_attachments && <Paperclip size={13} color="var(--ink-muted)" />}
            {(thread.note_count || 0) > 0 && <StickyNote size={13} color="var(--amber)" />}
          </div>
          <div className="thread-subject">{thread.subject}</div>
          <div className="thread-snippet">{thread.snippet}</div>
        </div>

        <div className="thread-meta" onClick={(e) => e.stopPropagation()}>
          <div className="thread-time-wrap">
            <span className="thread-time">
              {formatRelativeTime(thread.last_message_at, locale)}
            </span>
          </div>

          <div className="thread-hover-actions">
            <button
              type="button"
              className="btn btn-icon btn-ghost"
              title={t.replyLater}
              onClick={() =>
                onQuickPatch(
                  thread.id,
                  { is_reply_later: !thread.is_reply_later },
                  thread.is_reply_later ? 'Aus „Später antworten“ entfernt' : t.replyLater
                )
              }
            >
              <Clock size={14} color={thread.is_reply_later ? 'var(--coral)' : undefined} />
            </button>
            <button
              type="button"
              className="btn btn-icon btn-ghost"
              title={t.setAside}
              onClick={() =>
                onQuickPatch(
                  thread.id,
                  { is_set_aside: !thread.is_set_aside },
                  thread.is_set_aside ? 'Aus „Zurückgestellt“ entfernt' : t.setAside
                )
              }
            >
              <Layers size={14} color={thread.is_set_aside ? 'var(--sky)' : undefined} />
            </button>
            <button
              type="button"
              className="btn btn-icon btn-ghost"
              title={thread.is_seen ? t.markUnseen : t.markSeen}
              onClick={() =>
                onQuickPatch(
                  thread.id,
                  { is_seen: !thread.is_seen },
                  thread.is_seen ? t.markUnseen : t.markSeen
                )
              }
            >
              <Check size={14} />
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

  const newThreads = view === 'imbox' ? threads.filter((x) => !x.is_seen) : [];
  const seenThreads = view === 'imbox' ? threads.filter((x) => x.is_seen) : threads;

  return (
    <div>
      <div className="page-header">
        <div className="page-title-wrap">
          <h1>
            {view === 'imbox' && <Inbox size={28} color="var(--brand)" />}
            {searchQuery ? `Suche: „${searchQuery}“` : meta.title}
          </h1>
          <p className="page-subtitle">{meta.subtitle}</p>
        </div>

        {summary.spyPixelsBlockedTotal > 0 && (
          <span className="shield-summary">
            <ShieldCheck size={15} />
            {t.spyPixelsBlocked(summary.spyPixelsBlockedTotal)}
          </span>
        )}
      </div>

      {threads.length === 0 ? (
        <div className="empty-state">
          <Inbox size={40} color="var(--brand)" />
          <h2>{t.noThreads}</h2>
          <p>{meta.subtitle}</p>
        </div>
      ) : view === 'imbox' ? (
        <>
          {newThreads.length > 0 && (
            <section className="sheet">
              <div className="section-heading">
                <span>{t.newForYou}</span>
                <span>{newThreads.length}</span>
              </div>
              {newThreads.map(renderRow)}
            </section>
          )}

          {seenThreads.length > 0 && (
            <section className="sheet">
              <div className="section-heading">
                <span>{t.previouslySeen}</span>
                <span>{seenThreads.length}</span>
              </div>
              {seenThreads.map(renderRow)}
            </section>
          )}
        </>
      ) : (
        <section className="sheet">{seenThreads.map(renderRow)}</section>
      )}
    </div>
  );
};
