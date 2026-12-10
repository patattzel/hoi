import React, { useEffect, useState } from 'react';
import { Copy, ExternalLink, Scissors, Search, Trash2 } from 'lucide-react';
import type { ClipItem } from '../types';
import { api } from '../api';
import { formatRelativeTime, Locale, strings } from '../i18n';

interface ClipsViewProps {
  locale: Locale;
  onOpenThread: (threadId: string) => void;
  onToast: (msg: string) => void;
}

export const ClipsView: React.FC<ClipsViewProps> = ({ locale, onOpenThread, onToast }) => {
  const t = strings[locale];
  const [clips, setClips] = useState<ClipItem[]>([]);
  const [q, setQ] = useState('');

  const load = () => {
    void api.clips(q).then((res) => setClips(res.clips));
  };

  useEffect(() => {
    load();
  }, [q]);

  const handleDelete = async (id: string) => {
    await api.deleteClip(id);
    load();
    onToast('Clip entfernt');
  };

  const handleCopy = async (text: string) => {
    await navigator.clipboard.writeText(text).catch(() => {});
    onToast('In Zwischenablage kopiert');
  };

  return (
    <div>
      <div className="page-header">
        <div className="page-title-wrap">
          <h1>{t.clips}</h1>
          <p className="page-subtitle">
            {locale === 'de'
              ? 'Markierte Textstellen, Zitate und Infos aus deinen E-Mails.'
              : 'Highlighted passages, quotes, and details clipped from your emails.'}
          </p>
        </div>
      </div>

      <div style={{ position: 'relative', maxWidth: 340, marginBottom: 18, display: 'flex', alignItems: 'center' }}>
        <Search size={14} style={{ position: 'absolute', left: 12, color: 'var(--ink-3)' }} />
        <input
          style={{
            width: '100%',
            height: 36,
            padding: '0 12px 0 34px',
            borderRadius: 'var(--r-pill)',
            border: '1px solid var(--hairline-strong)',
            background: 'var(--bg-paper)',
            fontSize: 13.5,
            outline: 'none',
          }}
          placeholder="Clips durchsuchen…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>

      {clips.length === 0 ? (
        <div className="empty-state">
          <Scissors size={34} color="var(--ink-3)" />
          <h2>Noch keine Clips gespeichert</h2>
          <p>Markiere in einer beliebigen E-Mail einen Absatz und klicke auf „Clip speichern“.</p>
        </div>
      ) : (
        <div className="cards-grid">
          {clips.map((c) => (
            <article key={c.id} className="clip-card">
              <div>
                <blockquote className="clip-quote">„{c.quote_text}“</blockquote>
                {c.note && (
                  <p style={{ fontSize: 13, color: 'var(--ink-2)', marginTop: 10 }}>
                    {c.note}
                  </p>
                )}
              </div>

              <div
                style={{
                  paddingTop: 10,
                  borderTop: '1px solid var(--hairline)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <div style={{ fontSize: 12, color: 'var(--ink-3)', minWidth: 0 }}>
                  <div style={{ fontWeight: 600, color: 'var(--ink-1)' }}>{c.sender_name}</div>
                  <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {c.thread_subject} · {formatRelativeTime(c.created_at, locale)}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 2 }}>
                  <button
                    type="button"
                    className="btn btn-icon btn-ghost"
                    title="Kopieren"
                    onClick={() => handleCopy(c.quote_text)}
                  >
                    <Copy size={13} />
                  </button>
                  {c.thread_id && (
                    <button
                      type="button"
                      className="btn btn-icon btn-ghost"
                      title="Original-Thread öffnen"
                      onClick={() => onOpenThread(c.thread_id!)}
                    >
                      <ExternalLink size={13} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-icon btn-ghost"
                    title="Löschen"
                    onClick={() => handleDelete(c.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
};
