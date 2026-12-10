import type {
  AttachmentItem,
  ClipItem,
  ScreenerItem,
  SenderItem,
  SenderStatus,
  SettingsResponse,
  Summary,
  ThreadDetailResponse,
  ThreadSummary,
  User,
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
      cloudron: {
        isCloudron: boolean;
        oidcEnabled: boolean;
        providerName: string;
        imapEnabled: boolean;
        smtpEnabled: boolean;
        demoMode: boolean;
      };
    }>('/api/auth/me'),

  login: (email: string, password: string) =>
    request<{ ok: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  summary: () => request<Summary>('/api/summary'),

  screener: () => request<{ items: ScreenerItem[] }>('/api/screener'),

  decideSender: (senderId: string, decision: SenderStatus) =>
    request<{ ok: boolean }>(`/api/screener/${senderId}/decide`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    }),

  senders: (status = 'all') =>
    request<{ senders: SenderItem[] }>(`/api/senders?status=${encodeURIComponent(status)}`),

  updateSender: (senderId: string, patch: { status?: SenderStatus; notes?: string; name?: string }) =>
    request<{ ok: boolean }>(`/api/senders/${senderId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  threads: (box: string, q = '') =>
    request<{ threads: ThreadSummary[] }>(
      `/api/threads?box=${encodeURIComponent(box)}${q ? `&q=${encodeURIComponent(q)}` : ''}`
    ),

  threadDetail: (id: string) => request<ThreadDetailResponse>(`/api/threads/${id}`),

  patchThread: (
    id: string,
    patch: Partial<{
      is_seen: boolean;
      is_reply_later: boolean;
      is_set_aside: boolean;
      is_ignored: boolean;
      is_golden: boolean;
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

  deleteThread: (id: string) =>
    request<{ ok: boolean }>(`/api/threads/${id}`, { method: 'DELETE' }),

  sendMessage: (payload: {
    to: string;
    cc?: string;
    subject: string;
    body: string;
    threadId?: string;
    inReplyTo?: string;
    clearReplyLater?: boolean;
    files?: File[];
  }) => {
    const fd = new FormData();
    fd.append('to', payload.to);
    if (payload.cc) fd.append('cc', payload.cc);
    fd.append('subject', payload.subject);
    fd.append('body', payload.body);
    if (payload.threadId) fd.append('threadId', payload.threadId);
    if (payload.inReplyTo) fd.append('inReplyTo', payload.inReplyTo);
    if (payload.clearReplyLater) fd.append('clearReplyLater', 'true');
    for (const file of payload.files || []) {
      fd.append('attachments', file);
    }
    return request<{
      ok: boolean;
      threadId: string;
      worldPostId?: string;
      deliveredVia: string;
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

  files: (q = '', type = 'all') =>
    request<{ files: AttachmentItem[] }>(
      `/api/files?type=${encodeURIComponent(type)}${q ? `&q=${encodeURIComponent(q)}` : ''}`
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

  deleteMailAccount: (id: string) =>
    request<{ ok: boolean }>(`/api/settings/accounts/${id}`, { method: 'DELETE' }),

  syncImap: () =>
    request<{ ok: boolean; synced: number; errors: string[] }>('/api/settings/sync', {
      method: 'POST',
    }),
};
