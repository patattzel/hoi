import {
  cacheThreadDetail,
  cacheThreadList,
  readCachedThreadDetail,
  readCachedThreadList,
} from './utils/offlineStore';
import type {
  AccountIdentity,
  AttachmentItem,
  ClipItem,
  CloudronAccountStatus,
  ContactSuggestion,
  ForwardingConfig,
  ScreenerItem,
  SenderDossierResponse,
  SenderItem,
  SenderStatus,
  SettingsResponse,
  SieveFilterRule,
  SieveOverviewResponse,
  SnippetItem,
  Summary,
  ThreadDetailResponse,
  ThreadSummary,
  User,
  VacationConfig,
  WorldPost,
  WorldSubscriber,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init?.headers || {}),
    },
  });

  if (res.status === 401) {
    const data = await res.json().catch(() => ({}));
    throw Object.assign(new Error('Unauthorized'), { status: 401, data });
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error(err.error || `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export const api = {
  me: () =>
    request<{
      user: User;
      accounts: import('./types').MailAccount[];
      cloudron: {
        isCloudron: boolean;
        oidcEnabled: boolean;
        providerName: string;
        imapEnabled: boolean;
        smtpEnabled: boolean;
        needsOidcReauth?: boolean;
        bridgeActive?: boolean;
        bridgeError?: string;
        sieveEnabled?: boolean;
        contactsEnabled?: boolean;
        emailAddon: import('./types').CloudronEmailAddonInfo;
        demoMode: boolean;
      };
    }>('/api/auth/me'),

  login: (email: string, password: string) =>
    request<{ ok: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  logout: () => request<{ ok: boolean; logoutUrl?: string | null }>('/api/auth/logout', { method: 'POST' }),

  summary: (accountId = 'all') =>
    request<Summary>(
      `/api/summary${accountId && accountId !== 'all' ? `?accountId=${encodeURIComponent(accountId)}` : ''}`
    ),

  screener: () => request<{ items: ScreenerItem[] }>('/api/screener'),

  decideSender: (senderId: string, decision: SenderStatus) =>
    request<{ ok: boolean }>(`/api/screener/${senderId}/decide`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    }),

  senders: (status = 'all') =>
    request<{ senders: SenderItem[] }>(`/api/senders?status=${encodeURIComponent(status)}`),

  senderDossier: (senderId: string) =>
    request<SenderDossierResponse>(`/api/senders/${senderId}/dossier`),

  updateSender: (
    senderId: string,
    patch: { status?: SenderStatus; notes?: string; name?: string; is_bundled?: boolean }
  ) =>
    request<{ ok: boolean }>(`/api/senders/${senderId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  threads: async (box: string, q = '', accountId = 'all') => {
    const cacheKey = `${box}:${accountId}:${q}`;
    try {
      const res = await request<{ threads: ThreadSummary[] }>(
        `/api/threads?box=${encodeURIComponent(box)}${q ? `&q=${encodeURIComponent(q)}` : ''}${
          accountId && accountId !== 'all' ? `&accountId=${encodeURIComponent(accountId)}` : ''
        }`
      );
      if (!q) void cacheThreadList(cacheKey, res.threads);
      return res;
    } catch (err) {
      const cached = await readCachedThreadList<ThreadSummary>(cacheKey);
      if (cached) return { threads: cached };
      throw err;
    }
  },

  searchImap: (q: string, accountId = 'all') =>
    request<{ ok: boolean; synced: number; threads: ThreadSummary[] }>(
      `/api/search/imap?q=${encodeURIComponent(q)}${
        accountId && accountId !== 'all' ? `&accountId=${encodeURIComponent(accountId)}` : ''
      }`
    ),

  threadDetail: async (id: string) => {
    try {
      const res = await request<ThreadDetailResponse>(`/api/threads/${id}`);
      void cacheThreadDetail(id, res);
      return res;
    } catch (err) {
      const cached = await readCachedThreadDetail<ThreadDetailResponse>(id);
      if (cached) return cached;
      throw err;
    }
  },

  patchThread: (
    id: string,
    patch: Partial<{
      is_seen: boolean;
      is_reply_later: boolean;
      is_set_aside: boolean;
      is_ignored: boolean;
      is_golden: boolean;
      is_waiting_on: boolean;
      bubble_up_at: string | null;
      bubbled_up: boolean;
      subject: string;
      box: string;
    }>
  ) =>
    request<{ thread: ThreadSummary }>(`/api/threads/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  bulkPatchThreads: (threadIds: string[], patch: Record<string, unknown>) =>
    request<{ ok: boolean; updated: number }>('/api/threads/bulk', {
      method: 'POST',
      body: JSON.stringify({ threadIds, patch }),
    }),

  mergeThread: (targetId: string, sourceThreadId: string) =>
    request<{ ok: boolean }>(`/api/threads/${targetId}/merge`, {
      method: 'POST',
      body: JSON.stringify({ sourceThreadId }),
    }),

  addStep: (threadId: string, title: string) =>
    request<{ step: import('./types').StepItem }>(`/api/threads/${threadId}/steps`, {
      method: 'POST',
      body: JSON.stringify({ title }),
    }),

  updateStep: (stepId: string, patch: { completed?: boolean; title?: string }) =>
    request<{ step: import('./types').StepItem }>(`/api/steps/${stepId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteStep: (stepId: string) =>
    request<{ ok: boolean }>(`/api/steps/${stepId}`, { method: 'DELETE' }),

  toggleReaction: (messageId: string, emoji: string) =>
    request<{ reactions: string[] }>(`/api/messages/${messageId}/reactions`, {
      method: 'POST',
      body: JSON.stringify({ emoji }),
    }),

  moveTrash: (ids: string[], restore: boolean) =>
    request<{ moved: string[]; failed: string[] }>('/api/threads/trash', {
      method: 'POST', body: JSON.stringify({ ids, restore }),
    }),

  snippets: () => request<{ snippets: SnippetItem[] }>('/api/snippets'),

  saveSnippet: (payload: { shortcut: string; title: string; body: string }) =>
    request<{ snippet: SnippetItem }>('/api/snippets', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteSnippet: (id: string) =>
    request<{ ok: boolean }>(`/api/snippets/${id}`, { method: 'DELETE' }),

  suggestContacts: (q = '') =>
    request<{ contacts: ContactSuggestion[] }>(
      `/api/contacts/suggest${q ? `?q=${encodeURIComponent(q)}` : ''}`
    ),

  sendMessage: (payload: {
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
  }) => {
    const fd = new FormData();
    fd.append('to', payload.to);
    if (payload.cc) fd.append('cc', payload.cc);
    fd.append('subject', payload.subject);
    fd.append('body', payload.body);
    if (payload.fromAccountId) fd.append('fromAccountId', payload.fromAccountId);
    if (payload.fromAddress) fd.append('fromAddress', payload.fromAddress);
    if (payload.fromName) fd.append('fromName', payload.fromName);
    if (payload.threadId) fd.append('threadId', payload.threadId);
    if (payload.inReplyTo) fd.append('inReplyTo', payload.inReplyTo);
    if (payload.clearReplyLater) fd.append('clearReplyLater', 'true');
    if (payload.markWaitingOn) fd.append('markWaitingOn', 'true');
    if (payload.followUpDays && payload.followUpDays > 0) {
      fd.append('followUpDays', String(payload.followUpDays));
    }
    for (const file of payload.files || []) {
      fd.append('attachments', file);
    }
    return request<{
      ok: boolean;
      threadId: string;
      worldPostId?: string;
      deliveredVia: string;
      fromAddress?: string;
      warning?: string;
    }>('/api/messages/send', {
      method: 'POST',
      body: fd,
    });
  },

  simulateIncoming: (preset: 'new_person' | 'tracked_newsletter' | 'spam_cold') =>
    request<{ ok: boolean; threadId: string }>('/api/messages/simulate', {
      method: 'POST',
      body: JSON.stringify({ preset }),
    }),

  addNote: (threadId: string, content: string) =>
    request<{ note: { id: string; content: string; created_at: string; updated_at: string } }>(
      '/api/notes',
      { method: 'POST', body: JSON.stringify({ threadId, content }) }
    ),

  deleteNote: (id: string) =>
    request<{ ok: boolean }>(`/api/notes/${id}`, { method: 'DELETE' }),

  clips: (q = '') =>
    request<{ clips: ClipItem[] }>(`/api/clips${q ? `?q=${encodeURIComponent(q)}` : ''}`),

  addClip: (payload: {
    threadId?: string;
    messageId?: string;
    senderEmail?: string;
    senderName?: string;
    threadSubject?: string;
    quoteText: string;
    note?: string;
  }) =>
    request<{ clip: ClipItem }>('/api/clips', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteClip: (id: string) =>
    request<{ ok: boolean }>(`/api/clips/${id}`, { method: 'DELETE' }),

  files: (q = '', type = 'all', accountId = 'all') =>
    request<{ files: AttachmentItem[] }>(
      `/api/files?type=${encodeURIComponent(type)}${q ? `&q=${encodeURIComponent(q)}` : ''}${
        accountId && accountId !== 'all' ? `&accountId=${encodeURIComponent(accountId)}` : ''
      }`
    ),

  worldPosts: () =>
    request<{
      posts: WorldPost[];
      subscribers: WorldSubscriber[];
      worldEmail: string;
      publicUrl: string;
      rssUrl: string;
    }>('/api/world/posts'),

  createWorldPost: (title: string, body: string) =>
    request<{ post: WorldPost }>('/api/world/posts', {
      method: 'POST',
      body: JSON.stringify({ title, body }),
    }),

  deleteWorldPost: (id: string) =>
    request<{ ok: boolean }>(`/api/world/posts/${id}`, { method: 'DELETE' }),

  deleteWorldSubscriber: (id: string) =>
    request<{ ok: boolean }>(`/api/world/subscribers/${id}`, { method: 'DELETE' }),

  settings: () => request<SettingsResponse>('/api/settings'),

  updateSettings: (patch: Partial<User>) =>
    request<{ user: User }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  addMailAccount: (payload: Record<string, unknown>) =>
    request<{ account: unknown }>('/api/settings/accounts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  setPrimaryMailAccount: (id: string) =>
    request<{ ok: boolean }>(`/api/settings/accounts/${id}/primary`, { method: 'PATCH' }),

  deleteMailAccount: (id: string) =>
    request<{ ok: boolean }>(`/api/settings/accounts/${id}`, { method: 'DELETE' }),

  cloudronMailboxes: () =>
    request<import('./types').CloudronMailboxesResponse>('/api/cloudron/mailboxes'),

  refreshCloudronMailboxes: () =>
    request<{
      ok: boolean;
      bridgeMailboxes: number;
      added: number;
      bridgeError?: string;
      needsOidcReauth?: boolean;
      syncedMessages: number;
      errors: string[];
    }>('/api/cloudron/mailboxes/refresh', {
      method: 'POST',
    }),

  connectCloudronMailboxes: (payload: { mailboxes: string[]; password: string }) =>
    request<{
      ok: boolean;
      connected: Array<{ id: string; email_address: string; label: string }>;
      failed: Array<{ email: string; error: string }>;
    }>('/api/cloudron/mailboxes/connect', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  syncImap: () =>
    request<{ ok: boolean; synced: number; errors: string[] }>('/api/settings/sync', {
      method: 'POST',
    }),

  // Cloudron Mail Power Suite (Identities, Quota, Spam ACLs, ManageSieve)
  updateAccountIdentities: (accountId: string, identities: AccountIdentity[]) =>
    request<{ ok: boolean; identities: AccountIdentity[] }>(
      `/api/accounts/${encodeURIComponent(accountId)}/identities`,
      {
        method: 'PUT',
        body: JSON.stringify({ identities }),
      }
    ),

  cloudronAccountStatus: (accountId: string) =>
    request<CloudronAccountStatus>(
      `/api/accounts/${encodeURIComponent(accountId)}/cloudron-status`
    ),

  updateSpamAcl: (
    accountId: string,
    payload: { allowlist?: string[]; blocklist?: string[]; syncSpamAcl?: boolean }
  ) =>
    request<{ ok: boolean; allowlist?: string[]; blocklist?: string[] }>(
      `/api/accounts/${encodeURIComponent(accountId)}/spam-acl`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    ),

  sieveOverview: (accountId: string) =>
    request<SieveOverviewResponse>(`/api/accounts/${encodeURIComponent(accountId)}/sieve`),

  saveSieveVacation: (accountId: string, payload: VacationConfig) =>
    request<{ ok: boolean; vacation: VacationConfig }>(
      `/api/accounts/${encodeURIComponent(accountId)}/sieve/vacation`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    ),

  saveSieveForwarding: (accountId: string, payload: ForwardingConfig) =>
    request<{ ok: boolean; forwarding: ForwardingConfig }>(
      `/api/accounts/${encodeURIComponent(accountId)}/sieve/forwarding`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    ),

  createSieveFilter: (accountId: string, payload: Omit<SieveFilterRule, 'id'>) =>
    request<{ ok: boolean; filter: SieveFilterRule }>(
      `/api/accounts/${encodeURIComponent(accountId)}/sieve/filters`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  updateSieveFilter: (accountId: string, filterId: string, patch: Partial<SieveFilterRule>) =>
    request<{ ok: boolean; filter: SieveFilterRule }>(
      `/api/accounts/${encodeURIComponent(accountId)}/sieve/filters/${encodeURIComponent(filterId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    ),

  deleteSieveFilter: (accountId: string, filterId: string) =>
    request<{ ok: boolean }>(
      `/api/accounts/${encodeURIComponent(accountId)}/sieve/filters/${encodeURIComponent(filterId)}`,
      {
        method: 'DELETE',
      }
    ),

  // HOI Calendar
  calendarOverview: (view: 'day' | 'week' | 'year', date: string) =>
    request<import('./types').CalendarOverviewResponse>(
      `/api/calendar/overview?view=${encodeURIComponent(view)}&date=${encodeURIComponent(date)}`
    ),

  createCalendar: (name: string, color: string) =>
    request<{ calendar: import('./types').CalendarLayer }>('/api/calendar/calendars', {
      method: 'POST',
      body: JSON.stringify({ name, color }),
    }),

  updateCalendar: (id: string, patch: Partial<{ name: string; color: string; visible: boolean }>) =>
    request<{ calendar: import('./types').CalendarLayer }>(`/api/calendar/calendars/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  createCalendarEvent: (payload: Record<string, unknown>) =>
    request<{ event: import('./types').CalendarEvent }>('/api/calendar/events', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateCalendarEvent: (id: string, patch: Record<string, unknown>) =>
    request<{ event: import('./types').CalendarEvent }>(`/api/calendar/events/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteCalendarEvent: (id: string) =>
    request<{ ok: boolean }>(`/api/calendar/events/${id}`, { method: 'DELETE' }),

  updateCalendarDay: (date: string, patch: { label?: string; journal?: string }) =>
    request<{ day_date: string; label: string; journal: string }>(`/api/calendar/days/${date}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  addWeeklyTodo: (title: string, week_start: string) =>
    request<{ todo: import('./types').CalendarWeeklyTodo }>('/api/calendar/weekly-todos', {
      method: 'POST',
      body: JSON.stringify({ title, week_start }),
    }),

  updateWeeklyTodo: (id: string, patch: { completed?: boolean; title?: string; week_start?: string }) =>
    request<{ todo: import('./types').CalendarWeeklyTodo }>(`/api/calendar/weekly-todos/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteWeeklyTodo: (id: string) =>
    request<{ ok: boolean }>(`/api/calendar/weekly-todos/${id}`, { method: 'DELETE' }),

  scheduleWeeklyTodo: (id: string, day_date: string, hour = 10, all_day = false) =>
    request<{ event: import('./types').CalendarEvent }>(`/api/calendar/weekly-todos/${id}/schedule`, {
      method: 'POST',
      body: JSON.stringify({ day_date, hour, all_day }),
    }),

  addHabit: (name: string, emoji: string, color = '#246a49') =>
    request<{ habit: import('./types').CalendarHabit }>('/api/calendar/habits', {
      method: 'POST',
      body: JSON.stringify({ name, emoji, color }),
    }),

  deleteHabit: (id: string) =>
    request<{ ok: boolean }>(`/api/calendar/habits/${id}`, { method: 'DELETE' }),

  toggleHabit: (id: string, day_date: string) =>
    request<{ completed: boolean; day_date: string }>(`/api/calendar/habits/${id}/toggle`, {
      method: 'POST',
      body: JSON.stringify({ day_date }),
    }),

  startTimeEntry: (title: string, category = 'Fokus') =>
    request<{ entry: import('./types').CalendarTimeEntry }>('/api/calendar/time/start', {
      method: 'POST',
      body: JSON.stringify({ title, category }),
    }),

  stopTimeEntry: (id: string, title?: string) =>
    request<{ entry: import('./types').CalendarTimeEntry }>(`/api/calendar/time/${id}/stop`, {
      method: 'POST',
      body: JSON.stringify({ title }),
    }),

  deleteTimeEntry: (id: string) =>
    request<{ ok: boolean }>(`/api/calendar/time/${id}`, { method: 'DELETE' }),

  importIcs: (payload: { icsText?: string; attachmentId?: string; threadId?: string }) =>
    request<{ ok: boolean; count: number; events: import('./types').CalendarEvent[] }>(
      '/api/calendar/import-ics',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  calendarFeedToken: () =>
    request<{ token: string; feedUrl: string }>('/api/calendar/feed-token'),

  calendarRotateFeedToken: () =>
    request<{ token: string; feedUrl: string }>('/api/calendar/feed-token/rotate', {
      method: 'POST',
    }),

  calendarCaldavDiscover: (payload: { url: string; username: string; password: string }) =>
    request<{ ok: boolean; calendars: Array<{ url: string; displayName: string; color: string; ctag: string }> }>(
      '/api/calendar/caldav/discover',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  calendarCaldavConnect: (payload: {
    url: string;
    username: string;
    password: string;
    name: string;
    color?: string;
  }) =>
    request<{ ok: boolean; calendar: Record<string, unknown>; sync: unknown }>(
      '/api/calendar/caldav/connect',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  calendarCaldavSync: (calendarId: string) =>
    request<{ ok: boolean; sync: { created: number; updated: number; deleted: number } }>(
      `/api/calendar/caldav/${calendarId}/sync`,
      { method: 'POST' }
    ),

  calendarConflicts: (start: string, end: string) =>
    request<{ hasConflicts: boolean; conflicts: import('./types').CalendarEvent[] }>(
      `/api/calendar/conflicts?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`
    ),

  calendarFindSlot: (payload: {
    durationMinutes?: number;
    from?: string;
    workStartHour?: number;
    workEndHour?: number;
  }) =>
    request<{ durationMinutes: number; slots: Array<{ start_at: string; end_at: string }> }>(
      '/api/calendar/find-slot',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  calendarRsvp: (payload: {
    partstat: 'ACCEPTED' | 'DECLINED' | 'TENTATIVE';
    attachmentId?: string;
    messageId?: string;
    threadId?: string;
    icsText?: string;
    fromAddress?: string;
    comment?: string;
  }) =>
    request<{
      ok: boolean;
      partstat: string;
      replyIdentity: string;
      emailSent: boolean;
      event: import('./types').CalendarEvent | null;
    }>('/api/calendar/rsvp', { method: 'POST', body: JSON.stringify(payload) }),

  listDrafts: () =>
    request<{ drafts: Array<Record<string, unknown>> }>('/api/drafts'),

  saveDraft: (payload: {
    id?: string;
    accountId?: string;
    threadId?: string;
    fromAddress?: string;
    to?: string | string[];
    cc?: string | string[];
    subject?: string;
    bodyText?: string;
  }) =>
    request<{ draft: Record<string, unknown> }>('/api/drafts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteDraft: (id: string) =>
    request<{ ok: boolean }>(`/api/drafts/${id}`, { method: 'DELETE' }),

  listScreenerRules: () =>
    request<{
      rules: Array<{
        id: string;
        match_type: 'sender' | 'domain' | 'subject';
        match_value: string;
        decision: SenderStatus;
        sieve_synced: boolean;
      }>;
    }>('/api/screener/rules'),

  saveScreenerRule: (payload: {
    matchType: 'sender' | 'domain' | 'subject';
    matchValue: string;
    decision: SenderStatus;
  }) =>
    request<{ rule: Record<string, unknown>; sieveSynced: boolean }>('/api/screener/rules', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteScreenerRule: (id: string) =>
    request<{ ok: boolean }>(`/api/screener/rules/${id}`, { method: 'DELETE' }),

  aiStatus: () =>
    request<{ enabled: boolean; ollamaUrl: string; model: string; reachable: boolean; models: string[] }>(
      '/api/ai/status'
    ),

  aiSummarize: (threadId: string) =>
    request<{ ok: boolean; model: string; summary: string; sources: Array<{ messageId?: string; fromName: string; excerpt: string }> }>(
      '/api/ai/summarize',
      { method: 'POST', body: JSON.stringify({ threadId }) }
    ),

  aiDraft: (threadId: string, instruction?: string) =>
    request<{ ok: boolean; model: string; draft: string; sources: Array<{ messageId?: string; fromName: string; excerpt: string }> }>(
      '/api/ai/draft',
      { method: 'POST', body: JSON.stringify({ threadId, instruction }) }
    ),

  aiWaitingDigest: () =>
    request<{ ok: boolean; model: string; digest: string; sources: Array<{ threadId: string; subject: string; excerpt: string }> }>(
      '/api/ai/waiting-digest'
    ),

  jmapTest: (sessionUrl: string, token: string) =>
    request<{ ok: boolean; session: Record<string, unknown> }>('/api/jmap/test', {
      method: 'POST',
      body: JSON.stringify({ sessionUrl, token }),
    }),

  jmapConnect: (payload: { sessionUrl: string; token: string; label?: string; emailAddress?: string }) =>
    request<{ ok: boolean; account: Record<string, unknown>; sync: unknown }>('/api/jmap/connect', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  jmapSync: (accountId: string) =>
    request<{ ok: boolean; synced: number; totalFound: number }>(`/api/jmap/${accountId}/sync`, {
      method: 'POST',
    }),
};
