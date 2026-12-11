import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Paperclip, Plus, Send, X } from 'lucide-react';
import { Locale, strings } from '../i18n';
import type { ContactSuggestion, MailAccount } from '../types';
import { api } from '../api';
import { ComposerAssistBar } from './ComposerAssistBar';

interface SendableIdentity {
  key: string;
  accountId: string;
  email: string;
  displayName: string;
  isDefaultForAccount: boolean;
  isPrimaryAccount: boolean;
  sourceLabel?: string;
}

interface ComposeModalProps {
  locale: Locale;
  accounts?: MailAccount[];
  defaultAccountId?: string;
  onClose: () => void;
  onToast?: (msg: string) => void;
  onQueueSend: (
    payload: {
      to: string;
      cc?: string;
      subject: string;
      body: string;
      fromAccountId?: string;
      fromAddress?: string;
      fromName?: string;
      markWaitingOn?: boolean;
      followUpDays?: number;
      files?: File[];
    },
    successMsg: string
  ) => void;
}

const DRAFT_KEY = 'hoi_compose_draft_v1';

function splitLastRecipientToken(raw: string): { prefix: string; token: string } {
  const idx = raw.lastIndexOf(',');
  if (idx === -1) return { prefix: '', token: raw.trim() };
  return {
    prefix: raw.slice(0, idx + 1).trimEnd() + ' ',
    token: raw.slice(idx + 1).trim(),
  };
}

export const ComposeModal: React.FC<ComposeModalProps> = ({
  locale,
  accounts = [],
  defaultAccountId,
  onClose,
  onToast,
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

  const sendableIdentities = useMemo<SendableIdentity[]>(() => {
    const enabled = accounts.filter((a) => a.enabled);
    const list: SendableIdentity[] = [];
    for (const acc of enabled) {
      const seenEmails = new Set<string>();
      const rawIds = Array.isArray(acc.identities_json) ? acc.identities_json : [];
      if (rawIds.length > 0) {
        for (const idItem of rawIds) {
          const email = (idItem.email || '').trim().toLowerCase();
          if (!email || seenEmails.has(email)) continue;
          seenEmails.add(email);
          list.push({
            key: `${acc.id}::${email}`,
            accountId: acc.id,
            email,
            displayName: idItem.displayName || '',
            isDefaultForAccount: Boolean(idItem.isDefault),
            isPrimaryAccount: Boolean(acc.is_primary),
            sourceLabel:
              idItem.source === 'cloudron_alias'
                ? 'Alias'
                : idItem.source === 'custom'
                ? '+Tag'
                : undefined,
          });
        }
      } else {
        const primary = acc.email_address.trim().toLowerCase();
        seenEmails.add(primary);
        list.push({
          key: `${acc.id}::${primary}`,
          accountId: acc.id,
          email: primary,
          displayName: '',
          isDefaultForAccount: true,
          isPrimaryAccount: Boolean(acc.is_primary),
        });
      }
      for (const al of acc.aliases_json || []) {
        const clean = String(al || '').trim().toLowerCase();
        if (!clean || seenEmails.has(clean)) continue;
        seenEmails.add(clean);
        list.push({
          key: `${acc.id}::${clean}`,
          accountId: acc.id,
          email: clean,
          displayName: '',
          isDefaultForAccount: false,
          isPrimaryAccount: Boolean(acc.is_primary),
          sourceLabel: 'Alias',
        });
      }
    }
    return list;
  }, [accounts]);

  const initialKey = useMemo(() => {
    if (sendableIdentities.length === 0) return '';
    if (defaultAccountId && defaultAccountId !== 'all') {
      const scoped = sendableIdentities.filter((i) => i.accountId === defaultAccountId);
      const def = scoped.find((i) => i.isDefaultForAccount) || scoped[0];
      if (def) return def.key;
    }
    const primaryDefault =
      sendableIdentities.find((i) => i.isPrimaryAccount && i.isDefaultForAccount) ||
      sendableIdentities.find((i) => i.isPrimaryAccount) ||
      sendableIdentities[0];
    return primaryDefault?.key || '';
  }, [sendableIdentities, defaultAccountId]);

  const [selectedIdentityKey, setSelectedIdentityKey] = useState(initialKey);
  const [subTagMode, setSubTagMode] = useState(false);
  const [subTag, setSubTag] = useState('');
  const [to, setTo] = useState(saved.to || '');
  const [cc, setCc] = useState(saved.cc || '');
  const [subject, setSubject] = useState(saved.subject || '');
  const [body, setBody] = useState(saved.body || '');
  const [files, setFiles] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [markWaitingOn, setMarkWaitingOn] = useState(false);
  const [followUpDays, setFollowUpDays] = useState(0);

  // Contact autocomplete state
  const [activeField, setActiveField] = useState<'to' | 'cc' | null>(null);
  const [suggestions, setSuggestions] = useState<ContactSuggestion[]>([]);
  const [suggestIdx, setSuggestIdx] = useState(0);

  const toRef = useRef<HTMLInputElement | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!selectedIdentityKey && initialKey) {
      setSelectedIdentityKey(initialKey);
    }
  }, [initialKey, selectedIdentityKey]);

  useEffect(() => {
    const id = window.setTimeout(() => toRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    if (to || cc || subject || body) {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ to, cc, subject, body }));
    } else {
      localStorage.removeItem(DRAFT_KEY);
    }
  }, [to, cc, subject, body]);

  // Fetch contact suggestions debounced when typing in To / CC
  useEffect(() => {
    if (!activeField) {
      setSuggestions([]);
      return;
    }
    const raw = activeField === 'to' ? to : cc;
    const { token } = splitLastRecipientToken(raw);
    if (!token || token.includes('>') || token.includes(' ')) {
      setSuggestions([]);
      return;
    }
    const timer = window.setTimeout(() => {
      void api
        .suggestContacts(token)
        .then((res) => {
          setSuggestions(res.contacts || []);
          setSuggestIdx(0);
        })
        .catch(() => setSuggestions([]));
    }, 120);
    return () => window.clearTimeout(timer);
  }, [activeField, to, cc]);

  const activeIdentity =
    sendableIdentities.find((i) => i.key === selectedIdentityKey) || sendableIdentities[0];

  const effectiveFromAddress = useMemo(() => {
    if (!activeIdentity) return undefined;
    const cleanTag = subTag.trim().replace(/^\+/, '').replace(/[^a-zA-Z0-9._-]/g, '');
    if (subTagMode && cleanTag) {
      const [local, domain] = activeIdentity.email.split('@');
      if (local && domain) {
        return `${local.split('+')[0]}+${cleanTag.toLowerCase()}@${domain}`;
      }
    }
    return activeIdentity.email;
  }, [activeIdentity, subTagMode, subTag]);

  const applySuggestion = (s: ContactSuggestion) => {
    const formatted = s.name ? `${s.name} <${s.email}>` : s.email;
    if (activeField === 'cc') {
      const { prefix } = splitLastRecipientToken(cc);
      setCc(`${prefix}${formatted}, `);
    } else {
      const { prefix } = splitLastRecipientToken(to);
      setTo(`${prefix}${formatted}, `);
    }
    setSuggestions([]);
  };

  const handleRecipientKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (suggestions.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSuggestIdx((i) => (i + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSuggestIdx((i) => (i - 1 + suggestions.length) % suggestions.length);
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      if (suggestions[suggestIdx]) {
        e.preventDefault();
        applySuggestion(suggestions[suggestIdx]);
      }
    } else if (e.key === 'Escape') {
      setSuggestions([]);
    }
  };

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
      fromAccountId: activeIdentity?.accountId || undefined,
      fromAddress: effectiveFromAddress || undefined,
      fromName: activeIdentity?.displayName || undefined,
      markWaitingOn,
      followUpDays: markWaitingOn && followUpDays > 0 ? followUpDays : undefined,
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
          {sendableIdentities.length > 0 && (
            <div className="field">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 5,
                }}
              >
                <label style={{ margin: 0 }}>
                  {locale === 'de' ? 'Von (Postfach / Alias)' : 'From (Mailbox / Alias)'}
                </label>
                <button
                  type="button"
                  className={`assist-chip ${subTagMode ? 'active' : ''}`}
                  style={{ height: 22, fontSize: 11 }}
                  onClick={() => setSubTagMode((v) => !v)}
                >
                  <Plus size={11} /> +Subadresse
                </button>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <select
                  id="compose-from-select"
                  style={{ flex: 1, minWidth: 220 }}
                  value={activeIdentity?.key || ''}
                  onChange={(e) => setSelectedIdentityKey(e.target.value)}
                >
                  {sendableIdentities.map((idItem) => (
                    <option key={idItem.key} value={idItem.key}>
                      {idItem.displayName ? `${idItem.displayName} <${idItem.email}>` : idItem.email}
                      {idItem.sourceLabel ? ` (${idItem.sourceLabel})` : ''}
                      {idItem.isPrimaryAccount && idItem.isDefaultForAccount ? ' ★' : ''}
                    </option>
                  ))}
                </select>
                {subTagMode && (
                  <input
                    id="compose-subtag"
                    style={{ width: 155 }}
                    placeholder="+tag (z. B. rechnung)"
                    value={subTag}
                    onChange={(e) => setSubTag(e.target.value)}
                  />
                )}
              </div>
              {subTagMode && effectiveFromAddress && (
                <div
                  style={{
                    marginTop: 4,
                    fontSize: 11.5,
                    color: 'var(--ink-3)',
                    fontFamily: 'var(--font-mono)',
                  }}
                >
                  Absender: {effectiveFromAddress}
                </div>
              )}
            </div>
          )}

          <div className="field" style={{ position: 'relative' }}>
            <label>An (Tipp: world@hoi.local veröffentlicht auf HOI World)</label>
            <input
              ref={toRef}
              id="compose-to"
              required
              autoComplete="off"
              placeholder="name@beispiel.de"
              value={to}
              onFocus={() => setActiveField('to')}
              onBlur={() => window.setTimeout(() => setActiveField(null), 150)}
              onChange={(e) => {
                setTo(e.target.value);
                setActiveField('to');
              }}
              onKeyDown={handleRecipientKeyDown}
            />
            {activeField === 'to' && suggestions.length > 0 && (
              <div className="contact-suggest-menu">
                {suggestions.map((s, idx) => (
                  <button
                    key={s.email}
                    type="button"
                    className={`contact-suggest-item ${idx === suggestIdx ? 'active' : ''}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applySuggestion(s);
                    }}
                  >
                    <span style={{ fontWeight: 600 }}>{s.name || s.email}</span>
                    <span style={{ fontSize: 12, color: 'var(--ink-3)', fontFamily: 'var(--font-mono)' }}>
                      {s.email}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="field" style={{ position: 'relative' }}>
            <label>CC (optional)</label>
            <input
              autoComplete="off"
              placeholder="kollegin@beispiel.de"
              value={cc}
              onFocus={() => setActiveField('cc')}
              onBlur={() => window.setTimeout(() => setActiveField(null), 150)}
              onChange={(e) => {
                setCc(e.target.value);
                setActiveField('cc');
              }}
              onKeyDown={handleRecipientKeyDown}
            />
            {activeField === 'cc' && suggestions.length > 0 && (
              <div className="contact-suggest-menu">
                {suggestions.map((s, idx) => (
                  <button
                    key={s.email}
                    type="button"
                    className={`contact-suggest-item ${idx === suggestIdx ? 'active' : ''}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applySuggestion(s);
                    }}
                  >
                    <span style={{ fontWeight: 600 }}>{s.name || s.email}</span>
                    <span style={{ fontSize: 12, color: 'var(--ink-3)', fontFamily: 'var(--font-mono)' }}>
                      {s.email}
                    </span>
                  </button>
                ))}
              </div>
            )}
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
            <ComposerAssistBar
              locale={locale}
              currentText={body}
              onInsertText={(txt) => {
                const ta = bodyRef.current;
                if (ta && typeof ta.selectionStart === 'number') {
                  const start = ta.selectionStart;
                  const end = ta.selectionEnd;
                  setBody(body.slice(0, start) + txt + body.slice(end));
                } else {
                  setBody((prev) => (prev ? `${prev.replace(/\s*$/, '')}\n\n${txt}` : txt));
                }
              }}
              showWaitingOption
              markWaitingOn={markWaitingOn}
              onToggleWaitingOn={setMarkWaitingOn}
              followUpDays={followUpDays}
              onChangeFollowUpDays={setFollowUpDays}
              onToast={onToast}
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
