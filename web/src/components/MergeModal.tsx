import React, { useEffect, useState } from 'react';
import { GitMerge, X } from 'lucide-react';
import type { ThreadSummary } from '../types';
import { api } from '../api';

interface MergeModalProps {
  targetThreadId: string;
  targetSubject: string;
  onClose: () => void;
  onMerged: () => void;
}

export const MergeModal: React.FC<MergeModalProps> = ({
  targetThreadId,
  targetSubject,
  onClose,
  onMerged,
}) => {
  const [candidates, setCandidates] = useState<ThreadSummary[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [merging, setMerging] = useState(false);

  useEffect(() => {
    void api.threads('everything').then((res) => {
      setCandidates(res.threads.filter((th) => th.id !== targetThreadId));
    });
  }, [targetThreadId]);

  const handleMerge = async () => {
    if (!selectedId) return;
    setMerging(true);
    try {
      await api.mergeThread(targetThreadId, selectedId);
      onMerged();
      onClose();
    } finally {
      setMerging(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <GitMerge size={17} /> Threads zusammenführen
          </h2>
          <button type="button" className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-2)' }}>
            Wähle einen weiteren Thread aus, dessen Nachrichten, Anhänge und Notizen in{' '}
            <strong>„{targetSubject}“</strong> aufgenommen werden sollen:
          </p>

          <div
            style={{
              maxHeight: 300,
              overflowY: 'auto',
              border: '1px solid var(--hairline-strong)',
              borderRadius: 'var(--r-md)',
            }}
          >
            {candidates.map((c) => (
              <label
                key={c.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '10px 14px',
                  borderBottom: '1px solid var(--hairline)',
                  cursor: 'pointer',
                  background: selectedId === c.id ? 'var(--accent-soft)' : undefined,
                }}
              >
                <input
                  type="radio"
                  name="merge-source"
                  checked={selectedId === c.id}
                  onChange={() => setSelectedId(c.id)}
                />
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13.5 }}>{c.subject}</div>
                  <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>
                    {c.primary_sender_name} · {c.message_count} Nachrichten
                  </div>
                </div>
              </label>
            ))}
          </div>
        </div>

        <div className="modal-footer">
          <span />
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={onClose}>
              Abbrechen
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!selectedId || merging}
              onClick={handleMerge}
            >
              <GitMerge size={13} /> Zusammenführen
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
