import React, { useState } from 'react';
import { Bookmark, Clock, Hourglass, StickyNote } from 'lucide-react';
import { api } from '../api';
import type { ThreadSummary } from '../types';
import { strings, type Locale } from '../i18n';

type Lane = 'is_reply_later' | 'is_waiting_on' | 'is_set_aside';

export function Pinboard({items, locale, open, note, refresh}: {
  items: ThreadSummary[];
  locale: Locale;
  open: (id: string) => void;
  note: (thread: ThreadSummary) => void;
  refresh: () => void;
}) {
  const t = strings[locale];
  const de = locale === 'de';
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const lanes = [
    {key: 'is_reply_later', label: t.replyLater, Icon: Clock},
    {key: 'is_waiting_on', label: t.waitingOn, Icon: Hourglass},
    {key: 'is_set_aside', label: t.setAside, Icon: Bookmark},
  ] as const;

  async function move(item: ThreadSummary, from: Lane, to: Lane | '') {
    setBusy(true);
    setFailed(false);
    try {
      await api.patchThread(item.id, { [from]: false, ...(to && !item[to] ? { [to]: true } : {}) });
      refresh();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return <>
    {failed && <p role="alert">{de ? 'Änderung fehlgeschlagen.' : 'Change failed.'}</p>}
    <div className="pinboard">
      {lanes.map(({key, label, Icon}) => {
        const cards = items.filter(item => item[key]);
        return <section key={key}>
          <h3><Icon size={15}/>{label} · {cards.length}</h3>
          {!cards.length && <small>{de ? 'Keine offenen Mails' : 'No open mail'}</small>}
          {cards.map(item => <article key={item.id}>
            <button className="pin-link" onClick={() => open(item.id)}>
              <small>{item.primary_sender_name || item.primary_sender_email}</small>
              {item.subject}
            </button>
            <button className="note-slip" onClick={() => note(item)}>
              <StickyNote size={14}/>{item.note_preview || t.addNote}
            </button>
            {!!item.steps_total && <small>{t.stepsTitle} · {item.steps_done}/{item.steps_total}</small>}
            <select aria-label={label + ' · ' + item.subject} value={key} disabled={busy}
              onChange={e => void move(item, key, e.target.value as Lane | '')}>
              {lanes.map(lane => <option key={lane.key} value={lane.key}>{lane.label}</option>)}
              <option value="">{de ? 'Aus dieser Spalte entfernen' : 'Remove from this column'}</option>
            </select>
          </article>)}
        </section>;
      })}
    </div>
  </>;
}
