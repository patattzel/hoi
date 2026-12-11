import type { ThemeId } from './types';

export type Locale = 'de' | 'en';

export interface ThemeMeta {
  id: ThemeId;
  labelDe: string;
  labelEn: string;
  swatchBg: string;
  swatchPaper: string;
  swatchAccent: string;
  isDark: boolean;
}

export const THEME_META: ThemeMeta[] = [
  {
    id: 'light',
    labelDe: 'Swiss Cotton',
    labelEn: 'Swiss Cotton',
    swatchBg: '#f4f1ea',
    swatchPaper: '#fcfbf8',
    swatchAccent: '#1d4ed8',
    isDark: false,
  },
  {
    id: 'nordic_sand',
    labelDe: 'Atelier Linen',
    labelEn: 'Atelier Linen',
    swatchBg: '#ece6da',
    swatchPaper: '#f7f3eb',
    swatchAccent: '#1b4965',
    isDark: false,
  },
  {
    id: 'dark',
    labelDe: 'Obsidian Desk',
    labelEn: 'Obsidian Desk',
    swatchBg: '#111110',
    swatchPaper: '#191816',
    swatchAccent: '#6b96f8',
    isDark: true,
  },
  {
    id: 'tokyo_night',
    labelDe: 'Tokyo Night',
    labelEn: 'Tokyo Night',
    swatchBg: '#131620',
    swatchPaper: '#1a1e2c',
    swatchAccent: '#7aa2f7',
    isDark: true,
  },
  {
    id: 'everforest',
    labelDe: 'Alpine Pine',
    labelEn: 'Alpine Pine',
    swatchBg: '#1b2220',
    swatchPaper: '#232b28',
    swatchAccent: '#7fbbb3',
    isDark: true,
  },
];

export function isDarkTheme(theme: ThemeId | string | undefined): boolean {
  return theme === 'dark' || theme === 'tokyo_night' || theme === 'everforest';
}

export const strings = {
  de: {
    screener: 'Neue Absender',
    imbox: 'Posteingang',
    feed: 'Lesestoff',
    paperTrail: 'Belege',
    bubbleUpView: 'Wiedervorlage',
    waitingOn: 'Warten auf Antwort',
    everything: 'Alles',
    sent: 'Gesendet',
    trash: 'Papierkorb',
    toTrash: 'Unterhaltung in den Papierkorb verschieben',
    restore: 'Wiederherstellen',
    ignored: 'Stummgeschaltet',
    files: 'Dateien',
    clips: 'Clips',
    world: 'HOI World',
    senders: 'Absender',
    settings: 'Einstellungen',
    compose: 'Schreiben',
    searchTrigger: 'Suchen…',
    newForYou: 'Neu für dich',
    previouslySeen: 'Gelesen',
    bubbledUpSection: 'Wieder vorgelegt',
    replyLater: 'Später antworten',
    setAside: 'Gemerkt',
    focusAndReply: 'Antworten am Stück',
    bubbleUp: 'Wiedervorlage',
    ignoreThread: 'Stummschalten',
    unignoreThread: 'Stummschaltung aufheben',
    mergeThread: 'Zusammenführen',
    renameSubject: 'Betreff umbenennen',
    privateNotes: 'Private Notiz',
    addNote: 'Private Notiz anheften',
    clipIt: 'Clip speichern',
    markSeen: 'Als gelesen markieren',
    markUnseen: 'Als neu markieren',
    back: 'Zurück',
    spyPixelsBlocked: (n: number) =>
      n === 1 ? '1 Tracker blockiert' : `${n} Tracker blockiert`,
    screenerSubtitle: 'Du entscheidest, wer dich erreichen darf. Neue Absender warten hier.',
    screenerEmptyTitle: 'Alles geprüft',
    screenerEmptySub: 'Keine neuen Absender warten auf deine Entscheidung.',
    allowImbox: 'Posteingang',
    allowFeed: 'Lesestoff',
    allowPaperTrail: 'Belege',
    blockSender: 'Blockieren',
    feedSubtitle: 'Newsletter & Updates, direkt zum Lesen aufgeklappt.',
    paperTrailSubtitle: 'Rechnungen, Tickets und Belege in ruhiger zeitlicher Ordnung.',
    imboxSubtitle: 'Nachrichten von Menschen, denen du zugestimmt hast.',
    bubbleUpSubtitle: 'Diese Nachrichten erscheinen zur gewählten Zeit wieder im Posteingang.',
    replyLaterSubtitle: 'Alle Mails, auf die du noch antworten möchtest.',
    setAsideSubtitle: 'Infos und Codes, die du kurz griffbereit brauchst.',
    waitingOnSubtitle:
      'Gesendete Konversationen, bei denen du noch auf eine Rückmeldung wartest – klären sich bei Eingang einer Antwort automatisch.',
    simulateMail: 'Test-Mail empfangen',
    syncNow: 'IMAP synchronisieren',
    send: 'Senden',
    sendAndNext: 'Senden & Weiter',
    skip: 'Überspringen',
    cancel: 'Abbrechen',
    save: 'Speichern',
    delete: 'Löschen',
    undo: 'Rückgängig',
    sendNow: 'Jetzt senden',
    noThreads: 'Hier liegt gerade nichts an.',
    imboxAllCaughtUp: 'Alles gelesen für den Moment.',
    bubbledUpBadge: 'Wiedervorlage',
    replyPlaceholder: 'Deine Antwort…',
    addNotePlaceholder: 'Notiz zu diesem Thread (nur für dich sichtbar)…',
    shortcuts: 'Tastaturkürzel',
    goldenTicket: 'Anheften',
    unpin: 'Lösen',
    unpinned: 'Nicht mehr angeheftet',
    pinned: 'Angeheftet',
    goldenBadge: 'PIN',
    stepsTitle: 'Schritte',
    addStepPlaceholder: 'Nächsten Schritt hinzufügen…',
    addReaction: 'Reaktion',
    bottomSearch: 'Suchen & Befehle',
    calendar: 'Kalender',
    calDay: 'Tag',
    calWeek: 'Woche',
    calYear: 'Jahr',
    calToday: 'Heute',
    calSometimeThisWeek: 'Irgendwann diese Woche',
    calHabits: 'Gewohnheiten',
    calJournal: 'Tages-Journal',
    calTimeTrack: 'Zeiterfassung',
    calAddToCalendar: 'In Kalender',
    bundleSenders: 'Absender bündeln',
    unsubscribe: 'Abmelden',
    snippets: 'Textbausteine',
    insertFreeSlots: 'Freie Zeiten',
    senderDossier: 'Dossier',
    splitMode: 'Lesebereich',
    deskMode: 'Liste',
    todayBriefing: 'Heute',
  },
  en: {
    screener: 'New senders',
    imbox: 'Inbox',
    feed: 'Reading',
    paperTrail: 'Receipts',
    bubbleUpView: 'Reminders',
    waitingOn: 'Awaiting Reply',
    everything: 'Everything',
    sent: 'Sent',
    trash: 'Trash',
    toTrash: 'Move conversation to trash',
    restore: 'Restore',
    ignored: 'Muted',
    files: 'Files',
    clips: 'Clips',
    world: 'HOI World',
    senders: 'Senders',
    settings: 'Settings',
    compose: 'Write',
    searchTrigger: 'Search…',
    newForYou: 'New for you',
    previouslySeen: 'Previously seen',
    bubbledUpSection: 'Reminder',
    replyLater: 'Reply Later',
    setAside: 'Set Aside',
    focusAndReply: 'Focus & Reply',
    bubbleUp: 'Reminders',
    ignoreThread: 'Mute thread',
    unignoreThread: 'Unmute thread',
    mergeThread: 'Merge threads',
    renameSubject: 'Rename subject',
    privateNotes: 'Private Note',
    addNote: 'Pin private note',
    clipIt: 'Save clip',
    markSeen: 'Mark as seen',
    markUnseen: 'Mark as new',
    back: 'Back',
    spyPixelsBlocked: (n: number) =>
      n === 1 ? '1 tracker blocked' : `${n} trackers blocked`,
    screenerSubtitle: 'You decide who reaches your Inbox. First-time senders wait here.',
    screenerEmptyTitle: 'All caught up',
    screenerEmptySub: 'No new senders are waiting for your decision.',
    allowImbox: 'Inbox',
    allowFeed: 'Reading',
    allowPaperTrail: 'Receipts',
    blockSender: 'Block',
    feedSubtitle: 'Newsletters and updates, opened for calm reading.',
    paperTrailSubtitle: 'Receipts, confirmations, and records in quiet chronological order.',
    imboxSubtitle: 'Messages from people you approved.',
    bubbleUpSubtitle: 'Threads scheduled to return when the timing is right.',
    replyLaterSubtitle: 'Messages queued for thoughtful replies.',
    setAsideSubtitle: 'Details and codes kept close at hand.',
    waitingOnSubtitle:
      'Sent conversations waiting for a reply — automatically cleared as soon as they write back.',
    simulateMail: 'Receive test email',
    syncNow: 'Sync IMAP',
    send: 'Send',
    sendAndNext: 'Send & Next',
    skip: 'Skip',
    cancel: 'Cancel',
    save: 'Save',
    delete: 'Delete',
    undo: 'Undo',
    sendNow: 'Send now',
    noThreads: 'Nothing waiting here.',
    imboxAllCaughtUp: 'All caught up for now.',
    bubbledUpBadge: 'Reminder',
    replyPlaceholder: 'Write your reply…',
    addNotePlaceholder: 'Private note on this thread (only visible to you)…',
    shortcuts: 'Keyboard shortcuts',
    goldenTicket: 'Pin',
    unpin: 'Unpin',
    unpinned: 'Unpinned',
    pinned: 'Pinned',
    goldenBadge: 'PIN',
    stepsTitle: 'Steps',
    addStepPlaceholder: 'Add next step…',
    addReaction: 'React',
    bottomSearch: 'Search & Commands',
    calendar: 'Calendar',
    calDay: 'Day',
    calWeek: 'Week',
    calYear: 'Year',
    calToday: 'Today',
    calSometimeThisWeek: 'Sometime this week',
    calHabits: 'Habits',
    calJournal: 'Daily journal',
    calTimeTrack: 'Time tracking',
    calAddToCalendar: 'Add to calendar',
    bundleSenders: 'Bundle senders',
    unsubscribe: 'Unsubscribe',
    snippets: 'Snippets',
    insertFreeSlots: 'Free slots',
    senderDossier: 'Dossier',
    splitMode: 'Split',
    deskMode: 'Desk',
    todayBriefing: 'Today',
  },
};

export function formatRelativeTime(iso: string, locale: Locale): string {
  const date = new Date(iso);
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return locale === 'de' ? 'Gerade eben' : 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return locale === 'de' ? `vor ${diffMin} Min.` : `${diffMin}m ago`;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return locale === 'de' ? `vor ${diffHrs} Std.` : `${diffHrs}h ago`;
  const diffDays = Math.floor(diffHrs / 24);
  if (diffDays === 1) return locale === 'de' ? 'Gestern' : 'Yesterday';
  if (diffDays < 7) return locale === 'de' ? `vor ${diffDays} Tagen` : `${diffDays}d ago`;
  return date.toLocaleDateString(locale === 'de' ? 'de-DE' : 'en-US', {
    day: 'numeric',
    month: 'short',
  });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function estimateReadingMinutes(htmlOrText: string): number {
  const text = htmlOrText
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = text ? text.split(' ').length : 0;
  return Math.max(1, Math.round(words / 200));
}

const LIGHT_STAMPS = [
  { bg: '#EAE7DF', fg: '#3E3A33', border: '#DDD7CA' }, // Warm Stone
  { bg: '#E5EAEF', fg: '#2C3E55', border: '#D2DCE6' }, // Slate Mist
  { bg: '#E4EBE4', fg: '#2D4433', border: '#CFE0CF' }, // Sage Wash
  { bg: '#F2E7DC', fg: '#5C3B22', border: '#E4D2C1' }, // Clay Sand
  { bg: '#ECEAE4', fg: '#443F35', border: '#DBD7CD' }, // Warm Taupe
  { bg: '#EFEBD9', fg: '#4F4524', border: '#DFD8BC' }, // Parchment Ochre
];

const DARK_STAMPS = [
  { bg: '#2A2824', fg: '#D8D2C7', border: '#3B3832' },
  { bg: '#232B34', fg: '#BDCEE0', border: '#323E4B' },
  { bg: '#222D25', fg: '#B9D3BE', border: '#314136' },
  { bg: '#302721', fg: '#E0C6B0', border: '#43362D' },
  { bg: '#262B30', fg: '#C8D0D8', border: '#353D45' },
  { bg: '#2E2A1E', fg: '#DED3AD', border: '#413C2A' },
];

export function getMonogramPalette(
  key: string,
  isDark = false
): { bg: string; fg: string; border: string } {
  let hash = 0;
  const normalized = (key || 'hoi').toLowerCase();
  for (let i = 0; i < normalized.length; i++) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
  }
  const palette = isDark ? DARK_STAMPS : LIGHT_STAMPS;
  return palette[hash % palette.length];
}
