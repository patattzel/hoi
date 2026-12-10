import React, { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Send, SkipForward } from 'lucide-react';
import type { ThreadDetailResponse, ThreadSummary, User } from '../types';
import { api } from '../api';
import { strings } from '../i18n';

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
      <div className="empty-state">
        <CheckCircle2 size={46} color="var(--emerald)" />
        <h2>{user.locale === 'de' ? 'Alle Antworten erledigt!' : 'All replies done!'}</h2>
        <p>
          {user.locale === 'de'
            ? 'Dein „Später antworten“-Stapel ist leer. Lehn dich zurück.'
            : 'Your Reply Later stack is completely clear.'}
        </p>
        <button type="button" className="btn btn-primary" style={{ marginTop: 18 }} onClick={onExit}>
          {t.back} → {t.imbox}
        </button>
      </div>
    );
  }

  const handleSendAndNext = async (e: React.FormEvent) => {
    e.preventDefault();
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

      onToast(user.locale === 'de' ? 'Gesendet & abgehakt!' : 'Sent & cleared!');
      onDoneOne();
      if (index >= queue.length - 1) {
        setIndex(0);
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div className="page-title-wrap">
          <h1>
            {t.focusAndReply}{' '}
            <span className="badge badge-coral">
              {index + 1} / {queue.length}
            </span>
          </h1>
          <p className="page-subtitle">
            {user.locale === 'de'
              ? 'Beantworte eine Nachricht nach der anderen – völlig ablenkungsfrei.'
              : 'Work through your Reply Later stack one email at a time, distraction-free.'}
          </p>
        </div>

        <button type="button" className="btn" onClick={onExit}>
          <ArrowLeft size={15} /> {t.back}
        </button>
      </div>

      <div className="focus-grid">
        <div className="focus-pane">
          <div style={{ fontSize: 13, color: 'var(--ink-muted)', marginBottom: 4 }}>
            {current.primary_sender_name} · {current.primary_sender_email}
          </div>
          <h2 style={{ margin: '0 0 14px', fontSize: 20, fontWeight: 800 }}>{current.subject}</h2>
          <div style={{ overflowY: 'auto', maxHeight: 460 }}>
            {detail?.messages.map((m) => (
              <div
                key={m.id}
                style={{
                  paddingBottom: 14,
                  marginBottom: 14,
                  borderBottom: '1px solid var(--border)',
                }}
              >
                <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>{m.from_name}</div>
                <div
                  className="message-body"
                  style={{ padding: 0 }}
                  dangerouslySetInnerHTML={{ __html: m.html_sanitized }}
                />
              </div>
            ))}
          </div>
        </div>

        <form className="focus-pane" onSubmit={handleSendAndNext}>
          <div style={{ fontWeight: 700, marginBottom: 10 }}>
            Antwort an {current.primary_sender_name || current.primary_sender_email}
          </div>
          <textarea
            id="focus-reply-textarea"
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            placeholder={t.replyPlaceholder}
            style={{
              flex: 1,
              minHeight: 280,
              padding: 14,
              border: '1px solid var(--border-strong)',
              borderRadius: 'var(--radius-md)',
              background: 'var(--bg-canvas)',
              fontSize: 15,
              lineHeight: 1.6,
              resize: 'vertical',
              outline: 'none',
            }}
            autoFocus
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 14 }}>
            <button
              type="button"
              className="btn"
              onClick={() => setIndex((i) => (i + 1) % queue.length)}
            >
              <SkipForward size={14} /> {t.skip}
            </button>
            <button
              id="btn-focus-send"
              type="submit"
              className="btn btn-primary"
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
