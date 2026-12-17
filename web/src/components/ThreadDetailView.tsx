import React, { useEffect, useRef, useState } from 'react';
import { SandboxedMailFrame } from './SandboxedMailFrame';
import {
  ArrowLeft,
  Award,
  BellRing,
  Calendar,
  Check,
  ChevronDown,
  Clock,
  Download,
  Edit3,
  FileText,
  Filter,
  GitMerge,
  Hourglass,
  Layers,
  ListChecks,
  MailMinus,
  MoreHorizontal,
  Paperclip,
  Plus,
  Scissors,
  Send,
  ShieldCheck,
  SmilePlus,
  StickyNote,
  Trash2, Undo2,
  UserRound,
  VolumeX,
  X,
} from 'lucide-react';
import type { AttachmentItem, MailAccount, SenderStatus, ThreadDetailResponse, User } from '../types';
import { formatBytes, formatRelativeTime, getMonogramPalette, strings } from '../i18n';
import { api } from '../api';
import { ComposerAssistBar } from './ComposerAssistBar';
import { collectSendableIdentities, resolveSmartReplyIdentityKey } from '../utils/identities';

const REACTION_CHOICES = ['👍', '❤️', '🔥', '✅', '👀', '🎉'] as const;

interface ThreadDetailViewProps {
  detail: ThreadDetailResponse;
  user: User;
  accounts?: MailAccount[];
  isDark: boolean;
  onTrash: (ids: string[], restore: boolean) => void;
  movingTrash: boolean;
  onBack: () => void;
  onHideSplitDetail?: () => void;
  onOpenSenderDossier?: (senderId: string) => void;
  onCreateSieveFilterFromSender?: (senderEmail: string, accountId?: string | null) => void;
  initialFocusReply?: boolean;
  onRefresh: () => void;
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
      files?: File[];
    },
    successMsg: string
  ) => void;
  onOpenMerge: () => void;
  onPreviewFile: (file: AttachmentItem) => void;
  onOpenCalendar?: () => void;
}

export const ThreadDetailView: React.FC<ThreadDetailViewProps> = ({
  detail,
  user,
  accounts = [],
  isDark,
  onTrash, movingTrash, onBack,
  onHideSplitDetail,
  onOpenSenderDossier,
  onCreateSieveFilterFromSender,
  initialFocusReply,
  onRefresh,
  onToast,
  onQueueSend,
  onOpenMerge,
  onPreviewFile,
  onOpenCalendar,
}) => {
  const t = strings[user.locale];
  const { thread, messages, attachments, notes, steps = [] } = detail;

  const [renaming, setRenaming] = useState(false);
  const [subjectDraft, setSubjectDraft] = useState(thread.subject);
  const [bubbleOpen, setBubbleOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [customBubbleDate, setCustomBubbleDate] = useState('');
  const [expandedSpyMsgId, setExpandedSpyMsgId] = useState<string | null>(null);
  const [showAllMessages, setShowAllMessages] = useState(false);

  const [noteOpen, setNoteOpen] = useState(notes.length > 0);
  const [noteInput, setNoteInput] = useState('');

  const [stepsOpen, setStepsOpen] = useState(steps.length > 0);
  const [stepInput, setStepInput] = useState('');
  const [reactionPickerMsgId, setReactionPickerMsgId] = useState<string | null>(null);

  const [calQuickOpen, setCalQuickOpen] = useState(false);
  const [calQuickInput, setCalQuickInput] = useState('');
  const [importedIcsIds, setImportedIcsIds] = useState<string[]>([]);

  const replyOptions = React.useMemo(() => collectSendableIdentities(accounts), [accounts]);
  const [replyIdentityKey, setReplyIdentityKey] = useState(() =>
    resolveSmartReplyIdentityKey(replyOptions, messages, thread)
  );

  const draftKey = `hoi_reply_draft_${thread.id}`;
  const [replyBody, setReplyBody] = useState(() => localStorage.getItem(draftKey) || '');
  const [replyFiles, setReplyFiles] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [markWaitingOn, setMarkWaitingOn] = useState(false);
  const [followUpDays, setFollowUpDays] = useState(0);

  const replyTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const noteTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const stepInputRef = useRef<HTMLInputElement | null>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setReplyIdentityKey(resolveSmartReplyIdentityKey(replyOptions, messages, thread));
  }, [thread.id, replyOptions, messages]);

  useEffect(() => {
    setSubjectDraft(thread.subject);
    setNoteOpen(notes.length > 0);
    setStepsOpen(steps.length > 0);
    setReplyBody(localStorage.getItem(`hoi_reply_draft_${thread.id}`) || '');
    setMarkWaitingOn(false);
    setFollowUpDays(0);
    if (initialFocusReply) {
      window.setTimeout(() => {
        replyTextareaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        replyTextareaRef.current?.focus();
      }, 60);
    }
  }, [thread.id, thread.subject, notes.length, steps.length, initialFocusReply]);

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

  // Thread shortcuts: r = reply, n = pin note, m = merge, t = Golden Ticket, w = Waiting on reply, i = Sender dossier
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.metaKey || e.ctrlKey) {
        return;
      }
      if (document.querySelector('.modal-backdrop,dialog[open]') || (e.target as HTMLElement)?.isContentEditable) return;
      if (e.key === 'Delete' && !onHideSplitDetail && !thread.trashed_at && !e.altKey && !e.shiftKey && !e.repeat && !movingTrash) {
        e.preventDefault();
        onTrash([thread.id], false);
        return;
      }
      if (thread.trashed_at) return;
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
      } else if (e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        void api.patchThread(thread.id, { is_waiting_on: !thread.is_waiting_on }).then(() => {
          onToast(
            thread.is_waiting_on
              ? user.locale === 'de'
                ? 'Warten beendet'
                : 'Cleared waiting status'
              : t.waitingOn
          );
          onRefresh();
        });
      } else if ((e.key === 'i' || e.key === 'I') && thread.sender_id && onOpenSenderDossier) {
        e.preventDefault();
        onOpenSenderDossier(thread.sender_id);
      } else if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        void api.patchThread(thread.id, { is_golden: !thread.is_golden }).then(() => {
          onToast(thread.is_golden ? t.unpinned : t.pinned);
          onRefresh();
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    onTrash, movingTrash, onHideSplitDetail, thread.trashed_at,
    onOpenMerge,
    onOpenSenderDossier,
    thread.id,
    thread.is_golden,
    thread.is_waiting_on,
    thread.sender_id,
    onRefresh,
    onToast,
    t.goldenTicket,
    t.waitingOn,
    user.locale,
  ]);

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
    await handlePatch({ bubble_up_at: target }, `${t.bubbleUp} · ${label}`);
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

  const handleAddStep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stepInput.trim()) return;
    await api.addStep(thread.id, stepInput.trim());
    setStepInput('');
    onRefresh();
  };

  const handleToggleStep = async (stepId: string, completed: boolean) => {
    await api.updateStep(stepId, { completed: !completed });
    onRefresh();
  };

  const handleDeleteStep = async (stepId: string) => {
    await api.deleteStep(stepId);
    onRefresh();
  };

  const handleToggleReaction = async (messageId: string, emoji: string) => {
    await api.toggleReaction(messageId, emoji);
    setReactionPickerMsgId(null);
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
    const activeIdentity =
      replyOptions.find((o) => o.key === replyIdentityKey) || replyOptions[0];

    const payload = {
      to: toAddress,
      subject: thread.subject.startsWith('Re:') ? thread.subject : `Re: ${thread.subject}`,
      body: replyBody,
      fromAccountId: activeIdentity?.accountId || thread.account_id || undefined,
      fromAddress: activeIdentity?.email || undefined,
      fromName: activeIdentity?.displayName || undefined,
      threadId: thread.id,
      inReplyTo: lastInbound?.rfc_message_id || undefined,
      clearReplyLater: true,
      markWaitingOn,
      followUpDays: markWaitingOn && followUpDays > 0 ? followUpDays : undefined,
      files: replyFiles,
    };

    localStorage.removeItem(draftKey);
    setReplyBody('');
    setReplyFiles([]);
    setMarkWaitingOn(false);
    setFollowUpDays(0);
    onQueueSend(payload, user.locale === 'de' ? 'Antwort gesendet' : 'Reply sent');
  };

  const visibleMessages =
    showAllMessages || messages.length <= 2 ? messages : messages.slice(messages.length - 2);
  const collapsedMessages =
    showAllMessages || messages.length <= 2 ? [] : messages.slice(0, messages.length - 2);

  const unsubMessage = [...messages]
    .reverse()
    .find((m) => m.unsubscribe_url || m.unsubscribe_mailto);

  return (
    <div className="thread-detail-wrap">
      {/* Calm Toolbar */}
      <div className="thread-detail-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button id="btn-back" type="button" className="btn btn-sm" onClick={onBack}>
            <ArrowLeft size={14} /> {t.back}
          </button>
          <button type="button" id="detail-trash" className="btn btn-sm trash-action"
            disabled={movingTrash} title={thread.trashed_at ? t.restore : t.toTrash}
            onClick={() => onTrash([thread.id], Boolean(thread.trashed_at))}>
            {thread.trashed_at ? <><Undo2 size={15}/>{t.restore}</> : <><Trash2 size={15}/>{t.delete}</>}
          </button>
          {onHideSplitDetail && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={onHideSplitDetail}
              title={user.locale === 'de' ? 'Im Vollbild öffnen' : 'Open full reading desk'}
            >
              {user.locale === 'de' ? 'Vollbild' : 'Expand'}
            </button>
          )}
        </div>

        {!thread.trashed_at && <div className="thread-detail-actions">
          <button
            id="btn-waiting-on"
            type="button"
            className={`btn btn-sm ${thread.is_waiting_on ? 'btn-primary' : ''}`}
            title={`${t.waitingOn} (W)`}
            onClick={() =>
              handlePatch(
                { is_waiting_on: !thread.is_waiting_on },
                thread.is_waiting_on
                  ? user.locale === 'de'
                    ? 'Warten beendet'
                    : 'Cleared waiting status'
                  : t.waitingOn
              )
            }
          >
            <Hourglass size={14} /> {t.waitingOn}
          </button>

          <button
            id="btn-golden-ticket"
            type="button"
            className={`btn btn-sm ${thread.is_golden ? 'btn-gold' : ''}`}
            title={`${thread.is_golden ? t.unpin : t.goldenTicket} (T)`}
            onClick={() =>
              handlePatch(
                { is_golden: !thread.is_golden },
                thread.is_golden ? t.unpinned : t.pinned
              )
            }
          >
            <Award size={14} /> {thread.is_golden ? t.unpin : t.goldenTicket}
          </button>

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
                thread.is_set_aside ? 'Nicht mehr gemerkt' : t.setAside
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
                        'Wiedervorlage geplant'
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
                    setStepsOpen(true);
                    window.setTimeout(() => stepInputRef.current?.focus(), 20);
                  }}
                >
                  <span className="dropdown-item-left">
                    <ListChecks size={14} /> {t.stepsTitle}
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
                {onCreateSieveFilterFromSender && thread.primary_sender_email && (
                  <button
                    type="button"
                    className="dropdown-item"
                    onClick={() => {
                      setMoreOpen(false);
                      onCreateSieveFilterFromSender(thread.primary_sender_email, thread.account_id);
                    }}
                  >
                    <span className="dropdown-item-left">
                      <Filter size={14} />{' '}
                      {user.locale === 'de'
                        ? 'Server-Filter (Sieve) für Absender…'
                        : 'Create Sieve rule for sender…'}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>}
      </div>

      {/* Fizzy Golden Ticket Ribbon when elevated */}
      {thread.is_golden && (
        <div className="golden-detail-ribbon">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span className="hoi-stamp">
              <Award size={10} /> {t.goldenBadge}
            </span>
            <span>
              {user.locale === 'de'
                ? 'Oben im Posteingang angeheftet.'
                : 'Pinned to the top of your inbox.'}
            </span>
          </span>
          <button
            type="button"
            className="btn btn-xs btn-ghost"
            onClick={() => handlePatch({ is_golden: false }, t.unpinned)}
          >
            <X size={12} />
          </button>
        </div>
      )}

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
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span>{thread.primary_sender_name}</span>
                  {onOpenSenderDossier && (
                    <button
                      id="btn-open-dossier"
                      type="button"
                      className="btn btn-xs btn-ghost"
                      title={`${t.senderDossier} (I)`}
                      onClick={() => onOpenSenderDossier(thread.sender_id!)}
                    >
                      <UserRound size={12} /> {t.senderDossier}
                    </button>
                  )}
                  <span>·</span>
                  <select
                    aria-label="Absender-Regel"
                    className="sender-route-select"
                    value={thread.sender_status || thread.box}
                    onChange={(e) => handleSenderRouteChange(e.target.value as SenderStatus)}
                  >
                    <option value="imbox">{t.imbox}</option>
                    <option value="feed">{t.feed}</option>
                    <option value="paper_trail">{t.paperTrail}</option>
                    <option value="blocked">Blockiert</option>
                    <option value="pending">{t.screener}</option>
                  </select>
                </span>
              )}

              {unsubMessage && (
                <a
                  href={unsubMessage.unsubscribe_url || unsubMessage.unsubscribe_mailto || '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="unsub-pill"
                >
                  <MailMinus size={12} /> {t.unsubscribe}
                </a>
              )}

              {thread.bubble_up_at && (
                <span className="hoi-stamp stamp-ochre">
                  <BellRing size={11} /> Wiedervorlage:{' '}
                  {new Date(thread.bubble_up_at).toLocaleString(
                    user.locale === 'de' ? 'de-DE' : 'en-US'
                  )}
                </span>
              )}

              {!stepsOpen && (
                <button
                  id="btn-open-steps"
                  type="button"
                  className="btn btn-xs btn-ghost"
                  onClick={() => {
                    setStepsOpen(true);
                    window.setTimeout(() => stepInputRef.current?.focus(), 20);
                  }}
                >
                  <ListChecks size={13} /> + {t.stepsTitle}
                </button>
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

              <button
                id="btn-thread-to-calendar"
                type="button"
                className="btn btn-xs btn-ghost"
                onClick={() => {
                  setCalQuickOpen((o) => !o);
                  setCalQuickInput(`${thread.subject} morgen 10:00`);
                }}
              >
                <Calendar size={13} /> + {t.calAddToCalendar}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Inline Quick-Schedule from Email into HOI Calendar */}
      {calQuickOpen && (
        <form
          className="cal-thread-quick-slip"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!calQuickInput.trim()) return;
            await api.createCalendarEvent({
              quickText: calQuickInput.trim(),
              thread_id: thread.id,
            });
            setCalQuickOpen(false);
            onToast(
              user.locale === 'de'
                ? 'Termin in HOI Kalender eingetragen & verknüpft'
                : 'Added & linked to HOI Calendar'
            );
          }}
        >
          <Calendar size={14} color="var(--accent)" />
          <input
            autoFocus
            value={calQuickInput}
            onChange={(e) => setCalQuickInput(e.target.value)}
            placeholder="z. B. Review mit Jonas morgen 14:00-15:00"
          />
          <button type="submit" className="btn btn-xs btn-primary">
            {t.save}
          </button>
          {onOpenCalendar && (
            <button type="button" className="btn btn-xs" onClick={onOpenCalendar}>
              {t.calendar}
            </button>
          )}
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={() => setCalQuickOpen(false)}
          >
            <X size={13} />
          </button>
        </form>
      )}

      {/* Fizzy Steps Checklist Card */}
      {stepsOpen && (
        <section id="thread-steps-card" className="steps-card">
          <div className="steps-card-head">
            <span className="steps-card-title">
              <ListChecks size={14} color="var(--sage)" />
              <span>{t.stepsTitle}</span>
              {steps.length > 0 && (
                <span
                  className={`steps-pill ${
                    steps.filter((s) => s.completed).length === steps.length ? 'all-done' : ''
                  }`}
                >
                  {steps.filter((s) => s.completed).length}/{steps.length}
                </span>
              )}
            </span>
            {steps.length === 0 && (
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                onClick={() => setStepsOpen(false)}
              >
                Schließen
              </button>
            )}
          </div>

          {steps.length > 0 && (
            <>
              <div className="steps-progress-track">
                <div
                  className="steps-progress-fill"
                  style={{
                    width: `${Math.round(
                      (steps.filter((s) => s.completed).length / steps.length) * 100
                    )}%`,
                  }}
                />
              </div>
              <div className="steps-list">
                {steps.map((step) => (
                  <div key={step.id} className={`step-row ${step.completed ? 'done' : ''}`}>
                    <button
                      type="button"
                      className={`step-check-btn ${step.completed ? 'done' : ''}`}
                      aria-label={step.title}
                      onClick={() => handleToggleStep(step.id, step.completed)}
                    >
                      <Check size={11} strokeWidth={3} />
                    </button>
                    <span className="step-title">{step.title}</span>
                    <button
                      type="button"
                      className="btn btn-icon btn-ghost step-delete-btn"
                      title={t.delete}
                      onClick={() => handleDeleteStep(step.id)}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}

          <form className="step-add-form" onSubmit={handleAddStep}>
            <Plus size={14} color="var(--ink-3)" />
            <input
              ref={stepInputRef}
              id="input-add-step"
              type="text"
              placeholder={t.addStepPlaceholder}
              value={stepInput}
              onChange={(e) => setStepInput(e.target.value)}
            />
            {stepInput.trim() && (
              <button id="btn-add-step" type="submit" className="btn btn-xs btn-primary">
                {t.save}
              </button>
            )}
          </form>
        </section>
      )}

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
        const reactions = Array.isArray(msg.reactions) ? msg.reactions : [];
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
            >
              <SandboxedMailFrame
                html={msg.html_sanitized}
                title={thread.subject}
              />
            </div>

            {msgAtts.length > 0 && (
              <div style={{ padding: '0 22px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                {msgAtts
                  .filter(
                    (att) =>
                      att.filename.toLowerCase().endsWith('.ics') ||
                      att.content_type.toLowerCase().includes('calendar')
                  )
                  .map((icsAtt) => {
                    const alreadyImported = importedIcsIds.includes(icsAtt.id);
                    return (
                      <div key={`ics-${icsAtt.id}`} className="cal-ics-invite-card">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <Calendar size={16} color="var(--accent)" />
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                              {user.locale === 'de' ? 'Kalendereinladung (.ics)' : 'Calendar invite (.ics)'}
                            </div>
                            <div style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>
                              {icsAtt.filename}
                            </div>
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          {(['ACCEPTED', 'TENTATIVE', 'DECLINED'] as const).map((status) => (
                            <button
                              key={status}
                              type="button"
                              className={`btn btn-xs ${status === 'ACCEPTED' ? 'btn-primary' : 'btn-ghost'}`}
                              onClick={async () => {
                                try {
                                  const res = await api.calendarRsvp({
                                    partstat: status,
                                    attachmentId: icsAtt.id,
                                    messageId: msg.id,
                                    threadId: thread.id,
                                  });
                                  setImportedIcsIds((prev) =>
                                    prev.includes(icsAtt.id) ? prev : [...prev, icsAtt.id]
                                  );
                                  const labelDe =
                                    status === 'ACCEPTED'
                                      ? 'Zugesagt'
                                      : status === 'TENTATIVE'
                                      ? 'Mit Vorbehalt'
                                      : 'Abgesagt';
                                  onToast(
                                    user.locale === 'de'
                                      ? `Einladung: ${labelDe} (${res.replyIdentity})`
                                      : `RSVP: ${status} (${res.replyIdentity})`
                                  );
                                } catch (err) {
                                  onToast(
                                    err instanceof Error
                                      ? err.message
                                      : 'RSVP konnte nicht gesendet werden'
                                  );
                                }
                              }}
                            >
                              {status === 'ACCEPTED'
                                ? user.locale === 'de'
                                  ? 'Zusagen'
                                  : 'Accept'
                                : status === 'TENTATIVE'
                                ? user.locale === 'de'
                                  ? 'Vielleicht'
                                  : 'Maybe'
                                : user.locale === 'de'
                                ? 'Absagen'
                                : 'Decline'}
                            </button>
                          ))}
                          {alreadyImported ? (
                            <button
                              type="button"
                              className="btn btn-xs btn-sage"
                              onClick={onOpenCalendar}
                            >
                              <Check size={12} />{' '}
                              {user.locale === 'de' ? 'Im Kalender ansehen' : 'View in calendar'}
                            </button>
                          ) : (
                            <button
                              id="btn-import-ics-invite"
                              type="button"
                              className="btn btn-xs btn-ghost"
                              onClick={async () => {
                                try {
                                  const res = await api.importIcs({
                                    attachmentId: icsAtt.id,
                                    threadId: thread.id,
                                  });
                                  setImportedIcsIds((prev) => [...prev, icsAtt.id]);
                                  onToast(
                                    user.locale === 'de'
                                      ? `${res.count} Termin(e) in HOI Kalender übernommen`
                                      : `Added ${res.count} event(s) to HOI Calendar`
                                  );
                                } catch (err) {
                                  onToast(
                                    err instanceof Error
                                      ? err.message
                                      : 'Kalendereinladung konnte nicht importiert werden'
                                  );
                                }
                              }}
                            >
                              <Plus size={12} />{' '}
                              {user.locale === 'de'
                                ? 'In HOI Kalender übernehmen'
                                : 'Add to HOI Calendar'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}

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
              <div className="reaction-strip">
                {reactions.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className="reaction-pill active"
                    title="Reaktion entfernen"
                    onClick={() => handleToggleReaction(msg.id, emoji)}
                  >
                    <span>{emoji}</span>
                  </button>
                ))}
                {reactionPickerMsgId === msg.id ? (
                  <div className="reaction-picker">
                    {REACTION_CHOICES.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        className="reaction-emoji-btn"
                        onClick={() => handleToggleReaction(msg.id, emoji)}
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn btn-xs btn-ghost"
                    title={t.addReaction}
                    onClick={() => setReactionPickerMsgId(msg.id)}
                  >
                    <SmilePlus size={13} /> {reactions.length === 0 ? t.addReaction : ''}
                  </button>
                )}
              </div>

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
      {!thread.trashed_at && <form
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
          {replyOptions.length > 1 && (
            <div
              style={{
                marginLeft: 'auto',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 12,
                color: 'var(--ink-3)',
              }}
            >
              <span>{user.locale === 'de' ? 'Von:' : 'From:'}</span>
              <select
                className="input"
                aria-label={user.locale === 'de' ? 'Antwort-Absender' : 'Reply sender identity'}
                value={replyIdentityKey}
                onChange={(e) => setReplyIdentityKey(e.target.value)}
                style={{
                  height: 26,
                  padding: '2px 8px',
                  fontSize: 12,
                  maxWidth: 250,
                }}
              >
                {replyOptions.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.email}
                    {opt.sourceLabel ? ` (${opt.sourceLabel})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}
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

        <ComposerAssistBar
          locale={user.locale}
          currentText={replyBody}
          onInsertText={(txt) => {
            const ta = replyTextareaRef.current;
            if (ta && document.activeElement === ta) {
              const start = ta.selectionStart ?? replyBody.length;
              const end = ta.selectionEnd ?? replyBody.length;
              const next = replyBody.slice(0, start) + txt + replyBody.slice(end);
              setReplyBody(next);
            } else {
              setReplyBody((prev) => (prev ? `${prev.replace(/\s*$/, '')}\n\n${txt}` : txt));
            }
          }}
          showWaitingOption
          markWaitingOn={markWaitingOn}
          onToggleWaitingOn={setMarkWaitingOn}
          followUpDays={followUpDays}
          onChangeFollowUpDays={setFollowUpDays}
          onToast={onToast}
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
      </form>}
    </div>
  );
};
