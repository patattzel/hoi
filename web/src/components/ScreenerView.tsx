import React from 'react';
import {
  BookOpen,
  CheckCircle2,
  Inbox,
  Paperclip,
  Receipt,
  ShieldAlert,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import type { ScreenerItem, SenderStatus } from '../types';
import { formatRelativeTime, Locale, strings } from '../i18n';

interface ScreenerViewProps {
  items: ScreenerItem[];
  locale: Locale;
  onDecide: (senderId: string, decision: SenderStatus) => void;
  onOpenThread: (threadId: string) => void;
}

export const ScreenerView: React.FC<ScreenerViewProps> = ({
  items,
  locale,
  onDecide,
  onOpenThread,
}) => {
  const t = strings[locale];

  return (
    <div>
      <div className="page-header">
        <div className="page-title-wrap">
          <h1>
            <ShieldCheck size={28} color="var(--amber)" />
            {t.screener}
          </h1>
          <p className="page-subtitle">{t.screenerSubtitle}</p>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="empty-state">
          <CheckCircle2 size={44} color="var(--emerald)" />
          <h2>{t.screenerEmptyTitle}</h2>
          <p>{t.screenerEmptySub}</p>
        </div>
      ) : (
        <div className="screener-grid">
          {items.map((item) => {
            const initials = (item.name || item.email).slice(0, 2).toUpperCase();
            const blockedCount = item.latestMessage?.spy_pixels_blocked?.length || 0;

            return (
              <article key={item.id} className="screener-card" data-sender-email={item.email}>
                <div className="screener-card-head">
                  <div className="screener-sender-info">
                    <div
                      className="avatar avatar-lg"
                      style={{ backgroundColor: item.avatar_color }}
                    >
                      {initials}
                    </div>
                    <div>
                      <div className="screener-sender-name">{item.name || item.email}</div>
                      <div className="screener-sender-email">
                        {item.email} · {item.domain}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {blockedCount > 0 && (
                      <span className="badge badge-emerald">
                        <ShieldAlert size={13} />
                        {t.spyPixelsBlocked(blockedCount)}
                      </span>
                    )}
                    {item.latestMessage && (
                      <span className="thread-time">
                        {formatRelativeTime(item.latestMessage.received_at, locale)}
                      </span>
                    )}
                  </div>
                </div>

                {item.latestMessage && (
                  <div className="screener-preview">
                    <div
                      className="screener-subject"
                      style={{ cursor: 'pointer' }}
                      onClick={() => onOpenThread(item.latestMessage!.thread_id)}
                    >
                      {item.latestMessage.subject}
                    </div>
                    <div
                      className="screener-body"
                      dangerouslySetInnerHTML={{ __html: item.latestMessage.html_sanitized }}
                    />
                    {item.attachments.length > 0 && (
                      <div className="paper-chips" style={{ marginTop: 12 }}>
                        {item.attachments.map((att, idx) => (
                          <span key={idx} className="att-chip">
                            <Paperclip size={12} /> {att.filename}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div className="screener-decision-bar">
                  <div className="screener-yes-group">
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => onDecide(item.id, 'imbox')}
                    >
                      <ThumbsUp size={15} />
                      <Inbox size={14} />
                      <span>{t.allowImbox}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-teal"
                      onClick={() => onDecide(item.id, 'feed')}
                    >
                      <BookOpen size={14} />
                      <span>{t.allowFeed}</span>
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => onDecide(item.id, 'paper_trail')}
                    >
                      <Receipt size={14} />
                      <span>{t.allowPaperTrail}</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    className="btn btn-coral"
                    onClick={() => onDecide(item.id, 'blocked')}
                  >
                    <ThumbsDown size={15} />
                    <span>{t.blockSender}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
