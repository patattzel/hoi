import React, { useEffect, useState } from 'react';
import { Check, Mail, Plus, RefreshCw, ShieldCheck, SlidersHorizontal, Star, Trash2 } from 'lucide-react';
import type { CloudronMailboxesResponse, MailAccount, SettingsResponse, User } from '../types';
import { api } from '../api';
import { CloudronMailboxStudio, StudioTab } from './CloudronMailboxStudio';

interface SettingsViewProps {
  selectedAccountId?: string;
  initialStudioTab?: StudioTab;
  prefillFilter?: { senderEmail: string; accountId?: string } | null;
  onConsumePrefill?: () => void;
  onUserUpdated: (user: User) => void;
  onAccountsChanged?: () => void;
  onToast: (msg: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  selectedAccountId,
  initialStudioTab = 'identities',
  prefillFilter,
  onConsumePrefill,
  onUserUpdated,
  onAccountsChanged,
  onToast,
}) => {
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [cloudronMb, setCloudronMb] = useState<CloudronMailboxesResponse | null>(null);
  const [studioAccountId, setStudioAccountId] = useState<string>(selectedAccountId || '');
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

  useEffect(() => {
    if (selectedAccountId && selectedAccountId !== 'all') {
      setStudioAccountId(selectedAccountId);
    }
  }, [selectedAccountId]);

  useEffect(() => {
    if (prefillFilter?.accountId) {
      setStudioAccountId(prefillFilter.accountId);
    }
  }, [prefillFilter]);

  const load = () => {
    void Promise.all([api.settings(), api.cloudronMailboxes()]).then(([res, mb]) => {
      setData(res);
      setCloudronMb(mb);
      setDisplayName(res.user.display_name);
      setSignature(res.user.signature);
      setSpyBlocking(res.user.spy_pixel_blocking);
      setWorldTitle(res.user.world_title);
      setWorldBio(res.user.world_bio);
      setStudioAccountId((prev) => {
        if (prev && res.accounts.some((a) => a.id === prev)) return prev;
        return res.accounts[0]?.id || '';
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
      if (cloudronMb?.appBridgeEnabled || data?.cloudron.isCloudron) {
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
  const selectedStudioAccount: MailAccount | undefined =
    data.accounts.find((a) => a.id === studioAccountId) || data.accounts[0];

  return (
    <div>
      <div className="page-header">
        <div className="page-title-wrap">
          <h1>Einstellungen &amp; Cloudron Mail Studio</h1>
          <p className="page-subtitle">
            Cloudron OIDC, zugeteilte Postfächer, Aliase, Abwesenheit, Sieve-Filter &amp; Spam-Listen.
          </p>
        </div>
        <button type="button" className="btn btn-sm" onClick={handleSync} disabled={syncing}>
          <RefreshCw size={13} className={syncing ? 'spin-icon' : ''} />{' '}
          {syncing ? 'Synchronisiere…' : 'Postfächer & Mails abrufen'}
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
            {`${data.accounts.length} verbunden`}
          </div>
        </div>
      </div>

      {/* Cloudron Automatic Passwordless SSO Mailbox Discovery Card */}
      <div className="imbox-top-bar" style={{ marginTop: 22 }}>
        <span className="section-label">
          <Mail size={13} style={{ verticalAlign: '-2px', marginRight: 6 }} />
          Cloudron-Postfächer (Passwortlos via OIDC &amp; App Bridge)
        </span>
        {bridgeActive && <span className="badge badge-sage">App Bridge aktiv · Passwortlos</span>}
      </div>

      <section className="sheet">
        {bridgeActive ? (
          <div style={{ padding: 22 }}>
            <p style={{ margin: '0 0 14px', color: 'var(--ink-2)', fontSize: 13.5, lineHeight: 1.55 }}>
              Alle dir in Cloudron zugeteilten persönlichen Postfächer, Gruppen-Postfächer und
              Aliase werden wie in Cloudron Mail <strong>komplett ohne E-Mail-Passwort</strong> über
              die <strong>Cloudron App Bridge</strong> (<code>/user/mailboxes</code>) erkannt und per
              RFC 8693 <strong>OIDC Token Exchange</strong> (<code>urn:cloudron:mail</code>) für
              IMAP, SMTP und ManageSieve authentifiziert.
            </p>

            {(cloudronMb?.mailboxes || []).length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
                {(cloudronMb?.mailboxes || []).map((mb) => (
                  <div
                    key={mb.email}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '9px 12px',
                      borderRadius: 'var(--r-sm)',
                      border: '1px solid var(--hairline)',
                      background: 'var(--bg-desk)',
                      fontSize: 13.5,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>
                        {mb.email}
                      </span>
                      {mb.aliases && mb.aliases.length > 0 && (
                        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, color: 'var(--ink-3)' }}>
                          Aliase: {mb.aliases.join(', ')}
                        </span>
                      )}
                    </div>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {mb.ownerType === 'group' && <span className="badge">Gruppe</span>}
                      {mb.ownerType === 'oidc' && <span className="badge">OIDC-Konto</span>}
                      <span className="badge badge-sage">
                        <Check size={11} /> Passwortlos (OIDC)
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleSync}
              disabled={syncing}
            >
              <RefreshCw size={13} className={syncing ? 'spin-icon' : ''} />{' '}
              {syncing ? 'Aktualisiere…' : 'Postfächer jetzt mit Cloudron abgleichen'}
            </button>
          </div>
        ) : cr.isCloudron || cr.oidcEnabled || cloudronMb?.appBridgeEnabled ? (
          <div style={{ padding: 22 }}>
            {(cloudronMb?.needsOidcReauth || cloudronMb?.bridgeError) && (
              <div
                style={{
                  padding: '12px 14px',
                  marginBottom: 14,
                  borderRadius: 'var(--r-sm)',
                  border: '1px solid var(--accent)',
                  background: 'var(--accent-soft)',
                  fontSize: 13,
                  lineHeight: 1.5,
                }}
              >
                <strong>OIDC-Sitzung aktivieren:</strong>{' '}
                <span style={{ color: 'var(--ink-2)' }}>
                  {cloudronMb.bridgeError ||
                    'Einmal kurz per Cloudron OIDC anmelden, damit HOI das Token für den passwortlosen Mail-Zugriff erhält.'}
                </span>
              </div>
            )}

            <p style={{ margin: '0 0 14px', color: 'var(--ink-2)', fontSize: 13.5, lineHeight: 1.55 }}>
              HOI verbindet alle dir in Cloudron zugeteilten persönlichen Postfächer,
              Gruppen-Postfächer und Aliase <strong>ohne Cloudron- oder E-Mail-Passwort</strong>{' '}
              direkt über Cloudron OIDC &amp; App Bridge (<code>urn:cloudron:mail</code>).
            </p>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <a href="/api/auth/oidc/login" className="btn btn-primary btn-sm">
                <ShieldCheck size={14} /> Passwortlos mit Cloudron verbinden
              </a>
              <button type="button" className="btn btn-sm" onClick={handleSync} disabled={syncing}>
                <RefreshCw size={13} className={syncing ? 'spin-icon' : ''} />{' '}
                {syncing ? 'Prüfe…' : 'Erneut prüfen'}
              </button>
            </div>
          </div>
        ) : (
          <div style={{ padding: 22 }}>
            <p style={{ margin: 0, color: 'var(--ink-2)', fontSize: 13.5, lineHeight: 1.55 }}>
              Auf Cloudron erkennt und verbindet HOI automatisch alle zugeteilten Postfächer &amp;
              Aliase <strong>komplett ohne Passwort</strong> über Cloudron OIDC Token Exchange (
              <code>urn:cloudron:mail</code>) &amp; die Cloudron App Bridge. In dieser lokalen
              Vorschau kannst du unten beliebige externe IMAP/SMTP-Konten testen.
            </p>
          </div>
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
            Noch keine Postfächer verbunden. Auf Cloudron werden alle dir zugeteilten Postfächer
            beim OIDC-Login automatisch ohne Passwort geladen (oder füge rechts über
            „+ Externes IMAP/SMTP“ ein externes Konto hinzu).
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
                <button
                  type="button"
                  className={`btn btn-xs ${selectedStudioAccount?.id === acc.id ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => setStudioAccountId(acc.id)}
                >
                  <SlidersHorizontal size={12} /> Verwalten
                </button>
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

      {selectedStudioAccount && (
        <>
          <div className="imbox-top-bar" style={{ marginTop: 22 }}>
            <span className="section-label">
              <SlidersHorizontal size={13} style={{ verticalAlign: '-2px', marginRight: 6 }} />
              Cloudron Mail Studio
            </span>
            {data.accounts.length > 1 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {data.accounts.map((acc) => (
                  <button
                    key={acc.id}
                    type="button"
                    className={`assist-chip ${selectedStudioAccount.id === acc.id ? 'active' : ''}`}
                    onClick={() => setStudioAccountId(acc.id)}
                  >
                    {acc.email_address}
                  </button>
                ))}
              </div>
            )}
          </div>

          <CloudronMailboxStudio
            account={selectedStudioAccount}
            locale={data.user.locale}
            initialTab={initialStudioTab}
            prefillFilter={prefillFilter}
            onConsumePrefill={onConsumePrefill}
            onAccountsChanged={() => {
              onAccountsChanged?.();
              load();
            }}
            onToast={onToast}
          />
        </>
      )}

      <form className="sheet" style={{ padding: 22, marginTop: 22 }} onSubmit={handleSaveProfile}>
        <h2 style={{ margin: '0 0 14px', fontSize: 16.5, fontWeight: 700 }}>
          Profil, Datenschutz &amp; HOI World
        </h2>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
          <div className="field">
            <label>Anzeigename</label>
            <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
          </div>
          <div className="field">
            <label>Globale E-Mail-Signatur</label>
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
            Spy-Pixel-Blocker &amp; Datenschutz-Image-Proxy für alle eingehenden E-Mails aktivieren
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
