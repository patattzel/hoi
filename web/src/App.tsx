import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Mail, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { api } from './api';
import type {
  AttachmentItem,
  CloudronEmailAddonInfo,
  LayoutMode,
  MailAccount,
  ScreenerItem,
  SenderStatus,
  Summary,
  ThemeId,
  ThreadDetailResponse,
  ThreadSummary,
  User,
  ViewMode,
} from './types';
import { isDarkTheme, THEME_META, strings } from './i18n';
import { HoiLogo, HoiMark } from './components/HoiBrand';
import { WhichKeyHud } from './components/WhichKeyHud';
import { SenderDossierModal } from './components/SenderDossierModal';
import { TopNav } from './components/TopNav';
import { MailboxSwitcher } from './components/MailboxSwitcher';
import type { StudioTab } from './components/CloudronMailboxStudio';
import { ScreenerView } from './components/ScreenerView';
import { ThreadListView } from './components/ThreadListView';
import { ThreadDetailView } from './components/ThreadDetailView';
import { PaperStacksDock } from './components/PaperStacksDock';
import { FocusReplyView } from './components/FocusReplyView';
import { ComposeModal } from './components/ComposeModal';
import { MergeModal } from './components/MergeModal';
import { CommandPalette } from './components/CommandPalette';
import { ShortcutsModal } from './components/ShortcutsModal';
import { FilePreviewModal } from './components/FilePreviewModal';
import { SelectionClipPopover } from './components/SelectionClipPopover';

const CalendarView = lazy(() =>
  import('./components/CalendarView').then((m) => ({ default: m.CalendarView }))
);
const FilesView = lazy(() =>
  import('./components/FilesView').then((m) => ({ default: m.FilesView }))
);
const ClipsView = lazy(() =>
  import('./components/ClipsView').then((m) => ({ default: m.ClipsView }))
);
const WorldView = lazy(() =>
  import('./components/WorldView').then((m) => ({ default: m.WorldView }))
);
const SendersView = lazy(() =>
  import('./components/SendersView').then((m) => ({ default: m.SendersView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);

const SPLIT_ELIGIBLE_VIEWS: ViewMode[] = [
  'imbox',
  'paper_trail',
  'reply_later',
  'set_aside',
  'waiting_on',
  'everything',
  'sent',
  'ignored',
];

const EMPTY_SUMMARY: Summary = {
  screenerPending: 0,
  imboxUnseen: 0,
  imboxTotal: 0,
  feedUnseen: 0,
  paperTrailTotal: 0,
  replyLaterCount: 0,
  setAsideCount: 0,
  waitingOnCount: 0,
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
  const [activeAccountId, setActiveAccountId] = useState<string>('all');
  const [syncingMail, setSyncingMail] = useState(false);
  const [authState, setAuthState] = useState<'loading' | 'authed' | 'unauthed'>('loading');
  const [oidcInfo, setOidcInfo] = useState({
    enabled: false,
    providerName: 'Cloudron',
    isCloudron: false,
  });
  const [cloudronStatus, setCloudronStatus] = useState<{
    needsOidcReauth: boolean;
    bridgeActive: boolean;
    bridgeError?: string;
  }>({ needsOidcReauth: false, bridgeActive: false });
  const [cloudronEmailAddon, setCloudronEmailAddon] = useState<CloudronEmailAddonInfo | null>(null);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [demoMode, setDemoMode] = useState(false);

  const [loginEmail, setLoginEmail] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [loginError, setLoginError] = useState('');

  const [view, setView] = useState<ViewMode>('imbox');
  const [settingsAccountId, setSettingsAccountId] = useState<string | undefined>(undefined);
  const [settingsStudioTab, setSettingsStudioTab] = useState<StudioTab>('identities');
  const [prefillSieveFilter, setPrefillSieveFilter] = useState<{
    senderEmail: string;
    accountId?: string;
  } | null>(null);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>(() => {
    try {
      return localStorage.getItem('hoi_layout_mode_v1') === 'split' ? 'split' : 'desk';
    } catch {
      return 'desk';
    }
  });
  const [summary, setSummary] = useState<Summary>(EMPTY_SUMMARY);
  const [screenerItems, setScreenerItems] = useState<ScreenerItem[]>([]);
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [replyLaterThreads, setReplyLaterThreads] = useState<ThreadSummary[]>([]);
  const [setAsideThreads, setSetAsideThreads] = useState<ThreadSummary[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [activeDetail, setActiveDetail] = useState<ThreadDetailResponse | null>(null);
  const [splitThreadId, setSplitThreadId] = useState<string | null>(null);
  const [splitDetail, setSplitDetail] = useState<ThreadDetailResponse | null>(null);
  const [initialFocusReply, setInitialFocusReply] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const [composeOpen, setComposeOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [gChordActive, setGChordActive] = useState(false);
  const [dossierSenderId, setDossierSenderId] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<AttachmentItem | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const toastTimer = useRef<number | null>(null);
  const pendingSendTimer = useRef<number | null>(null);
  const pendingSendCommitRef = useRef<(() => Promise<void>) | null>(null);
  const gChordTimer = useRef<number | null>(null);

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

  const handleToggleLayout = useCallback(() => {
    setLayoutMode((prev) => {
      const next: LayoutMode = prev === 'desk' ? 'split' : 'desk';
      try {
        localStorage.setItem('hoi_layout_mode_v1', next);
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const handleSetTheme = useCallback(async (theme: ThemeId) => {
    const res = await api.updateSettings({ theme });
    setUser(res.user);
  }, []);

  const handleCycleTheme = useCallback(async () => {
    if (!user) return;
    const ids = THEME_META.map((m) => m.id);
    const idx = ids.indexOf(user.theme);
    const nextTheme = ids[(idx + 1) % ids.length];
    const meta = THEME_META.find((m) => m.id === nextTheme);
    await handleSetTheme(nextTheme);
    if (meta) {
      showToast(`Theme: ${user.locale === 'de' ? meta.labelDe : meta.labelEn}`);
    }
  }, [user, handleSetTheme, showToast]);

  const handleToggleTheme = async () => {
    if (!user) return;
    const nextTheme: ThemeId = isDarkTheme(user.theme) ? 'light' : 'dark';
    await handleSetTheme(nextTheme);
  };

  const bootstrap = useCallback(async () => {
    try {
      const me = await api.me();
      setUser(me.user);
      const nextAccounts = me.accounts || [];
      setAccounts(nextAccounts);
      setActiveAccountId((prev) =>
        prev !== 'all' && !nextAccounts.some((a) => a.id === prev) ? 'all' : prev
      );
      setDemoMode(me.cloudron.demoMode);
      setCloudronEmailAddon(me.cloudron.emailAddon || null);
      setCloudronStatus({
        needsOidcReauth: Boolean(me.cloudron.needsOidcReauth),
        bridgeActive: Boolean(me.cloudron.bridgeActive),
        bridgeError: me.cloudron.bridgeError,
      });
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
      api.summary(activeAccountId),
      api.threads('reply_later', '', activeAccountId),
      api.threads('set_aside', '', activeAccountId),
    ]);
    setSummary(sum);
    setReplyLaterThreads(rl.threads);
    setSetAsideThreads(sa.threads);
  }, [activeAccountId]);

  const refreshCurrentView = useCallback(async () => {
    if (authState !== 'authed') return;
    await refreshStacksAndSummary();

    let loadedThreads: ThreadSummary[] | null = null;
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
      view === 'waiting_on' ||
      view === 'everything' ||
      view === 'sent' ||
      view === 'ignored' || view === 'trash'
    ) {
      const box = searchQuery.trim() ? 'everything' : view;
      const res = await api.threads(box, searchQuery.trim(), activeAccountId);
      setThreads(res.threads);
      loadedThreads = res.threads;
    }

    if (activeThreadId) {
      try {
        const detail = await api.threadDetail(activeThreadId);
        setActiveDetail(detail);
      } catch {
        setActiveThreadId(null);
        setActiveDetail(null);
      }
    } else if (
      layoutMode === 'split' &&
      SPLIT_ELIGIBLE_VIEWS.includes(view) &&
      loadedThreads
    ) {
      const targetId = loadedThreads.some((th) => th.id === splitThreadId)
        ? splitThreadId
        : loadedThreads[0]?.id || null;
      if (targetId) {
        try {
          const detail = await api.threadDetail(targetId);
          setSplitThreadId(targetId);
          setSplitDetail(detail);
        } catch {
          setSplitThreadId(null);
          setSplitDetail(null);
        }
      } else {
        setSplitThreadId(null);
        setSplitDetail(null);
      }
    }
  }, [
    authState,
    view,
    searchQuery,
    activeAccountId,
    activeThreadId,
    layoutMode,
    splitThreadId,
    refreshStacksAndSummary,
  ]);

  const bootstrapRef = useRef(bootstrap);
  const refreshCurrentViewRef = useRef(refreshCurrentView);
  bootstrapRef.current = bootstrap;
  refreshCurrentViewRef.current = refreshCurrentView;

  useEffect(() => {
    void refreshCurrentView();
  }, [refreshCurrentView]);

  useEffect(() => {
    if (authState !== 'authed' || typeof EventSource === 'undefined') return;
    const es = new EventSource('/api/events', { withCredentials: true });
    es.onmessage = (ev) => {
      try {
        const payload = JSON.parse(ev.data) as { type?: string };
        if (payload.type === 'accounts_updated') {
          void bootstrapRef.current();
          void refreshCurrentViewRef.current();
        } else if (payload.type === 'mail_sync' || payload.type === 'summary_updated') {
          void refreshCurrentViewRef.current();
        }
      } catch {
        // ignore keepalive / non-JSON frames
      }
    };
    return () => {
      es.close();
    };
  }, [authState]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [view, activeThreadId]);

  // Global keyboard shortcuts (1-8, G chord Which-Key HUD, V Split/Desk, Cmd/Ctrl+K, /, ?, c, Esc)
  useEffect(() => {
    const closeChord = () => {
      setGChordActive(false);
      if (gChordTimer.current) {
        window.clearTimeout(gChordTimer.current);
        gChordTimer.current = null;
      }
    };

    const navigateClean = (target: ViewMode) => {
      setActiveThreadId(null);
      setActiveDetail(null);
      setSearchQuery('');
      setInitialFocusReply(false);
      setView(target);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        closeChord();
        setPaletteOpen((open) => !open);
        return;
      }

      const tag = (e.target as HTMLElement)?.tagName;
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if (e.key === 'Escape') {
        if (dossierSenderId) setDossierSenderId(null);
        else if (gChordActive) closeChord();
        else if (previewFile) setPreviewFile(null);
        else if (paletteOpen) setPaletteOpen(false);
        else if (shortcutsOpen) setShortcutsOpen(false);
        else if (composeOpen) setComposeOpen(false);
        else if (mergeOpen) setMergeOpen(false);
        else if (activeThreadId) {
          setActiveThreadId(null);
          setActiveDetail(null);
          setInitialFocusReply(false);
        }
        return;
      }

      if (
        typing ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        dossierSenderId ||
        paletteOpen ||
        composeOpen ||
        mergeOpen ||
        shortcutsOpen
      ) {
        return;
      }

      if (gChordActive) {
        const key = e.key.toLowerCase();
        const chordNav: Record<string, ViewMode> = {
          i: 'imbox',
          f: 'feed',
          p: 'paper_trail',
          s: 'screener',
          c: 'calendar',
          r: 'reply_later',
          a: 'set_aside',
          w: 'waiting_on',
          b: 'bubble_up',
          d: 'files',
          x: 'clips',
        };
        if (chordNav[key]) {
          e.preventDefault();
          e.stopImmediatePropagation();
          closeChord();
          navigateClean(chordNav[key]);
          return;
        }
        if (key === 't') {
          e.preventDefault();
          e.stopImmediatePropagation();
          closeChord();
          void handleCycleTheme();
          return;
        }
        if (key === 'v') {
          e.preventDefault();
          e.stopImmediatePropagation();
          closeChord();
          handleToggleLayout();
          return;
        }
        closeChord();
      }

      if (e.key === '?') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setShortcutsOpen((s) => !s);
        return;
      }

      if (e.key === '/') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setPaletteOpen(true);
        return;
      }

      if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setComposeOpen(true);
        return;
      }

      if (e.key === 'g' || e.key === 'G') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setGChordActive(true);
        if (gChordTimer.current) window.clearTimeout(gChordTimer.current);
        gChordTimer.current = window.setTimeout(() => setGChordActive(false), 2200);
        return;
      }

      if ((e.key === 'v' || e.key === 'V') && !activeThreadId) {
        e.preventDefault();
        handleToggleLayout();
        return;
      }

      // Skip number navigation while inside The Screener so numeric 1-4 shortcuts decide without leaving
      if (view === 'screener') return;

      const numMap: Record<string, ViewMode> = {
        '1': 'imbox',
        '2': 'feed',
        '3': 'paper_trail',
        '4': 'reply_later',
        '5': 'set_aside',
        '6': 'bubble_up',
        '7': 'calendar',
        '8': 'waiting_on',
      };
      if (numMap[e.key]) {
        e.preventDefault();
        navigateClean(numMap[e.key]);
      }
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [
    composeOpen,
    mergeOpen,
    paletteOpen,
    shortcutsOpen,
    previewFile,
    activeThreadId,
    dossierSenderId,
    gChordActive,
    view,
    handleCycleTheme,
    handleToggleLayout,
  ]);

  const handleOpenThread = async (threadId: string, focusReply = false) => {
    setInitialFocusReply(focusReply);
    setActiveThreadId(threadId);
    const detail = await api.threadDetail(threadId);
    setActiveDetail(detail);
    if (!detail.thread.trashed_at && !detail.thread.is_seen && detail.thread.box !== 'pending') {
      await api.patchThread(threadId, { is_seen: true });
      await refreshStacksAndSummary();
    }
  };

  const handleSelectSplitThread = async (threadId: string) => {
    setSplitThreadId(threadId);
    const detail = await api.threadDetail(threadId);
    setSplitDetail(detail);
    if (!detail.thread.trashed_at && !detail.thread.is_seen && detail.thread.box !== 'pending') {
      await api.patchThread(threadId, { is_seen: true });
      await refreshCurrentView();
    }
  };

  const handleDecideSender = async (senderId: string, decision: SenderStatus) => {
    await api.decideSender(senderId, decision);
    const t = strings[user?.locale ?? 'de'];
    const labels: Record<SenderStatus, string> = {
      imbox: t.imbox,
      feed: t.feed,
      paper_trail: t.paperTrail,
      blocked: 'Absender blockiert',
      pending: t.screener,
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

  const moving = useRef(false);
  const [movingTrash, setMovingTrash] = useState(false);
  const activeRef = useRef(activeThreadId);
  activeRef.current = activeThreadId;

  const moveTrash = async (ids: string[], restore: boolean, undo = false) => {
    if (!ids.length || moving.current || !user) return;
    moving.current = true;
    setMovingTrash(true);
    const de = user.locale === 'de';
    const t = strings[user.locale];
    showToast(de ? 'Verschiebe…' : 'Moving…', { durationMs: 60000 });
    try {
      const { moved, failed } = await api.moveTrash(ids, restore);
      if (activeRef.current && moved.includes(activeRef.current)) {
        setActiveThreadId(null);
        setActiveDetail(null);
        setInitialFocusReply(false);
      }
      if (moved.length) setThreads(prev => prev.filter(th => !moved.includes(th.id)));
      const count = moved.length;
      const success = de
        ? `${count} ${count === 1 ? 'Unterhaltung' : 'Unterhaltungen'} ${restore ? 'wiederhergestellt' : 'im Papierkorb'}`
        : `${count} ${count === 1 ? 'conversation' : 'conversations'} ${restore ? 'restored' : 'moved to trash'}`;
      const error = de ? `${failed.length} nicht verschoben. Postfach prüfen.` : `${failed.length} failed. Check mailbox.`;
      showToast([count && success, failed.length && error].filter(Boolean).join(' · '), {
        durationMs: 10000,
        actionLabel: count && !undo ? t.undo : undefined,
        onAction: () => void moveTrash(moved, !restore, true),
      });
    } catch {
      showToast(de ? 'Verschieben nicht bestätigt. Bitte Postfach prüfen.' : 'Move not confirmed. Check mailbox.');
    } finally {
      moving.current = false;
      setMovingTrash(false);
      void refreshCurrentViewRef.current().catch(() => {});
    }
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

  const handleSyncNow = async () => {
    if (syncingMail) return;
    setSyncingMail(true);
    try {
      if (oidcInfo.isCloudron) {
        const res = await api.refreshCloudronMailboxes();
        await bootstrap();
        await refreshCurrentView();
        if (res.needsOidcReauth) {
          showToast(
            user?.locale === 'de'
              ? 'Cloudron-Login erneuern, um Postfächer abzurufen.'
              : 'Re-authenticate with Cloudron to sync mailboxes.'
          );
        } else if (res.bridgeError && res.syncedMessages === 0 && res.added === 0) {
          showToast(res.bridgeError);
        } else {
          showToast(
            user?.locale === 'de'
              ? `Synchronisiert (${res.syncedMessages} neue Nachrichten)`
              : `Synced (${res.syncedMessages} new messages)`
          );
        }
      } else {
        const res = await api.syncImap();
        await bootstrap();
        await refreshCurrentView();
        showToast(
          user?.locale === 'de'
            ? `IMAP synchronisiert (${res.synced} neu)`
            : `IMAP synced (${res.synced} new)`
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Sync fehlgeschlagen');
    } finally {
      setSyncingMail(false);
    }
  };

  const handleSearchImapArchive = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    showToast(
      user?.locale === 'de' ? 'Durchsuche IMAP-Serverarchiv…' : 'Searching IMAP archive…'
    );
    try {
      const res = await api.searchImap(trimmed, activeAccountId);
      setActiveThreadId(null);
      setActiveDetail(null);
      setView('everything');
      setSearchQuery(trimmed);
      setThreads(res.threads);
      showToast(
        user?.locale === 'de'
          ? `${res.threads.length} Treffer (${res.synced} vom Server nachgeladen)`
          : `${res.threads.length} results (${res.synced} fetched from server)`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'IMAP-Suche fehlgeschlagen');
    }
  };

  const handleOpenStudio = (accountId?: string, tab: StudioTab = 'identities') => {
    setSettingsAccountId(
      accountId || (activeAccountId !== 'all' ? activeAccountId : accounts[0]?.id)
    );
    setSettingsStudioTab(tab);
    setActiveThreadId(null);
    setActiveDetail(null);
    setView('settings');
  };

  const handleCreateSieveFilterFromSender = (
    senderEmail: string,
    accountId?: string | null
  ) => {
    setPrefillSieveFilter({ senderEmail, accountId: accountId || undefined });
    handleOpenStudio(accountId || undefined, 'sieve');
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
        fromAddress?: string;
        fromName?: string;
        threadId?: string;
        inReplyTo?: string;
        clearReplyLater?: boolean;
        markWaitingOn?: boolean;
        followUpDays?: number;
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
          } else {
            localStorage.setItem(`hoi_reply_draft_${payload.threadId}`, payload.body);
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
    showToast('Neue Test-E-Mail zugestellt → unter „Neue Absender“');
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
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}>
            <HoiMark size={48} />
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
          <div style={{ marginBottom: 18 }}>
            <HoiLogo
              size={38}
              showWordmark
              subtitle={oidcInfo.isCloudron ? 'Cloudron Mail & Calendar' : 'Swiss Mail & Calendar'}
            />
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

  const isDark = isDarkTheme(user.theme);

  // Full-screen distraction-free Focus & Reply desk mode
  if (view === 'focus_reply') {
    return (
      <>
        <FocusReplyView
          queue={replyLaterThreads}
          user={user}
          accounts={accounts}
          onExit={() => setView('imbox')}
          onDoneOne={refreshStacksAndSummary}
          onToast={(m) => showToast(m)}
          onQueueSend={handleQueueSend}
        />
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
  }

  const isEditorial = !activeThreadId && view === 'feed';
  const isCalendarWide = !activeThreadId && view === 'calendar';
  const isSplitActive =
    !activeThreadId && layoutMode === 'split' && SPLIT_ELIGIBLE_VIEWS.includes(view);

  return (
    <>
      <TopNav
        user={user}
        summary={summary}
        view={view}
        searchQuery={searchQuery}
        demoMode={demoMode}
        layoutMode={layoutMode}
        showLogout={oidcInfo.enabled || !demoMode}
        onSelectView={(v) => {
          setActiveThreadId(null);
          setActiveDetail(null);
          setInitialFocusReply(false);
          setSearchQuery('');
          setView(v);
        }}
        onOpenPalette={() => setPaletteOpen(true)}
        onClearSearch={() => setSearchQuery('')}
        onCompose={() => setComposeOpen(true)}
        onToggleTheme={handleToggleTheme}
        onSetTheme={(th) => void handleSetTheme(th)}
        onToggleLayout={handleToggleLayout}
        onToggleLocale={handleToggleLocale}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onLogout={() => void handleLogout()}
        onSimulate={handleSimulate}
      />

      <MailboxSwitcher
        accounts={accounts}
        activeAccountId={activeAccountId}
        perAccount={summary.perAccount}
        totalUnseen={summary.imboxUnseen}
        locale={user.locale}
        syncing={syncingMail}
        onSelectAccount={(id) => {
          setActiveThreadId(null);
          setActiveDetail(null);
          setActiveAccountId(id);
        }}
        onSyncNow={() => void handleSyncNow()}
        onOpenStudio={(accId) => handleOpenStudio(accId, 'identities')}
      />

      <main
        className={`hoi-main ${isEditorial ? 'editorial' : ''} ${
          isCalendarWide ? 'calendar-wide' : ''
        } ${isSplitActive ? 'split-active' : ''}`}
      >
        {view !== 'settings' &&
          !bannerDismissed &&
          (cloudronStatus.needsOidcReauth || cloudronStatus.bridgeError ||
            (cloudronEmailAddon?.enabled && accounts.length === 0)) && (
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
                borderColor: 'var(--accent)',
                background: 'var(--accent-soft)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13.5 }}>
                <Mail size={16} color="var(--accent)" />
                {cloudronStatus.bridgeError && !cloudronStatus.needsOidcReauth ? <span>{cloudronStatus.bridgeError}</span> : cloudronStatus.needsOidcReauth ? (
                  <span>
                    <strong>Cloudron-Verbindung erneuern:</strong> Melde dich kurz per Cloudron
                    OIDC neu an, damit HOI alle dir zugeteilten Postfächer, Aliase und Cloudron-Mail-Features
                    automatisch ohne Passwort synchronisiert.
                  </span>
                ) : (
                  <span>
                    <strong>Willkommen, {user.display_name}!</strong> Verbinde jetzt deine in
                    Cloudron zugeteilten Postfächer (z. B. <code>{user.email}</code>), um E-Mails
                    abzurufen und zu senden.
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                {cloudronStatus.bridgeError && !cloudronStatus.needsOidcReauth ? null : cloudronStatus.needsOidcReauth ? (
                  <a href="/api/auth/oidc/login" className="btn btn-primary btn-xs">
                    Mit Cloudron neu verbinden
                  </a>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    disabled={syncingMail}
                    onClick={() => void handleSyncNow()}
                  >
                    <RefreshCw size={12} className={syncingMail ? 'spin-icon' : ''} /> Jetzt
                    automatisch erkennen
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  onClick={() => {
                    setActiveThreadId(null);
                    setView('settings');
                  }}
                >
                  Einstellungen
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
            onTrash={moveTrash} movingTrash={movingTrash}
            detail={activeDetail}
            user={user}
            accounts={accounts}
            isDark={isDark}
            onBack={() => {
              setActiveThreadId(null);
              setActiveDetail(null);
              setInitialFocusReply(false);
            }}
            onOpenSenderDossier={(sid) => setDossierSenderId(sid)}
            onCreateSieveFilterFromSender={handleCreateSieveFilterFromSender}
            initialFocusReply={initialFocusReply}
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
          <Suspense fallback={<div className="empty-state">Kalender wird geladen…</div>}>
            <CalendarView
              locale={user.locale}
              onOpenThread={(id) => void handleOpenThread(id)}
              onToast={(m) => showToast(m)}
            />
          </Suspense>
        ) : view === 'screener' ? (
          <ScreenerView
            items={screenerItems}
            locale={user.locale}
            isDark={isDark}
            onDecide={handleDecideSender}
            onOpenThread={(id) => void handleOpenThread(id)}
          />
        ) : view === 'files' ? (
          <Suspense fallback={<div className="empty-state">Dateien werden geladen…</div>}>
            <FilesView
              locale={user.locale}
              activeAccountId={activeAccountId}
              onOpenThread={(id) => void handleOpenThread(id)}
              onPreviewFile={(f) => setPreviewFile(f)}
            />
          </Suspense>
        ) : view === 'clips' ? (
          <Suspense fallback={<div className="empty-state">Clips werden geladen…</div>}>
            <ClipsView
              locale={user.locale}
              onOpenThread={(id) => void handleOpenThread(id)}
              onToast={(m) => showToast(m)}
            />
          </Suspense>
        ) : view === 'world' ? (
          <Suspense fallback={<div className="empty-state">HOI World wird geladen…</div>}>
            <WorldView locale={user.locale} onToast={(m) => showToast(m)} />
          </Suspense>
        ) : view === 'senders' ? (
          <Suspense fallback={<div className="empty-state">Absender werden geladen…</div>}>
            <SendersView
              locale={user.locale}
              isDark={isDark}
              onChanged={refreshStacksAndSummary}
              onToast={(m) => showToast(m)}
              onOpenDossier={(sid) => setDossierSenderId(sid)}
            />
          </Suspense>
        ) : view === 'settings' ? (
          <Suspense fallback={<div className="empty-state">Einstellungen werden geladen…</div>}>
            <SettingsView
              selectedAccountId={settingsAccountId}
              initialStudioTab={settingsStudioTab}
              prefillFilter={prefillSieveFilter}
              onConsumePrefill={() => setPrefillSieveFilter(null)}
              onUserUpdated={setUser}
              onAccountsChanged={() => void bootstrap()}
              onToast={(m) => showToast(m)}
            />
          </Suspense>
        ) : (() => {
          const listEl = (
            <ThreadListView
              onTrash={moveTrash} movingTrash={movingTrash}
              key={JSON.stringify([activeAccountId, view, searchQuery])}
              onRefresh={refreshCurrentView}
              view={view}
              threads={threads}
              summary={summary}
              accounts={accounts}
              activeAccountId={activeAccountId}
              locale={user.locale}
              isDark={isDark}
              searchQuery={searchQuery}
              activeSplitThreadId={isSplitActive ? splitThreadId : null}
              layoutMode={layoutMode}
              onOpenThread={(id) =>
                isSplitActive && window.innerWidth >= 980
                  ? void handleSelectSplitThread(id)
                  : void handleOpenThread(id)
              }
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
              onToggleLayout={handleToggleLayout}
              onOpenSenderDossier={(sid) => setDossierSenderId(sid)}
              onFollowUpThread={(id) => void handleOpenThread(id, true)}
              onSearchImapArchive={(q) => void handleSearchImapArchive(q)}
              onUnsubscribeSuccess={() => {
                showToast(
                  user.locale === 'de'
                    ? 'Absender blockiert & abgemeldet'
                    : 'Sender blocked & unsubscribed'
                );
                void refreshCurrentView();
              }}
            />
          );

          if (!isSplitActive) {
            return listEl;
          }

          return (
            <div className="hoi-split-workspace">
              <div className="split-list-pane">{listEl}</div>
              <div className="split-detail-pane">
                {splitDetail ? (
                  <ThreadDetailView
                    onTrash={moveTrash} movingTrash={movingTrash}
                    detail={splitDetail}
                    user={user}
                    accounts={accounts}
                    isDark={isDark}
                    onBack={() => {
                      setSplitThreadId(null);
                      setSplitDetail(null);
                    }}
                    onHideSplitDetail={() => void handleOpenThread(splitDetail.thread.id)}
                    onOpenSenderDossier={(sid) => setDossierSenderId(sid)}
                    onCreateSieveFilterFromSender={handleCreateSieveFilterFromSender}
                    onRefresh={refreshCurrentView}
                    onToast={(m) => showToast(m)}
                    onQueueSend={handleQueueSend}
                    onOpenMerge={() => {
                      setActiveDetail(splitDetail);
                      setMergeOpen(true);
                    }}
                    onPreviewFile={(f) => setPreviewFile(f)}
                    onOpenCalendar={() => setView('calendar')}
                  />
                ) : (
                  <div className="split-empty-pane">
                    {user.locale === 'de'
                      ? 'Wähle links eine Konversation zum Lesen.'
                      : 'Select a conversation on the left to read.'}
                  </div>
                )}
              </div>
            </div>
          );
        })()}
      </main>

      <PaperStacksDock
        replyLaterThreads={replyLaterThreads}
        setAsideThreads={setAsideThreads}
        waitingOnCount={summary.waitingOnCount}
        locale={user.locale}
        theme={user.theme}
        layoutMode={layoutMode}
        onOpenThread={(id) => void handleOpenThread(id)}
        onOpenFullStack={(stackView) => {
          setActiveThreadId(null);
          setView(stackView);
        }}
        onOpenWaitingOn={() => {
          setActiveThreadId(null);
          setActiveDetail(null);
          setView('waiting_on');
        }}
        onLaunchFocusReply={() => {
          setActiveThreadId(null);
          setView('focus_reply');
        }}
        onRemoveReplyLater={(id) =>
          handleQuickPatch(id, { is_reply_later: false }, 'Aus „Später antworten“ entfernt')
        }
        onRemoveSetAside={(id) =>
          handleQuickPatch(id, { is_set_aside: false }, 'Nicht mehr gemerkt')
        }
        onOpenPalette={() => setPaletteOpen(true)}
        onToggleLayout={handleToggleLayout}
        onCycleTheme={() => void handleCycleTheme()}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      <SelectionClipPopover onClipped={(m) => showToast(m)} />

      {gChordActive && (
        <WhichKeyHud
          locale={user.locale}
          layoutMode={layoutMode}
          onNavigate={(v) => {
            setActiveThreadId(null);
            setActiveDetail(null);
            setSearchQuery('');
            setInitialFocusReply(false);
            setView(v);
          }}
          onCycleTheme={() => void handleCycleTheme()}
          onToggleLayout={handleToggleLayout}
          onClose={() => {
            setGChordActive(false);
            if (gChordTimer.current) {
              window.clearTimeout(gChordTimer.current);
              gChordTimer.current = null;
            }
          }}
        />
      )}

      {dossierSenderId && (
        <SenderDossierModal
          senderId={dossierSenderId}
          locale={user.locale}
          isDark={isDark}
          onClose={() => setDossierSenderId(null)}
          onOpenThread={(tid) => {
            setDossierSenderId(null);
            void handleOpenThread(tid);
          }}
          onPreviewFile={(f) => setPreviewFile(f)}
          onUpdated={() => void refreshCurrentView()}
          onToast={(m) => showToast(m)}
        />
      )}

      {paletteOpen && (
        <CommandPalette
          user={user}
          accounts={accounts}
          activeAccountId={activeAccountId}
          initialQuery={searchQuery}
          layoutMode={layoutMode}
          onClose={() => setPaletteOpen(false)}
          onNavigate={(v) => {
            setActiveThreadId(null);
            setActiveDetail(null);
            setInitialFocusReply(false);
            setSearchQuery('');
            setView(v);
          }}
          onSelectAccount={(id) => {
            setActiveThreadId(null);
            setActiveDetail(null);
            setActiveAccountId(id);
          }}
          onSearchImapArchive={(q) => void handleSearchImapArchive(q)}
          onOpenThread={(id) => void handleOpenThread(id)}
          onCompose={() => setComposeOpen(true)}
          onSetTheme={(th) => void handleSetTheme(th)}
          onToggleLayout={handleToggleLayout}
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
          defaultAccountId={activeAccountId !== 'all' ? activeAccountId : undefined}
          onClose={() => setComposeOpen(false)}
          onToast={(m) => showToast(m)}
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
