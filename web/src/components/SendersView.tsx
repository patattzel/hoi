import React, { useEffect, useState } from 'react';
import type { SenderItem, SenderStatus } from '../types';
import { api } from '../api';
import { getMonogramPalette, Locale, strings } from '../i18n';

interface SendersViewProps {
  locale: Locale;
  isDark: boolean;
  onChanged: () => void;
  onToast: (msg: string) => void;
}

export const SendersView: React.FC<SendersViewProps> = ({
  locale,
  isDark,
  onChanged,
  onToast,
}) => {
  const t = strings[locale];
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
    onToast(`Absender-Regel aktualisiert → ${status}`);
    load();
    onChanged();
  };

  return (
    <div>
      <div className="page-header">
        <div className="page-title-wrap">
          <h1>{t.senders}</h1>
          <p className="page-subtitle">
            Alle bisher gescreenten Absender – ändere jederzeit, wo neue Mails landen.
          </p>
        </div>
      </div>

      <div className="hoi-nav-tabs" style={{ marginBottom: 18 }}>
        {[
          { k: 'all', l: 'Alle' },
          { k: 'imbox', l: 'Imbox' },
          { k: 'feed', l: 'The Feed' },
          { k: 'paper_trail', l: 'Paper Trail' },
          { k: 'blocked', l: 'Blockiert' },
          { k: 'pending', l: 'Screener' },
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
            <div key={s.id} className="paper-row" style={{ cursor: 'default' }}>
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
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{s.name || s.email}</div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--ink-3)' }}>
                    {s.email} · <span className="tabular-nums">{s.message_count}</span> Mails
                  </div>
                </div>
              </div>

              <select
                value={s.status}
                onChange={(e) => handleStatusChange(s.id, e.target.value as SenderStatus)}
                className="sender-route-select"
                style={{ height: 32, padding: '0 10px' }}
              >
                <option value="imbox">Imbox</option>
                <option value="feed">The Feed</option>
                <option value="paper_trail">Paper Trail</option>
                <option value="blocked">Blockiert</option>
                <option value="pending">Screener</option>
              </select>
            </div>
          );
        })}
      </div>
    </div>
  );
};
