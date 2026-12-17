import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ListChecks,
  Paperclip,
  Send,
  SkipForward,
  StickyNote,
} from 'lucide-react';
import type { MailAccount, ThreadDetailResponse, ThreadSummary, User } from '../types';
import { api } from '../api';
import { formatBytes, strings } from '../i18n';
import { HoiLogo } from './HoiBrand';
import { ComposerAssistBar } from './ComposerAssistBar';
import { SandboxedMailFrame } from './SandboxedMailFrame';
import { collectSendableIdentities, resolveSmartReplyIdentityKey } from '../utils/identities';

interface FocusReplyViewProps {
  queue: ThreadSummary[];
  user: User;
  accounts?: MailAccount[];
  onExit: () => void;
  onDoneOne: () => void;
  onToast: (msg: string) => void;
  onQueueSend: (
    payload: {
      to: string;
      subject: string;
      body: string;
      fromAccountId?: string;
      fromAddress?: string;
      fromName?: string;
      threadId: string;
      inReplyTo?: string;
      clearReplyLater?: boolean;
      markWaitingOn?: boolean;
      followUpDays?: number;
    },
    successMsg: string
  ) => void;
}

export const FocusReplyView: React.FC<FocusReplyViewProps> = ({
  queue,
  user,
  accounts = [],
  onExit,
  onDoneOne,
  onToast,
  onQueueSend,
}) => {
  const t = strings[user.locale];
  const [index, setIndex] = useState(0);
  const [detail, setDetail] = useState<ThreadDetailResponse | null>(null);
  const [replyText, setReplyText] = useState('');
  const [markWaitingOn, setMarkWaitingOn] = useState(false);
  const [followUpDays, setFollowUpDays] = useState(0);
  const [queuedIds, setQueuedIds] = useState<string[]>([]);

  const replyOptions = useMemo(() => collectSendableIdentities(accounts), [accounts]);
  const [replyIdentityKey, setReplyIdentityKey] = useState('');

  const activeQueue = queue.filter((th) => !queuedIds.includes(th.id));
  const safeIndex = activeQueue.length > 0 ? Math.min(index, activeQueue.length - 1) : 0;
  const current = activeQueue[safeIndex];

  useEffect(() => {
    setQueuedIds((prev) => prev.filter((id) => queue.some((th) => th.id === id)));
  }, [queue]);

  useEffect(() => {
    if (!current) {
      setDetail(null);
      return;
    }
    setReplyText('');
    setMarkWaitingOn(false);
    setFollowUpDays(0);
    void api.threadDetail(current.id).then((d) => {
      setDetail(d);
      setReplyIdentityKey(resolveSmartReplyIdentityKey(replyOptions, d.messages, d.thread));
    });
  }, [current?.id, replyOptions]);

  if (!current || activeQueue.length === 0) {
    return (
      <div className="focus-desk">
        <div className="focus-topbar">
          <HoiLogo size={28} showWordmark />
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

  const activeIdentity = replyOptions.find((o) => o.key === replyIdentityKey) || replyOptions[0];

  const handleSendAndNext = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!replyText.trim() || !detail) return;
    const lastInbound =
      [...detail.messages].reverse().find((m) => m.direction === 'inbound') ||
      detail.messages[detail.messages.length - 1];

    onQueueSend(
      {
        to: lastInbound?.from_email || current.primary_sender_email,
        subject: current.subject.startsWith('Re:') ? current.subject : `Re: ${current.subject}`,
        body: replyText,
        fromAccountId: activeIdentity?.accountId || current.account_id || undefined,
        fromAddress: activeIdentity?.email || undefined,
        fromName: activeIdentity?.displayName || undefined,
        threadId: current.id,
        inReplyTo: lastInbound?.rfc_message_id || undefined,
        clearReplyLater: true,
        markWaitingOn,
        followUpDays: markWaitingOn && followUpDays > 0 ? followUpDays : undefined,
      },
      user.locale === 'de' ? 'Gesendet & abgehakt' : 'Sent & cleared'
    );

    setQueuedIds((prev) => [...prev, current.id]);
    setReplyText('');
    setMarkWaitingOn(false);
    setFollowUpDays(0);
    onDoneOne();
    if (safeIndex >= activeQueue.length - 1) {
      setIndex(0);
    }
  };

  return (
    <div className="focus-desk">
      <div className="focus-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <HoiLogo size={26} showWordmark={false} />
          <button type="button" className="btn btn-sm" onClick={onExit}>
            <ArrowLeft size={14} /> {user.locale === 'de' ? 'Fokus beenden' : 'Exit focus'}
          </button>
          <span style={{ fontWeight: 700, fontSize: 15 }}>{t.focusAndReply}</span>
          <span className="badge badge-clay tabular-nums">
            {safeIndex + 1} / {activeQueue.length}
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
          <h2 style={{ margin: '0 0 14px', fontSize: 20, fontWeight: 700, letterSpacing: '-0.015em' }}>
            {current.subject}
          </h2>

          {detail && (detail.notes.length > 0 || detail.steps.length > 0) && (
            <div
              style={{
                background: 'var(--bg-desk)',
                border: '1px solid var(--hairline)',
                borderRadius: 'var(--r-md)',
                padding: '10px 12px',
                marginBottom: 14,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                fontSize: 12.5,
              }}
            >
              {detail.notes.map((n) => (
                <div key={n.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 6, color: 'var(--stamp)' }}>
                  <StickyNote size={13} style={{ marginTop: 2, flexShrink: 0 }} />
                  <span>{n.content}</span>
                </div>
              ))}
              {detail.steps.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', color: 'var(--ink-2)' }}>
                  <ListChecks size={13} />
                  {detail.steps.map((s) => (
                    <span
                      key={s.id}
                      className={`steps-pill ${s.completed ? 'all-done' : ''}`}
                      style={{ textDecoration: s.completed ? 'line-through' : 'none' }}
                    >
                      {s.title}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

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
                <div className="message-body" style={{ padding: 0 }}>
                  <SandboxedMailFrame
                    html={m.html_sanitized}
                    title={current.subject}
                    compact
                    maxHeight={380}
                  />
                </div>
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
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
            <div style={{ fontWeight: 700, fontSize: 14.5 }}>
              {user.locale === 'de' ? 'Antwort an' : 'Reply to'}{' '}
              {current.primary_sender_name || current.primary_sender_email}
            </div>
            {replyOptions.length > 1 && (
              <select
                value={activeIdentity?.key || ''}
                onChange={(e) => setReplyIdentityKey(e.target.value)}
                style={{
                  fontSize: 12,
                  padding: '4px 8px',
                  borderRadius: 'var(--r-sm)',
                  border: '1px solid var(--hairline-strong)',
                  background: 'var(--bg-desk)',
                  color: 'var(--ink-2)',
                }}
              >
                {replyOptions.map((o) => (
                  <option key={o.key} value={o.key}>
                    Von: {o.email}
                  </option>
                ))}
              </select>
            )}
          </div>
          <textarea
            id="focus-reply-textarea"
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                handleSendAndNext();
              }
            }}
            placeholder={t.replyPlaceholder}
            style={{
              flex: 1,
              minHeight: 280,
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

          <ComposerAssistBar
            locale={user.locale}
            currentText={replyText}
            onInsertText={(txt) =>
              setReplyText((prev) => (prev ? `${prev.replace(/\s*$/, '')}\n\n${txt}` : txt))
            }
            showWaitingOption
            markWaitingOn={markWaitingOn}
            onToggleWaitingOn={setMarkWaitingOn}
            followUpDays={followUpDays}
            onChangeFollowUpDays={setFollowUpDays}
            onToast={onToast}
          />

          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setIndex((i) => (i + 1) % activeQueue.length)}
            >
              <SkipForward size={14} /> {t.skip}
            </button>
            <button
              id="btn-focus-send"
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={!replyText.trim()}
            >
              <Send size={14} /> {t.sendAndNext}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
