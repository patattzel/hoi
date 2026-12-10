import React, { useEffect, useState } from 'react';
import { ExternalLink, Rss, Send, Trash2 } from 'lucide-react';
import type { WorldPost, WorldSubscriber } from '../types';
import { api } from '../api';
import { Locale } from '../i18n';

interface WorldViewProps {
  locale: Locale;
  onToast: (msg: string) => void;
}

export const WorldView: React.FC<WorldViewProps> = ({ locale, onToast }) => {
  const [posts, setPosts] = useState<WorldPost[]>([]);
  const [subscribers, setSubscribers] = useState<WorldSubscriber[]>([]);
  const [worldEmail, setWorldEmail] = useState('world@hoi.local');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [publishing, setPublishing] = useState(false);

  const load = () => {
    void api.worldPosts().then((res) => {
      setPosts(res.posts);
      setSubscribers(res.subscribers);
      setWorldEmail(res.worldEmail);
    });
  };

  useEffect(() => {
    load();
  }, []);

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !body.trim()) return;
    setPublishing(true);
    try {
      await api.createWorldPost(title.trim(), body.trim());
      setTitle('');
      setBody('');
      onToast('Beitrag auf HOI World veröffentlicht');
      load();
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div className="page-title-wrap">
          <h1>HOI World</h1>
          <p className="page-subtitle">
            {locale === 'de'
              ? `Schreibe eine E-Mail an ${worldEmail} oder direkt hier – HOI veröffentlicht sie als Blogpost und RSS-Feed.`
              : `Email ${worldEmail} or publish directly here — HOI turns it into a public blog post and RSS feed.`}
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <a href="/world" target="_blank" rel="noreferrer" className="btn btn-sm">
            <ExternalLink size={13} /> Blog öffnen
          </a>
          <a href="/world/feed.xml" target="_blank" rel="noreferrer" className="btn btn-sm btn-stamp">
            <Rss size={13} /> RSS-Feed
          </a>
        </div>
      </div>

      <form className="sheet" style={{ padding: 22 }} onSubmit={handlePublish}>
        <h2 style={{ margin: '0 0 14px', fontSize: 16.5, fontWeight: 700 }}>
          Neuen Beitrag veröffentlichen
        </h2>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="field">
            <label>Überschrift</label>
            <input
              id="world-post-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="z. B. Warum ich meine E-Mails wieder selbst hoste"
            />
          </div>
          <div className="field">
            <label>Beitragstext (unterstützt **fett**, *kursiv*, `code`, &gt; Zitate)</label>
            <textarea
              id="world-post-body"
              rows={5}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Schreib einfach los – wie in einer normalen E-Mail…"
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>
              E-Mail-Shortcut: <code>{worldEmail}</code>
            </span>
            <button
              id="btn-publish-world"
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={publishing || !title.trim() || !body.trim()}
            >
              <Send size={13} /> Veröffentlichen
            </button>
          </div>
        </div>
      </form>

      <div className="imbox-top-bar" style={{ marginTop: 22 }}>
        <span className="section-label">
          Veröffentlichte Beiträge <span className="count">{posts.length}</span>
        </span>
      </div>
      <section className="sheet">
        {posts.length === 0 ? (
          <div style={{ padding: 20, color: 'var(--ink-3)' }}>Noch keine Beiträge.</div>
        ) : (
          posts.map((p) => (
            <div key={p.id} className="paper-row" style={{ cursor: 'default' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 15 }}>{p.title}</div>
                <div style={{ fontSize: 13.5, color: 'var(--ink-2)', marginTop: 2 }}>
                  {p.excerpt}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                <a
                  href={`/world/${p.slug}`}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-xs"
                >
                  <ExternalLink size={12} /> Lesen
                </a>
                <button
                  type="button"
                  className="btn btn-icon btn-ghost"
                  onClick={async () => {
                    await api.deleteWorldPost(p.id);
                    onToast('Beitrag entfernt');
                    load();
                  }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          ))
        )}
      </section>

      <div className="imbox-top-bar" style={{ marginTop: 22 }}>
        <span className="section-label">
          Newsletter-Abonnenten <span className="count">{subscribers.length}</span>
        </span>
      </div>
      <section className="sheet">
        {subscribers.length === 0 ? (
          <div style={{ padding: 20, color: 'var(--ink-3)', fontSize: 13.5 }}>
            Noch keine Abonnenten – Besucher können sich direkt auf <code>/world</code> eintragen.
          </div>
        ) : (
          subscribers.map((s) => (
            <div key={s.id} className="paper-row" style={{ cursor: 'default' }}>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 13 }}>{s.email}</span>
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                onClick={async () => {
                  await api.deleteWorldSubscriber(s.id);
                  load();
                }}
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))
        )}
      </section>
    </div>
  );
};
