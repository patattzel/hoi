import React, { useEffect, useState } from 'react';
import { Download, FileText, Image, Paperclip, Search } from 'lucide-react';
import type { AttachmentItem } from '../types';
import { api } from '../api';
import { formatBytes, formatRelativeTime, Locale, strings } from '../i18n';

interface FilesViewProps {
  locale: Locale;
  activeAccountId?: string;
  onOpenThread: (threadId: string) => void;
  onPreviewFile: (file: AttachmentItem) => void;
}

export const FilesView: React.FC<FilesViewProps> = ({
  locale,
  activeAccountId = 'all',
  onOpenThread,
  onPreviewFile,
}) => {
  const t = strings[locale];
  const [files, setFiles] = useState<AttachmentItem[]>([]);
  const [q, setQ] = useState('');
  const [type, setType] = useState<'all' | 'pdf' | 'image' | 'doc'>('all');

  useEffect(() => {
    void api.files(q, type, activeAccountId).then((res) => setFiles(res.files));
  }, [q, type, activeAccountId]);

  return (
    <div>
      <div className="page-header">
        <div className="page-title-wrap">
          <h1>{t.files}</h1>
          <p className="page-subtitle">
            {locale === 'de'
              ? 'Alle Anhänge aus sämtlichen Konversationen – mit direkter Vorschau.'
              : 'Every attachment across all emails — searchable with inline preview.'}
          </p>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 10, marginBottom: 18, flexWrap: 'wrap', alignItems: 'center' }}>
        <div
          style={{
            position: 'relative',
            flex: 1,
            minWidth: 220,
            display: 'flex',
            alignItems: 'center',
          }}
        >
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
            placeholder={
              locale === 'de' ? 'Dateiname oder Absender suchen…' : 'Search filename or sender…'
            }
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
          <Paperclip size={36} color="var(--ink-3)" />
          <h2>{locale === 'de' ? 'Keine Dateien gefunden' : 'No files found'}</h2>
        </div>
      ) : (
        <div className="sheet">
          {files.map((f) => (
            <div key={f.id} className="paper-row" onClick={() => onPreviewFile(f)}>
              <div className="paper-left">
                <div
                  className="avatar avatar-sm"
                  style={{
                    backgroundColor: 'var(--bg-well)',
                    color: 'var(--ink-2)',
                    borderColor: 'var(--hairline-strong)',
                  }}
                >
                  {f.content_type.startsWith('image/') ? <Image size={14} /> : <FileText size={14} />}
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{f.filename}</div>
                  <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>
                    {f.from_name || f.from_email} · {f.thread_subject} · {formatBytes(f.size_bytes)}
                    {f.received_at ? ` · ${formatRelativeTime(f.received_at, locale)}` : ''}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 6 }} onClick={(e) => e.stopPropagation()}>
                {f.thread_id && (
                  <button
                    type="button"
                    className="btn btn-xs btn-ghost"
                    onClick={() => onOpenThread(f.thread_id!)}
                  >
                    Thread
                  </button>
                )}
                <a href={`/api/files/${f.id}/download`} className="btn btn-xs">
                  <Download size={12} /> Download
                </a>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
