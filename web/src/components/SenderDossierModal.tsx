import { strings } from '../i18n';
import React, { useEffect, useState } from 'react';
import {
  FileText,
  Layers,
  Mail,
  Paperclip,
  Save,
  ShieldCheck,
  StickyNote,
  X,
} from 'lucide-react';
import type { AttachmentItem, SenderDossierResponse, SenderStatus } from '../types';
import { api } from '../api';
import { formatBytes, formatRelativeTime, getMonogramPalette, Locale } from '../i18n';

interface SenderDossierModalProps {
  senderId: string;
  locale: Locale;
  isDark: boolean;
  onClose: () => void;
  onOpenThread: (threadId: string) => void;
  onPreviewFile: (file: AttachmentItem) => void;
  onUpdated: () => void;
  onToast: (msg: string) => void;
}

export const SenderDossierModal: React.FC<SenderDossierModalProps> = ({
  senderId,
  locale,
  isDark,
  onClose,
  onOpenThread,
  onPreviewFile,
  onUpdated,
  onToast,
}) => {
  const de = locale === 'de';
  const t = strings[locale];
  const [dossier, setDossier] = useState<SenderDossierResponse | null>(null);
  const [notesDraft, setNotesDraft] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);

  useEffect(() => {
    void api.senderDossier(senderId).then((res) => {
      setDossier(res);
      setNotesDraft(res.sender.notes || '');
    });
  }, [senderId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleSaveNotes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dossier) return;
    setSavingNotes(true);
    try {
      await api.updateSender(dossier.sender.id, { notes: notesDraft });
      onToast(de ? 'Absender-Notiz gespeichert' : 'Sender note saved');
      onUpdated();
    } finally {
      setSavingNotes(false);
    }
  };

  const handleRouteChange = async (status: SenderStatus) => {
    if (!dossier) return;
    await api.updateSender(dossier.sender.id, { status });
    setDossier((prev) => (prev ? { ...prev, sender: { ...prev.sender, status } } : prev));
    onToast(de ? `Regel geändert → ${status}` : `Routing updated → ${status}`);
    onUpdated();
  };

  const handleToggleBundle = async () => {
    if (!dossier) return;
    const next = !dossier.sender.is_bundled;
    await api.updateSender(dossier.sender.id, { is_bundled: next });
    setDossier((prev) =>
      prev ? { ...prev, sender: { ...prev.sender, is_bundled: next } } : prev
    );
    onToast(
      next
        ? de
          ? 'Mails dieses Absenders werden gebündelt'
          : 'Sender emails bundled'
        : de
        ? 'Bündelung aufgehoben'
        : 'Sender unbundled'
    );
    onUpdated();
  };

  const stamp = getMonogramPalette(dossier?.sender.email || 'hoi', isDark);
  const initials = (dossier?.sender.name || dossier?.sender.email || '?')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="dossier-backdrop" onClick={onClose}>
      <aside
        id="sender-dossier-drawer"
        className="dossier-drawer"
        onClick={(e) => e.stopPropagation()}
        aria-label={de ? 'Absender-Dossier' : 'Sender Dossier'}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 11, minWidth: 0 }}>
            <div
              className="avatar"
              style={{
                backgroundColor: stamp.bg,
                color: stamp.fg,
                borderColor: stamp.border,
              }}
            >
              {initials}
            </div>
            <div style={{ minWidth: 0 }}>
              <h2
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {dossier ? dossier.sender.name || dossier.sender.email : 'Lade Dossier…'}
              </h2>
              {dossier && (
                <div
                  style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: 12,
                    color: 'var(--ink-3)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {dossier.sender.email}
                </div>
              )}
            </div>
          </div>
          <button type="button" className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {!dossier ? (
          <div style={{ padding: 24, color: 'var(--ink-3)', fontSize: 13.5 }}>
            {de ? 'Lade Verlauf…' : 'Loading dossier…'}
          </div>
        ) : (
          <div className="dossier-body">
            {/* Stats Strip */}
            <div className="dossier-stats-grid">
              <div className="dossier-stat-box">
                <div className="dossier-stat-val">{dossier.stats.message_count}</div>
                <div className="dossier-stat-lbl">{de ? 'Nachrichten' : 'Messages'}</div>
              </div>
              <div className="dossier-stat-box">
                <div className="dossier-stat-val">{dossier.stats.thread_count}</div>
                <div className="dossier-stat-lbl">Threads</div>
              </div>
              <div className="dossier-stat-box">
                <div className="dossier-stat-val" style={{ color: 'var(--sage)' }}>
                  {dossier.stats.spy_pixels_blocked_total}
                </div>
                <div className="dossier-stat-lbl">
                  <ShieldCheck size={10} style={{ verticalAlign: '-1px', marginRight: 3 }} />
                  Tracker
                </div>
              </div>
            </div>

            {/* Routing & Bundling Controls */}
            <div
              style={{
                padding: '12px 14px',
                borderRadius: 'var(--r-md)',
                background: 'var(--bg-desk)',
                border: '1px solid var(--hairline)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                }}
              >
                <span style={{ fontSize: 13, fontWeight: 600 }}>
                  {de ? 'Postfach-Regel' : 'Routing rule'}
                </span>
                <select
                  className="sender-route-select"
                  value={dossier.sender.status}
                  onChange={(e) => handleRouteChange(e.target.value as SenderStatus)}
                >
                  <option value="imbox">{t.imbox}</option>
                  <option value="feed">{t.feed}</option>
                  <option value="paper_trail">{t.paperTrail}</option>
                  <option value="blocked">{de ? 'Blockiert' : 'Blocked'}</option>
                  <option value="pending">{t.screener}</option>
                </select>
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  cursor: 'pointer',
                  fontSize: 13,
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 500 }}>
                  <Layers size={13} color="var(--ink-3)" />
                  {de ? 'Mails dieses Absenders bündeln' : 'Bundle threads from this sender'}
                </span>
                <input
                  type="checkbox"
                  checked={Boolean(dossier.sender.is_bundled)}
                  onChange={handleToggleBundle}
                />
              </label>
            </div>

            {/* Persistent Relationship Note */}
            <form onSubmit={handleSaveNotes}>
              <div className="dossier-section-title">
                <StickyNote size={11} style={{ verticalAlign: '-1px', marginRight: 5 }} />
                {de ? 'Persönliche Notiz zur Person' : 'Personal contact note'}
              </div>
              <textarea
                id="dossier-notes-input"
                rows={3}
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                placeholder={
                  de
                    ? 'Kontext, Vorlieben, Projektrolle oder Erinnerungen zu diesem Kontakt…'
                    : 'Context, preferences, or reminders about this person…'
                }
                style={{
                  width: '100%',
                  padding: '9px 11px',
                  borderRadius: 'var(--r-sm)',
                  border: '1px solid var(--note-border)',
                  background: 'var(--note-bg)',
                  color: 'var(--note-ink)',
                  fontSize: 13.5,
                  lineHeight: 1.5,
                  resize: 'vertical',
                  outline: 'none',
                }}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                <button
                  id="btn-save-dossier-notes"
                  type="submit"
                  className="btn btn-xs btn-stamp"
                  disabled={savingNotes}
                >
                  <Save size={12} /> {de ? 'Notiz speichern' : 'Save note'}
                </button>
              </div>
            </form>

            {/* Shared Threads */}
            <div>
              <div className="dossier-section-title">
                <Mail size={11} style={{ verticalAlign: '-1px', marginRight: 5 }} />
                {de ? 'Konversationen' : 'Conversations'} ({dossier.threads.length})
              </div>
              <div className="sheet" style={{ marginBottom: 0 }}>
                {dossier.threads.map((th) => (
                  <div
                    key={th.id}
                    className="paper-row"
                    style={{ padding: '9px 12px' }}
                    onClick={() => {
                      onClose();
                      onOpenThread(th.id);
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontWeight: th.is_seen ? 500 : 700,
                          fontSize: 13,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {th.subject}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>
                        {formatRelativeTime(th.last_message_at, locale)} · {th.message_count}{' '}
                        {th.message_count === 1 ? 'Nachricht' : 'Nachrichten'}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Shared Attachments */}
            {dossier.attachments.length > 0 && (
              <div>
                <div className="dossier-section-title">
                  <Paperclip size={11} style={{ verticalAlign: '-1px', marginRight: 5 }} />
                  {de ? 'Geteilte Dateien' : 'Shared files'} ({dossier.attachments.length})
                </div>
                <div className="paper-chips">
                  {dossier.attachments.map((att) => (
                    <button
                      key={att.id}
                      type="button"
                      className="att-chip"
                      onClick={() => onPreviewFile(att)}
                    >
                      <FileText size={12} />
                      <span>{att.filename}</span>
                      <span style={{ color: 'var(--ink-3)' }}>({formatBytes(att.size_bytes)})</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
};
