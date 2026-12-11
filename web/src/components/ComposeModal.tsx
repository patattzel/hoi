import React, { useEffect, useRef, useState } from 'react';
import { Paperclip, Send, X } from 'lucide-react';
import { Locale, strings } from '../i18n';
import type { MailAccount } from '../types';

interface ComposeModalProps {
  locale: Locale;
  accounts?: MailAccount[];
  onClose: () => void;
  onQueueSend: (
    payload: {
      to: string;
      cc?: string;
      subject: string;
      body: string;
      fromAccountId?: string;
      files?: File[];
    },
    successMsg: string
  ) => void;
}

const DRAFT_KEY = 'hoi_compose_draft_v1';

export const ComposeModal: React.FC<ComposeModalProps> = ({
  locale,
  accounts = [],
  onClose,
  onQueueSend,
}) => {
  const t = strings[locale];
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}') as {
        to?: string;
        cc?: string;
        subject?: string;
        body?: string;
      };
    } catch {
      return {};
    }
  })();

  const enabledAccounts = accounts.filter((a) => a.enabled);
  const defaultAccount = enabledAccounts.find((a) => a.is_primary) || enabledAccounts[0];
  const [fromAccountId, setFromAccountId] = useState(defaultAccount?.id || '');
  const [to, setTo] = useState(saved.to || '');
  const [cc, setCc] = useState(saved.cc || '');
  const [subject, setSubject] = useState(saved.subject || '');
  const [body, setBody] = useState(saved.body || '');
  const [files, setFiles] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (to || cc || subject || body) {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ to, cc, subject, body }));
    } else {
      localStorage.removeItem(DRAFT_KEY);
    }
  }, [to, cc, subject, body]);

  const wrapSelection = (before: string, after = '', placeholder = 'Text') => {
    const ta = bodyRef.current;
    if (!ta) return;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const selected = body.slice(start, end) || placeholder;
    const next = body.slice(0, start) + before + selected + after + body.slice(end);
    setBody(next);
    window.setTimeout(() => {
      ta.focus();
      ta.setSelectionRange(start + before.length, start + before.length + selected.length);
    }, 0);
  };

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!to.trim() || !body.trim()) return;
    const payload = {
      to: to.trim(),
      cc: cc.trim() || undefined,
      subject: subject.trim() || '(Ohne Betreff)',
      body,
      fromAccountId: fromAccountId || undefined,
      files,
    };
    localStorage.removeItem(DRAFT_KEY);
    onClose();
    onQueueSend(
      payload,
      to.toLowerCase().startsWith('world@')
        ? 'Auf HOI World veröffentlicht'
        : locale === 'de'
        ? 'E-Mail gesendet'
        : 'Email sent'
    );
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form
        className={`modal-card ${dragOver ? 'drag-over' : ''}`}
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const dropped = Array.from(e.dataTransfer.files || []);
          if (dropped.length) setFiles((prev) => [...prev, ...dropped]);
        }}
      >
        <div className="modal-header">
          <h2>{locale === 'de' ? 'Neue E-Mail' : 'New email'}</h2>
          <button type="button" className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {enabledAccounts.length > 1 && (
            <div className="field">
              <label>{locale === 'de' ? 'Von (Postfach)' : 'From (Mailbox)'}</label>
              <select
                value={fromAccountId}
                onChange={(e) => setFromAccountId(e.target.value)}
              >
                {enabledAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.email_address}
                    {acc.is_primary ? ' (Standard)' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="field">
            <label>An (Tipp: world@hoi.local veröffentlicht auf HOI World)</label>
            <input
              id="compose-to"
              required
              placeholder="name@beispiel.de"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              autoFocus
            />
          </div>
          <div className="field">
            <label>CC (optional)</label>
            <input
              placeholder="kollegin@beispiel.de"
              value={cc}
              onChange={(e) => setCc(e.target.value)}
            />
          </div>
          <div className="field">
            <label>Betreff</label>
            <input
              id="compose-subject"
              required
              placeholder="Klarer, kurzer Betreff"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
            />
          </div>
          <div className="field">
            <label>Nachricht</label>
            <div className="format-bar" style={{ marginBottom: 4 }}>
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
              ref={bodyRef}
              id="compose-body"
              rows={7}
              required
              placeholder="Schreib deine Nachricht…"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
            />
          </div>
          {files.length > 0 && (
            <div className="paper-chips">
              {files.map((f, i) => (
                <span key={i} className="att-chip">
                  <Paperclip size={12} /> {f.name}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <label className="btn btn-xs btn-ghost" style={{ cursor: 'pointer' }}>
            <Paperclip size={13} /> Dateien anhängen
            <input
              type="file"
              multiple
              hidden
              onChange={(e) => setFiles((prev) => [...prev, ...Array.from(e.target.files || [])])}
            />
          </label>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>
              <kbd>⌘</kbd>+<kbd>Enter</kbd>
            </span>
            <button type="button" className="btn btn-sm" onClick={onClose}>
              {t.cancel}
            </button>
            <button
              id="btn-compose-send"
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={!to.trim() || !body.trim()}
            >
              <Send size={13} /> {t.send}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
