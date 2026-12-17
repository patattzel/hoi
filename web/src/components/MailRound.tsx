import React, { useEffect, useRef, useState } from 'react';
import { Bookmark, Calendar, Check, Clock, ListPlus, LockKeyhole, Paperclip, Undo2, X } from 'lucide-react';
import { api } from '../api';
import { strings, type Locale } from '../i18n';
import type { ThreadDetailResponse, ThreadSummary } from '../types';

type Change = Partial<Pick<ThreadSummary, 'is_seen' | 'is_set_aside' | 'is_reply_later'>>;
type Props = {
  queue: ThreadSummary[];
  noteOnly: boolean;
  locale: Locale;
  onClose: (openId?: string) => void;
};

export function MailRound({ queue, noteOnly, locale, onClose }: Props) {
  const de = locale === 'de';
  const t = strings[locale];
  const modal = useRef<HTMLDialogElement>(null);
  const [history, setHistory] = useState<(Change | null)[]>([]);
  const [detail, setDetail] = useState<ThreadDetailResponse>();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const current = queue[history.length];
  const data = detail?.thread.id === current?.id ? detail : undefined;
  const last = data?.messages.at(-1);
  const title = noteOnly ? t.privateNotes : de ? 'Postrunde' : 'Mail round';

  useEffect(() => {
    const el = modal.current!;
    el.showModal();
    return () => el.close();
  }, []);

  useEffect(() => {
    if (!current) return;
    let live = true;
    setDetail(undefined);
    setError('');
    api.threadDetail(current.id).then(result => {
      if (live) setDetail(result);
    }).catch(() => {
      if (live) setError(de ? 'Laden fehlgeschlagen.' : 'Could not load mail.');
    });
    return () => { live = false; };
  }, [current, retry]);

  function leave(id?: string) {
    if (busy || (draft.trim() && !confirm(de ? 'Ungespeicherte Notiz verwerfen?' : 'Discard unsaved note?'))) return;
    onClose(id);
  }

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch {
      setError(de ? 'Nicht gespeichert. Bitte erneut versuchen.' : 'Could not save. Please retry.');
    } finally {
      setBusy(false);
    }
  }

  function advance(flag?: 'is_reply_later' | 'is_set_aside') {
    if (!data) return;
    void run(async () => {
      const previous: Change = { is_seen: data.thread.is_seen };
      const patch: Change = { is_seen: true };
      if (flag) {
        previous[flag] = data.thread[flag];
        patch[flag] = true;
      }
      await api.patchThread(current.id, patch);
      setHistory([...history, previous]);
    });
  }

  function undo() {
    void run(async () => {
      const previous = history.at(-1);
      if (previous) await api.patchThread(queue[history.length - 1].id, previous);
      setHistory(history.slice(0, -1));
    });
  }

  useEffect(() => {
    if (noteOnly && data) modal.current?.querySelector('textarea')?.focus();
  }, [noteOnly, data?.thread.id]);

  const locked = busy || Boolean(draft.trim());
  return (
    <dialog ref={modal} className="mail-round" aria-label={title}
      onCancel={e => { e.preventDefault(); leave(); }}
      onKeyDown={e => e.stopPropagation()}>
      <header>
        <strong>{title}</strong>
        {!noteOnly && <span aria-live="polite">{Math.min(history.length + 1, queue.length)} / {queue.length}</span>}
        {history.length > 0 && <button className="btn btn-ghost btn-sm" disabled={locked} onClick={undo}>
          <Undo2 size={15}/>{t.undo}
        </button>}
        <button className="btn btn-icon" disabled={busy} aria-label={de ? 'Schließen' : 'Close'} onClick={() => leave()}><X size={17}/></button>
      </header>
      {!noteOnly && <progress value={history.length} max={queue.length} aria-label={title}/>}
      {current ? <article key={current.id}>
        <small>{current.primary_sender_name} · {current.primary_sender_email}</small>
        <h2>{current.subject}</h2>
        {!data && !error && <p role="status">{de ? 'Lädt…' : 'Loading…'}</p>}
        {data && <>
          {!noteOnly && <>
            {last && <small>{de ? 'Letzte Nachricht von' : 'Last message from'} {last.from_name || last.from_email}</small>}
            <p className="round-copy">{last?.text_body?.trim() || current.snippet}</p>
            <button className="btn btn-sm" onClick={() => leave(current.id)} disabled={busy}>
              {current.has_attachments && <Paperclip size={14}/>}
              {de ? 'Unterhaltung öffnen' : 'Open conversation'} ({data.messages.length})
            </button>
          </>}
          <section className="memo-pad">
            <strong><LockKeyhole size={13}/> {de ? 'Nur für dich · wird nie mitgesendet' : 'Private · never sent with replies'}</strong>
            {data.notes.map(note => <div className="memo" key={note.id}>
              {note.content}
              {note.content.length <= 240 && !data.steps.some(step => step.title === note.content) &&
                <button className="btn btn-xs" disabled={busy} onClick={() => run(async () => {
                  const { step } = await api.addStep(current.id, note.content);
                  setDetail({ ...data, steps: [...data.steps, step] });
                })}><ListPlus size={14}/>{de ? 'Als Schritt übernehmen' : 'Add as a step'}</button>}
            </div>)}
            <form onSubmit={e => {
              e.preventDefault();
              if (draft.trim()) void run(async () => {
                const { note } = await api.addNote(current.id, draft.trim());
                setDetail({ ...data, notes: [note, ...data.notes] });
                setDraft('');
              });
            }}>
              <textarea autoFocus={noteOnly} rows={2} value={draft} disabled={busy}
                aria-label={t.privateNotes} placeholder={de ? 'Was möchtest du dir merken?' : 'What should you remember?'}
                onChange={e => setDraft(e.target.value)}
                onKeyDown={e => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') e.currentTarget.form?.requestSubmit();
                }}/>
              <button className="btn btn-sm btn-stamp" disabled={busy || !draft.trim()}>{t.save}</button>
            </form>
          </section>
          {data.steps.map(step => <label className="round-step" key={step.id}>
            <input type="checkbox" checked={step.completed} disabled={busy} onChange={() => run(async () => {
              await api.updateStep(step.id, { completed: !step.completed });
              setDetail({ ...data, steps: data.steps.map(s => s.id === step.id ? {...s, completed: !s.completed} : s) });
            })}/>
            {step.completed ? <s>{step.title}</s> : step.title}
          </label>)}
        </>}
      </article> : <article role="status">
        <h2>{de ? 'Runde geschafft.' : 'Round complete.'}</h2>
        {de ? 'Übersprungene und neu eingetroffene Mails bleiben im Eingang.' : 'Skipped and incoming mail stays in your inbox.'}
      </article>}
      {error && <div role="alert">{error} {!data && current && <button className="btn" onClick={() => setRetry(retry+1)}>{de ? 'Erneut laden' : 'Retry'}</button>}</div>}
      <footer>
        {noteOnly || !current ? <button className="btn btn-primary" disabled={busy} onClick={() => leave()}>{t.back}</button> :
          <>
            <button className="btn btn-ghost" disabled={locked} onClick={() => setHistory([...history, null])}>{t.skip}</button>
            <button className="btn" disabled={locked || !data} onClick={() => advance('is_set_aside')}><Bookmark size={15}/>{de ? 'Merken' : 'Keep'}</button>
            <button
              className="btn"
              disabled={locked || !data}
              title={de ? 'Nächste freie 20-Min-Lücke im Kalender buchen' : 'Book next free 20m calendar slot'}
              onClick={() =>
                void run(async () => {
                  const found = await api.calendarFindSlot({ durationMinutes: 20 });
                  const slot = found.slots[0];
                  if (slot && current) {
                    await api.createCalendarEvent({
                      title: `${de ? 'Antworten' : 'Reply'}: ${current.subject}`,
                      start_at: slot.start_at,
                      end_at: slot.end_at,
                      thread_id: current.id,
                    });
                  }
                  const previous: Change = { is_seen: data!.thread.is_seen, is_reply_later: data!.thread.is_reply_later };
                  await api.patchThread(current.id, { is_seen: true, is_reply_later: true });
                  setHistory([...history, previous]);
                })
              }
            >
              <Calendar size={15} />
              {de ? 'Zeit einplanen' : 'Schedule 20m'}
            </button>
            <button className="btn" disabled={locked || !data} onClick={() => advance('is_reply_later')}><Clock size={15}/>{t.replyLater}</button>
            <button className="btn btn-primary" disabled={locked || !data} onClick={() => advance()}><Check size={16}/>{de ? 'Gelesen' : 'Read'}</button>
          </>}
      </footer>
    </dialog>
  );
}
