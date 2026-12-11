export type SenderStatus = 'pending' | 'imbox' | 'feed' | 'paper_trail' | 'blocked';
export type ViewMode =
  | 'imbox'
  | 'feed'
  | 'paper_trail'
  | 'calendar'
  | 'screener'
  | 'bubble_up'
  | 'reply_later'
  | 'set_aside'
  | 'everything'
  | 'sent'
  | 'ignored'
  | 'files'
  | 'clips'
  | 'world'
  | 'senders'
  | 'settings'
  | 'focus_reply';

export interface User {
  id: string;
  email: string;
  display_name: string;
  signature: string;
  locale: 'de' | 'en';
  theme: 'light' | 'dark';
  spy_pixel_blocking: boolean;
  world_slug: string;
  world_title: string;
  world_bio: string;
}

export interface Summary {
  screenerPending: number;
  imboxUnseen: number;
  imboxTotal: number;
  feedUnseen: number;
  paperTrailTotal: number;
  replyLaterCount: number;
  setAsideCount: number;
  bubbleUpScheduledCount: number;
  bubbledUpCount: number;
  spyPixelsBlockedTotal: number;
}

export interface BlockedPixel {
  url: string;
  domain: string;
  reason: string;
}

export interface EmailAddress {
  name: string;
  address: string;
}

export interface AttachmentItem {
  id: string;
  message_id?: string;
  thread_id?: string;
  filename: string;
  content_type: string;
  size_bytes: number;
  is_inline?: boolean;
  thread_subject?: string;
  from_name?: string;
  from_email?: string;
  received_at?: string;
}

export interface ScreenerItem {
  id: string;
  email: string;
  name: string;
  domain: string;
  status: SenderStatus;
  avatar_color: string;
  created_at: string;
  messageCount: number;
  latestMessage: {
    id: string;
    thread_id: string;
    subject: string;
    snippet: string;
    html_sanitized: string;
    spy_pixels_blocked: BlockedPixel[];
    received_at: string;
  } | null;
  attachments: Array<{ filename: string; content_type: string; size_bytes: number }>;
}

export interface ThreadSummary {
  id: string;
  subject: string;
  original_subject: string;
  snippet: string;
  box: SenderStatus | 'sent';
  is_seen: boolean;
  is_reply_later: boolean;
  is_set_aside: boolean;
  is_ignored: boolean;
  is_golden?: boolean;
  bubble_up_at: string | null;
  bubbled_up: boolean;
  last_message_at: string;
  message_count: number;
  has_attachments: boolean;
  spy_pixels_blocked_total: number;
  primary_sender_email: string;
  primary_sender_name: string;
  avatar_color: string | null;
  sender_id: string | null;
  sender_status?: SenderStatus;
  sender_notes?: string;
  note_count?: number;
  steps_total?: number;
  steps_done?: number;
  latestMessage?: {
    id: string;
    html_sanitized: string;
    text_body: string;
    spy_pixels_blocked: BlockedPixel[];
    received_at: string;
  } | null;
  attachments?: AttachmentItem[];
}

export interface MessageItem {
  id: string;
  thread_id: string;
  sender_id: string | null;
  rfc_message_id: string | null;
  in_reply_to: string | null;
  from_email: string;
  from_name: string;
  to_addresses: EmailAddress[];
  cc_addresses: EmailAddress[];
  subject: string;
  html_sanitized: string;
  text_body: string;
  snippet: string;
  direction: 'inbound' | 'outbound';
  spy_pixels_blocked: BlockedPixel[];
  has_remote_images: boolean;
  reactions?: string[];
  received_at: string;
}

export interface NoteItem {
  id: string;
  content: string;
  created_at: string;
  updated_at: string;
}

export interface StepItem {
  id: string;
  title: string;
  completed: boolean;
  position: number;
  created_at: string;
}

export interface ClipItem {
  id: string;
  thread_id: string | null;
  message_id: string | null;
  sender_email: string;
  sender_name: string;
  thread_subject: string;
  quote_text: string;
  note: string;
  created_at: string;
}

export interface ThreadDetailResponse {
  thread: ThreadSummary;
  messages: MessageItem[];
  attachments: AttachmentItem[];
  notes: NoteItem[];
  clips: ClipItem[];
  steps: StepItem[];
}

export interface SenderItem {
  id: string;
  email: string;
  name: string;
  domain: string;
  status: SenderStatus;
  avatar_color: string;
  notes: string;
  screened_at: string | null;
  message_count: number;
}

export interface WorldPost {
  id: string;
  slug: string;
  title: string;
  content_html: string;
  content_text: string;
  excerpt: string;
  published: boolean;
  published_at: string;
}

export interface WorldSubscriber {
  id: string;
  email: string;
  confirmed: boolean;
  created_at: string;
}

export interface MailAccount {
  id: string;
  label: string;
  email_address: string;
  imap_host?: string;
  imap_port?: number;
  imap_secure?: boolean;
  imap_user?: string;
  smtp_host?: string;
  smtp_port?: number;
  smtp_secure?: boolean;
  smtp_user?: string;
  is_cloudron_default: boolean;
  is_primary?: boolean;
  auth_mode?: 'password' | 'cloudron_oidc';
  aliases_json?: string[];
  last_synced_at: string | null;
  last_error: string | null;
  enabled: boolean;
}

export interface CloudronEmailAddonInfo {
  enabled: boolean;
  domain: string;
  domains: string[];
  imapHost: string;
  imapPort?: number;
  smtpHost: string;
  smtpPort?: number;
  discoveryApiEnabled: boolean;
  appBridgeEnabled?: boolean;
}

export interface DiscoveredCloudronMailbox {
  email: string;
  label: string;
  domain: string;
  ownerType: 'oidc' | 'user' | 'group';
  connected: boolean;
}

export interface CloudronMailboxesResponse {
  emailAddonEnabled: boolean;
  appBridgeEnabled?: boolean;
  bridgeActive?: boolean;
  bridgeError?: string;
  domains: string[];
  imapHost: string;
  smtpHost: string;
  discoverySource: 'cloudron-app-bridge' | 'cloudron-api' | 'oidc-profile';
  mailboxes: DiscoveredCloudronMailbox[];
  connectedAccounts: MailAccount[];
}

export interface SettingsResponse {
  user: User;
  accounts: MailAccount[];
  cloudron: {
    isCloudron: boolean;
    databaseBackend: 'postgres' | 'pglite';
    redisConfigured: boolean;
    oidcEnabled: boolean;
    emailAddon: CloudronEmailAddonInfo;
    imapAddon: { enabled: boolean; host: string; port: number; toAddress: string };
    smtpAddon: { enabled: boolean; host: string; port: number; from: string };
  };
}

export type CalendarSubView = 'day' | 'week' | 'year';

export interface CalendarLayer {
  id: string;
  name: string;
  color: string;
  visible: boolean;
  is_default: boolean;
  position: number;
}

export interface CalendarEvent {
  id: string;
  source_event_id?: string;
  is_occurrence?: boolean;
  calendar_id: string;
  calendar_name?: string;
  calendar_color?: string;
  thread_id: string | null;
  thread_subject?: string | null;
  title: string;
  notes: string;
  location: string;
  start_at: string;
  end_at: string;
  all_day: boolean;
  is_maybe: boolean;
  is_circled: boolean;
  show_countdown: boolean;
  recurrence: 'none' | 'weekly' | 'monthly' | 'yearly';
}

export interface CalendarCountdown {
  id: string;
  title: string;
  start_at: string;
  calendar_color: string;
  days_until: number;
}

export interface CalendarWeeklyTodo {
  id: string;
  week_start: string;
  title: string;
  completed: boolean;
  carried_over?: boolean;
  position: number;
}

export interface CalendarHabit {
  id: string;
  name: string;
  emoji: string;
  color: string;
  position: number;
}

export interface CalendarHabitLog {
  habit_id: string;
  day_date: string;
}

export interface CalendarTimeEntry {
  id: string;
  title: string;
  category: string;
  started_at: string;
  ended_at: string | null;
  notes: string;
}

export interface CalendarOverviewResponse {
  view: CalendarSubView;
  date: string;
  weekStart: string;
  calendars: CalendarLayer[];
  events: CalendarEvent[];
  countdowns: CalendarCountdown[];
  dayMeta: Record<string, { label: string; journal: string }>;
  weeklyTodos: CalendarWeeklyTodo[];
  habits: CalendarHabit[];
  habitLogs: CalendarHabitLog[];
  timeEntries: CalendarTimeEntry[];
}
