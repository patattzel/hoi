import React, { useEffect, useState } from 'react';
import { Download, FileText, Image, Paperclip, Search } from 'lucide-react';
import type { AttachmentItem } from '../types';
import { api } from '../api';
import { formatBytes, formatRelativeTime, Locale, strings } from '../i18n';

interface FilesViewProps {
  locale: Locale;
  onOpenThread: (threadId: string) => void;
}

export const FilesView: React.FC<FilesViewProps> = ({ locale, onOpenThread }) => {
  const t = strings[locale];
  const [files, setFiles] = useState<AttachmentItem[]>([]);
  const [q, setQ] = useState('');
  const [type, setType] = useState<'all' | 'pdf' | 'image' | 'doc'>('all');

  useEffect(() => {
    void api.files(q, type).then((res) => setFiles(res.files));
  }, [q, type]);

  return (
    <div>
      <div className="page-header">
        <div className="page-title-wrap">
          <h1>
            <FileText size={27} color="var(--brand)" />
            {t.files}
          </h1>
          <p className="page-subtitle">
            {locale === 'de'
              ? 'Alle Anhänge aus sämtlichen E-Mails – sofort durchsuchbar, ohne nach dem Thread zu suchen.'
              : 'Every attachment across all your emails — searchable without hunting for the thread.'}
          </p>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 10, marginBottom: 18, flexWrap: 'wrap' }}>
        <div className="search-box" style={{ flex: 1, minWidth: 220 }}>
          <Search size={14} />
          <input
            style={{ width: '100%' }}
            placeholder={locale === 'de' ? 'Dateiname oder Absender suchen…' : 'Search filename or sender…'}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div className="hoi-nav-tabs">
          {(['all', 'pdf', 'image', 'doc'] as const).map((k) => (
            <button
              key={k}
              type="button"
              className={`nav-tab ${type === k ? 'active' : ''}`}
              onClick={() => setType(k)}
            >
              {k === 'all' ? 'Alle' : k.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      {files.length === 0 ? (
        <div className="empty-state">
          <Paperclip size={38} color="var(--ink-muted)" />
          <h2>{locale === 'de' ? 'Keine Dateien gefunden' : 'No files found'}</h2>
        </div>
      ) : (
        <div className="sheet">
          {files.map((f) => (
            <div key={f.id} className="paper-row" onClick={() => f.thread_id && onOpenThread(f.thread_id)}>
              <div className="paper-left">
                <div
                  className="avatar avatar-sm"
                  style={{
                    backgroundColor: f.content_type.includes('pdf')
                      ? 'var(--coral)'
                      : f.content_type.startsWith('image/')
                      ? 'var(--teal)'
                      : 'var(--brand)',
                  }}
                >
                  {f.content_type.startsWith('image/') ? <Image size={14} /> : <FileText size={14} />}
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14.5 }}>{f.filename}</div>
                  <div style={{ fontSize: 13, color: 'var(--ink-muted)' }}>
                    {f.from_name || f.from_email} · {f.thread_subject} · {formatBytes(f.size_bytes)}
                    {f.received_at ? ` · ${formatRelativeTime(f.received_at, locale)}` : ''}
                  </div>
                </div>
              </div>

              <a
                href={`/api/files/${f.id}/download`}
                className="btn btn-sm"
                onClick={(e) => e.stopPropagation()}
              >
                <Download size={13} /> Download
              </a>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
