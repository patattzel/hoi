import { DbClient } from './client.js';

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  oidc_sub TEXT UNIQUE,
  password_hash TEXT,
  signature TEXT NOT NULL DEFAULT '',
  locale TEXT NOT NULL DEFAULT 'de',
  theme TEXT NOT NULL DEFAULT 'light',
  spy_pixel_blocking BOOLEAN NOT NULL DEFAULT TRUE,
  world_slug TEXT NOT NULL DEFAULT 'me',
  world_title TEXT NOT NULL DEFAULT 'HOI World',
  world_bio TEXT NOT NULL DEFAULT 'Gedanken, Notizen und Updates – direkt per E-Mail veröffentlicht.',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS mail_accounts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  email_address TEXT NOT NULL,
  imap_host TEXT NOT NULL DEFAULT '',
  imap_port INTEGER NOT NULL DEFAULT 993,
  imap_secure BOOLEAN NOT NULL DEFAULT TRUE,
  imap_user TEXT NOT NULL DEFAULT '',
  imap_pass TEXT NOT NULL DEFAULT '',
  smtp_host TEXT NOT NULL DEFAULT '',
  smtp_port INTEGER NOT NULL DEFAULT 587,
  smtp_secure BOOLEAN NOT NULL DEFAULT FALSE,
  smtp_user TEXT NOT NULL DEFAULT '',
  smtp_pass TEXT NOT NULL DEFAULT '',
  is_cloudron_default BOOLEAN NOT NULL DEFAULT FALSE,
  last_uid INTEGER NOT NULL DEFAULT 0,
  last_synced_at TIMESTAMPTZ,
  last_error TEXT,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS senders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  domain TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'imbox', 'feed', 'paper_trail', 'blocked')),
  avatar_color TEXT NOT NULL DEFAULT '#2557D6',
  notes TEXT NOT NULL DEFAULT '',
  screened_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, email)
);
CREATE INDEX IF NOT EXISTS idx_senders_user_status ON senders(user_id, status);

CREATE TABLE IF NOT EXISTS threads (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject TEXT NOT NULL DEFAULT '(Ohne Betreff)',
  original_subject TEXT NOT NULL DEFAULT '(Ohne Betreff)',
  snippet TEXT NOT NULL DEFAULT '',
  box TEXT NOT NULL DEFAULT 'pending'
    CHECK (box IN ('pending', 'imbox', 'feed', 'paper_trail', 'blocked', 'sent')),
  is_seen BOOLEAN NOT NULL DEFAULT FALSE,
  is_reply_later BOOLEAN NOT NULL DEFAULT FALSE,
  is_set_aside BOOLEAN NOT NULL DEFAULT FALSE,
  is_ignored BOOLEAN NOT NULL DEFAULT FALSE,
  bubble_up_at TIMESTAMPTZ,
  bubbled_up BOOLEAN NOT NULL DEFAULT FALSE,
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  message_count INTEGER NOT NULL DEFAULT 0,
  has_attachments BOOLEAN NOT NULL DEFAULT FALSE,
  spy_pixels_blocked_total INTEGER NOT NULL DEFAULT 0,
  primary_sender_email TEXT NOT NULL DEFAULT '',
  primary_sender_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_threads_user_box ON threads(user_id, box, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_threads_reply_later ON threads(user_id, is_reply_later) WHERE is_reply_later = TRUE;
CREATE INDEX IF NOT EXISTS idx_threads_set_aside ON threads(user_id, is_set_aside) WHERE is_set_aside = TRUE;
CREATE INDEX IF NOT EXISTS idx_threads_bubble_up ON threads(bubble_up_at) WHERE bubble_up_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  sender_id TEXT REFERENCES senders(id) ON DELETE SET NULL,
  rfc_message_id TEXT,
  in_reply_to TEXT,
  references_header TEXT,
  from_email TEXT NOT NULL,
  from_name TEXT NOT NULL DEFAULT '',
  to_addresses JSONB NOT NULL DEFAULT '[]'::jsonb,
  cc_addresses JSONB NOT NULL DEFAULT '[]'::jsonb,
  subject TEXT NOT NULL DEFAULT '(Ohne Betreff)',
  html_raw TEXT,
  html_sanitized TEXT NOT NULL DEFAULT '',
  text_body TEXT NOT NULL DEFAULT '',
  snippet TEXT NOT NULL DEFAULT '',
  direction TEXT NOT NULL DEFAULT 'inbound' CHECK (direction IN ('inbound', 'outbound')),
  spy_pixels_blocked JSONB NOT NULL DEFAULT '[]'::jsonb,
  has_remote_images BOOLEAN NOT NULL DEFAULT FALSE,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id, received_at ASC);
CREATE INDEX IF NOT EXISTS idx_messages_rfc_id ON messages(user_id, rfc_message_id);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  storage_path TEXT NOT NULL,
  content_id TEXT,
  is_inline BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_attachments_user ON attachments(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_attachments_message ON attachments(message_id);

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  thread_id TEXT REFERENCES threads(id) ON DELETE CASCADE,
  sender_id TEXT REFERENCES senders(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notes_thread ON notes(thread_id);
CREATE INDEX IF NOT EXISTS idx_notes_sender ON notes(sender_id);

CREATE TABLE IF NOT EXISTS clips (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
  message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
  sender_email TEXT NOT NULL DEFAULT '',
  sender_name TEXT NOT NULL DEFAULT '',
  thread_subject TEXT NOT NULL DEFAULT '',
  quote_text TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_clips_user ON clips(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS world_posts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  content_html TEXT NOT NULL,
  content_text TEXT NOT NULL DEFAULT '',
  excerpt TEXT NOT NULL DEFAULT '',
  published BOOLEAN NOT NULL DEFAULT TRUE,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  source_message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_world_posts_published ON world_posts(published, published_at DESC);

CREATE TABLE IF NOT EXISTS world_subscribers (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  confirmed BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, email)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE threads ADD COLUMN IF NOT EXISTS is_golden BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS reactions JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE users ADD COLUMN IF NOT EXISTS oidc_username TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS oidc_groups JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE users ADD COLUMN IF NOT EXISTS oidc_access_token TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS oidc_refresh_token TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS oidc_token_expires_at TIMESTAMPTZ;
ALTER TABLE mail_accounts ADD COLUMN IF NOT EXISTS is_primary BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE mail_accounts ADD COLUMN IF NOT EXISTS auth_mode TEXT NOT NULL DEFAULT 'password';
ALTER TABLE mail_accounts ADD COLUMN IF NOT EXISTS aliases_json JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS thread_steps (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_thread_steps_thread ON thread_steps(thread_id, position ASC, created_at ASC);

-- =========================================================================
-- HOI CALENDAR (HEY Calendar + Linear Year View + Fizzy Craft)
-- =========================================================================
CREATE TABLE IF NOT EXISTS calendars (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#1d4ed8',
  visible BOOLEAN NOT NULL DEFAULT TRUE,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_calendars_user ON calendars(user_id, position ASC);

CREATE TABLE IF NOT EXISTS calendar_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  calendar_id TEXT NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
  thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
  all_day BOOLEAN NOT NULL DEFAULT FALSE,
  is_maybe BOOLEAN NOT NULL DEFAULT FALSE,
  is_circled BOOLEAN NOT NULL DEFAULT FALSE,
  show_countdown BOOLEAN NOT NULL DEFAULT FALSE,
  recurrence TEXT NOT NULL DEFAULT 'none'
    CHECK (recurrence IN ('none', 'weekly', 'monthly', 'yearly')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cal_events_user_range ON calendar_events(user_id, start_at, end_at);
CREATE INDEX IF NOT EXISTS idx_cal_events_thread ON calendar_events(thread_id);

CREATE TABLE IF NOT EXISTS calendar_day_meta (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day_date TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  journal TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, day_date)
);
CREATE INDEX IF NOT EXISTS idx_cal_day_meta_user ON calendar_day_meta(user_id, day_date);

CREATE TABLE IF NOT EXISTS calendar_weekly_todos (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  week_start TEXT NOT NULL,
  title TEXT NOT NULL,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cal_weekly_todos_user ON calendar_weekly_todos(user_id, week_start);

CREATE TABLE IF NOT EXISTS calendar_habits (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  emoji TEXT NOT NULL DEFAULT '✓',
  color TEXT NOT NULL DEFAULT '#246a49',
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cal_habits_user ON calendar_habits(user_id, position ASC);

CREATE TABLE IF NOT EXISTS calendar_habit_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  habit_id TEXT NOT NULL REFERENCES calendar_habits(id) ON DELETE CASCADE,
  day_date TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(habit_id, day_date)
);
CREATE INDEX IF NOT EXISTS idx_cal_habit_logs_user ON calendar_habit_logs(user_id, day_date);

CREATE TABLE IF NOT EXISTS calendar_time_entries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Fokus',
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cal_time_user ON calendar_time_entries(user_id, started_at DESC);

-- =========================================================================
-- HOI v2: Waiting on Reply, Sender Bundling, Unsubscribe Shield & Snippets
-- =========================================================================
ALTER TABLE threads ADD COLUMN IF NOT EXISTS is_waiting_on BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE threads ADD COLUMN IF NOT EXISTS waiting_since TIMESTAMPTZ;
ALTER TABLE senders ADD COLUMN IF NOT EXISTS is_bundled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS unsubscribe_url TEXT;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS unsubscribe_mailto TEXT;

CREATE TABLE IF NOT EXISTS snippets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shortcut TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, shortcut)
);
CREATE INDEX IF NOT EXISTS idx_snippets_user ON snippets(user_id, shortcut ASC);
CREATE INDEX IF NOT EXISTS idx_threads_waiting_on ON threads(user_id, is_waiting_on) WHERE is_waiting_on = TRUE;

-- =========================================================================
-- HOI v2.1: Multi-Mailbox Attribution, Identities, IMAP UIDs & Contacts
-- =========================================================================
ALTER TABLE mail_accounts ADD COLUMN IF NOT EXISTS identities_json JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE mail_accounts ADD COLUMN IF NOT EXISTS sieve_host TEXT NOT NULL DEFAULT '';
ALTER TABLE mail_accounts ADD COLUMN IF NOT EXISTS sieve_port INTEGER NOT NULL DEFAULT 4190;
ALTER TABLE mail_accounts ADD COLUMN IF NOT EXISTS sieve_secure BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE mail_accounts ADD COLUMN IF NOT EXISTS sync_spam_acl BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE threads ADD COLUMN IF NOT EXISTS account_id TEXT REFERENCES mail_accounts(id) ON DELETE SET NULL;
ALTER TABLE threads ADD COLUMN IF NOT EXISTS mailbox_email TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_threads_user_account ON threads(user_id, account_id, last_message_at DESC);

ALTER TABLE messages ADD COLUMN IF NOT EXISTS account_id TEXT REFERENCES mail_accounts(id) ON DELETE SET NULL;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS mailbox_email TEXT NOT NULL DEFAULT '';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS delivered_to TEXT NOT NULL DEFAULT '';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS imap_uid INTEGER;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS imap_folder TEXT NOT NULL DEFAULT 'INBOX';

ALTER TABLE threads ADD COLUMN IF NOT EXISTS trashed_at TIMESTAMPTZ;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS trash_origin TEXT;
CREATE INDEX IF NOT EXISTS idx_hoi_trash ON threads(user_id, trashed_at DESC) WHERE trashed_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS collected_contacts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  send_count INTEGER NOT NULL DEFAULT 1,
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, email)
);
CREATE INDEX IF NOT EXISTS idx_collected_contacts_user ON collected_contacts(user_id, send_count DESC, last_used_at DESC);
`;

export interface SchemaMigration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: SchemaMigration[] = [
  {
    version: 1,
    name: '001_initial_schema',
    sql: SCHEMA_SQL,
  },
  {
    version: 2,
    name: '002_standards_caldav_imap_drafts_rules_imip_ai_jmap',
    sql: `
-- Calendar standards: CalDAV sync metadata, RRULE, Timezone, iMIP attendees, feed tokens
ALTER TABLE calendars ADD COLUMN IF NOT EXISTS caldav_url TEXT NOT NULL DEFAULT '';
ALTER TABLE calendars ADD COLUMN IF NOT EXISTS caldav_username TEXT NOT NULL DEFAULT '';
ALTER TABLE calendars ADD COLUMN IF NOT EXISTS caldav_password_enc TEXT NOT NULL DEFAULT '';
ALTER TABLE calendars ADD COLUMN IF NOT EXISTS caldav_ctag TEXT NOT NULL DEFAULT '';
ALTER TABLE calendars ADD COLUMN IF NOT EXISTS caldav_sync_token TEXT NOT NULL DEFAULT '';
ALTER TABLE calendars ADD COLUMN IF NOT EXISTS last_synced_at TIMESTAMPTZ;

ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS rrule TEXT NOT NULL DEFAULT '';
ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'UTC';
ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS ical_uid TEXT NOT NULL DEFAULT '';
ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS caldav_href TEXT NOT NULL DEFAULT '';
ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS caldav_etag TEXT NOT NULL DEFAULT '';
ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS rsvp_status TEXT NOT NULL DEFAULT '';
ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS organizer_email TEXT NOT NULL DEFAULT '';
ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS attendees_json JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS source_message_id TEXT REFERENCES messages(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_cal_events_ical_uid ON calendar_events(user_id, ical_uid) WHERE ical_uid != '';

-- User-level token for subscribable /api/calendar/feed.ics, modular feature flags & local Ollama AI config
ALTER TABLE users ADD COLUMN IF NOT EXISTS calendar_feed_token TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS features_json JSONB NOT NULL DEFAULT '{"world":true,"habits":true,"timeTracking":true,"clips":true,"ai":false}'::jsonb;
ALTER TABLE users ADD COLUMN IF NOT EXISTS ollama_url TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS ollama_model TEXT NOT NULL DEFAULT 'llama3.2';

-- Store raw text/calendar part on messages for iMIP RSVP cards
ALTER TABLE messages ADD COLUMN IF NOT EXISTS ical_raw TEXT;

-- Multi-folder IMAP sync state with UIDVALIDITY & CONDSTORE/HIGHESTMODSEQ
CREATE TABLE IF NOT EXISTS imap_folder_state (
  account_id TEXT NOT NULL REFERENCES mail_accounts(id) ON DELETE CASCADE,
  folder TEXT NOT NULL,
  uid_validity BIGINT NOT NULL DEFAULT 0,
  highest_modseq BIGINT NOT NULL DEFAULT 0,
  last_uid INTEGER NOT NULL DEFAULT 0,
  last_synced_at TIMESTAMPTZ,
  PRIMARY KEY (account_id, folder)
);

-- Server-side & IMAP-synced Drafts (replaces localStorage-only drafts)
CREATE TABLE IF NOT EXISTS drafts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id TEXT REFERENCES mail_accounts(id) ON DELETE SET NULL,
  thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
  from_address TEXT NOT NULL DEFAULT '',
  to_addresses JSONB NOT NULL DEFAULT '[]'::jsonb,
  cc_addresses JSONB NOT NULL DEFAULT '[]'::jsonb,
  subject TEXT NOT NULL DEFAULT '',
  body_text TEXT NOT NULL DEFAULT '',
  imap_uid INTEGER,
  imap_folder TEXT NOT NULL DEFAULT 'Drafts',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_drafts_user ON drafts(user_id, updated_at DESC);

-- Domain & Subject Screener rules (synced to ManageSieve)
CREATE TABLE IF NOT EXISTS screener_rules (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_type TEXT NOT NULL CHECK (match_type IN ('sender', 'domain', 'subject')),
  match_value TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('imbox', 'feed', 'paper_trail', 'blocked')),
  sieve_synced BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, match_type, match_value)
);
CREATE INDEX IF NOT EXISTS idx_screener_rules_user ON screener_rules(user_id, match_type);

-- Optional JMAP protocol support on mail_accounts
ALTER TABLE mail_accounts ADD COLUMN IF NOT EXISTS protocol TEXT NOT NULL DEFAULT 'imap';
ALTER TABLE mail_accounts ADD COLUMN IF NOT EXISTS jmap_session_url TEXT NOT NULL DEFAULT '';
ALTER TABLE mail_accounts ADD COLUMN IF NOT EXISTS jmap_token_enc TEXT NOT NULL DEFAULT '';
`,
  },
  {
    version: 3,
    name: '003_fulltext_search_indexes',
    sql: `
CREATE INDEX IF NOT EXISTS idx_threads_fts ON threads
  USING GIN (to_tsvector('simple', coalesce(subject, '') || ' ' || coalesce(snippet, '') || ' ' || coalesce(primary_sender_name, '') || ' ' || coalesce(primary_sender_email, '')));
CREATE INDEX IF NOT EXISTS idx_messages_fts ON messages
  USING GIN (to_tsvector('simple', coalesce(subject, '') || ' ' || coalesce(text_body, '')));
CREATE INDEX IF NOT EXISTS idx_notes_fts ON notes
  USING GIN (to_tsvector('simple', coalesce(content, '')));
CREATE INDEX IF NOT EXISTS idx_attachments_fts ON attachments
  USING GIN (to_tsvector('simple', coalesce(filename, '')));
`,
  },
];

export async function runMigrations(db: DbClient): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const appliedRes = await db.query<{ version: number }>(
    `SELECT version FROM schema_migrations ORDER BY version ASC`
  );
  const applied = new Set(appliedRes.rows.map((r) => Number(r.version)));

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    await db.exec(migration.sql);
    await db.query(
      `INSERT INTO schema_migrations (version, name) VALUES ($1, $2) ON CONFLICT (version) DO NOTHING`,
      [migration.version, migration.name]
    );
  }
}

