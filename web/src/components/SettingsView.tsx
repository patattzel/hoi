import React, { useEffect, useState } from 'react';
import { Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import type { SettingsResponse, User } from '../types';
import { api } from '../api';

interface SettingsViewProps {
  onUserUpdated: (user: User) => void;
  onToast: (msg: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ onUserUpdated, onToast }) => {
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [signature, setSignature] = useState('');
  const [spyBlocking, setSpyBlocking] = useState(true);
  const [worldTitle, setWorldTitle] = useState('');
  const [worldBio, setWorldBio] = useState('');
  const [syncing, setSyncing] = useState(false);

  const [showAddAcc, setShowAddAcc] = useState(false);
  const [accForm, setAccForm] = useState({
    label: '',
    email_address: '',
    imap_host: '',
    imap_port: 993,
    imap_user: '',
    imap_pass: '',
    smtp_host: '',
    smtp_port: 587,
    smtp_user: '',
    smtp_pass: '',
  });

  const load = () => {
    void api.settings().then((res) => {
      setData(res);
      setDisplayName(res.user.display_name);
      setSignature(res.user.signature);
      setSpyBlocking(res.user.spy_pixel_blocking);
      setWorldTitle(res.user.world_title);
      setWorldBio(res.user.world_bio);
    });
  };

  useEffect(() => {
    load();
  }, []);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await api.updateSettings({
      display_name: displayName,
      signature,
      spy_pixel_blocking: spyBlocking,
      world_title: worldTitle,
      world_bio: worldBio,
    });
    onUserUpdated(res.user);
    onToast('Einstellungen gespeichert');
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await api.syncImap();
      onToast(
        res.errors.length > 0
          ? `Sync-Hinweis: ${res.errors[0]}`
          : `IMAP synchronisiert (${res.synced} neue Mails)`
      );
      load();
    } finally {
      setSyncing(false);
    }
  };

  const handleAddAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    await api.addMailAccount(accForm);
    setShowAddAcc(false);
    setAccForm({
      label: '',
      email_address: '',
      imap_host: '',
      imap_port: 993,
      imap_user: '',
      imap_pass: '',
      smtp_host: '',
      smtp_port: 587,
      smtp_user: '',
      smtp_pass: '',
    });
    onToast('IMAP/SMTP-Postfach verbunden');
    load();
  };

  if (!data) return null;
  const cr = data.cloudron;

  return (
    <div>
      <div className="page-header">
        <div className="page-title-wrap">
          <h1>Einstellungen & Cloudron</h1>
          <p className="page-subtitle">
            Profil, Spy-Pixel-Schutz, Cloudron-Addons und verbundene Postfächer.
          </p>
        </div>
        <button type="button" className="btn btn-sm" onClick={handleSync} disabled={syncing}>
          <RefreshCw size={13} /> {syncing ? 'Synchronisiere…' : 'IMAP abrufen'}
        </button>
      </div>

      {/* Aligned 4-column Cloudron diagnostic tiles */}
      <div className="status-grid">
        <div className="status-tile">
          <div className="status-tile-label">Datenbank</div>
          <div className="status-tile-val">
            <span className="dot-green" />
            {cr.databaseBackend === 'postgres' ? 'PostgreSQL' : 'PGlite (Lokal)'}
          </div>
        </div>
        <div className="status-tile">
          <div className="status-tile-label">Cloudron recvmail</div>
          <div className="status-tile-val">
            <span className={cr.imapAddon.enabled ? 'dot-green' : 'dot-muted'} />
            {cr.imapAddon.enabled ? cr.imapAddon.toAddress : 'Lokal inaktiv'}
          </div>
        </div>
        <div className="status-tile">
          <div className="status-tile-label">Cloudron sendmail</div>
          <div className="status-tile-val">
            <span className={cr.smtpAddon.enabled ? 'dot-green' : 'dot-muted'} />
            {cr.smtpAddon.enabled ? cr.smtpAddon.from : 'Lokal / Demo'}
          </div>
        </div>
        <div className="status-tile">
          <div className="status-tile-label">Cloudron OIDC</div>
          <div className="status-tile-val">
            <span className={cr.oidcEnabled ? 'dot-green' : 'dot-muted'} />
            {cr.oidcEnabled ? 'Aktiv' : 'Lokale Sitzung'}
          </div>
        </div>
      </div>

      <form className="sheet" style={{ padding: 22 }} onSubmit={handleSaveProfile}>
        <h2 style={{ margin: '0 0 14px', fontSize: 16.5, fontWeight: 700 }}>
          Profil, Datenschutz & HOI World
        </h2>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
          <div className="field">
            <label>Anzeigename</label>
            <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
          </div>
          <div className="field">
            <label>E-Mail-Signatur</label>
            <textarea
              rows={3}
              value={signature}
              onChange={(e) => setSignature(e.target.value)}
            />
          </div>
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 9,
              cursor: 'pointer',
              fontSize: 14,
              fontWeight: 500,
            }}
          >
            <input
              type="checkbox"
              checked={spyBlocking}
              onChange={(e) => setSpyBlocking(e.target.checked)}
            />
            <ShieldCheck size={15} color="var(--sage)" />
            Spy-Pixel-Blocker & Datenschutz-Image-Proxy für alle eingehenden E-Mails aktivieren
          </label>
          <div className="field">
            <label>HOI World Blog-Titel</label>
            <input value={worldTitle} onChange={(e) => setWorldTitle(e.target.value)} />
          </div>
          <div className="field">
            <label>HOI World Beschreibung</label>
            <input value={worldBio} onChange={(e) => setWorldBio(e.target.value)} />
          </div>
          <div>
            <button type="submit" className="btn btn-primary btn-sm">
              Speichern
            </button>
          </div>
        </div>
      </form>

      <div className="imbox-top-bar" style={{ marginTop: 22 }}>
        <span className="section-label">Zusätzliche IMAP/SMTP-Postfächer</span>
        <button
          type="button"
          className="btn btn-xs"
          onClick={() => setShowAddAcc((s) => !s)}
        >
          <Plus size={12} /> Postfach verbinden
        </button>
      </div>

      <section className="sheet">
        {showAddAcc && (
          <form
            onSubmit={handleAddAccount}
            style={{
              padding: 20,
              borderBottom: '1px solid var(--hairline)',
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 12,
            }}
          >
            <div className="field">
              <label>Bezeichnung</label>
              <input
                required
                placeholder="z. B. Persönliche Cloudron-Mail"
                value={accForm.label}
                onChange={(e) => setAccForm({ ...accForm, label: e.target.value })}
              />
            </div>
            <div className="field">
              <label>E-Mail-Adresse</label>
              <input
                required
                type="email"
                placeholder="ich@meinedomain.de"
                value={accForm.email_address}
                onChange={(e) => setAccForm({ ...accForm, email_address: e.target.value })}
              />
            </div>
            <div className="field">
              <label>IMAP-Server</label>
              <input
                required
                placeholder="mail.meinedomain.de"
                value={accForm.imap_host}
                onChange={(e) => setAccForm({ ...accForm, imap_host: e.target.value })}
              />
            </div>
            <div className="field">
              <label>IMAP-Port</label>
              <input
                type="number"
                value={accForm.imap_port}
                onChange={(e) => setAccForm({ ...accForm, imap_port: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>IMAP Benutzer</label>
              <input
                required
                value={accForm.imap_user}
                onChange={(e) => setAccForm({ ...accForm, imap_user: e.target.value })}
              />
            </div>
            <div className="field">
              <label>IMAP Passwort</label>
              <input
                required
                type="password"
                value={accForm.imap_pass}
                onChange={(e) => setAccForm({ ...accForm, imap_pass: e.target.value })}
              />
            </div>
            <div className="field">
              <label>SMTP-Server</label>
              <input
                placeholder="mail.meinedomain.de"
                value={accForm.smtp_host}
                onChange={(e) => setAccForm({ ...accForm, smtp_host: e.target.value })}
              />
            </div>
            <div className="field">
              <label>SMTP-Port</label>
              <input
                type="number"
                value={accForm.smtp_port}
                onChange={(e) => setAccForm({ ...accForm, smtp_port: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>SMTP Benutzer</label>
              <input
                value={accForm.smtp_user}
                onChange={(e) => setAccForm({ ...accForm, smtp_user: e.target.value })}
              />
            </div>
            <div className="field">
              <label>SMTP Passwort</label>
              <input
                type="password"
                value={accForm.smtp_pass}
                onChange={(e) => setAccForm({ ...accForm, smtp_pass: e.target.value })}
              />
            </div>
            <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8 }}>
              <button type="submit" className="btn btn-primary btn-sm">
                Verbinden
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setShowAddAcc(false)}>
                Abbrechen
              </button>
            </div>
          </form>
        )}

        {data.accounts.length === 0 ? (
          <div style={{ padding: 20, color: 'var(--ink-3)', fontSize: 13.5 }}>
            Keine zusätzlichen externen Konten verbunden. Auf Cloudron nutzt HOI automatisch die
            Addons <code>recvmail</code> und <code>sendmail</code>.
          </div>
        ) : (
          data.accounts.map((acc) => (
            <div key={acc.id} className="paper-row" style={{ cursor: 'default' }}>
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>{acc.label}</div>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--ink-3)' }}>
                  {acc.email_address} · IMAP {acc.imap_host}:{acc.imap_port}
                  {acc.last_error ? ` · Fehler: ${acc.last_error}` : ''}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                onClick={async () => {
                  await api.deleteMailAccount(acc.id);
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
