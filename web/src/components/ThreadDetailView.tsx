import React, { useState } from 'react';
import {
  ArrowLeft,
  BellRing,
  Check,
  Clock,
  Download,
  Edit3,
  GitMerge,
  Layers,
  Paperclip,
  Scissors,
  Send,
  ShieldCheck,
  StickyNote,
  Trash2,
  VolumeX,
} from 'lucide-react';
import type { SenderStatus, ThreadDetailResponse, User } from '../types';
import { formatBytes, formatRelativeTime, strings } from '../i18n';
import { api } from '../api';

interface ThreadDetailViewProps {
  detail: ThreadDetailResponse;
  user: User;
  onBack: () => void;
  onRefresh: () => void;
  onToast: (msg: string) => void;
  onOpenMerge: () => void;
}

export const ThreadDetailView: React.FC<ThreadDetailViewProps> = ({
  detail,
  user,
  onBack,
  onRefresh,
  onToast,
  onOpenMerge,
}) => {
  const t = strings[user.locale];
  const { thread, messages, attachments, notes } = detail;

  const [renaming, setRenaming] = useState(false);
  const [subjectDraft, setSubjectDraft] = useState(thread.subject);
  const [bubbleOpen, setBubbleOpen] = useState(false);
  const [customBubbleDate, setCustomBubbleDate] = useState('');
  const [expandedSpyMsgId, setExpandedSpyMsgId] = useState<string | null>(null);

  const [noteInput, setNoteInput] = useState('');
  const [replyBody, setReplyBody] = useState('');
  const [replyFiles, setReplyFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subjectDraft.trim()) return;
    await api.patchThread(thread.id, { subject: subjectDraft.trim() });
    setRenaming(false);
    onToast(user.locale === 'de' ? 'Betreff umbenannt' : 'Subject renamed');
    onRefresh();
  };

  const handlePatch = async (patch: Record<string, unknown>, msg: string) => {
    await api.patchThread(thread.id, patch);
    onToast(msg);
    onRefresh();
  };

  const handleBubblePreset = async (hoursFromNow: number, label: string) => {
    const target = new Date(Date.now() + hoursFromNow * 3600 * 1000).toISOString();
    setBubbleOpen(false);
    await handlePatch({ bubble_up_at: target }, `Bubble Up: ${label}`);
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteInput.trim()) return;
    await api.addNote(thread.id, noteInput.trim());
    setNoteInput('');
    onToast(user.locale === 'de' ? 'Private Notiz gespeichert' : 'Private note saved');
    onRefresh();
  };

  const handleDeleteNote = async (id: string) => {
    await api.deleteNote(id);
    onRefresh();
  };

  const handleClipMessage = async (msgId: string, senderEmail: string, senderName: string, fallbackText: string) => {
    const selection = window.getSelection()?.toString().trim();
    const quoteText = selection && selection.length > 4 ? selection : fallbackText.slice(0, 280);
    await api.addClip({
      threadId: thread.id,
      messageId: msgId,
      senderEmail,
      senderName,
      threadSubject: thread.subject,
      quoteText,
    });
    onToast(
      selection
        ? 'Ausgewählte Textstelle in Clips gespeichert!'
        : 'Auszug in Clips gespeichert!'
    );
    onRefresh();
  };

  const handleSenderRouteChange = async (newStatus: SenderStatus) => {
    if (!thread.sender_id) return;
    await api.updateSender(thread.sender_id, { status: newStatus });
    onToast(`Absender umgeleitet → ${newStatus}`);
    onRefresh();
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyBody.trim()) return;
    setSending(true);
    try {
      const lastInbound =
        [...messages].reverse().find((m) => m.direction === 'inbound') || messages[messages.length - 1];
      const toAddress =
        lastInbound?.direction === 'inbound'
          ? lastInbound.from_email
          : thread.primary_sender_email;

      const res = await api.sendMessage({
        to: toAddress,
        subject: thread.subject.startsWith('Re:') ? thread.subject : `Re: ${thread.subject}`,
        body: replyBody,
        threadId: thread.id,
        inReplyTo: lastInbound?.rfc_message_id || undefined,
        clearReplyLater: true,
        files: replyFiles,
      });

      setReplyBody('');
      setReplyFiles([]);
      onToast(res.warning || (user.locale === 'de' ? 'Antwort gesendet!' : 'Reply sent!'));
      onRefresh();
    } finally {
      setSending(false);
    }
  };

  return (
    <div>
      {/* Top Action Toolbar */}
      <div className="thread-detail-toolbar">
        <button id="btn-back" type="button" className="btn btn-sm" onClick={onBack}>
          <ArrowLeft size={15} /> {t.back}
        </button>

        <div className="thread-detail-actions">
          <button
            id="btn-reply-later"
            type="button"
            className={`btn btn-sm ${thread.is_reply_later ? 'btn-coral' : ''}`}
            onClick={() =>
              handlePatch(
                { is_reply_later: !thread.is_reply_later },
                thread.is_reply_later ? 'Aus Später antworten entfernt' : t.replyLater
              )
            }
          >
            <Clock size={14} /> {t.replyLater}
          </button>

          <button
            id="btn-set-aside"
            type="button"
            className={`btn btn-sm ${thread.is_set_aside ? 'btn-sky' : ''}`}
            onClick={() =>
              handlePatch(
                { is_set_aside: !thread.is_set_aside },
                thread.is_set_aside ? 'Aus Zurückgestellt entfernt' : t.setAside
              )
            }
          >
            <Layers size={14} /> {t.setAside}
          </button>

          {/* Bubble Up Popover */}
          <div className="dropdown-wrap">
            <button
              id="btn-bubble-up"
              type="button"
              className={`btn btn-sm ${thread.bubble_up_at ? 'btn-amber' : ''}`}
              onClick={() => setBubbleOpen((o) => !o)}
            >
              <BellRing size={14} /> {t.bubbleUp}
            </button>
            {bubbleOpen && (
              <div className="dropdown-menu" style={{ minWidth: 240 }}>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => handleBubblePreset(4, 'In 4 Stunden')}
                >
                  In 4 Stunden
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => handleBubblePreset(24, 'Morgen')}
                >
                  Morgen (24 Std.)
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => handleBubblePreset(72, 'In 3 Tagen')}
                >
                  In 3 Tagen
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => handleBubblePreset(168, 'Nächste Woche')}
                >
                  Nächste Woche
                </button>
                <div className="dropdown-sep" />
                <div style={{ padding: '6px 8px', display: 'flex', gap: 6 }}>
                  <input
                    type="datetime-local"
                    value={customBubbleDate}
                    onChange={(e) => setCustomBubbleDate(e.target.value)}
                    style={{
                      flex: 1,
                      fontSize: 12,
                      padding: '4px 6px',
                      border: '1px solid var(--border)',
                      borderRadius: 6,
                      background: 'var(--bg-sheet)',
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={!customBubbleDate}
                    onClick={() => {
                      setBubbleOpen(false);
                      void handlePatch(
                        { bubble_up_at: new Date(customBubbleDate).toISOString() },
                        'Bubble Up geplant'
                      );
                    }}
                  >
                    OK
                  </button>
                </div>
              </div>
            )}
          </div>

          <button id="btn-merge-thread" type="button" className="btn btn-sm" onClick={onOpenMerge}>
            <GitMerge size={14} /> {t.mergeThread}
          </button>

          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              handlePatch(
                { is_seen: !thread.is_seen },
                thread.is_seen ? t.markUnseen : t.markSeen
              )
            }
          >
            <Check size={14} /> {thread.is_seen ? t.markUnseen : t.markSeen}
          </button>

          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() =>
              handlePatch(
                { is_ignored: !thread.is_ignored },
                thread.is_ignored ? t.unignoreThread : t.ignoreThread
              )
            }
          >
            <VolumeX size={14} /> {thread.is_ignored ? t.unignoreThread : t.ignoreThread}
          </button>
        </div>
      </div>

      {/* Subject Header with Inline Rename */}
      <div className="thread-subject-header">
        {renaming ? (
          <form className="subject-rename-form" onSubmit={handleRenameSubmit}>
            <input
              id="input-rename-subject"
              value={subjectDraft}
              onChange={(e) => setSubjectDraft(e.target.value)}
              autoFocus
            />
            <button type="submit" className="btn btn-primary btn-sm">
              {t.save}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setRenaming(false);
                setSubjectDraft(thread.subject);
              }}
            >
              {t.cancel}
            </button>
          </form>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h1 className="thread-subject-title">{thread.subject}</h1>
            <button
              id="btn-rename-subject"
              type="button"
              className="btn btn-icon btn-ghost"
              title={t.renameSubject}
              onClick={() => {
                setSubjectDraft(thread.subject);
                setRenaming(true);
              }}
            >
              <Edit3 size={15} />
            </button>
            {thread.bubble_up_at && (
              <span className="badge badge-amber">
                <BellRing size={12} /> Bubble Up:{' '}
                {new Date(thread.bubble_up_at).toLocaleString(user.locale === 'de' ? 'de-DE' : 'en-US')}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Main Content + Right Side Column (Private Notes & Sender Controls) */}
      <div className="thread-detail-layout">
        <div>
          {messages.map((msg) => {
            const msgAtts = attachments.filter((a) => a.message_id === msg.id);
            const blocked = msg.spy_pixels_blocked || [];
            const initials = (msg.from_name || msg.from_email).slice(0, 2).toUpperCase();

            return (
              <article
                key={msg.id}
                className={`message-card ${msg.direction === 'outbound' ? 'outbound' : ''}`}
              >
                <div className="message-card-head">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                    <div
                      className="avatar avatar-sm"
                      style={{
                        backgroundColor:
                          msg.direction === 'outbound'
                            ? 'var(--brand)'
                            : thread.avatar_color || '#0F766E',
                      }}
                    >
                      {initials}
                    </div>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 14.5 }}>
                        {msg.from_name || msg.from_email}
                        {msg.direction === 'outbound' && (
                          <span className="badge badge-brand" style={{ marginLeft: 8 }}>
                            Du
                          </span>
                        )}
                      </div>
                      <div
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: 12,
                          color: 'var(--ink-muted)',
                        }}
                      >
                        {msg.from_email} → {msg.to_addresses.map((a) => a.address).join(', ')}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {blocked.length > 0 && (
                      <button
                        type="button"
                        className="badge badge-emerald"
                        style={{ cursor: 'pointer' }}
                        onClick={() =>
                          setExpandedSpyMsgId(expandedSpyMsgId === msg.id ? null : msg.id)
                        }
                      >
                        <ShieldCheck size={12} /> {t.spyPixelsBlocked(blocked.length)}
                      </button>
                    )}
                    <span className="thread-time">
                      {formatRelativeTime(msg.received_at, user.locale)}
                    </span>
                  </div>
                </div>

                {expandedSpyMsgId === msg.id && blocked.length > 0 && (
                  <div className="spy-inspector">
                    <strong>HOI Spy-Pixel-Blocker aktiv:</strong> Diese unsichtbaren Tracker wurden beim Import entfernt:
                    <ul>
                      {blocked.map((p, i) => (
                        <li key={i}>
                          {p.domain} — {p.reason}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div
                  className="message-body"
                  dangerouslySetInnerHTML={{ __html: msg.html_sanitized }}
                />

                {msgAtts.length > 0 && (
                  <div style={{ padding: '0 22px 16px' }}>
                    <div className="paper-chips">
                      {msgAtts.map((att) => (
                        <a
                          key={att.id}
                          href={`/api/files/${att.id}/download`}
                          className="att-chip"
                        >
                          <Download size={13} />
                          <span>{att.filename}</span>
                          <span style={{ color: 'var(--ink-muted)', fontWeight: 400 }}>
                            ({formatBytes(att.size_bytes)})
                          </span>
                        </a>
                      ))}
                    </div>
                  </div>
                )}

                <div className="message-footer">
                  <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                    {user.locale === 'de'
                      ? 'Tipp: Text markieren und „Clip It“ klicken'
                      : 'Tip: Highlight text and click Clip It'}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() =>
                      handleClipMessage(msg.id, msg.from_email, msg.from_name, msg.text_body)
                    }
                  >
                    <Scissors size={13} /> {t.clipIt}
                  </button>
                </div>
              </article>
            );
          })}

          {/* Inline Reply Composer */}
          <form className="reply-box" onSubmit={handleSendReply}>
            <textarea
              id="reply-textarea"
              placeholder={t.replyPlaceholder}
              value={replyBody}
              onChange={(e) => setReplyBody(e.target.value)}
            />
            {replyFiles.length > 0 && (
              <div className="paper-chips" style={{ marginTop: 8 }}>
                {replyFiles.map((f, idx) => (
                  <span key={idx} className="att-chip">
                    <Paperclip size={12} /> {f.name}
                  </span>
                ))}
              </div>
            )}
            <div className="reply-box-footer">
              <label className="btn btn-sm btn-ghost" style={{ cursor: 'pointer' }}>
                <Paperclip size={14} />
                <span>Anhang</span>
                <input
                  type="file"
                  multiple
                  hidden
                  onChange={(e) => setReplyFiles(Array.from(e.target.files || []))}
                />
              </label>

              <button
                id="btn-send-reply"
                type="submit"
                className="btn btn-primary"
                disabled={sending || !replyBody.trim()}
              >
                <Send size={14} /> {t.send}
              </button>
            </div>
          </form>
        </div>

        {/* Right Sticky Column: Private Notes & Sender Routing */}
        <aside>
          <div className="notes-panel">
            <h3>
              <StickyNote size={15} /> {t.privateNotes}
            </h3>
            {notes.map((n) => (
              <div key={n.id} className="note-item">
                <div style={{ whiteSpace: 'pre-wrap', paddingRight: 22 }}>{n.content}</div>
                <button
                  type="button"
                  className="btn btn-icon btn-ghost"
                  style={{ position: 'absolute', top: 4, right: 4, width: 24, height: 24 }}
                  onClick={() => handleDeleteNote(n.id)}
                  title={t.delete}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
            <form onSubmit={handleAddNote}>
              <textarea
                id="input-private-note"
                placeholder={t.addNotePlaceholder}
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
              />
              <button
                id="btn-save-note"
                type="submit"
                className="btn btn-sm btn-amber"
                style={{ marginTop: 8, width: '100%' }}
                disabled={!noteInput.trim()}
              >
                + {t.save}
              </button>
            </form>
          </div>

          {thread.sender_id && (
            <div className="side-card">
              <h3>Absender-Regel</h3>
              <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 2 }}>
                {thread.primary_sender_name}
              </div>
              <div
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 12,
                  color: 'var(--ink-muted)',
                  marginBottom: 10,
                }}
              >
                {thread.primary_sender_email}
              </div>
              <div className="field">
                <select
                  value={thread.sender_status || thread.box}
                  onChange={(e) => handleSenderRouteChange(e.target.value as SenderStatus)}
                >
                  <option value="imbox">Imbox</option>
                  <option value="feed">The Feed</option>
                  <option value="paper_trail">Paper Trail</option>
                  <option value="blocked">Blockiert</option>
                  <option value="pending">Zurück in Screener</option>
                </select>
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
