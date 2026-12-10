import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { api } from './api';
import type {
  ScreenerItem,
  SenderStatus,
  Summary,
  ThreadDetailResponse,
  ThreadSummary,
  User,
  ViewMode,
} from './types';
import { TopNav } from './components/TopNav';
import { ScreenerView } from './components/ScreenerView';
import { ThreadListView } from './components/ThreadListView';
import { ThreadDetailView } from './components/ThreadDetailView';
import { FloatingStacks } from './components/FloatingStacks';
import { FocusReplyView } from './components/FocusReplyView';
import { FilesView } from './components/FilesView';
import { ClipsView } from './components/ClipsView';
import { WorldView } from './components/WorldView';
import { SendersView } from './components/SendersView';
import { SettingsView } from './components/SettingsView';
import { ComposeModal } from './components/ComposeModal';
import { MergeModal } from './components/MergeModal';

const EMPTY_SUMMARY: Summary = {
  screenerPending: 0,
  imboxUnseen: 0,
  imboxTotal: 0,
  feedUnseen: 0,
  paperTrailTotal: 0,
  replyLaterCount: 0,
  setAsideCount: 0,
  spyPixelsBlockedTotal: 0,
};

export const App: React.FC = () => {
  const [user, setUser] = useState<User | null>(null);
  const [authState, setAuthState] = useState<'loading' | 'authed' | 'unauthed'>('loading');
  const [oidcInfo, setOidcInfo] = useState({ enabled: false, providerName: 'Cloudron' });
  const [demoMode, setDemoMode] = useState(false);

  // Login form state (for non-OIDC production auth)
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [loginError, setLoginError] = useState('');

  // App state
  const [view, setView] = useState<ViewMode>('imbox');
  const [summary, setSummary] = useState<Summary>(EMPTY_SUMMARY);
  const [screenerItems, setScreenerItems] = useState<ScreenerItem[]>([]);
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [replyLaterThreads, setReplyLaterThreads] = useState<ThreadSummary[]>([]);
  const [setAsideThreads, setSetAsideThreads] = useState<ThreadSummary[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [activeDetail, setActiveDetail] = useState<ThreadDetailResponse | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const [composeOpen, setComposeOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimer = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const bootstrap = useCallback(async () => {
    try {
      const me = await api.me();
      setUser(me.user);
      setDemoMode(me.cloudron.demoMode);
      setOidcInfo({
        enabled: me.cloudron.oidcEnabled,
        providerName: me.cloudron.providerName,
      });
      setAuthState('authed');
    } catch (err) {
      const e = err as { status?: number; data?: { oidcEnabled?: boolean; providerName?: string } };
      if (e.status === 401) {
        setOidcInfo({
          enabled: Boolean(e.data?.oidcEnabled),
          providerName: e.data?.providerName || 'Cloudron',
        });
        setAuthState('unauthed');
      }
    }
  }, []);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // Sync theme attribute
  useEffect(() => {
    if (user?.theme) {
      document.documentElement.dataset.theme = user.theme;
    }
  }, [user?.theme]);

  const refreshStacksAndSummary = useCallback(async () => {
    const [sum, rl, sa] = await Promise.all([
      api.summary(),
      api.threads('reply_later'),
      api.threads('set_aside'),
    ]);
    setSummary(sum);
    setReplyLaterThreads(rl.threads);
    setSetAsideThreads(sa.threads);
  }, []);

  const refreshCurrentView = useCallback(async () => {
    if (authState !== 'authed') return;
    await refreshStacksAndSummary();

    if (view === 'screener') {
      const res = await api.screener();
      setScreenerItems(res.items);
    } else if (
      view === 'imbox' ||
      view === 'feed' ||
      view === 'paper_trail' ||
      view === 'everything' ||
      view === 'sent' ||
      view === 'ignored'
    ) {
      const box = searchQuery.trim() ? 'everything' : view;
      const res = await api.threads(box, searchQuery.trim());
      setThreads(res.threads);
    }

    if (activeThreadId) {
      try {
        const detail = await api.threadDetail(activeThreadId);
        setActiveDetail(detail);
      } catch {
        setActiveThreadId(null);
        setActiveDetail(null);
      }
    }
  }, [authState, view, searchQuery, activeThreadId, refreshStacksAndSummary]);

  useEffect(() => {
    void refreshCurrentView();
  }, [refreshCurrentView]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [view, activeThreadId]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if (e.key === 'Escape') {
        if (composeOpen) setComposeOpen(false);
        else if (mergeOpen) setMergeOpen(false);
        else if (activeThreadId) {
          setActiveThreadId(null);
          setActiveDetail(null);
        }
        return;
      }

      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        setComposeOpen(true);
      } else if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === '1') {
        setActiveThreadId(null);
        setView('imbox');
      } else if (e.key === '2') {
        setActiveThreadId(null);
        setView('feed');
      } else if (e.key === '3') {
        setActiveThreadId(null);
        setView('paper_trail');
      } else if (e.key === '4') {
        setActiveThreadId(null);
        setView('screener');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [composeOpen, mergeOpen, activeThreadId]);

  const handleOpenThread = async (threadId: string) => {
    setActiveThreadId(threadId);
    const detail = await api.threadDetail(threadId);
    setActiveDetail(detail);
    if (!detail.thread.is_seen && detail.thread.box !== 'pending') {
      await api.patchThread(threadId, { is_seen: true });
      await refreshStacksAndSummary();
    }
  };

  const handleDecideSender = async (senderId: string, decision: SenderStatus) => {
    await api.decideSender(senderId, decision);
    const labels: Record<SenderStatus, string> = {
      imbox: 'Zugelassen → Imbox',
      feed: 'Zugelassen → The Feed',
      paper_trail: 'Zugelassen → Paper Trail',
      blocked: 'Absender blockiert',
      pending: 'Zurück im Screener',
    };
    showToast(labels[decision]);
    await refreshCurrentView();
  };

  const handleQuickPatch = async (
    threadId: string,
    patch: Record<string, unknown>,
    toastMsg?: string
  ) => {
    await api.patchThread(threadId, patch);
    if (toastMsg) showToast(toastMsg);
    await refreshCurrentView();
  };

  const handleToggleTheme = async () => {
    if (!user) return;
    const nextTheme = user.theme === 'dark' ? 'light' : 'dark';
    const res = await api.updateSettings({ theme: nextTheme });
    setUser(res.user);
  };

  const handleToggleLocale = async () => {
    if (!user) return;
    const nextLocale = user.locale === 'de' ? 'en' : 'de';
    const res = await api.updateSettings({ locale: nextLocale });
    setUser(res.user);
  };

  const handleSimulate = async (preset: 'new_person' | 'tracked_newsletter' | 'spam_cold') => {
    await api.simulateIncoming(preset);
    showToast('Neue Test-E-Mail eingetroffen → wartet im Screener!');
    setActiveThreadId(null);
    setView('screener');
    await refreshCurrentView();
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    try {
      await api.login(loginEmail, loginPass);
      await bootstrap();
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Anmeldung fehlgeschlagen');
    }
  };

  if (authState === 'loading') {
    return (
      <div className="login-shell">
        <div style={{ textAlign: 'center' }}>
          <div className="hoi-logo-mark" style={{ width: 48, height: 48, fontSize: 18, margin: '0 auto 12px' }}>
            HOI
          </div>
          <div style={{ color: 'var(--ink-muted)', fontWeight: 600 }}>HOI wird geladen…</div>
        </div>
      </div>
    );
  }

  if (authState === 'unauthed' || !user) {
    return (
      <div className="login-shell">
        <div className="login-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 18 }}>
            <span className="hoi-logo-mark">HOI</span>
            <span className="hoi-logo-text">HOI</span>
          </div>
          <h1 style={{ margin: '0 0 6px', fontSize: 22, fontWeight: 800 }}>Willkommen bei HOI</h1>
          <p style={{ margin: '0 0 22px', color: 'var(--ink-secondary)', fontSize: 14 }}>
            Ruhige, selbst gehostete E-Mail für Cloudron.
          </p>

          {oidcInfo.enabled && (
            <a
              href="/api/auth/oidc/login"
              className="btn btn-primary"
              style={{ width: '100%', marginBottom: 16 }}
            >
              <ShieldCheck size={16} /> Mit {oidcInfo.providerName} anmelden
            </a>
          )}

          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {loginError && <div className="badge badge-coral">{loginError}</div>}
            <div className="field">
              <label>E-Mail</label>
              <input
                type="email"
                required
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Passwort</label>
              <input
                type="password"
                required
                value={loginPass}
                onChange={(e) => setLoginPass(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
              Anmelden
            </button>
          </form>
        </div>
      </div>
    );
  }

  const isWide = Boolean(activeThreadId) || view === 'focus_reply';

  return (
    <>
      <TopNav
        user={user}
        summary={summary}
        view={view}
        searchQuery={searchQuery}
        demoMode={demoMode}
        onSelectView={(v) => {
          setActiveThreadId(null);
          setActiveDetail(null);
          setSearchQuery('');
          setView(v);
        }}
        onSearchChange={(q) => {
          setSearchQuery(q);
          if (activeThreadId) {
            setActiveThreadId(null);
            setActiveDetail(null);
          }
        }}
        onCompose={() => setComposeOpen(true)}
        onToggleTheme={handleToggleTheme}
        onToggleLocale={handleToggleLocale}
        onSimulate={handleSimulate}
        searchInputRef={searchInputRef}
      />

      <main className={`hoi-main ${isWide ? 'wide' : ''}`}>
        {activeThreadId && activeDetail ? (
          <ThreadDetailView
            detail={activeDetail}
            user={user}
            onBack={() => {
              setActiveThreadId(null);
              setActiveDetail(null);
            }}
            onRefresh={refreshCurrentView}
            onToast={showToast}
            onOpenMerge={() => setMergeOpen(true)}
          />
        ) : view === 'screener' ? (
          <ScreenerView
            items={screenerItems}
            locale={user.locale}
            onDecide={handleDecideSender}
            onOpenThread={handleOpenThread}
          />
        ) : view === 'focus_reply' ? (
          <FocusReplyView
            queue={replyLaterThreads}
            user={user}
            onExit={() => setView('imbox')}
            onDoneOne={refreshStacksAndSummary}
            onToast={showToast}
          />
        ) : view === 'files' ? (
          <FilesView locale={user.locale} onOpenThread={handleOpenThread} />
        ) : view === 'clips' ? (
          <ClipsView
            locale={user.locale}
            onOpenThread={handleOpenThread}
            onToast={showToast}
          />
        ) : view === 'world' ? (
          <WorldView locale={user.locale} onToast={showToast} />
        ) : view === 'senders' ? (
          <SendersView
            locale={user.locale}
            onChanged={refreshStacksAndSummary}
            onToast={showToast}
          />
        ) : view === 'settings' ? (
          <SettingsView onUserUpdated={setUser} onToast={showToast} />
        ) : (
          <ThreadListView
            view={view}
            threads={threads}
            summary={summary}
            locale={user.locale}
            searchQuery={searchQuery}
            onOpenThread={handleOpenThread}
            onQuickPatch={handleQuickPatch}
          />
        )}
      </main>

      {view !== 'focus_reply' && (
        <FloatingStacks
          replyLaterThreads={replyLaterThreads}
          setAsideThreads={setAsideThreads}
          locale={user.locale}
          onOpenThread={handleOpenThread}
          onLaunchFocusReply={() => {
            setActiveThreadId(null);
            setView('focus_reply');
          }}
          onRemoveReplyLater={(id) =>
            handleQuickPatch(id, { is_reply_later: false }, 'Aus „Später antworten“ entfernt')
          }
          onRemoveSetAside={(id) =>
            handleQuickPatch(id, { is_set_aside: false }, 'Aus „Zurückgestellt“ entfernt')
          }
        />
      )}

      {composeOpen && (
        <ComposeModal
          locale={user.locale}
          onClose={() => setComposeOpen(false)}
          onSent={(msg) => {
            showToast(msg);
            void refreshCurrentView();
          }}
        />
      )}

      {mergeOpen && activeDetail && (
        <MergeModal
          targetThreadId={activeDetail.thread.id}
          targetSubject={activeDetail.thread.subject}
          onClose={() => setMergeOpen(false)}
          onMerged={() => {
            showToast('Threads zusammengeführt!');
            void refreshCurrentView();
          }}
        />
      )}

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
};
