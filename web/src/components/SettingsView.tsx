import React, { useEffect, useState } from 'react';
import { Check, Mail, Plus, RefreshCw, ShieldCheck, Star, Trash2 } from 'lucide-react';
import type { CloudronMailboxesResponse, SettingsResponse, User } from '../types';
import { api } from '../api';

interface SettingsViewProps {
  onUserUpdated: (user: User) => void;
  onAccountsChanged?: () => void;
  onToast: (msg: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  onUserUpdated,
  onAccountsChanged,
  onToast,
}) => {
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [cloudronMb, setCloudronMb] = useState<CloudronMailboxesResponse | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [signature, setSignature] = useState('');
  const [spyBlocking, setSpyBlocking] = useState(true);
  const [worldTitle, setWorldTitle] = useState('');
  const [worldBio, setWorldBio] = useState('');
  const [syncing, setSyncing] = useState(false);

  // Cloudron 1-step mailbox connect state
  const [selectedMailboxes, setSelectedMailboxes] = useState<string[]>([]);
  const [extraLocalPart, setExtraLocalPart] = useState('');
  const [extraDomain, setExtraDomain] = useState('');
  const [cloudronPassword, setCloudronPassword] = useState('');
  const [connectingCloudron, setConnectingCloudron] = useState(false);
  const [connectError, setConnectError] = useState('');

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
    void Promise.all([api.settings(), api.cloudronMailboxes()]).then(([res, mb]) => {
      setData(res);
      setCloudronMb(mb);
      setDisplayName(res.user.display_name);
      setSignature(res.user.signature);
      setSpyBlocking(res.user.spy_pixel_blocking);
      setWorldTitle(res.user.world_title);
      setWorldBio(res.user.world_bio);
      if (mb.domains.length > 0) {
        setExtraDomain((prev) => prev || mb.domains[0]);
      }
      setSelectedMailboxes((prev) => {
        if (prev.length > 0) return prev;
        const unconnected = mb.mailboxes.filter((m) => !m.connected).map((m) => m.email);
        if (unconnected.length > 0) return unconnected;
        return mb.mailboxes.length > 0 ? [mb.mailboxes[0].email] : [res.user.email];
      });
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
      if (cloudronMb?.appBridgeEnabled) {
        const res = await api.refreshCloudronMailboxes();
        if (res.bridgeError && !res.ok) {
          onToast(`Cloudron-Sync Hinweis: ${res.bridgeError}`);
        } else if (res.errors.length > 0) {
          onToast(`IMAP-Hinweis: ${res.errors[0]}`);
        } else {
          onToast(
            `${res.bridgeMailboxes} Cloudron-Postfächer geprüft · ${res.syncedMessages} neue Mails`
          );
        }
        onAccountsChanged?.();
        load();
      } else {
        const res = await api.syncImap();
        onToast(
          res.errors.length > 0
            ? `Sync-Hinweis: ${res.errors[0]}`
            : `IMAP synchronisiert (${res.synced} neue Mails)`
        );
        load();
      }
    } finally {
      setSyncing(false);
    }
  };

  const toggleMailbox = (email: string) => {
    setSelectedMailboxes((prev) =>
      prev.includes(email) ? prev.filter((e) => e !== email) : [...prev, email]
    );
  };

  const handleAddExtraMailbox = () => {
    const raw = extraLocalPart.trim().toLowerCase();
    if (!raw) return;
    const full = raw.includes('@') ? raw : extraDomain ? `${raw}@${extraDomain}` : raw;
    if (!full.includes('@')) {
      setConnectError('Bitte eine vollständige E-Mail-Adresse eingeben.');
      return;
    }
    setConnectError('');
    setSelectedMailboxes((prev) => (prev.includes(full) ? prev : [...prev, full]));
    setExtraLocalPart('');
  };

  const handleConnectCloudron = async (e: React.FormEvent) => {
    e.preventDefault();
    setConnectError('');
    const list = [...selectedMailboxes];
    if (extraLocalPart.trim()) {
      const raw = extraLocalPart.trim().toLowerCase();
      const full = raw.includes('@') ? raw : extraDomain ? `${raw}@${extraDomain}` : raw;
      if (full.includes('@') && !list.includes(full)) {
        list.push(full);
      }
    }
    if (list.length === 0) {
      setConnectError('Bitte mindestens ein Postfach auswählen oder eingeben.');
      return;
    }
    setConnectingCloudron(true);
    try {
      const res = await api.connectCloudronMailboxes({
        mailboxes: list,
        password: cloudronPassword,
      });
      setCloudronPassword('');
      setExtraLocalPart('');
      if (res.failed.length > 0) {
        setConnectError(res.failed.map((f) => `${f.email}: ${f.error}`).join(' · '));
      }
      if (res.connected.length > 0) {
        onToast(
          res.connected.length === 1
            ? `Cloudron-Postfach ${res.connected[0].email_address} verbunden`
            : `${res.connected.length} Cloudron-Postfächer verbunden`
        );
        onAccountsChanged?.();
        load();
      }
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : 'Verbindung fehlgeschlagen');
    } finally {
      setConnectingCloudron(false);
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
    onAccountsChanged?.();
    load();
  };

  if (!data) return null;
  const cr = data.cloudron;
  const emailAddon = cr.emailAddon;
  const bridgeActive = Boolean(cloudronMb?.bridgeActive);
  const discoveredEmails = new Set((cloudronMb?.mailboxes || []).map((m) => m.email));
  const customSelected = selectedMailboxes.filter((e) => !discoveredEmails.has(e));

  const manualCloudronForm = (
    <form style={{ padding: bridgeActive ? '16px 0 0' : 22 }} onSubmit={handleConnectCloudron}>
      <p style={{ margin: '0 0 14px', color: 'var(--ink-2)', fontSize: 13.5, lineHeight: 1.55 }}>
        Verbinde persönliche oder Gruppen-Postfächer manuell über dein Cloudron-Passwort bzw.
        Cloudron E-Mail-App-Passwort (falls deine Cloudron-Version App Bridge / Token Exchange noch
        nicht unterstützt).
      </p>

      {connectError && (
        <div
          className="badge badge-clay"
          style={{ display: 'block', padding: '8px 11px', marginBottom: 14, whiteSpace: 'normal' }}
        >
          {connectError}
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
        {(cloudronMb?.mailboxes || []).map((mb) => {
          const checked = selectedMailboxes.includes(mb.email);
          return (
            <label
              key={mb.email}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '9px 12px',
                borderRadius: 'var(--r-sm)',
                border: `1px solid ${checked ? 'var(--cobalt)' : 'var(--hairline)'}`,
                background: checked ? 'var(--cobalt-wash)' : 'var(--surface-2)',
                cursor: 'pointer',
                fontSize: 13.5,
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleMailbox(mb.email)}
                />
                <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 500 }}>{mb.email}</span>
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {mb.ownerType === 'group' && <span className="badge">Gruppe</span>}
                {mb.ownerType === 'oidc' && <span className="badge">OIDC-Konto</span>}
                {mb.connected && (
                  <span className="badge badge-sage">
                    <Check size={11} /> Verbunden
                  </span>
                )}
              </span>
            </label>
          );
        })}

        {customSelected.map((email) => (
          <label
            key={email}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '9px 12px',
              borderRadius: 'var(--r-sm)',
              border: '1px solid var(--cobalt)',
              background: 'var(--cobalt-wash)',
              cursor: 'pointer',
              fontSize: 13.5,
            }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
              <input type="checkbox" checked onChange={() => toggleMailbox(email)} />
              <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 500 }}>{email}</span>
            </span>
            <span className="badge">Zusätzlich</span>
          </label>
        ))}
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: emailAddon.domains.length > 0 ? '1fr auto auto' : '1fr auto',
          gap: 8,
          marginBottom: 14,
        }}
      >
        <input
          placeholder={
            emailAddon.domains.length > 0
              ? 'Weiteres zugeteiltes Postfach (z. B. info oder volle Adresse)'
              : 'Weiteres zugeteiltes Postfach (z. B. info@deinedomain.ch)'
          }
          value={extraLocalPart}
          onChange={(e) => setExtraLocalPart(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleAddExtraMailbox();
            }
          }}
        />
        {emailAddon.domains.length > 0 && (
          <select
            value={extraDomain}
            onChange={(e) => setExtraDomain(e.target.value)}
            style={{ width: 'auto' }}
          >
            {emailAddon.domains.map((d) => (
              <option key={d} value={d}>
                @{d}
              </option>
            ))}
          </select>
        )}
        <button type="button" className="btn btn-sm" onClick={handleAddExtraMailbox}>
          <Plus size={13} /> Hinzufügen
        </button>
      </div>

      <div className="field" style={{ marginBottom: 14 }}>
        <label>Cloudron-Passwort oder Cloudron E-Mail-App-Passwort</label>
        <input
          type="password"
          required
          placeholder="Wird verschlüsselt (AES-256-GCM) gespeichert"
          value={cloudronPassword}
          onChange={(e) => setCloudronPassword(e.target.value)}
        />
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <button
          type="submit"
          className="btn btn-primary btn-sm"
          disabled={connectingCloudron || !cloudronPassword}
        >
          <ShieldCheck size={14} />
          {connectingCloudron
            ? 'Prüfe & verbinde…'
            : `Ausgewählte Postfächer verbinden (${selectedMailboxes.length})`}
        </button>
        <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>
          Bei 2FA in Cloudron nutze ein Cloudron E-Mail-App-Passwort (Profil → E-Mail-App-Passwörter).
        </span>
      </div>
    </form>
  );

  return (
    <div>
      <div className="page-header">
        <div className="page-title-wrap">
          <h1>Einstellungen & Cloudron</h1>
          <p className="page-subtitle">
            Cloudron OIDC, zugeteilte Postfächer, Spy-Pixel-Schutz und Profil.
          </p>
        </div>
        <button type="button" className="btn btn-sm" onClick={handleSync} disabled={syncing}>
          <RefreshCw size={13} /> {syncing ? 'Synchronisiere…' : 'Postfächer & Mails abrufen'}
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
          <div className="status-tile-label">Cloudron OIDC</div>
          <div className="status-tile-val">
            <span className={cr.oidcEnabled ? 'dot-green' : 'dot-muted'} />
            {cr.oidcEnabled ? 'Aktiv (SSO)' : 'Lokale Sitzung'}
          </div>
        </div>
        <div className="status-tile">
          <div className="status-tile-label">Cloudron App Bridge</div>
          <div className="status-tile-val">
            <span className={bridgeActive ? 'dot-green' : 'dot-muted'} />
            {bridgeActive
              ? 'Passwortlos aktiv'
              : emailAddon.appBridgeEnabled
              ? 'OIDC-Login erneuern'
              : emailAddon.enabled
              ? emailAddon.imapHost
              : 'Lokal / Demo'}
          </div>
        </div>
        <div className="status-tile">
          <div className="status-tile-label">Deine Postfächer</div>
          <div className="status-tile-val">
            <span className={data.accounts.length > 0 ? 'dot-green' : 'dot-muted'} />
            {data.accounts.length === 0
              ? 'Noch keines verbunden'
              : `${data.accounts.length} verbunden`}
          </div>
        </div>
      </div>

      {/* Cloudron Automatic SSO Mailbox Discovery Card */}
      <div className="imbox-top-bar" style={{ marginTop: 22 }}>
        <span className="section-label">
          <Mail size={13} style={{ verticalAlign: '-2px', marginRight: 6 }} />
          Cloudron-Postfächer (Automatisch via OIDC)
        </span>
        {bridgeActive && <span className="badge badge-sage">App Bridge aktiv (Passwortlos)</span>}
        {!bridgeActive && cloudronMb?.discoverySource === 'cloudron-api' && (
          <span className="badge badge-sage">Via Cloudron API erkannt</span>
        )}
      </div>

      <section className="sheet">
        {bridgeActive ? (
          <div style={{ padding: 22 }}>
            <p style={{ margin: '0 0 12px', color: 'var(--ink-2)', fontSize: 13.5, lineHeight: 1.55 }}>
              Alle dir in Cloudron zugeteilten persönlichen und Gruppen-Postfächer werden
              automatisch über die <strong>Cloudron App Bridge</strong> &amp;{' '}
              <strong>OIDC Token Exchange</strong> (<code>urn:cloudron:mail</code>) ausgelesen und
              ohne Passwort synchronisiert.
            </p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleSync}
                disabled={syncing}
              >
                <RefreshCw size={13} /> {syncing ? 'Aktualisiere…' : 'Postfächer aus Cloudron aktualisieren'}
              </button>
            </div>
            <details style={{ marginTop: 14 }}>
              <summary style={{ cursor: 'pointer', fontSize: 12.5, color: 'var(--ink-3)' }}>
                Manuell mit Cloudron-Passwort verbinden (Fallback)
              </summary>
              {manualCloudronForm}
            </details>
          </div>
        ) : (
          <>
            {cloudronMb?.appBridgeEnabled && cloudronMb?.bridgeError && (
              <div
                style={{
                  padding: '14px 22px',
                  borderBottom: '1px solid var(--hairline)',
                  background: 'var(--cobalt-wash)',
                  fontSize: 13,
                  lineHeight: 1.5,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <strong>Automatischer Cloudron-Postfach-Abruf:</strong>{' '}
                  <span style={{ color: 'var(--ink-2)' }}>{cloudronMb.bridgeError}</span>
                </div>
                {cr.oidcEnabled && (
                  <a href="/api/auth/oidc/login" className="btn btn-primary btn-xs">
                    <ShieldCheck size={12} /> Neu mit Cloudron anmelden
                  </a>
                )}
              </div>
            )}
            {manualCloudronForm}
          </>
        )}
      </section>

      <div className="imbox-top-bar" style={{ marginTop: 22 }}>
        <span className="section-label">Verbundene Postfächer ({data.accounts.length})</span>
        <button
          type="button"
          className="btn btn-xs"
          onClick={() => setShowAddAcc((s) => !s)}
        >
          <Plus size={12} /> Externes IMAP/SMTP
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
                placeholder="z. B. Externes Postfach"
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
            Noch keine Postfächer verbunden. Melde dich mit Cloudron OIDC an oder verbinde oben dein
            Postfach.
          </div>
        ) : (
          data.accounts.map((acc) => (
            <div key={acc.id} className="paper-row" style={{ cursor: 'default' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 600, fontSize: 14 }}>{acc.label}</span>
                  {acc.is_primary && <span className="badge badge-sage">Standard-Absender</span>}
                  {acc.auth_mode === 'cloudron_oidc' ? (
                    <span className="badge badge-sage">Cloudron SSO</span>
                  ) : acc.is_cloudron_default ? (
                    <span className="badge">Cloudron</span>
                  ) : null}
                </div>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--ink-3)' }}>
                  {acc.email_address}
                  {acc.aliases_json && acc.aliases_json.length > 0
                    ? ` · Aliase: ${acc.aliases_json.join(', ')}`
                    : ''}
                  {acc.imap_host ? ` · IMAP ${acc.imap_host}:${acc.imap_port}` : ''}
                  {acc.last_error ? ` · Fehler: ${acc.last_error}` : ''}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {!acc.is_primary && (
                  <button
                    type="button"
                    className="btn btn-xs btn-ghost"
                    title="Als Standard-Absender festlegen"
                    onClick={async () => {
                      await api.setPrimaryMailAccount(acc.id);
                      onToast(`${acc.email_address} als Standard-Absender gesetzt`);
                      onAccountsChanged?.();
                      load();
                    }}
                  >
                    <Star size={12} /> Standard
                  </button>
                )}
                {acc.auth_mode !== 'cloudron_oidc' && (
                  <button
                    type="button"
                    className="btn btn-icon btn-ghost"
                    title="Postfach trennen"
                    onClick={async () => {
                      await api.deleteMailAccount(acc.id);
                      onAccountsChanged?.();
                      load();
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </section>

      <form className="sheet" style={{ padding: 22, marginTop: 22 }} onSubmit={handleSaveProfile}>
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
    </div>
  );
};
