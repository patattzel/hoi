import React, { useState } from 'react';
import { Paperclip, Send, X } from 'lucide-react';
import { api } from '../api';
import { Locale, strings } from '../i18n';

interface ComposeModalProps {
  locale: Locale;
  onClose: () => void;
  onSent: (toastMsg: string) => void;
}

export const ComposeModal: React.FC<ComposeModalProps> = ({ locale, onClose, onSent }) => {
  const t = strings[locale];
  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSending(true);
    try {
      const res = await api.sendMessage({ to, cc, subject, body, files });
      const msg = res.worldPostId
        ? 'Auf HOI World veröffentlicht!'
        : res.warning || (locale === 'de' ? 'E-Mail gesendet!' : 'Email sent!');
      onSent(msg);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fehler beim Senden');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal-card" onClick={(e) => e.stopPropagation()} onSubmit={handleSubmit}>
        <div className="modal-header">
          <h2>Neue E-Mail</h2>
          <button type="button" className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {error && <div className="badge badge-coral">{error}</div>}
          <div className="field">
            <label>An (Tipp: world@hoi.local publiziert direkt auf HOI World!)</label>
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
              placeholder="Kurzer, klarer Betreff"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
            />
          </div>
          <div className="field">
            <label>Nachricht</label>
            <textarea
              id="compose-body"
              rows={7}
              required
              placeholder="Schreib deine Nachricht…"
              value={body}
              onChange={(e) => setBody(e.target.value)}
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
          <label className="btn btn-sm btn-ghost" style={{ cursor: 'pointer' }}>
            <Paperclip size={14} /> Dateien anhängen
            <input
              type="file"
              multiple
              hidden
              onChange={(e) => setFiles(Array.from(e.target.files || []))}
            />
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={onClose}>
              {t.cancel}
            </button>
            <button
              id="btn-compose-send"
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={sending}
            >
              <Send size={14} /> {t.send}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
