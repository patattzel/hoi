import React, { useState } from 'react';
import { Clock, Layers, Play, X } from 'lucide-react';
import type { ThreadSummary } from '../types';
import { Locale, strings } from '../i18n';

interface FloatingStacksProps {
  replyLaterThreads: ThreadSummary[];
  setAsideThreads: ThreadSummary[];
  locale: Locale;
  onOpenThread: (threadId: string) => void;
  onLaunchFocusReply: () => void;
  onRemoveReplyLater: (threadId: string) => void;
  onRemoveSetAside: (threadId: string) => void;
}

export const FloatingStacks: React.FC<FloatingStacksProps> = ({
  replyLaterThreads,
  setAsideThreads,
  locale,
  onOpenThread,
  onLaunchFocusReply,
  onRemoveReplyLater,
  onRemoveSetAside,
}) => {
  const t = strings[locale];
  const [openStack, setOpenStack] = useState<'reply_later' | 'set_aside' | null>(null);

  if (replyLaterThreads.length === 0 && setAsideThreads.length === 0) {
    return null;
  }

  return (
    <div className="floating-stacks">
      {setAsideThreads.length > 0 && (
        <div className="stack-widget">
          {openStack === 'set_aside' && (
            <div className="stack-drawer">
              <div className="stack-drawer-head">
                <strong style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--sky)' }}>
                  <Layers size={15} /> {t.setAside}
                </strong>
                <button
                  type="button"
                  className="btn btn-icon btn-ghost"
                  onClick={() => setOpenStack(null)}
                >
                  <X size={14} />
                </button>
              </div>
              <div className="stack-drawer-list">
                {setAsideThreads.map((th) => (
                  <div
                    key={th.id}
                    className="stack-drawer-item"
                    onClick={() => {
                      setOpenStack(null);
                      onOpenThread(th.id);
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                        {th.primary_sender_name || th.primary_sender_email}
                      </div>
                      <div style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
                        {th.subject}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-icon btn-ghost"
                      title="Entfernen"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveSetAside(th.id);
                      }}
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <button
            id="stack-set-aside"
            type="button"
            className="stack-pill set-aside"
            onClick={() => setOpenStack(openStack === 'set_aside' ? null : 'set_aside')}
          >
            <Layers size={15} />
            <span>{t.setAside}</span>
            <span className="stack-count">{setAsideThreads.length}</span>
          </button>
        </div>
      )}

      {replyLaterThreads.length > 0 && (
        <div className="stack-widget">
          {openStack === 'reply_later' && (
            <div className="stack-drawer">
              <div className="stack-drawer-head">
                <strong style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--coral)' }}>
                  <Clock size={15} /> {t.replyLater}
                </strong>
                <button
                  id="btn-launch-focus-reply"
                  type="button"
                  className="btn btn-sm btn-coral"
                  onClick={() => {
                    setOpenStack(null);
                    onLaunchFocusReply();
                  }}
                >
                  <Play size={12} /> {t.focusAndReply}
                </button>
              </div>
              <div className="stack-drawer-list">
                {replyLaterThreads.map((th) => (
                  <div
                    key={th.id}
                    className="stack-drawer-item"
                    onClick={() => {
                      setOpenStack(null);
                      onOpenThread(th.id);
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                        {th.primary_sender_name || th.primary_sender_email}
                      </div>
                      <div style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
                        {th.subject}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-icon btn-ghost"
                      title="Entfernen"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveReplyLater(th.id);
                      }}
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <button
            id="stack-reply-later"
            type="button"
            className="stack-pill reply-later"
            onClick={() => setOpenStack(openStack === 'reply_later' ? null : 'reply_later')}
          >
            <Clock size={15} />
            <span>{t.replyLater}</span>
            <span className="stack-count">{replyLaterThreads.length}</span>
          </button>
        </div>
      )}
    </div>
  );
};
