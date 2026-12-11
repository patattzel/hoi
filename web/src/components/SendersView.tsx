import React, { useEffect, useState } from 'react';
import { Layers, StickyNote, UserRound } from 'lucide-react';
import type { SenderItem, SenderStatus } from '../types';
import { api } from '../api';
import { getMonogramPalette, Locale, strings } from '../i18n';

interface SendersViewProps {
  locale: Locale;
  isDark: boolean;
  onChanged: () => void;
  onToast: (msg: string) => void;
  onOpenDossier?: (senderId: string) => void;
}

export const SendersView: React.FC<SendersViewProps> = ({
  locale,
  isDark,
  onChanged,
  onToast,
  onOpenDossier,
}) => {
  const t = strings[locale];
  const de = locale === 'de';
  const [filter, setFilter] = useState<string>('all');
  const [senders, setSenders] = useState<SenderItem[]>([]);

  const load = () => {
    void api.senders(filter).then((res) => setSenders(res.senders));
  };

  useEffect(() => {
    load();
  }, [filter]);

  const handleStatusChange = async (senderId: string, status: SenderStatus) => {
    await api.updateSender(senderId, { status });
    onToast(de ? `Absender-Regel aktualisiert → ${status}` : `Sender rule updated → ${status}`);
    load();
    onChanged();
  };

  return (
    <div>
      <div className="page-header">
        <div className="page-title-wrap">
          <h1>{t.senders}</h1>
          <p className="page-subtitle">
            {de
              ? 'Alle bisher gescreenten Absender – öffne ein Dossier oder ändere jederzeit, wo neue Mails landen.'
              : 'All screened senders — open a dossier or update routing anytime.'}
          </p>
        </div>
      </div>

      <div className="hoi-nav-tabs" style={{ marginBottom: 18 }}>
        {[
          { k: 'all', l: de ? 'Alle' : 'All' },
          { k: 'imbox', l: t.imbox },
          { k: 'feed', l: t.feed },
          { k: 'paper_trail', l: t.paperTrail },
          { k: 'blocked', l: de ? 'Blockiert' : 'Blocked' },
          { k: 'pending', l: t.screener },
        ].map((tab) => (
          <button
            key={tab.k}
            type="button"
            className={`nav-tab ${filter === tab.k ? 'active' : ''}`}
            onClick={() => setFilter(tab.k)}
          >
            {tab.l}
          </button>
        ))}
      </div>

      <div className="sheet">
        {senders.map((s) => {
          const stamp = getMonogramPalette(s.email, isDark);
          return (
            <div
              key={s.id}
              className="paper-row"
              style={{ cursor: onOpenDossier ? 'pointer' : 'default' }}
              onClick={() => onOpenDossier?.(s.id)}
            >
              <div className="paper-left">
                <div
                  className="avatar avatar-sm"
                  style={{
                    backgroundColor: stamp.bg,
                    color: stamp.fg,
                    borderColor: stamp.border,
                  }}
                >
                  {(s.name || s.email).slice(0, 2).toUpperCase()}
                </div>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 600, fontSize: 14 }}>{s.name || s.email}</span>
                    {s.is_bundled && (
                      <span className="status-micro-pill set-aside">
                        <Layers size={10} /> {de ? 'Gebündelt' : 'Bundled'}
                      </span>
                    )}
                    {s.notes?.trim() && (
                      <span className="status-micro-pill bubbled" title={s.notes}>
                        <StickyNote size={10} /> {de ? 'Notiz' : 'Note'}
                      </span>
                    )}
                  </div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--ink-3)' }}>
                    {s.email} · <span className="tabular-nums">{s.message_count}</span> Mails
                  </div>
                </div>
              </div>

              <div
                style={{ display: 'flex', alignItems: 'center', gap: 8 }}
                onClick={(e) => e.stopPropagation()}
              >
                {onOpenDossier && (
                  <button
                    type="button"
                    className="btn btn-xs btn-ghost"
                    onClick={() => onOpenDossier(s.id)}
                  >
                    <UserRound size={12} /> {t.senderDossier}
                  </button>
                )}
                <select
                  value={s.status}
                  onChange={(e) => handleStatusChange(s.id, e.target.value as SenderStatus)}
                  className="sender-route-select"
                  style={{ height: 32, padding: '0 10px' }}
                >
                  <option value="imbox">{t.imbox}</option>
                  <option value="feed">{t.feed}</option>
                  <option value="paper_trail">{t.paperTrail}</option>
                  <option value="blocked">{de ? 'Blockiert' : 'Blocked'}</option>
                  <option value="pending">{t.screener}</option>
                </select>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
