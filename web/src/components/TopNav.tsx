import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  Bell,
  BookOpen,
  FileText,
  Globe,
  Inbox,
  Menu,
  Moon,
  PenSquare,
  Receipt,
  Scissors,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Users,
  VolumeX,
} from 'lucide-react';
import type { Summary, User, ViewMode } from '../types';
import { strings } from '../i18n';

interface TopNavProps {
  user: User;
  summary: Summary;
  view: ViewMode;
  searchQuery: string;
  demoMode: boolean;
  onSelectView: (v: ViewMode) => void;
  onSearchChange: (q: string) => void;
  onCompose: () => void;
  onToggleTheme: () => void;
  onToggleLocale: () => void;
  onSimulate: (preset: 'new_person' | 'tracked_newsletter' | 'spam_cold') => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
}

export const TopNav: React.FC<TopNavProps> = ({
  user,
  summary,
  view,
  searchQuery,
  demoMode,
  onSelectView,
  onSearchChange,
  onCompose,
  onToggleTheme,
  onToggleLocale,
  onSimulate,
  searchInputRef,
}) => {
  const t = strings[user.locale];
  const [menuOpen, setMenuOpen] = useState(false);
  const [simOpen, setSimOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const simRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
      if (simRef.current && !simRef.current.contains(e.target as Node)) setSimOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  return (
    <header className="hoi-nav">
      <div className="hoi-nav-inner">
        <div className="hoi-brand-group">
          <button
            id="nav-logo"
            type="button"
            className="hoi-logo-btn"
            onClick={() => onSelectView('imbox')}
            title="HOI Imbox"
          >
            <span className="hoi-logo-mark">HOI</span>
          </button>

          <button
            id="nav-screener"
            type="button"
            className={`screener-pill ${summary.screenerPending > 0 ? 'has-pending' : ''} ${
              view === 'screener' ? 'active' : ''
            }`}
            onClick={() => onSelectView('screener')}
          >
            <ShieldCheck size={15} />
            <span>{t.screener}</span>
            {summary.screenerPending > 0 && (
              <span className="pill-count">{summary.screenerPending}</span>
            )}
          </button>
        </div>

        <nav className="hoi-nav-tabs" aria-label="Main Navigation">
          <button
            id="nav-imbox"
            type="button"
            className={`nav-tab ${view === 'imbox' ? 'active' : ''}`}
            onClick={() => onSelectView('imbox')}
          >
            <Inbox size={15} />
            <span>{t.imbox}</span>
            {summary.imboxUnseen > 0 && <span className="tab-badge">{summary.imboxUnseen}</span>}
          </button>

          <button
            id="nav-feed"
            type="button"
            className={`nav-tab ${view === 'feed' ? 'active' : ''}`}
            onClick={() => onSelectView('feed')}
          >
            <BookOpen size={15} />
            <span>{t.feed}</span>
            {summary.feedUnseen > 0 && <span className="tab-badge">{summary.feedUnseen}</span>}
          </button>

          <button
            id="nav-paper-trail"
            type="button"
            className={`nav-tab ${view === 'paper_trail' ? 'active' : ''}`}
            onClick={() => onSelectView('paper_trail')}
          >
            <Receipt size={15} />
            <span>{t.paperTrail}</span>
          </button>

          <button
            id="nav-everything"
            type="button"
            className={`nav-tab ${view === 'everything' ? 'active' : ''}`}
            onClick={() => onSelectView('everything')}
          >
            <Archive size={15} />
            <span>{t.everything}</span>
          </button>
        </nav>

        <div className="hoi-nav-actions">
          <div className="search-box">
            <Search size={14} />
            <input
              ref={searchInputRef}
              id="global-search"
              type="search"
              placeholder={t.searchPlaceholder}
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
            />
          </div>

          <button
            id="btn-compose"
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onCompose}
          >
            <PenSquare size={14} />
            <span>{t.compose}</span>
          </button>

          {demoMode && (
            <div className="dropdown-wrap" ref={simRef}>
              <button
                id="btn-simulate-menu"
                type="button"
                className="btn btn-icon"
                title={t.simulateMail}
                onClick={() => setSimOpen((s) => !s)}
              >
                <Sparkles size={15} />
              </button>
              {simOpen && (
                <div className="dropdown-menu">
                  <div
                    style={{
                      padding: '6px 10px',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      color: 'var(--ink-muted)',
                      textTransform: 'uppercase',
                    }}
                  >
                    {t.simulateMail}
                  </div>
                  <button
                    type="button"
                    className="dropdown-item"
                    onClick={() => {
                      setSimOpen(false);
                      onSimulate('new_person');
                    }}
                  >
                    <span className="dropdown-item-left">
                      <Bell size={14} /> Neue Person (→ Screener)
                    </span>
                  </button>
                  <button
                    type="button"
                    className="dropdown-item"
                    onClick={() => {
                      setSimOpen(false);
                      onSimulate('tracked_newsletter');
                    }}
                  >
                    <span className="dropdown-item-left">
                      <ShieldCheck size={14} /> Newsletter mit 2 Spy-Pixeln
                    </span>
                  </button>
                  <button
                    type="button"
                    className="dropdown-item"
                    onClick={() => {
                      setSimOpen(false);
                      onSimulate('spam_cold');
                    }}
                  >
                    <span className="dropdown-item-left">
                      <VolumeX size={14} /> Cold-Sales-Mail (→ Blockieren)
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="dropdown-wrap" ref={menuRef}>
            <button
              id="btn-hoi-menu"
              type="button"
              className="btn btn-icon"
              aria-label="HOI Menu"
              onClick={() => setMenuOpen((o) => !o)}
            >
              <Menu size={16} />
            </button>

            {menuOpen && (
              <div className="dropdown-menu">
                <button
                  id="menu-files"
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onSelectView('files');
                  }}
                >
                  <span className="dropdown-item-left">
                    <FileText size={15} /> {t.files}
                  </span>
                </button>
                <button
                  id="menu-clips"
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onSelectView('clips');
                  }}
                >
                  <span className="dropdown-item-left">
                    <Scissors size={15} /> {t.clips}
                  </span>
                </button>
                <button
                  id="menu-world"
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onSelectView('world');
                  }}
                >
                  <span className="dropdown-item-left">
                    <Globe size={15} /> {t.world}
                  </span>
                </button>
                <div className="dropdown-sep" />
                <button
                  id="menu-senders"
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onSelectView('senders');
                  }}
                >
                  <span className="dropdown-item-left">
                    <Users size={15} /> {t.senders}
                  </span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onSelectView('sent');
                  }}
                >
                  <span className="dropdown-item-left">
                    <Send size={15} /> {t.sent}
                  </span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onSelectView('ignored');
                  }}
                >
                  <span className="dropdown-item-left">
                    <VolumeX size={15} /> {t.ignored}
                  </span>
                </button>
                <div className="dropdown-sep" />
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onToggleTheme();
                  }}
                >
                  <span className="dropdown-item-left">
                    {user.theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
                    {user.theme === 'dark' ? 'Hell-Modus' : 'Dunkel-Modus'}
                  </span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onToggleLocale();
                  }}
                >
                  <span className="dropdown-item-left">
                    <Globe size={15} /> Sprache: {user.locale.toUpperCase()}
                  </span>
                </button>
                <button
                  id="menu-settings"
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onSelectView('settings');
                  }}
                >
                  <span className="dropdown-item-left">
                    <Settings size={15} /> {t.settings}
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
