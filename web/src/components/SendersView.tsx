import React, { useEffect, useState } from 'react';
import { Users } from 'lucide-react';
import type { SenderItem, SenderStatus } from '../types';
import { api } from '../api';
import { Locale, strings } from '../i18n';

interface SendersViewProps {
  locale: Locale;
  onChanged: () => void;
  onToast: (msg: string) => void;
}

export const SendersView: React.FC<SendersViewProps> = ({ locale, onChanged, onToast }) => {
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
    onToast(`Absender-Ziel geändert → ${status}`);
    load();
    onChanged();
  };

  return (
    <div>
      <div className="page-header">
        <div className="page-title-wrap">
          <h1>
            <Users size={27} color="var(--brand)" />
            {t.senders}
          </h1>
          <p className="page-subtitle">
            Alle bisher gescreenten Absender – ändere jederzeit, wohin künftige Mails zugestellt werden.
          </p>
        </div>
      </div>

      <div className="hoi-nav-tabs" style={{ marginBottom: 18, width: 'fit-content' }}>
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
        {senders.map((s) => (
          <div key={s.id} className="paper-row" style={{ cursor: 'default' }}>
            <div className="paper-left">
              <div className="avatar avatar-sm" style={{ backgroundColor: s.avatar_color }}>
                {(s.name || s.email).slice(0, 2).toUpperCase()}
              </div>
              <div>
                <div style={{ fontWeight: 700 }}>{s.name || s.email}</div>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--ink-muted)' }}>
                  {s.email} · {s.message_count} Mails
                </div>
              </div>
            </div>

            <select
              value={s.status}
              onChange={(e) => handleStatusChange(s.id, e.target.value as SenderStatus)}
              style={{
                padding: '6px 10px',
                borderRadius: 8,
                border: '1px solid var(--border-strong)',
                background: 'var(--bg-sheet)',
                fontWeight: 600,
                fontSize: 13,
              }}
            >
              <option value="imbox">Imbox</option>
              <option value="feed">The Feed</option>
              <option value="paper_trail">Paper Trail</option>
              <option value="blocked">Blockiert</option>
              <option value="pending">Screener</option>
            </select>
          </div>
        ))}
      </div>
    </div>
  );
};
