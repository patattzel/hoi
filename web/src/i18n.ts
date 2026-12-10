export type Locale = 'de' | 'en';

export const strings = {
  de: {
    screener: 'The Screener',
    imbox: 'Imbox',
    feed: 'The Feed',
    paperTrail: 'Paper Trail',
    everything: 'Alles',
    sent: 'Gesendet',
    ignored: 'Ignoriert',
    files: 'Dateien',
    clips: 'Clips',
    world: 'HOI World',
    senders: 'Absender',
    settings: 'Einstellungen',
    compose: 'Schreiben',
    searchPlaceholder: 'Suchen… ( / )',
    newForYou: 'Neu für dich',
    previouslySeen: 'Bereits gesehen',
    replyLater: 'Später antworten',
    setAside: 'Zurückgestellt',
    focusAndReply: 'Focus & Reply',
    bubbleUp: 'Bubble Up',
    ignoreThread: 'Thread ignorieren',
    unignoreThread: 'Nicht mehr ignorieren',
    mergeThread: 'Threads zusammenführen',
    renameSubject: 'Betreff umbenennen',
    privateNotes: 'Private Notizen',
    clipIt: 'Clip It',
    markSeen: 'Als gesehen markieren',
    markUnseen: 'Als neu markieren',
    back: 'Zurück',
    spyPixelsBlocked: (n: number) =>
      n === 1 ? '1 Spy-Pixel blockiert' : `${n} Spy-Pixel blockiert`,
    screenerSubtitle: 'Du entscheidest, wer in dein Postfach darf. Neue Absender warten hier, bis du zustimmst.',
    screenerEmptyTitle: 'Alles gescreent – totale Ruhe!',
    screenerEmptySub: 'Keine neuen Absender warten auf deine Entscheidung. Du kannst oben jederzeit eine Test-Mail simulieren.',
    allowImbox: 'Ja → Imbox',
    allowFeed: 'In The Feed',
    allowPaperTrail: 'Paper Trail',
    blockSender: 'Nein, blockieren',
    feedSubtitle: 'Newsletter & Updates – direkt aufgeklappt zum entspannten Durchlesen.',
    paperTrailSubtitle: 'Rechnungen, Bestellbestätigungen und Belege – sauber chronologisch abgelegt.',
    imboxSubtitle: 'Wichtige Nachrichten von echten Menschen, denen du grünes Licht gegeben hast.',
    simulateMail: 'Test-Mail simulieren',
    syncNow: 'IMAP synchronisieren',
    send: 'Senden',
    sendAndNext: 'Senden & Weiter',
    skip: 'Überspringen',
    cancel: 'Abbrechen',
    save: 'Speichern',
    delete: 'Löschen',
    noThreads: 'Hier ist alles wunderbar ruhig.',
    bubbledUpBadge: 'Wiedervorlage',
    replyPlaceholder: 'Antwort schreiben…',
    addNotePlaceholder: 'Private Notiz zu diesem Thread hinzufügen (nur für dich sichtbar)…',
  },
  en: {
    screener: 'The Screener',
    imbox: 'Imbox',
    feed: 'The Feed',
    paperTrail: 'Paper Trail',
    everything: 'Everything',
    sent: 'Sent',
    ignored: 'Ignored',
    files: 'Files',
    clips: 'Clips',
    world: 'HOI World',
    senders: 'Senders',
    settings: 'Settings',
    compose: 'Write',
    searchPlaceholder: 'Search… ( / )',
    newForYou: 'New For You',
    previouslySeen: 'Previously Seen',
    replyLater: 'Reply Later',
    setAside: 'Set Aside',
    focusAndReply: 'Focus & Reply',
    bubbleUp: 'Bubble Up',
    ignoreThread: 'Ignore thread',
    unignoreThread: 'Stop ignoring',
    mergeThread: 'Merge threads',
    renameSubject: 'Rename subject',
    privateNotes: 'Private Notes',
    clipIt: 'Clip It',
    markSeen: 'Mark as seen',
    markUnseen: 'Mark as new',
    back: 'Back',
    spyPixelsBlocked: (n: number) =>
      n === 1 ? '1 spy pixel blocked' : `${n} spy pixels blocked`,
    screenerSubtitle: 'You decide who reaches you. First-time senders wait here until you say yes.',
    screenerEmptyTitle: 'All screened — total calm!',
    screenerEmptySub: 'No new senders waiting. You can simulate a test email anytime from the top bar.',
    allowImbox: 'Yes → Imbox',
    allowFeed: 'Send to Feed',
    allowPaperTrail: 'Paper Trail',
    blockSender: 'No, block',
    feedSubtitle: 'Newsletters & updates — already opened for calm, effortless reading.',
    paperTrailSubtitle: 'Receipts, invoices, and confirmations — neatly archived chronologically.',
    imboxSubtitle: 'Important emails from real people you approved in The Screener.',
    simulateMail: 'Simulate email',
    syncNow: 'Sync IMAP',
    send: 'Send',
    sendAndNext: 'Send & Next',
    skip: 'Skip',
    cancel: 'Cancel',
    save: 'Save',
    delete: 'Delete',
    noThreads: 'Everything here is wonderfully calm.',
    bubbledUpBadge: 'Bubbled Up',
    replyPlaceholder: 'Write your reply…',
    addNotePlaceholder: 'Add a private note to this thread (only visible to you)…',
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
