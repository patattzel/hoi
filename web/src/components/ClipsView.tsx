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
    onToast('Clip gelöscht');
  };

  const handleCopy = async (text: string) => {
    await navigator.clipboard.writeText(text).catch(() => {});
    onToast('In Zwischenablage kopiert');
  };

  return (
    <div>
      <div className="page-header">
        <div className="page-title-wrap">
          <h1>
            <Scissors size={27} color="var(--brand)" />
            {t.clips}
          </h1>
          <p className="page-subtitle">
            {locale === 'de'
              ? 'Wichtige Textstellen, Zitate und Infos, die du aus E-Mails herausgeschnitten hast.'
              : 'Important passages, quotes, and details you clipped from emails.'}
          </p>
        </div>
      </div>

      <div className="search-box" style={{ marginBottom: 18, maxWidth: 360 }}>
        <Search size={14} />
        <input
          style={{ width: '100%' }}
          placeholder="Clips durchsuchen…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>

      {clips.length === 0 ? (
        <div className="empty-state">
          <Scissors size={38} color="var(--ink-muted)" />
          <h2>Noch keine Clips gespeichert</h2>
          <p>Markiere in einer beliebigen E-Mail einen Absatz und klicke auf „Clip It“.</p>
        </div>
      ) : (
        <div className="cards-grid">
          {clips.map((c) => (
            <article key={c.id} className="clip-card">
              <div>
                <blockquote className="clip-quote">„{c.quote_text}“</blockquote>
                {c.note && (
                  <p style={{ fontSize: 13, color: 'var(--ink-secondary)', marginTop: 10 }}>
                    {c.note}
                  </p>
                )}
              </div>

              <div
                style={{
                  paddingTop: 10,
                  borderTop: '1px solid var(--border)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <div style={{ fontSize: 12, color: 'var(--ink-muted)', minWidth: 0 }}>
                  <div style={{ fontWeight: 700, color: 'var(--ink-primary)' }}>{c.sender_name}</div>
                  <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {c.thread_subject} · {formatRelativeTime(c.created_at, locale)}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 4 }}>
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
