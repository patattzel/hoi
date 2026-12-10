import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BellRing,
  Check,
  ChevronDown,
  Clock,
  Download,
  Edit3,
  FileText,
  GitMerge,
  Layers,
  MoreHorizontal,
  Paperclip,
  Scissors,
  Send,
  ShieldCheck,
  StickyNote,
  Trash2,
  VolumeX,
} from 'lucide-react';
import type { AttachmentItem, SenderStatus, ThreadDetailResponse, User } from '../types';
import { formatBytes, formatRelativeTime, getMonogramPalette, strings } from '../i18n';
import { api } from '../api';

interface ThreadDetailViewProps {
  detail: ThreadDetailResponse;
  user: User;
  isDark: boolean;
  onBack: () => void;
  onRefresh: () => void;
  onToast: (msg: string) => void;
  onQueueSend: (
    payload: {
      to: string;
      subject: string;
      body: string;
      threadId: string;
      inReplyTo?: string;
      clearReplyLater?: boolean;
      files?: File[];
    },
    successMsg: string
  ) => void;
  onOpenMerge: () => void;
  onPreviewFile: (file: AttachmentItem) => void;
}

export const ThreadDetailView: React.FC<ThreadDetailViewProps> = ({
  detail,
  user,
  isDark,
  onBack,
  onRefresh,
  onToast,
  onQueueSend,
  onOpenMerge,
  onPreviewFile,
}) => {
  const t = strings[user.locale];
  const { thread, messages, attachments, notes } = detail;

  const [renaming, setRenaming] = useState(false);
  const [subjectDraft, setSubjectDraft] = useState(thread.subject);
  const [bubbleOpen, setBubbleOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [customBubbleDate, setCustomBubbleDate] = useState('');
  const [expandedSpyMsgId, setExpandedSpyMsgId] = useState<string | null>(null);
  const [showAllMessages, setShowAllMessages] = useState(false);

  const [noteOpen, setNoteOpen] = useState(notes.length > 0);
  const [noteInput, setNoteInput] = useState('');

  const draftKey = `hoi_reply_draft_${thread.id}`;
  const [replyBody, setReplyBody] = useState(() => localStorage.getItem(draftKey) || '');
  const [replyFiles, setReplyFiles] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);

  const replyTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const noteTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSubjectDraft(thread.subject);
    setNoteOpen(notes.length > 0);
    setReplyBody(localStorage.getItem(`hoi_reply_draft_${thread.id}`) || '');
  }, [thread.id, thread.subject, notes.length]);

  useEffect(() => {
    if (replyBody) localStorage.setItem(draftKey, replyBody);
    else localStorage.removeItem(draftKey);
  }, [replyBody, draftKey]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (bubbleRef.current && !bubbleRef.current.contains(e.target as Node)) setBubbleOpen(false);
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  // Thread shortcuts: r = reply, n = pin note, m = merge
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.metaKey || e.ctrlKey) {
        return;
      }
      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        replyTextareaRef.current?.focus();
      } else if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        setNoteOpen(true);
        window.setTimeout(() => noteTextareaRef.current?.focus(), 20);
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        onOpenMerge();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onOpenMerge]);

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
    await handlePatch({ bubble_up_at: target }, `Bubble Up: ${label} (aus Imbox ausgeblendet)`);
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

  const handleClipMessage = async (
    msgId: string,
    senderEmail: string,
    senderName: string,
    fallbackText: string
  ) => {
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
    onToast(selection ? 'Textstelle in Clips gespeichert' : 'Auszug in Clips gespeichert');
    onRefresh();
  };

  const handleSenderRouteChange = async (newStatus: SenderStatus) => {
    if (!thread.sender_id) return;
    await api.updateSender(thread.sender_id, { status: newStatus });
    onToast(`Absender-Regel aktualisiert → ${newStatus}`);
    onRefresh();
  };

  const wrapSelection = (before: string, after = '', placeholder = 'Text') => {
    const ta = replyTextareaRef.current;
    if (!ta) return;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const selected = replyBody.slice(start, end) || placeholder;
    const next = replyBody.slice(0, start) + before + selected + after + replyBody.slice(end);
    setReplyBody(next);
    window.setTimeout(() => {
      ta.focus();
      ta.setSelectionRange(start + before.length, start + before.length + selected.length);
    }, 0);
  };

  const triggerSendReply = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!replyBody.trim()) return;
    const lastInbound =
      [...messages].reverse().find((m) => m.direction === 'inbound') ||
      messages[messages.length - 1];
    const toAddress =
      lastInbound?.direction === 'inbound'
        ? lastInbound.from_email
        : thread.primary_sender_email;

    const payload = {
      to: toAddress,
      subject: thread.subject.startsWith('Re:') ? thread.subject : `Re: ${thread.subject}`,
      body: replyBody,
      threadId: thread.id,
      inReplyTo: lastInbound?.rfc_message_id || undefined,
      clearReplyLater: true,
      files: replyFiles,
    };

    localStorage.removeItem(draftKey);
    setReplyBody('');
    setReplyFiles([]);
    onQueueSend(payload, user.locale === 'de' ? 'Antwort gesendet' : 'Reply sent');
  };

  const visibleMessages =
    showAllMessages || messages.length <= 2 ? messages : messages.slice(messages.length - 2);
  const collapsedMessages =
    showAllMessages || messages.length <= 2 ? [] : messages.slice(0, messages.length - 2);

  return (
    <div className="thread-detail-wrap">
      {/* Calm Toolbar */}
      <div className="thread-detail-toolbar">
        <button id="btn-back" type="button" className="btn btn-sm" onClick={onBack}>
          <ArrowLeft size={14} /> {t.back}
        </button>

        <div className="thread-detail-actions">
          <button
            id="btn-reply-later"
            type="button"
            className={`btn btn-sm ${thread.is_reply_later ? 'btn-clay' : ''}`}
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
            className={`btn btn-sm ${thread.is_set_aside ? 'btn-slate' : ''}`}
            onClick={() =>
              handlePatch(
                { is_set_aside: !thread.is_set_aside },
                thread.is_set_aside ? 'Aus Zurückgestellt entfernt' : t.setAside
              )
            }
          >
            <Layers size={14} /> {t.setAside}
          </button>

          <div className="dropdown-wrap" ref={bubbleRef}>
            <button
              id="btn-bubble-up"
              type="button"
              className={`btn btn-sm ${thread.bubble_up_at ? 'btn-stamp' : ''}`}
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
                      border: '1px solid var(--hairline-strong)',
                      borderRadius: 6,
                      background: 'var(--bg-paper)',
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-xs btn-primary"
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

          <div className="dropdown-wrap" ref={moreRef}>
            <button
              id="btn-thread-more"
              type="button"
              className="btn btn-icon"
              aria-label="Weitere Aktionen"
              onClick={() => setMoreOpen((o) => !o)}
            >
              <MoreHorizontal size={16} />
            </button>

            {moreOpen && (
              <div className="dropdown-menu">
                <button
                  id="btn-merge-thread"
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenMerge();
                  }}
                >
                  <span className="dropdown-item-left">
                    <GitMerge size={14} /> {t.mergeThread}
                  </span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMoreOpen(false);
                    setNoteOpen(true);
                    window.setTimeout(() => noteTextareaRef.current?.focus(), 20);
                  }}
                >
                  <span className="dropdown-item-left">
                    <StickyNote size={14} /> {t.addNote}
                  </span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMoreOpen(false);
                    void handlePatch(
                      { is_seen: !thread.is_seen },
                      thread.is_seen ? t.markUnseen : t.markSeen
                    );
                  }}
                >
                  <span className="dropdown-item-left">
                    <Check size={14} /> {thread.is_seen ? t.markUnseen : t.markSeen}
                  </span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMoreOpen(false);
                    void handlePatch(
                      { is_ignored: !thread.is_ignored },
                      thread.is_ignored ? t.unignoreThread : t.ignoreThread
                    );
                  }}
                >
                  <span className="dropdown-item-left">
                    <VolumeX size={14} /> {thread.is_ignored ? t.unignoreThread : t.ignoreThread}
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Subject Title & Inline Sender Rule */}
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
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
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
                <Edit3 size={14} />
              </button>
            </div>

            <div className="thread-sub-meta">
              {thread.sender_id && (
                <span>
                  {thread.primary_sender_name} ·{' '}
                  <select
                    aria-label="Absender-Regel"
                    className="sender-route-select"
                    value={thread.sender_status || thread.box}
                    onChange={(e) => handleSenderRouteChange(e.target.value as SenderStatus)}
                  >
                    <option value="imbox">Immer in Imbox</option>
                    <option value="feed">Immer in The Feed</option>
                    <option value="paper_trail">Immer in Paper Trail</option>
                    <option value="blocked">Blockiert</option>
                    <option value="pending">Zurück in Screener</option>
                  </select>
                </span>
              )}

              {thread.bubble_up_at && (
                <span className="badge badge-stamp">
                  <BellRing size={12} /> Wiedervorlage:{' '}
                  {new Date(thread.bubble_up_at).toLocaleString(
                    user.locale === 'de' ? 'de-DE' : 'en-US'
                  )}
                </span>
              )}

              {!noteOpen && (
                <button
                  id="btn-pin-note-toggle"
                  type="button"
                  className="btn btn-xs btn-ghost"
                  onClick={() => {
                    setNoteOpen(true);
                    window.setTimeout(() => noteTextareaRef.current?.focus(), 20);
                  }}
                >
                  <StickyNote size={13} /> + {t.addNote}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Pinned Cream Sticky Note Slip directly below Subject (HEY signature) */}
      {noteOpen && (
        <div className="pinned-notes-slip">
          <div className="pinned-notes-header">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <StickyNote size={14} /> {t.privateNotes}
            </span>
            {notes.length === 0 && (
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                onClick={() => setNoteOpen(false)}
              >
                Schließen
              </button>
            )}
          </div>

          {notes.map((n) => (
            <div key={n.id} className="note-item">
              <div style={{ whiteSpace: 'pre-wrap' }}>{n.content}</div>
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                onClick={() => handleDeleteNote(n.id)}
                title={t.delete}
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}

          <form onSubmit={handleAddNote} style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
            <textarea
              ref={noteTextareaRef}
              id="input-private-note"
              placeholder={t.addNotePlaceholder}
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
            />
            <button
              id="btn-save-note"
              type="submit"
              className="btn btn-sm btn-stamp"
              disabled={!noteInput.trim()}
            >
              {t.save}
            </button>
          </form>
        </div>
      )}

      {/* Collapsed Earlier Messages */}
      {collapsedMessages.length > 0 && (
        <div
          className="collapsed-msg-bar"
          onClick={() => setShowAllMessages(true)}
        >
          <span>
            <strong>{collapsedMessages.length}</strong> ältere{' '}
            {collapsedMessages.length === 1 ? 'Nachricht' : 'Nachrichten'} ({collapsedMessages[0].from_name})
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--accent)' }}>
            Alle anzeigen <ChevronDown size={14} />
          </span>
        </div>
      )}

      {/* Message Cards */}
      {visibleMessages.map((msg) => {
        const msgAtts = attachments.filter((a) => a.message_id === msg.id);
        const blocked = msg.spy_pixels_blocked || [];
        const initials = (msg.from_name || msg.from_email).slice(0, 2).toUpperCase();
        const stamp = getMonogramPalette(msg.from_email, isDark);

        return (
          <article
            key={msg.id}
            className={`message-card ${msg.direction === 'outbound' ? 'outbound' : ''}`}
          >
            <div className="message-card-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                <div
                  className="avatar avatar-sm"
                  style={
                    msg.direction === 'outbound'
                      ? { backgroundColor: 'var(--accent)', color: '#fff', borderColor: 'var(--accent)' }
                      : { backgroundColor: stamp.bg, color: stamp.fg, borderColor: stamp.border }
                  }
                >
                  {initials}
                </div>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>
                    {msg.from_name || msg.from_email}
                  </div>
                  <div
                    style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: 12,
                      color: 'var(--ink-3)',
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
                    className="badge badge-sage"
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
                <strong>Spy-Pixel-Blocker aktiv:</strong> Diese Tracker wurden beim Import entfernt:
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
              data-clip-scope="1"
              data-thread-id={thread.id}
              data-message-id={msg.id}
              data-sender-name={msg.from_name}
              data-sender-email={msg.from_email}
              data-thread-subject={thread.subject}
              dangerouslySetInnerHTML={{ __html: msg.html_sanitized }}
            />

            {msgAtts.length > 0 && (
              <div style={{ padding: '0 22px 16px' }}>
                <div className="paper-chips">
                  {msgAtts.map((att) => (
                    <div key={att.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <button
                        type="button"
                        className="att-chip"
                        onClick={() => onPreviewFile(att)}
                      >
                        <FileText size={12} />
                        <span>{att.filename}</span>
                        <span style={{ color: 'var(--ink-3)', fontWeight: 400 }}>
                          ({formatBytes(att.size_bytes)})
                        </span>
                      </button>
                      <a
                        href={`/api/files/${att.id}/download`}
                        className="btn btn-icon btn-ghost"
                        title="Herunterladen"
                      >
                        <Download size={13} />
                      </a>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="message-footer">
              <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>
                {user.locale === 'de'
                  ? 'Textstelle markieren für Direkt-Clip'
                  : 'Highlight any text to clip it'}
              </span>
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                onClick={() =>
                  handleClipMessage(msg.id, msg.from_email, msg.from_name, msg.text_body)
                }
              >
                <Scissors size={12} /> {t.clipIt}
              </button>
            </div>
          </article>
        );
      })}

      {/* Rich Inline Reply Desk with Auto-Draft & Drag-Drop */}
      <form
        className={`reply-box ${dragOver ? 'drag-over' : ''}`}
        onSubmit={triggerSendReply}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const dropped = Array.from(e.dataTransfer.files || []);
          if (dropped.length) setReplyFiles((prev) => [...prev, ...dropped]);
        }}
      >
        <div className="format-bar">
          <button
            type="button"
            className="format-btn"
            onClick={() => wrapSelection('**', '**', 'fett')}
          >
            <strong>Fett</strong>
          </button>
          <button
            type="button"
            className="format-btn"
            onClick={() => wrapSelection('*', '*', 'kursiv')}
          >
            <em>Kursiv</em>
          </button>
          <button
            type="button"
            className="format-btn"
            onClick={() => wrapSelection('> ', '', 'Zitat')}
          >
            Zitat
          </button>
          <button
            type="button"
            className="format-btn"
            onClick={() => wrapSelection('`', '`', 'code')}
          >
            Code
          </button>
          <button
            type="button"
            className="format-btn"
            onClick={() => wrapSelection('- ', '', 'Listenpunkt')}
          >
            Liste
          </button>
        </div>

        <textarea
          ref={replyTextareaRef}
          id="reply-textarea"
          placeholder={t.replyPlaceholder}
          value={replyBody}
          onChange={(e) => setReplyBody(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              triggerSendReply();
            }
          }}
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
          <label className="btn btn-xs btn-ghost" style={{ cursor: 'pointer' }}>
            <Paperclip size={13} />
            <span>Anhang (oder Datei ablegen)</span>
            <input
              type="file"
              multiple
              hidden
              onChange={(e) =>
                setReplyFiles((prev) => [...prev, ...Array.from(e.target.files || [])])
              }
            />
          </label>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>
              <kbd>⌘</kbd>+<kbd>Enter</kbd>
            </span>
            <button
              id="btn-send-reply"
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={!replyBody.trim()}
            >
              <Send size={13} /> {t.send}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
