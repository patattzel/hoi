import React, { useEffect, useState } from 'react';
import { ExternalLink, Globe, Rss, Send, Trash2, Users } from 'lucide-react';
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
      onToast('Beitrag auf HOI World veröffentlicht & im RSS-Feed!');
      load();
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div className="page-title-wrap">
          <h1>
            <Globe size={27} color="var(--brand)" />
            HOI World
          </h1>
          <p className="page-subtitle">
            {locale === 'de'
              ? `Schreibe eine E-Mail an ${worldEmail} oder direkt hier – HOI veröffentlicht sie automatisch als Blogpost, RSS-Feed & Newsletter.`
              : `Email ${worldEmail} or publish right here — HOI turns it into a public blog post, RSS feed & newsletter.`}
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <a href="/world" target="_blank" rel="noreferrer" className="btn btn-sm">
            <ExternalLink size={14} /> Blog öffnen
          </a>
          <a href="/world/feed.xml" target="_blank" rel="noreferrer" className="btn btn-sm btn-amber">
            <Rss size={14} /> RSS-Feed
          </a>
        </div>
      </div>

      {/* New Post Composer */}
      <form className="sheet" style={{ padding: 22 }} onSubmit={handlePublish}>
        <h2 style={{ margin: '0 0 14px', fontSize: 17, fontWeight: 800 }}>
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
            <label>Beitragstext</label>
            <textarea
              id="world-post-body"
              rows={5}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Schreib einfach los – wie in einer normalen E-Mail…"
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
              E-Mail-Shortcut: Sende einfach an <code>{worldEmail}</code>
            </span>
            <button
              id="btn-publish-world"
              type="submit"
              className="btn btn-primary"
              disabled={publishing || !title.trim() || !body.trim()}
            >
              <Send size={14} /> Veröffentlichen
            </button>
          </div>
        </div>
      </form>

      {/* Published Posts */}
      <section className="sheet">
        <div className="section-heading">
          <span>Veröffentlichte Beiträge</span>
          <span>{posts.length}</span>
        </div>
        {posts.length === 0 ? (
          <div style={{ padding: 24, color: 'var(--ink-muted)' }}>Noch keine Beiträge.</div>
        ) : (
          posts.map((p) => (
            <div key={p.id} className="paper-row" style={{ cursor: 'default' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 15.5 }}>{p.title}</div>
                <div style={{ fontSize: 13.5, color: 'var(--ink-secondary)', marginTop: 2 }}>
                  {p.excerpt}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                <a
                  href={`/world/${p.slug}`}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-sm"
                >
                  <ExternalLink size={13} /> Lesen
                </a>
                <button
                  type="button"
                  className="btn btn-icon btn-ghost"
                  onClick={async () => {
                    await api.deleteWorldPost(p.id);
                    onToast('Beitrag gelöscht');
                    load();
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))
        )}
      </section>

      {/* Subscribers */}
      <section className="sheet">
        <div className="section-heading">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Users size={13} /> Newsletter-Abonnenten
          </span>
          <span>{subscribers.length}</span>
        </div>
        {subscribers.length === 0 ? (
          <div style={{ padding: 20, color: 'var(--ink-muted)', fontSize: 14 }}>
            Noch keine Abonnenten – Besucher können sich direkt auf <code>/world</code> eintragen.
          </div>
        ) : (
          subscribers.map((s) => (
            <div key={s.id} className="paper-row" style={{ cursor: 'default' }}>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 13.5 }}>{s.email}</span>
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                onClick={async () => {
                  await api.deleteWorldSubscriber(s.id);
                  load();
                }}
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))
        )}
      </section>
    </div>
  );
};
