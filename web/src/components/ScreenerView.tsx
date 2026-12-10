import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Inbox,
  Paperclip,
  Receipt,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import type { ScreenerItem, SenderStatus } from '../types';
import { formatRelativeTime, getMonogramPalette, Locale, strings } from '../i18n';

interface ScreenerViewProps {
  items: ScreenerItem[];
  locale: Locale;
  isDark: boolean;
  onDecide: (senderId: string, decision: SenderStatus) => void;
  onOpenThread: (threadId: string) => void;
}

export const ScreenerView: React.FC<ScreenerViewProps> = ({
  items,
  locale,
  isDark,
  onDecide,
  onOpenThread,
}) => {
  const t = strings[locale];
  const [cursor, setCursor] = useState(0);

  useEffect(() => {
    if (cursor >= items.length) {
      setCursor(Math.max(0, items.length - 1));
    }
  }, [items.length, cursor]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.metaKey || e.ctrlKey) {
        return;
      }
      const active = items[cursor];
      if (!active) return;

      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        setCursor((c) => Math.min(items.length - 1, c + 1));
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        setCursor((c) => Math.max(0, c - 1));
      } else if (e.key === 'y' || e.key === 'Y') {
        e.preventDefault();
        onDecide(active.id, 'imbox');
      } else if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        onDecide(active.id, 'blocked');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [items, cursor, onDecide]);

  return (
    <div>
      <div className="page-header">
        <div className="page-title-wrap">
          <h1>{t.screener}</h1>
          <p className="page-subtitle">{t.screenerSubtitle}</p>
        </div>
        {items.length > 0 && (
          <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>
            Tipp: <kbd>Y</kbd> Imbox · <kbd>N</kbd> Blockieren · <kbd>J</kbd>/<kbd>K</kbd>
          </span>
        )}
      </div>

      {items.length === 0 ? (
        <div className="empty-state">
          <CheckCircle2 size={36} color="var(--sage)" />
          <h2>{t.screenerEmptyTitle}</h2>
          <p>{t.screenerEmptySub}</p>
        </div>
      ) : (
        <div className="screener-grid">
          {items.map((item, idx) => {
            const initials = (item.name || item.email).slice(0, 2).toUpperCase();
            const blockedCount = item.latestMessage?.spy_pixels_blocked?.length || 0;
            const stamp = getMonogramPalette(item.email, isDark);

            return (
              <article
                key={item.id}
                className={`screener-card ${idx === cursor ? 'focused' : ''}`}
                data-sender-email={item.email}
                onMouseEnter={() => setCursor(idx)}
              >
                <div className="screener-card-head">
                  <div className="screener-sender-info">
                    <div
                      className="avatar avatar-lg"
                      style={{
                        backgroundColor: stamp.bg,
                        color: stamp.fg,
                        borderColor: stamp.border,
                      }}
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

                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    {blockedCount > 0 && (
                      <span className="badge badge-sage">
                        <ShieldCheck size={12} />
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
                        {item.attachments.map((att, aIdx) => (
                          <span key={aIdx} className="att-chip">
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
                      className="btn btn-primary btn-sm"
                      onClick={() => onDecide(item.id, 'imbox')}
                    >
                      <ThumbsUp size={14} />
                      <Inbox size={13} />
                      <span>{t.allowImbox}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sage btn-sm"
                      onClick={() => onDecide(item.id, 'feed')}
                    >
                      <BookOpen size={13} />
                      <span>{t.allowFeed}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onDecide(item.id, 'paper_trail')}
                    >
                      <Receipt size={13} />
                      <span>{t.allowPaperTrail}</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    className="btn btn-clay btn-sm"
                    onClick={() => onDecide(item.id, 'blocked')}
                  >
                    <ThumbsDown size={14} />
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
