import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Mail, ShieldCheck, X } from 'lucide-react';
import { api } from './api';
import type {
  AttachmentItem,
  CloudronEmailAddonInfo,
  MailAccount,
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
import { PaperStacksDock } from './components/PaperStacksDock';
import { FocusReplyView } from './components/FocusReplyView';
import { CalendarView } from './components/CalendarView';
import { FilesView } from './components/FilesView';
import { ClipsView } from './components/ClipsView';
import { WorldView } from './components/WorldView';
import { SendersView } from './components/SendersView';
import { SettingsView } from './components/SettingsView';
import { ComposeModal } from './components/ComposeModal';
import { MergeModal } from './components/MergeModal';
import { CommandPalette } from './components/CommandPalette';
import { ShortcutsModal } from './components/ShortcutsModal';
import { FilePreviewModal } from './components/FilePreviewModal';
import { SelectionClipPopover } from './components/SelectionClipPopover';

const EMPTY_SUMMARY: Summary = {
  screenerPending: 0,
  imboxUnseen: 0,
  imboxTotal: 0,
  feedUnseen: 0,
  paperTrailTotal: 0,
  replyLaterCount: 0,
  setAsideCount: 0,
  bubbleUpScheduledCount: 0,
  bubbledUpCount: 0,
  spyPixelsBlockedTotal: 0,
};

interface ToastState {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryLabel?: string;
  onSecondary?: () => void;
}

export const App: React.FC = () => {
  const [user, setUser] = useState<User | null>(null);
  const [accounts, setAccounts] = useState<MailAccount[]>([]);
  const [authState, setAuthState] = useState<'loading' | 'authed' | 'unauthed'>('loading');
  const [oidcInfo, setOidcInfo] = useState({
    enabled: false,
    providerName: 'Cloudron',
    isCloudron: false,
  });
  const [cloudronEmailAddon, setCloudronEmailAddon] = useState<CloudronEmailAddonInfo | null>(null);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [demoMode, setDemoMode] = useState(false);

  const [loginEmail, setLoginEmail] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [loginError, setLoginError] = useState('');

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
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [previewFile, setPreviewFile] = useState<AttachmentItem | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const toastTimer = useRef<number | null>(null);
  const pendingSendTimer = useRef<number | null>(null);
  const pendingSendCommitRef = useRef<(() => Promise<void>) | null>(null);
  const gPressedAt = useRef<number>(0);

  const showToast = useCallback(
    (
      message: string,
      opts?: {
        actionLabel?: string;
        onAction?: () => void;
        secondaryLabel?: string;
        onSecondary?: () => void;
        durationMs?: number;
      }
    ) => {
      setToast({
        message,
        actionLabel: opts?.actionLabel,
        onAction: opts?.onAction,
        secondaryLabel: opts?.secondaryLabel,
        onSecondary: opts?.onSecondary,
      });
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
      toastTimer.current = window.setTimeout(() => setToast(null), opts?.durationMs ?? 3600);
    },
    []
  );

  const bootstrap = useCallback(async () => {
    try {
      const me = await api.me();
      setUser(me.user);
      setAccounts(me.accounts || []);
      setDemoMode(me.cloudron.demoMode);
      setCloudronEmailAddon(me.cloudron.emailAddon || null);
      setOidcInfo({
        enabled: me.cloudron.oidcEnabled,
        providerName: me.cloudron.providerName,
        isCloudron: me.cloudron.isCloudron,
      });
      setAuthState('authed');
    } catch (err) {
      const e = err as {
        status?: number;
        data?: { oidcEnabled?: boolean; providerName?: string; isCloudron?: boolean };
      };
      if (e.status === 401) {
        setOidcInfo({
          enabled: Boolean(e.data?.oidcEnabled),
          providerName: e.data?.providerName || 'Cloudron',
          isCloudron: Boolean(e.data?.isCloudron),
        });
        setAuthState('unauthed');
      }
    }
  }, []);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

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
      view === 'bubble_up' ||
      view === 'reply_later' ||
      view === 'set_aside' ||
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

  // Global keyboard shortcuts (1-6, g+s, Cmd/Ctrl+K, /, ?, c, Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }

      const tag = (e.target as HTMLElement)?.tagName;
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if (e.key === 'Escape') {
        if (previewFile) setPreviewFile(null);
        else if (paletteOpen) setPaletteOpen(false);
        else if (shortcutsOpen) setShortcutsOpen(false);
        else if (composeOpen) setComposeOpen(false);
        else if (mergeOpen) setMergeOpen(false);
        else if (activeThreadId) {
          setActiveThreadId(null);
          setActiveDetail(null);
        }
        return;
      }

      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((s) => !s);
        return;
      }

      if (e.key === '/') {
        e.preventDefault();
        setPaletteOpen(true);
        return;
      }

      if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        setComposeOpen(true);
        return;
      }

      if (e.key === 'g' || e.key === 'G') {
        gPressedAt.current = Date.now();
        return;
      }

      if ((e.key === 's' || e.key === 'S') && Date.now() - gPressedAt.current < 900) {
        e.preventDefault();
        gPressedAt.current = 0;
        setActiveThreadId(null);
        setView('screener');
        return;
      }

      if ((e.key === 'c' || e.key === 'C') && Date.now() - gPressedAt.current < 900) {
        e.preventDefault();
        gPressedAt.current = 0;
        setActiveThreadId(null);
        setView('calendar');
        return;
      }

      // Skip number navigation while inside The Screener so numeric shortcuts don't leave it accidentally
      if (view === 'screener') return;

      const numMap: Record<string, ViewMode> = {
        '1': 'imbox',
        '2': 'feed',
        '3': 'paper_trail',
        '4': 'reply_later',
        '5': 'set_aside',
        '6': 'bubble_up',
        '7': 'calendar',
      };
      if (numMap[e.key]) {
        e.preventDefault();
        setActiveThreadId(null);
        setView(numMap[e.key]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [composeOpen, mergeOpen, paletteOpen, shortcutsOpen, previewFile, activeThreadId, view]);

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
    showToast(labels[decision], {
      actionLabel: decision !== 'pending' ? 'Rückgängig' : undefined,
      onAction: async () => {
        await api.decideSender(senderId, 'pending');
        setToast(null);
        await refreshCurrentView();
      },
      durationMs: 4500,
    });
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

  const handleBulkPatch = async (
    threadIds: string[],
    patch: Record<string, unknown>,
    toastMsg?: string
  ) => {
    await api.bulkPatchThreads(threadIds, patch);
    if (toastMsg) showToast(`${toastMsg} (${threadIds.length})`);
    await refreshCurrentView();
  };

  const handleMergeTwo = async (targetId: string, sourceId: string) => {
    await api.mergeThread(targetId, sourceId);
    showToast('2 Threads zusammengeführt');
    await refreshCurrentView();
  };

  // Undo Send: 3.5s grace window with instant "Rückgängig" and "Jetzt senden"
  const handleQueueSend = useCallback(
    (
      payload: {
        to: string;
        cc?: string;
        subject: string;
        body: string;
        fromAccountId?: string;
        threadId?: string;
        inReplyTo?: string;
        clearReplyLater?: boolean;
        files?: File[];
      },
      successMsg: string
    ) => {
      // Flush any previous pending send immediately
      if (pendingSendTimer.current && pendingSendCommitRef.current) {
        window.clearTimeout(pendingSendTimer.current);
        void pendingSendCommitRef.current();
      }

      const commit = async () => {
        pendingSendTimer.current = null;
        pendingSendCommitRef.current = null;
        try {
          const res = await api.sendMessage(payload);
          showToast(res.warning || successMsg);
          await refreshCurrentView();
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Fehler beim Senden');
        }
      };

      pendingSendCommitRef.current = commit;
      pendingSendTimer.current = window.setTimeout(() => {
        void commit();
      }, 3500);

      showToast(`Sende an ${payload.to}…`, {
        actionLabel: 'Rückgängig',
        onAction: () => {
          if (pendingSendTimer.current) {
            window.clearTimeout(pendingSendTimer.current);
            pendingSendTimer.current = null;
            pendingSendCommitRef.current = null;
          }
          if (!payload.threadId) {
            localStorage.setItem(
              'hoi_compose_draft_v1',
              JSON.stringify({
                to: payload.to,
                cc: payload.cc || '',
                subject: payload.subject,
                body: payload.body,
              })
            );
            setComposeOpen(true);
          }
          showToast('Versand abgebrochen – Entwurf wiederhergestellt');
        },
        secondaryLabel: 'Jetzt senden',
        onSecondary: () => {
          if (pendingSendTimer.current) {
            window.clearTimeout(pendingSendTimer.current);
          }
          void commit();
        },
        durationMs: 3600,
      });
    },
    [refreshCurrentView, showToast]
  );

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

  const handleLogout = async () => {
    const res = await api.logout();
    if (res.logoutUrl) {
      window.location.href = res.logoutUrl;
      return;
    }
    setUser(null);
    setAccounts([]);
    setAuthState('unauthed');
  };

  const handleSimulate = async (preset: 'new_person' | 'tracked_newsletter' | 'spam_cold') => {
    await api.simulateIncoming(preset);
    showToast('Neue Test-E-Mail zugestellt → wartet im Screener');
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
          <div className="hoi-logo-mark" style={{ width: 44, height: 44, fontSize: 16, margin: '0 auto 12px' }}>
            HOI
          </div>
          <div style={{ color: 'var(--ink-3)', fontWeight: 500, fontSize: 14 }}>HOI wird geöffnet…</div>
        </div>
      </div>
    );
  }

  if (authState === 'unauthed' || !user) {
    const localLoginForm = (
      <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {loginError && <div className="badge badge-clay">{loginError}</div>}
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
    );

    return (
      <div className="login-shell">
        <div className="login-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 18 }}>
            <span className="hoi-logo-mark">HOI</span>
            <span style={{ fontWeight: 800, fontSize: 19, letterSpacing: '-0.03em' }}>HOI</span>
          </div>
          <h1 style={{ margin: '0 0 6px', fontSize: 21, fontWeight: 700 }}>Willkommen bei HOI</h1>
          <p style={{ margin: '0 0 20px', color: 'var(--ink-2)', fontSize: 14, lineHeight: 1.5 }}>
            Ruhige, selbst gehostete E-Mail & Kalender für Cloudron. Melde dich mit deinem
            Cloudron-Konto an, um auf deine zugeteilten Postfächer zuzugreifen.
          </p>

          {oidcInfo.enabled ? (
            <>
              <a
                href="/api/auth/oidc/login"
                className="btn btn-primary"
                style={{ width: '100%', marginBottom: 14 }}
              >
                <ShieldCheck size={15} /> Mit {oidcInfo.providerName} anmelden (OIDC)
              </a>
              {!oidcInfo.isCloudron && (
                <details style={{ marginTop: 8 }}>
                  <summary
                    style={{
                      cursor: 'pointer',
                      fontSize: 12.5,
                      color: 'var(--ink-3)',
                      marginBottom: 10,
                    }}
                  >
                    Lokale Anmeldung
                  </summary>
                  {localLoginForm}
                </details>
              )}
            </>
          ) : (
            localLoginForm
          )}
        </div>
      </div>
    );
  }

  const isDark = user.theme === 'dark';

  // Full-screen distraction-free Focus & Reply desk mode
  if (view === 'focus_reply') {
    return (
      <>
        <FocusReplyView
          queue={replyLaterThreads}
          user={user}
          onExit={() => setView('imbox')}
          onDoneOne={refreshStacksAndSummary}
          onToast={(m) => showToast(m)}
        />
        {toast && (
          <div className="toast" role="status">
            <span>{toast.message}</span>
          </div>
        )}
      </>
    );
  }

  const isEditorial = !activeThreadId && view === 'feed';
  const isCalendarWide = !activeThreadId && view === 'calendar';

  return (
    <>
      <TopNav
        user={user}
        summary={summary}
        view={view}
        searchQuery={searchQuery}
        demoMode={demoMode}
        showLogout={oidcInfo.enabled || !demoMode}
        onSelectView={(v) => {
          setActiveThreadId(null);
          setActiveDetail(null);
          setSearchQuery('');
          setView(v);
        }}
        onOpenPalette={() => setPaletteOpen(true)}
        onClearSearch={() => setSearchQuery('')}
        onCompose={() => setComposeOpen(true)}
        onToggleTheme={handleToggleTheme}
        onToggleLocale={handleToggleLocale}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onLogout={() => void handleLogout()}
        onSimulate={handleSimulate}
      />

      <main
        className={`hoi-main ${isEditorial ? 'editorial' : ''} ${
          isCalendarWide ? 'calendar-wide' : ''
        }`}
      >
        {cloudronEmailAddon?.enabled &&
          accounts.length === 0 &&
          view !== 'settings' &&
          !bannerDismissed && (
            <div
              className="sheet"
              style={{
                padding: '13px 16px',
                marginBottom: 18,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
                borderColor: 'var(--cobalt)',
                background: 'var(--cobalt-wash)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13.5 }}>
                <Mail size={16} color="var(--cobalt)" />
                <span>
                  <strong>Willkommen, {user.display_name}!</strong> Verbinde jetzt deine in Cloudron
                  zugeteilten Postfächer (z. B. <code>{user.email}</code>), um E-Mails abzurufen und
                  zu senden.
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-primary btn-xs"
                  onClick={() => {
                    setActiveThreadId(null);
                    setView('settings');
                  }}
                >
                  Postfächer verbinden
                </button>
                <button
                  type="button"
                  className="btn btn-icon btn-ghost"
                  aria-label="Hinweis schliessen"
                  onClick={() => setBannerDismissed(true)}
                >
                  <X size={13} />
                </button>
              </div>
            </div>
          )}

        {activeThreadId && activeDetail ? (
          <ThreadDetailView
            detail={activeDetail}
            user={user}
            isDark={isDark}
            onBack={() => {
              setActiveThreadId(null);
              setActiveDetail(null);
            }}
            onRefresh={refreshCurrentView}
            onToast={(m) => showToast(m)}
            onQueueSend={handleQueueSend}
            onOpenMerge={() => setMergeOpen(true)}
            onPreviewFile={(f) => setPreviewFile(f)}
            onOpenCalendar={() => {
              setActiveThreadId(null);
              setActiveDetail(null);
              setView('calendar');
            }}
          />
        ) : view === 'calendar' ? (
          <CalendarView
            locale={user.locale}
            onOpenThread={handleOpenThread}
            onToast={(m) => showToast(m)}
          />
        ) : view === 'screener' ? (
          <ScreenerView
            items={screenerItems}
            locale={user.locale}
            isDark={isDark}
            onDecide={handleDecideSender}
            onOpenThread={handleOpenThread}
          />
        ) : view === 'files' ? (
          <FilesView
            locale={user.locale}
            onOpenThread={handleOpenThread}
            onPreviewFile={(f) => setPreviewFile(f)}
          />
        ) : view === 'clips' ? (
          <ClipsView
            locale={user.locale}
            onOpenThread={handleOpenThread}
            onToast={(m) => showToast(m)}
          />
        ) : view === 'world' ? (
          <WorldView locale={user.locale} onToast={(m) => showToast(m)} />
        ) : view === 'senders' ? (
          <SendersView
            locale={user.locale}
            isDark={isDark}
            onChanged={refreshStacksAndSummary}
            onToast={(m) => showToast(m)}
          />
        ) : view === 'settings' ? (
          <SettingsView
            onUserUpdated={setUser}
            onAccountsChanged={() => void bootstrap()}
            onToast={(m) => showToast(m)}
          />
        ) : (
          <ThreadListView
            view={view}
            threads={threads}
            summary={summary}
            locale={user.locale}
            isDark={isDark}
            searchQuery={searchQuery}
            onOpenThread={handleOpenThread}
            onQuickPatch={handleQuickPatch}
            onBulkPatch={handleBulkPatch}
            onMergeTwo={handleMergeTwo}
            onPreviewFile={(f) => setPreviewFile(f)}
            onLaunchFocusReply={() => {
              setActiveThreadId(null);
              setView('focus_reply');
            }}
            onSelectView={(v) => {
              setActiveThreadId(null);
              setView(v);
            }}
          />
        )}
      </main>

      <PaperStacksDock
        replyLaterThreads={replyLaterThreads}
        setAsideThreads={setAsideThreads}
        locale={user.locale}
        onOpenThread={handleOpenThread}
        onOpenFullStack={(stackView) => {
          setActiveThreadId(null);
          setView(stackView);
        }}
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
        onOpenPalette={() => setPaletteOpen(true)}
        onCompose={() => setComposeOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      <SelectionClipPopover onClipped={(m) => showToast(m)} />

      {paletteOpen && (
        <CommandPalette
          user={user}
          initialQuery={searchQuery}
          onClose={() => setPaletteOpen(false)}
          onNavigate={(v) => {
            setActiveThreadId(null);
            setActiveDetail(null);
            setSearchQuery('');
            setView(v);
          }}
          onOpenThread={handleOpenThread}
          onCompose={() => setComposeOpen(true)}
          onToggleTheme={handleToggleTheme}
          onToggleLocale={handleToggleLocale}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          onApplySearchFilter={(q) => {
            setActiveThreadId(null);
            setView('everything');
            setSearchQuery(q);
          }}
        />
      )}

      {shortcutsOpen && (
        <ShortcutsModal locale={user.locale} onClose={() => setShortcutsOpen(false)} />
      )}

      {previewFile && (
        <FilePreviewModal file={previewFile} onClose={() => setPreviewFile(null)} />
      )}

      {composeOpen && (
        <ComposeModal
          locale={user.locale}
          accounts={accounts}
          onClose={() => setComposeOpen(false)}
          onQueueSend={handleQueueSend}
        />
      )}

      {mergeOpen && activeDetail && (
        <MergeModal
          targetThreadId={activeDetail.thread.id}
          targetSubject={activeDetail.thread.subject}
          onClose={() => setMergeOpen(false)}
          onMerged={() => {
            showToast('Threads zusammengeführt');
            void refreshCurrentView();
          }}
        />
      )}

      {toast && (
        <div className="toast" role="status">
          <span>{toast.message}</span>
          {toast.actionLabel && toast.onAction && (
            <button type="button" className="toast-action" onClick={toast.onAction}>
              {toast.actionLabel}
            </button>
          )}
          {toast.secondaryLabel && toast.onSecondary && (
            <button type="button" className="toast-action" onClick={toast.onSecondary}>
              {toast.secondaryLabel}
            </button>
          )}
        </div>
      )}
    </>
  );
};
