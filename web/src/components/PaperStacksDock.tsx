import React, { useEffect, useRef, useState } from 'react';
import { Clock, Layers, Play, X } from 'lucide-react';
import type { ThreadSummary } from '../types';
import { Locale, strings } from '../i18n';

interface PaperStacksDockProps {
  replyLaterThreads: ThreadSummary[];
  setAsideThreads: ThreadSummary[];
  locale: Locale;
  onOpenThread: (threadId: string) => void;
  onOpenFullStack: (view: 'reply_later' | 'set_aside') => void;
  onLaunchFocusReply: () => void;
  onRemoveReplyLater: (threadId: string) => void;
  onRemoveSetAside: (threadId: string) => void;
}

export const PaperStacksDock: React.FC<PaperStacksDockProps> = ({
  replyLaterThreads,
  setAsideThreads,
  locale,
  onOpenThread,
  onOpenFullStack,
  onLaunchFocusReply,
  onRemoveReplyLater,
  onRemoveSetAside,
}) => {
  const t = strings[locale];
  const [openStack, setOpenStack] = useState<'reply_later' | 'set_aside' | null>(null);
  const dockRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (dockRef.current && !dockRef.current.contains(e.target as Node)) {
        setOpenStack(null);
      }
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  if (replyLaterThreads.length === 0 && setAsideThreads.length === 0) {
    return null;
  }

  return (
    <div ref={dockRef} className="paper-stacks-dock">
      {setAsideThreads.length > 0 && (
        <div className="stack-widget">
          {openStack === 'set_aside' && (
            <div className="stack-drawer">
              <div className="stack-drawer-head">
                <strong
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: 13.5,
                    color: 'var(--slate-blue)',
                  }}
                >
                  <Layers size={15} /> {t.setAside}
                </strong>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <button
                    type="button"
                    className="btn btn-xs btn-ghost"
                    onClick={() => {
                      setOpenStack(null);
                      onOpenFullStack('set_aside');
                    }}
                  >
                    Alle öffnen
                  </button>
                  <button
                    type="button"
                    className="btn btn-icon btn-ghost"
                    onClick={() => setOpenStack(null)}
                  >
                    <X size={14} />
                  </button>
                </div>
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
                      <div style={{ fontWeight: 600, fontSize: 13 }}>
                        {th.primary_sender_name || th.primary_sender_email}
                      </div>
                      <div style={{ fontSize: 13, color: 'var(--ink-2)' }}>{th.subject}</div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-icon btn-ghost"
                      title="Aus Stapel nehmen"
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
            className="stack-pile set-aside"
            onClick={() => setOpenStack(openStack === 'set_aside' ? null : 'set_aside')}
          >
            <Layers size={14} />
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
                <strong
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: 13.5,
                    color: 'var(--clay)',
                  }}
                >
                  <Clock size={15} /> {t.replyLater}
                </strong>
                <button
                  id="btn-launch-focus-reply"
                  type="button"
                  className="btn btn-xs btn-clay"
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
                      <div style={{ fontWeight: 600, fontSize: 13 }}>
                        {th.primary_sender_name || th.primary_sender_email}
                      </div>
                      <div style={{ fontSize: 13, color: 'var(--ink-2)' }}>{th.subject}</div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-icon btn-ghost"
                      title="Aus Stapel nehmen"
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
            className="stack-pile reply-later"
            onClick={() => setOpenStack(openStack === 'reply_later' ? null : 'reply_later')}
          >
            <Clock size={14} />
            <span>{t.replyLater}</span>
            <span className="stack-count">{replyLaterThreads.length}</span>
          </button>
        </div>
      )}
    </div>
  );
};
