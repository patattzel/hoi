import React, { useEffect, useState } from 'react';
import { Download, FileText, X } from 'lucide-react';
import type { AttachmentItem } from '../types';
import { formatBytes } from '../i18n';

interface FilePreviewModalProps {
  file: AttachmentItem;
  onClose: () => void;
}

export const FilePreviewModal: React.FC<FilePreviewModalProps> = ({ file, onClose }) => {
  const [textContent, setTextContent] = useState<string | null>(null);
  const isPdf = file.content_type.toLowerCase().includes('pdf') || file.filename.toLowerCase().endsWith('.pdf');
  const isImage = file.content_type.toLowerCase().startsWith('image/');
  const isText =
    file.content_type.toLowerCase().startsWith('text/') ||
    /\.(txt|md|csv|json|log|ics)$/i.test(file.filename);

  const inlineUrl = `/api/files/${file.id}/download?inline=1`;
  const downloadUrl = `/api/files/${file.id}/download`;

  useEffect(() => {
    if (!isText) return;
    fetch(inlineUrl, { credentials: 'include' })
      .then((r) => r.text())
      .then(setTextContent)
      .catch(() => setTextContent('Vorschau konnte nicht geladen werden.'));
  }, [file.id, isText, inlineUrl]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        id="file-preview-modal"
        className="modal-card wide"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <FileText size={18} color="var(--accent)" />
            <div style={{ minWidth: 0 }}>
              <h2
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {file.filename}
              </h2>
              <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>
                {formatBytes(file.size_bytes)} · {file.content_type}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <a href={downloadUrl} className="btn btn-sm btn-primary">
              <Download size={14} /> Herunterladen
            </a>
            <button type="button" className="btn btn-icon btn-ghost" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="modal-body" style={{ padding: isPdf ? 0 : 20 }}>
          {isPdf ? (
            <iframe
              title={file.filename}
              src={inlineUrl}
              style={{ width: '100%', height: '72vh', border: 'none', display: 'block' }}
            />
          ) : isImage ? (
            <div style={{ textAlign: 'center', background: 'var(--bg-desk)', padding: 16, borderRadius: 10 }}>
              <img
                src={inlineUrl}
                alt={file.filename}
                style={{ maxWidth: '100%', maxHeight: '70vh', borderRadius: 6 }}
              />
            </div>
          ) : isText ? (
            <pre
              style={{
                margin: 0,
                padding: 16,
                borderRadius: 10,
                background: 'var(--bg-desk)',
                border: '1px solid var(--hairline)',
                fontFamily: 'var(--font-mono)',
                fontSize: 13,
                lineHeight: 1.6,
                overflow: 'auto',
                maxHeight: '65vh',
                whiteSpace: 'pre-wrap',
              }}
            >
              {textContent ?? 'Lade Inhalt…'}
            </pre>
          ) : (
            <div className="empty-state">
              <FileText size={36} color="var(--ink-3)" />
              <h2>Keine Inline-Vorschau verfügbar</h2>
              <p>Lade diese Datei direkt herunter, um sie lokal zu öffnen.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
