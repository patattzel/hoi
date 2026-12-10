import React, { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Paperclip, Send, SkipForward } from 'lucide-react';
import type { ThreadDetailResponse, ThreadSummary, User } from '../types';
import { api } from '../api';
import { formatBytes, strings } from '../i18n';

interface FocusReplyViewProps {
  queue: ThreadSummary[];
  user: User;
  onExit: () => void;
  onDoneOne: () => void;
  onToast: (msg: string) => void;
}

export const FocusReplyView: React.FC<FocusReplyViewProps> = ({
  queue,
  user,
  onExit,
  onDoneOne,
  onToast,
}) => {
  const t = strings[user.locale];
  const [index, setIndex] = useState(0);
  const [detail, setDetail] = useState<ThreadDetailResponse | null>(null);
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);

  const current = queue[index];

  useEffect(() => {
    if (!current) {
      setDetail(null);
      return;
    }
    setReplyText('');
    void api.threadDetail(current.id).then(setDetail);
  }, [current?.id]);

  if (!current || queue.length === 0) {
    return (
      <div className="focus-desk">
        <div className="focus-topbar">
          <span className="hoi-logo-mark">HOI</span>
          <button type="button" className="btn btn-sm" onClick={onExit}>
            <ArrowLeft size={14} /> {t.back} → {t.imbox}
          </button>
        </div>
        <div className="empty-state" style={{ maxWidth: 520, margin: '60px auto' }}>
          <CheckCircle2 size={40} color="var(--sage)" />
          <h2>{user.locale === 'de' ? 'Alle Antworten erledigt' : 'All replies done'}</h2>
          <p>
            {user.locale === 'de'
              ? 'Dein „Später antworten“-Stapel ist komplett geleert.'
              : 'Your Reply Later stack is completely clear.'}
          </p>
          <button type="button" className="btn btn-primary" style={{ marginTop: 18 }} onClick={onExit}>
            {t.back} → {t.imbox}
          </button>
        </div>
      </div>
    );
  }

  const handleSendAndNext = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!replyText.trim() || !detail) return;
    setSending(true);
    try {
      const lastInbound =
        [...detail.messages].reverse().find((m) => m.direction === 'inbound') ||
        detail.messages[detail.messages.length - 1];

      await api.sendMessage({
        to: lastInbound?.from_email || current.primary_sender_email,
        subject: current.subject.startsWith('Re:') ? current.subject : `Re: ${current.subject}`,
        body: replyText,
        threadId: current.id,
        inReplyTo: lastInbound?.rfc_message_id || undefined,
        clearReplyLater: true,
      });

      onToast(user.locale === 'de' ? 'Gesendet & abgehakt' : 'Sent & cleared');
      onDoneOne();
      if (index >= queue.length - 1) {
        setIndex(0);
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="focus-desk">
      <div className="focus-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button type="button" className="btn btn-sm" onClick={onExit}>
            <ArrowLeft size={14} /> Fokus beenden
          </button>
          <span style={{ fontWeight: 700, fontSize: 15 }}>{t.focusAndReply}</span>
          <span className="badge badge-clay tabular-nums">
            {index + 1} / {queue.length}
          </span>
        </div>

        <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>
          <kbd>⌘</kbd>+<kbd>Enter</kbd> {t.sendAndNext}
        </span>
      </div>

      <div className="focus-grid">
        <div className="focus-pane">
          <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginBottom: 4 }}>
            {current.primary_sender_name} · {current.primary_sender_email}
          </div>
          <h2 style={{ margin: '0 0 16px', fontSize: 20, fontWeight: 700, letterSpacing: '-0.015em' }}>
            {current.subject}
          </h2>
          <div style={{ overflowY: 'auto', maxHeight: 500, flex: 1 }}>
            {detail?.messages.map((m) => (
              <div
                key={m.id}
                style={{
                  paddingBottom: 14,
                  marginBottom: 14,
                  borderBottom: '1px solid var(--hairline)',
                }}
              >
                <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--ink-2)', marginBottom: 6 }}>
                  {m.from_name}
                </div>
                <div
                  className="message-body"
                  style={{ padding: 0 }}
                  dangerouslySetInnerHTML={{ __html: m.html_sanitized }}
                />
              </div>
            ))}
            {detail && detail.attachments.length > 0 && (
              <div className="paper-chips" style={{ marginTop: 8 }}>
                {detail.attachments.map((att) => (
                  <a key={att.id} href={`/api/files/${att.id}/download`} className="att-chip">
                    <Paperclip size={12} /> {att.filename} ({formatBytes(att.size_bytes)})
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>

        <form className="focus-pane" onSubmit={handleSendAndNext}>
          <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 10 }}>
            Antwort an {current.primary_sender_name || current.primary_sender_email}
          </div>
          <textarea
            id="focus-reply-textarea"
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                void handleSendAndNext();
              }
            }}
            placeholder={t.replyPlaceholder}
            style={{
              flex: 1,
              minHeight: 300,
              padding: 14,
              border: '1px solid var(--hairline-strong)',
              borderRadius: 'var(--r-md)',
              background: 'var(--bg-desk)',
              fontSize: 15,
              lineHeight: 1.62,
              resize: 'vertical',
              outline: 'none',
            }}
            autoFocus
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 14 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setIndex((i) => (i + 1) % queue.length)}
            >
              <SkipForward size={14} /> {t.skip}
            </button>
            <button
              id="btn-focus-send"
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={sending || !replyText.trim()}
            >
              <Send size={14} /> {t.sendAndNext}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
