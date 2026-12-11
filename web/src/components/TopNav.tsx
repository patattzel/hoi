import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  BellRing,
  BookOpen,
  Calendar,
  Clock,
  Columns2,
  FileText,
  Globe,
  Hourglass,
  Inbox,
  Keyboard,
  Layers,
  LogOut,
  Menu,
  PenSquare,
  Receipt,
  Scissors,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Users,
  VolumeX, Trash2,
} from 'lucide-react';
import type { LayoutMode, Summary, ThemeId, User, ViewMode } from '../types';
import { strings, THEME_META } from '../i18n';
import { HoiLogo } from './HoiBrand';

interface TopNavProps {
  user: User;
  summary: Summary;
  view: ViewMode;
  searchQuery: string;
  demoMode: boolean;
  layoutMode: LayoutMode;
  showLogout?: boolean;
  onSelectView: (v: ViewMode) => void;
  onOpenPalette: () => void;
  onClearSearch: () => void;
  onCompose: () => void;
  onToggleTheme: () => void;
  onSetTheme: (theme: ThemeId) => void;
  onToggleLayout: () => void;
  onToggleLocale: () => void;
  onOpenShortcuts: () => void;
  onLogout?: () => void;
  onSimulate: (preset: 'new_person' | 'tracked_newsletter' | 'spam_cold') => void;
}

export const TopNav: React.FC<TopNavProps> = ({
  user,
  summary,
  view,
  searchQuery,
  demoMode,
  layoutMode,
  showLogout,
  onSelectView,
  onOpenPalette,
  onClearSearch,
  onCompose,
  onSetTheme,
  onToggleLayout,
  onToggleLocale,
  onOpenShortcuts,
  onLogout,
  onSimulate,
}) => {
  const t = strings[user.locale];
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const go = (v: ViewMode) => {
    setMenuOpen(false);
    onSelectView(v);
  };

  return (
    <header className="hoi-nav">
      <div className="hoi-nav-inner">
        <div className="hoi-brand-group">
          <button
            id="nav-logo"
            type="button"
            className="hoi-logo-btn"
            onClick={() => onSelectView('imbox')}
            title={t.imbox}
          >
            <HoiLogo size={30} showWordmark />
          </button>

          <button
            id="nav-screener"
            type="button"
            className={`screener-pill ${summary.screenerPending > 0 ? 'has-pending' : ''} ${
              view === 'screener' ? 'active' : ''
            }`}
            onClick={() => onSelectView('screener')}
          >
            <ShieldCheck size={14} />
            <span>{t.screener}</span>
            {summary.screenerPending > 0 && (
              <span className="pill-count">{summary.screenerPending}</span>
            )}
          </button>
        </div>

        {/* Clean 4 primary spaces — Imbox, The Feed, Paper Trail, Kalender */}
        <nav className="hoi-nav-tabs" aria-label="Postfach-Bereiche">
          <button
            id="nav-imbox"
            type="button"
            className={`nav-tab ${view === 'imbox' ? 'active' : ''}`}
            onClick={() => onSelectView('imbox')}
          >
            <Inbox size={14} />
            <span>{t.imbox}</span>
            {summary.imboxUnseen > 0 && <span className="tab-badge">{summary.imboxUnseen}</span>}
          </button>

          <button
            id="nav-feed"
            type="button"
            className={`nav-tab ${view === 'feed' ? 'active' : ''}`}
            onClick={() => onSelectView('feed')}
          >
            <BookOpen size={14} />
            <span>{t.feed}</span>
          </button>

          <button
            id="nav-paper-trail"
            type="button"
            className={`nav-tab ${view === 'paper_trail' ? 'active' : ''}`}
            onClick={() => onSelectView('paper_trail')}
          >
            <Receipt size={14} />
            <span>{t.paperTrail}</span>
          </button>

          <button
            id="nav-calendar"
            type="button"
            className={`nav-tab ${view === 'calendar' ? 'active' : ''}`}
            onClick={() => onSelectView('calendar')}
          >
            <Calendar size={14} />
            <span>{t.calendar}</span>
          </button>
        </nav>

        <div className="hoi-nav-actions">
          <button
            id="btn-search-palette"
            aria-label={searchQuery ? (user.locale === "de" ? "Suche löschen" : "Clear search") : t.searchTrigger}
            type="button"
            className={`search-trigger ${searchQuery ? 'has-query' : ''}`}
            onClick={() => (searchQuery ? onClearSearch() : onOpenPalette())}
            title={searchQuery ? 'Suchfilter zurücksetzen' : 'Suchen & Springen (⌘K)'}
          >
            <span className="search-trigger-left">
              <Search size={13} />
              <span>{searchQuery ? `„${searchQuery}“` : t.searchTrigger}</span>
            </span>
            <kbd>{searchQuery ? '×' : '⌘K'}</kbd>
          </button>

          <button
            id="btn-compose"
            aria-label={t.compose}
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onCompose}
          >
            <PenSquare size={14} />
            <span>{t.compose}</span>
          </button>

          <div className="dropdown-wrap" ref={menuRef}>
            <button
              id="btn-hoi-menu"
              type="button"
              className="btn btn-icon"
              aria-label="HOI Menü"
              onClick={() => setMenuOpen((o) => !o)}
            >
              <Menu size={15} />
            </button>

            {menuOpen && (
              <div className="hoi-launcher-menu">
                <div className="launcher-grid">
                  <button
                    type="button"
                    className={`launcher-item ${view === 'imbox' ? 'active' : ''}`}
                    onClick={() => go('imbox')}
                  >
                    <span className="launcher-item-left">
                      <Inbox size={14} /> {t.imbox}
                    </span>
                    <kbd>1</kbd>
                  </button>
                  <button
                    type="button"
                    className={`launcher-item ${view === 'reply_later' ? 'active' : ''}`}
                    onClick={() => go('reply_later')}
                  >
                    <span className="launcher-item-left">
                      <Clock size={14} /> {t.replyLater}
                    </span>
                    <kbd>4</kbd>
                  </button>
                  <button
                    type="button"
                    className={`launcher-item ${view === 'feed' ? 'active' : ''}`}
                    onClick={() => go('feed')}
                  >
                    <span className="launcher-item-left">
                      <BookOpen size={14} /> {t.feed}
                    </span>
                    <kbd>2</kbd>
                  </button>
                  <button
                    type="button"
                    className={`launcher-item ${view === 'set_aside' ? 'active' : ''}`}
                    onClick={() => go('set_aside')}
                  >
                    <span className="launcher-item-left">
                      <Layers size={14} /> {t.setAside}
                    </span>
                    <kbd>5</kbd>
                  </button>
                  <button
                    type="button"
                    className={`launcher-item ${view === 'paper_trail' ? 'active' : ''}`}
                    onClick={() => go('paper_trail')}
                  >
                    <span className="launcher-item-left">
                      <Receipt size={14} /> {t.paperTrail}
                    </span>
                    <kbd>3</kbd>
                  </button>
                  <button
                    id="menu-bubble-up"
                    type="button"
                    className={`launcher-item ${view === 'bubble_up' ? 'active' : ''}`}
                    onClick={() => go('bubble_up')}
                  >
                    <span className="launcher-item-left">
                      <BellRing size={14} /> {t.bubbleUpView}
                    </span>
                    <kbd>6</kbd>
                  </button>
                  <button
                    id="menu-calendar"
                    type="button"
                    className={`launcher-item ${view === 'calendar' ? 'active' : ''}`}
                    onClick={() => go('calendar')}
                  >
                    <span className="launcher-item-left">
                      <Calendar size={14} /> {t.calendar}
                    </span>
                    <kbd>7</kbd>
                  </button>
                  <button
                    id="menu-waiting-on"
                    type="button"
                    className={`launcher-item ${view === 'waiting_on' ? 'active' : ''}`}
                    onClick={() => go('waiting_on')}
                  >
                    <span className="launcher-item-left">
                      <Hourglass size={14} /> {t.waitingOn}
                      {summary.waitingOnCount > 0 && (
                        <span className="pill-count">{summary.waitingOnCount}</span>
                      )}
                    </span>
                    <kbd>8</kbd>
                  </button>
                </div>

                <div className="launcher-sep" />

                <div className="launcher-grid">
                  <button
                    id="menu-files"
                    type="button"
                    className={`launcher-item ${view === 'files' ? 'active' : ''}`}
                    onClick={() => go('files')}
                  >
                    <span className="launcher-item-left">
                      <FileText size={14} /> {t.files}
                    </span>
                  </button>
                  <button
                    id="menu-clips"
                    type="button"
                    className={`launcher-item ${view === 'clips' ? 'active' : ''}`}
                    onClick={() => go('clips')}
                  >
                    <span className="launcher-item-left">
                      <Scissors size={14} /> {t.clips}
                    </span>
                  </button>
                  <button
                    id="menu-world"
                    type="button"
                    className={`launcher-item ${view === 'world' ? 'active' : ''}`}
                    onClick={() => go('world')}
                  >
                    <span className="launcher-item-left">
                      <Globe size={14} /> {t.world}
                    </span>
                  </button>
                  <button
                    id="menu-senders"
                    type="button"
                    className={`launcher-item ${view === 'senders' ? 'active' : ''}`}
                    onClick={() => go('senders')}
                  >
                    <span className="launcher-item-left">
                      <Users size={14} /> {t.senders}
                    </span>
                  </button>
                  <button
                    id="nav-everything"
                    type="button"
                    className={`launcher-item ${view === 'everything' ? 'active' : ''}`}
                    onClick={() => go('everything')}
                  >
                    <span className="launcher-item-left">
                      <Archive size={14} /> {t.everything}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`launcher-item ${view === 'sent' ? 'active' : ''}`}
                    onClick={() => go('sent')}
                  >
                    <span className="launcher-item-left">
                      <Send size={14} /> {t.sent}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`launcher-item ${view === 'ignored' ? 'active' : ''}`}
                    onClick={() => go('ignored')}
                  >
                    <span className="launcher-item-left">
                      <VolumeX size={14} /> {t.ignored}
                    </span>
                  </button>
                  <button type="button" id="menu-trash"
                    className={`launcher-item ${view === 'trash' ? 'active' : ''}`}
                    onClick={() => go('trash')}>
                    <span className="launcher-item-left"><Trash2 size={14} /> {t.trash}</span>
                  </button>
                  <button
                    id="menu-settings"
                    type="button"
                    className={`launcher-item ${view === 'settings' ? 'active' : ''}`}
                    onClick={() => go('settings')}
                  >
                    <span className="launcher-item-left">
                      <Settings size={14} /> {t.settings}
                    </span>
                  </button>
                </div>

                {demoMode && (
                  <>
                    <div className="launcher-sep" />
                    <div
                      style={{
                        padding: '2px 6px 6px',
                        fontSize: 11.5,
                        fontWeight: 600,
                        color: 'var(--ink-3)',
                      }}
                    >
                      {t.simulateMail}
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '0 4px' }}>
                      <button
                        type="button"
                        className="btn btn-xs"
                        onClick={() => {
                          setMenuOpen(false);
                          onSimulate('new_person');
                        }}
                      >
                        Neue Person
                      </button>
                      <button
                        type="button"
                        className="btn btn-xs"
                        onClick={() => {
                          setMenuOpen(false);
                          onSimulate('tracked_newsletter');
                        }}
                      >
                        Newsletter + Pixel
                      </button>
                      <button
                        type="button"
                        className="btn btn-xs"
                        onClick={() => {
                          setMenuOpen(false);
                          onSimulate('spam_cold');
                        }}
                      >
                        Cold-Mail
                      </button>
                    </div>
                  </>
                )}

                <div className="launcher-sep" />

                <div className="theme-swatch-strip" style={{ padding: '4px 6px 8px' }}>
                  {THEME_META.map((m) => (
                    <button
                      key={m.id}
                      id={`theme-swatch-${m.id}`}
                      type="button"
                      className={`theme-swatch-btn ${user.theme === m.id ? 'active' : ''}`}
                      onClick={() => onSetTheme(m.id)}
                      title={user.locale === 'de' ? m.labelDe : m.labelEn}
                    >
                      <span
                        className="theme-swatch-dot"
                        style={{
                          background: m.swatchBg,
                          ['--swatch-accent' as string]: m.swatchAccent,
                        }}
                      />
                      <span>{user.locale === 'de' ? m.labelDe : m.labelEn}</span>
                    </button>
                  ))}
                </div>

                <div className="launcher-footer">
                  <button
                    id="btn-toggle-layout"
                    type="button"
                    className="btn btn-xs btn-ghost"
                    onClick={() => {
                      setMenuOpen(false);
                      onToggleLayout();
                    }}
                    title="Split / Reading Desk (V)"
                  >
                    <Columns2 size={13} />
                    <span>{layoutMode === 'split' ? t.splitMode : t.deskMode}</span>
                    <kbd>V</kbd>
                  </button>

                  <button
                    type="button"
                    className="btn btn-xs btn-ghost"
                    onClick={() => {
                      setMenuOpen(false);
                      onToggleLocale();
                    }}
                  >
                    <Globe size={13} /> {user.locale.toUpperCase()}
                  </button>

                  <button
                    id="menu-shortcuts"
                    type="button"
                    className="btn btn-xs btn-ghost"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenShortcuts();
                    }}
                  >
                    <Keyboard size={13} /> <kbd>?</kbd>
                  </button>

                  {showLogout && onLogout && (
                    <button
                      type="button"
                      className="btn btn-xs btn-ghost"
                      title={user.locale === 'de' ? 'Ausloggen' : 'Sign out'}
                      onClick={() => {
                        setMenuOpen(false);
                        onLogout();
                      }}
                    >
                      <LogOut size={13} />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
