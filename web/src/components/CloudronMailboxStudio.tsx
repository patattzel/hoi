import React, { useEffect, useState } from 'react';
import {
  AtSign,
  CalendarClock,
  Check,
  Filter,
  Forward,
  HardDrive,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Star,
  Trash2,
} from 'lucide-react';
import type {
  AccountIdentity,
  CloudronAccountStatus,
  ForwardingConfig,
  MailAccount,
  SieveFilterRule,
  SieveOverviewResponse,
  VacationConfig,
} from '../types';
import { api } from '../api';
import { formatBytes, Locale } from '../i18n';

export type StudioTab = 'identities' | 'vacation' | 'sieve' | 'spam';

interface CloudronMailboxStudioProps {
  account: MailAccount;
  locale: Locale;
  initialTab?: StudioTab;
  prefillFilter?: { senderEmail: string; accountId?: string } | null;
  onConsumePrefill?: () => void;
  onAccountsChanged?: () => void;
  onToast: (msg: string) => void;
}

export const CloudronMailboxStudio: React.FC<CloudronMailboxStudioProps> = ({
  account,
  locale,
  initialTab = 'identities',
  prefillFilter,
  onConsumePrefill,
  onAccountsChanged,
  onToast,
}) => {
  const [tab, setTab] = useState<StudioTab>(initialTab);
  const [status, setStatus] = useState<CloudronAccountStatus | null>(null);
  const [sieve, setSieve] = useState<SieveOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);

  // Identities state
  const [identities, setIdentities] = useState<AccountIdentity[]>([]);
  const [newTagInput, setNewTagInput] = useState('');
  const [savingIdentities, setSavingIdentities] = useState(false);

  // Vacation state
  const [vacation, setVacation] = useState<VacationConfig>({
    enabled: false,
    subject: 'Abwesenheitsnotiz',
    message: '',
    days: 4,
    startDate: '',
    endDate: '',
    addresses: [account.email_address],
  });
  const [savingVacation, setSavingVacation] = useState(false);

  // Forwarding + Sieve Filter state
  const [forwarding, setForwarding] = useState<ForwardingConfig>({
    enabled: false,
    address: '',
  });
  const [savingForwarding, setSavingForwarding] = useState(false);
  const [filterName, setFilterName] = useState('');
  const [condField, setCondField] = useState<'from' | 'to' | 'cc' | 'subject' | 'body'>('from');
  const [condMode, setCondMode] = useState<'contains' | 'is' | 'matches'>('contains');
  const [condValue, setCondValue] = useState('');
  const [actionType, setActionType] = useState<'move' | 'addflag' | 'spam' | 'delete' | 'redirect'>('move');
  const [actionFolder, setActionFolder] = useState('Archive');
  const [actionRedirect, setActionRedirect] = useState('');
  const [savingFilter, setSavingFilter] = useState(false);

  // Spam ACL state
  const [allowlist, setAllowlist] = useState<string[]>([]);
  const [blocklist, setBlocklist] = useState<string[]>([]);
  const [syncSpamAcl, setSyncSpamAcl] = useState(account.sync_spam_acl !== false);
  const [newAllow, setNewAllow] = useState('');
  const [newBlock, setNewBlock] = useState('');
  const [savingSpam, setSavingSpam] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (prefillFilter?.senderEmail) {
      setTab('sieve');
      setFilterName(`Regel für ${prefillFilter.senderEmail}`);
      setCondField('from');
      setCondMode('contains');
      setCondValue(prefillFilter.senderEmail);
      onConsumePrefill?.();
    }
  }, [prefillFilter, onConsumePrefill]);

  useEffect(() => {
    const baseList: AccountIdentity[] =
      Array.isArray(account.identities_json) && account.identities_json.length > 0
        ? account.identities_json
        : [
            {
              id: `primary-${account.id}`,
              email: account.email_address,
              displayName: account.label || account.email_address.split('@')[0],
              signature: '',
              isPrimary: true,
              isDefault: true,
              source: 'primary',
            },
            ...(account.aliases_json || []).map((al) => ({
              id: `alias-${al}`,
              email: al,
              displayName: account.email_address.split('@')[0],
              signature: '',
              isPrimary: false,
              isDefault: false,
              source: 'cloudron_alias' as const,
            })),
          ];
    setIdentities(baseList);
    setSyncSpamAcl(account.sync_spam_acl !== false);
  }, [account]);

  const loadStudio = async () => {
    setLoading(true);
    try {
      const [stRes, svRes] = await Promise.allSettled([
        api.cloudronAccountStatus(account.id),
        api.sieveOverview(account.id),
      ]);
      if (stRes.status === 'fulfilled') {
        const st = stRes.value;
        setStatus(st);
        setAllowlist(st.allowlist || []);
        setBlocklist(st.blocklist || []);
        if (typeof st.syncSpamAcl === 'boolean') setSyncSpamAcl(st.syncSpamAcl);
      }
      if (svRes.status === 'fulfilled') {
        const sv = svRes.value;
        setSieve(sv);
        setVacation(sv.vacation);
        setForwarding(sv.forwarding);
        const firstCustomOrArchive =
          sv.folders.find((f) => f.specialUse === 'archive')?.path ||
          sv.folders.find((f) => f.specialUse === 'custom')?.path ||
          'Archive';
        setActionFolder(firstCustomOrArchive);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadStudio();
  }, [account.id]);

  const handleAddTagIdentity = () => {
    const cleanTag = newTagInput.trim().replace(/^\+/, '').replace(/[^a-zA-Z0-9._-]/g, '');
    if (!cleanTag) return;
    const [local, domain] = account.email_address.split('@');
    if (!local || !domain) return;
    const taggedEmail = `${local.split('+')[0]}+${cleanTag.toLowerCase()}@${domain.toLowerCase()}`;
    if (identities.some((i) => i.email.toLowerCase() === taggedEmail)) {
      onToast(`${taggedEmail} existiert bereits`);
      return;
    }
    setIdentities((prev) => [
      ...prev,
      {
        id: `custom-${Date.now()}`,
        email: taggedEmail,
        displayName: prev[0]?.displayName || local,
        signature: '',
        isPrimary: false,
        isDefault: false,
        source: 'custom',
      },
    ]);
    setNewTagInput('');
  };

  const handleSaveIdentities = async () => {
    setSavingIdentities(true);
    try {
      const res = await api.updateAccountIdentities(account.id, identities);
      setIdentities(res.identities);
      onAccountsChanged?.();
      onToast('Absender-Identitäten gespeichert');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Fehler beim Speichern');
    } finally {
      setSavingIdentities(false);
    }
  };

  const handleSaveVacation = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingVacation(true);
    try {
      const res = await api.saveSieveVacation(account.id, vacation);
      setVacation(res.vacation);
      onToast(res.vacation.enabled ? 'Abwesenheitsnotiz aktiviert' : 'Abwesenheitsnotiz deaktiviert');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Sieve-Fehler');
    } finally {
      setSavingVacation(false);
    }
  };

  const handleSaveForwarding = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingForwarding(true);
    try {
      const res = await api.saveSieveForwarding(account.id, forwarding);
      setForwarding(res.forwarding);
      onToast(
        res.forwarding.enabled
          ? `Weiterleitung an ${res.forwarding.address} aktiv`
          : 'Weiterleitung deaktiviert'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Sieve-Fehler');
    } finally {
      setSavingForwarding(false);
    }
  };

  const handleCreateFilter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!condValue.trim()) return;
    setSavingFilter(true);
    try {
      const actions: SieveFilterRule['actions'] =
        actionType === 'move'
          ? [{ type: 'move', folder: actionFolder.trim() || 'Archive' }]
          : actionType === 'addflag'
          ? [{ type: 'addflag', flag: '\\Seen' }]
          : actionType === 'redirect'
          ? [{ type: 'redirect', address: actionRedirect.trim() }]
          : [{ type: actionType }];

      const ruleName =
        filterName.trim() || `${condField} ${condMode} "${condValue.trim()}"`;

      const res = await api.createSieveFilter(account.id, {
        name: ruleName,
        enabled: true,
        conditionJoin: 'allof',
        conditions: [{ field: condField, mode: condMode, value: condValue.trim() }],
        actions,
        stop: true,
      });
      setSieve((prev) => (prev ? { ...prev, filters: [...prev.filters, res.filter] } : prev));
      setFilterName('');
      setCondValue('');
      onToast('Server-Filter (Sieve) angelegt');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Filter konnte nicht erstellt werden');
    } finally {
      setSavingFilter(false);
    }
  };

  const handleSaveSpamAcl = async (nextAllow = allowlist, nextBlock = blocklist, nextSync = syncSpamAcl) => {
    setSavingSpam(true);
    try {
      const res = await api.updateSpamAcl(account.id, {
        allowlist: nextAllow,
        blocklist: nextBlock,
        syncSpamAcl: nextSync,
      });
      if (res.allowlist) setAllowlist(res.allowlist);
      if (res.blocklist) setBlocklist(res.blocklist);
      onToast('Cloudron Spam-Listen aktualisiert');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Spam-Listen konnten nicht gespeichert werden');
    } finally {
      setSavingSpam(false);
    }
  };

  const diskUsed = status?.usage?.diskSize ?? 0;
  const quotaMax = status?.usage?.storageQuota ?? 0;
  const usagePct = quotaMax > 0 ? Math.min(100, Math.round((diskUsed / quotaMax) * 100)) : 0;

  return (
    <section className="sheet studio-sheet">
      <div className="studio-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 15, fontFamily: 'var(--font-mono)' }}>
              {account.email_address}
            </strong>
            {account.auth_mode === 'cloudron_oidc' && (
              <span className="badge badge-sage">Cloudron SSO (RFC 8693)</span>
            )}
            {status?.autoexpunge && (
              <span className="badge">
                Auto-Expunge: Spam{' '}
                {status.autoexpunge.spam === 'never' ? 'Nie' : `${status.autoexpunge.spam ?? '–'}d`} ·
                Papierkorb{' '}
                {status.autoexpunge.trash === 'never'
                  ? 'Nie'
                  : `${status.autoexpunge.trash ?? '–'}d`}
              </span>
            )}
          </div>
          {status?.usage && (
            <div className="quota-wrap">
              <HardDrive size={12.5} color="var(--ink-3)" />
              <span style={{ fontSize: 12, color: 'var(--ink-2)', fontVariantNumeric: 'tabular-nums' }}>
                {formatBytes(diskUsed)}
                {quotaMax > 0 ? ` / ${formatBytes(quotaMax)} (${usagePct}%)` : ' genutzt (Unbegrenzt)'}
              </span>
              {quotaMax > 0 && (
                <div className="quota-bar">
                  <div
                    className={`quota-bar-fill ${usagePct > 85 ? 'warn' : ''}`}
                    style={{ width: `${Math.max(2, usagePct)}%` }}
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {status?.needsOidcReauth && (
          <a href="/api/auth/oidc/login" className="btn btn-primary btn-xs">
            <ShieldCheck size={12} /> Cloudron-Token erneuern
          </a>
        )}
      </div>

      <div className="studio-tabs" role="tablist">
        <button
          id="studio-tab-identities"
          type="button"
          className={`studio-tab ${tab === 'identities' ? 'active' : ''}`}
          onClick={() => setTab('identities')}
        >
          <AtSign size={13} />
          <span>{locale === 'de' ? 'Identitäten & +Aliase' : 'Identities & +Aliases'}</span>
          <span className="mailbox-count-chip">{identities.length}</span>
        </button>
        <button
          id="studio-tab-vacation"
          type="button"
          className={`studio-tab ${tab === 'vacation' ? 'active' : ''}`}
          onClick={() => setTab('vacation')}
        >
          <CalendarClock size={13} />
          <span>{locale === 'de' ? 'Abwesenheit' : 'Vacation'}</span>
          {vacation.enabled && <span className="dot-green" />}
        </button>
        <button
          id="studio-tab-sieve"
          type="button"
          className={`studio-tab ${tab === 'sieve' ? 'active' : ''}`}
          onClick={() => setTab('sieve')}
        >
          <Filter size={13} />
          <span>{locale === 'de' ? 'Filter & Weiterleitung' : 'Filters & Forwarding'}</span>
          {sieve && sieve.filters.length > 0 && (
            <span className="mailbox-count-chip">{sieve.filters.length}</span>
          )}
        </button>
        <button
          id="studio-tab-spam"
          type="button"
          className={`studio-tab ${tab === 'spam' ? 'active' : ''}`}
          onClick={() => setTab('spam')}
        >
          <ShieldAlert size={13} />
          <span>{locale === 'de' ? 'Spam-Schutz' : 'Spam Lists'}</span>
        </button>
      </div>

      <div className="studio-body">
        {loading && (
          <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginBottom: 12 }}>
            Lade Cloudron Mail-Konfiguration…
          </div>
        )}

        {/* TAB 1: IDENTITIES, CLOUDRON ALIASES & +TAG SUBADDRESSES */}
        {tab === 'identities' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.5 }}>
              Alle zugeteilten Cloudron-Aliase sind automatisch auswählbar. Du kannst zusätzlich
              Anzeigenamen, individuelle Signaturen sowie dauerhafte{' '}
              <code>+Subadressen</code> festlegen.
            </p>

            {identities.map((idItem, idx) => (
              <div key={idItem.id} className="studio-item-card">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    flexWrap: 'wrap',
                    marginBottom: 10,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600, fontSize: 13.5 }}>
                      {idItem.email}
                    </span>
                    {idItem.source === 'primary' && <span className="badge badge-sage">Hauptadresse</span>}
                    {idItem.source === 'cloudron_alias' && <span className="badge">Cloudron-Alias</span>}
                    {idItem.source === 'custom' && <span className="badge">+Subadresse</span>}
                    {idItem.isDefault && <span className="badge badge-sage">Standard</span>}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {!idItem.isDefault && (
                      <button
                        type="button"
                        className="btn btn-xs btn-ghost"
                        onClick={() =>
                          setIdentities((prev) =>
                            prev.map((p, pIdx) => ({ ...p, isDefault: pIdx === idx }))
                          )
                        }
                      >
                        <Star size={12} /> Standard
                      </button>
                    )}
                    {idItem.source === 'custom' && (
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        onClick={() =>
                          setIdentities((prev) => prev.filter((_, pIdx) => pIdx !== idx))
                        }
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: 10 }}>
                  <div className="field">
                    <label>Absendername</label>
                    <input
                      value={idItem.displayName}
                      onChange={(e) =>
                        setIdentities((prev) =>
                          prev.map((p, pIdx) =>
                            pIdx === idx ? { ...p, displayName: e.target.value } : p
                          )
                        )
                      }
                    />
                  </div>
                  <div className="field">
                    <label>Optionale Signatur (überschreibt globale Signatur)</label>
                    <input
                      placeholder="Leer lassen für globale HOI-Signatur"
                      value={idItem.signature}
                      onChange={(e) =>
                        setIdentities((prev) =>
                          prev.map((p, pIdx) =>
                            pIdx === idx ? { ...p, signature: e.target.value } : p
                          )
                        )
                      }
                    />
                  </div>
                </div>
              </div>
            ))}

            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <input
                style={{ maxWidth: 280 }}
                placeholder={`+Tag (z. B. rechnung → +rechnung)`}
                value={newTagInput}
                onChange={(e) => setNewTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddTagIdentity();
                  }
                }}
              />
              <button type="button" className="btn btn-sm" onClick={handleAddTagIdentity}>
                <Plus size={13} /> +Subadresse merken
              </button>
              <div style={{ flex: 1 }} />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleSaveIdentities}
                disabled={savingIdentities}
              >
                <Check size={13} /> {savingIdentities ? 'Speichere…' : 'Identitäten speichern'}
              </button>
            </div>
          </div>
        )}

        {/* TAB 2: MANAGESIEVE VACATION / OUT-OF-OFFICE */}
        {tab === 'vacation' && (
          <form onSubmit={handleSaveVacation} style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
            {!sieve?.available && sieve?.error && (
              <div className="badge badge-clay" style={{ padding: '8px 11px', whiteSpace: 'normal' }}>
                ManageSieve ({account.sieve_host || 'Cloudron Mail'}): {sieve.error}
              </div>
            )}

            <label style={{ display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer', fontWeight: 600, fontSize: 14 }}>
              <input
                type="checkbox"
                checked={vacation.enabled}
                onChange={(e) => setVacation({ ...vacation, enabled: e.target.checked })}
              />
              Automatische Abwesenheitsnotiz (Out-of-Office) auf dem Cloudron Mailserver aktivieren
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr 1fr', gap: 10 }}>
              <div className="field">
                <label>Betreff</label>
                <input
                  value={vacation.subject}
                  onChange={(e) => setVacation({ ...vacation, subject: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Startdatum (optional)</label>
                <input
                  type="date"
                  value={vacation.startDate.slice(0, 10)}
                  onChange={(e) => setVacation({ ...vacation, startDate: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Enddatum (optional)</label>
                <input
                  type="date"
                  value={vacation.endDate.slice(0, 10)}
                  onChange={(e) => setVacation({ ...vacation, endDate: e.target.value })}
                />
              </div>
            </div>

            <div className="field">
              <label>Antworttext</label>
              <textarea
                rows={4}
                placeholder="Vielen Dank für deine Nachricht. Ich bin aktuell nicht im Büro…"
                value={vacation.message}
                onChange={(e) => setVacation({ ...vacation, message: e.target.value })}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>
                Gilt automatisch für Hauptadresse &amp; alle zugeteilten Aliase (Antwort alle{' '}
                {vacation.days} Tage pro Absender).
              </span>
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={savingVacation || !sieve?.available}
              >
                <Check size={13} /> {savingVacation ? 'Speichere…' : 'Auf Server speichern'}
              </button>
            </div>
          </form>
        )}

        {/* TAB 3: MANAGESIEVE SERVER FILTERS & FORWARDING */}
        {tab === 'sieve' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            {!sieve?.available && sieve?.error && (
              <div className="badge badge-clay" style={{ padding: '8px 11px', whiteSpace: 'normal' }}>
                ManageSieve: {sieve.error}
              </div>
            )}

            {/* Forwarding block */}
            <form onSubmit={handleSaveForwarding} className="studio-item-card">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, fontWeight: 600, fontSize: 13.5 }}>
                <Forward size={14} /> Server-Weiterleitung (Kopie behalten)
              </div>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13.5, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={forwarding.enabled}
                    onChange={(e) => setForwarding({ ...forwarding, enabled: e.target.checked })}
                  />
                  Aktiv
                </label>
                <input
                  style={{ flex: 1, minWidth: 220 }}
                  type="email"
                  placeholder="ziel@extern.de"
                  value={forwarding.address}
                  onChange={(e) => setForwarding({ ...forwarding, address: e.target.value })}
                />
                <button
                  type="submit"
                  className="btn btn-sm"
                  disabled={savingForwarding || !sieve?.available}
                >
                  {savingForwarding ? 'Speichere…' : 'Speichern'}
                </button>
              </div>
            </form>

            {/* Create Sieve Filter */}
            <form onSubmit={handleCreateFilter} className="studio-item-card">
              <div style={{ fontWeight: 600, fontSize: 13.5, marginBottom: 10 }}>
                Neue Server-Regel (Sieve)
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
                <div className="field">
                  <label>Regelname</label>
                  <input
                    placeholder="z. B. Rechnungen automatisch ablegen"
                    value={filterName}
                    onChange={(e) => setFilterName(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label>Suchwert</label>
                  <input
                    required
                    placeholder="z. B. rechnung@firma.de oder [GitHub]"
                    value={condValue}
                    onChange={(e) => setCondValue(e.target.value)}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={{ fontSize: 12.5, color: 'var(--ink-3)', fontWeight: 600 }}>Wenn</span>
                <select
                  value={condField}
                  onChange={(e) => setCondField(e.target.value as typeof condField)}
                  style={{ width: 'auto' }}
                >
                  <option value="from">Absender (From)</option>
                  <option value="to">Empfänger (To)</option>
                  <option value="cc">CC</option>
                  <option value="subject">Betreff</option>
                  <option value="body">Nachrichtentext</option>
                </select>
                <select
                  value={condMode}
                  onChange={(e) => setCondMode(e.target.value as typeof condMode)}
                  style={{ width: 'auto' }}
                >
                  <option value="contains">enthält</option>
                  <option value="is">ist exakt</option>
                  <option value="matches">Muster (*)</option>
                </select>

                <span style={{ fontSize: 12.5, color: 'var(--ink-3)', fontWeight: 600 }}>→</span>

                <select
                  value={actionType}
                  onChange={(e) => setActionType(e.target.value as typeof actionType)}
                  style={{ width: 'auto' }}
                >
                  <option value="move">In Ordner verschieben</option>
                  <option value="addflag">Als gelesen markieren</option>
                  <option value="spam">In Spam verschieben</option>
                  <option value="delete">In Papierkorb</option>
                  <option value="redirect">Weiterleiten an…</option>
                </select>

                {actionType === 'move' && (
                  <select
                    value={actionFolder}
                    onChange={(e) => setActionFolder(e.target.value)}
                    style={{ width: 'auto' }}
                  >
                    {(sieve?.folders || []).length > 0 ? (
                      sieve!.folders.map((f) => (
                        <option key={f.path} value={f.path}>
                          {f.path}
                        </option>
                      ))
                    ) : (
                      <>
                        <option value="Archive">Archive</option>
                        <option value="INBOX">INBOX</option>
                        <option value="Spam">Spam</option>
                      </>
                    )}
                  </select>
                )}

                {actionType === 'redirect' && (
                  <input
                    style={{ width: 200 }}
                    type="email"
                    placeholder="weiter@domain.de"
                    value={actionRedirect}
                    onChange={(e) => setActionRedirect(e.target.value)}
                  />
                )}

                <div style={{ flex: 1 }} />
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={savingFilter || !sieve?.available || !condValue.trim()}
                >
                  <Plus size={13} /> Regel anlegen
                </button>
              </div>
            </form>

            {/* Active Filters List */}
            {sieve && sieve.filters.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {sieve.filters.map((f) => (
                  <div
                    key={f.id}
                    className="paper-row"
                    style={{
                      border: '1px solid var(--hairline)',
                      borderRadius: 'var(--r-sm)',
                      padding: '10px 14px',
                      cursor: 'default',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13.5 }}>{f.name}</div>
                      <div style={{ fontSize: 12, color: 'var(--ink-3)', fontFamily: 'var(--font-mono)' }}>
                        {f.conditions.map((c) => `${c.field} ${c.mode} "${c.value}"`).join(' & ')} →{' '}
                        {f.actions
                          .map((a) =>
                            a.type === 'move'
                              ? `Ordner: ${a.folder}`
                              : a.type === 'redirect'
                              ? `Weiterleiten: ${a.address}`
                              : a.type
                          )
                          .join(', ')}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <button
                        type="button"
                        className={`btn btn-xs ${f.enabled ? 'btn-primary' : ''}`}
                        onClick={async () => {
                          const res = await api.updateSieveFilter(account.id, f.id, {
                            enabled: !f.enabled,
                          });
                          setSieve((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  filters: prev.filters.map((x) => (x.id === f.id ? res.filter : x)),
                                }
                              : prev
                          );
                        }}
                      >
                        {f.enabled ? 'Aktiv' : 'Pausiert'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        onClick={async () => {
                          await api.deleteSieveFilter(account.id, f.id);
                          setSieve((prev) =>
                            prev
                              ? { ...prev, filters: prev.filters.filter((x) => x.id !== f.id) }
                              : prev
                          );
                          onToast('Filter gelöscht');
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 4: CLOUDRON SPAM ALLOWLIST, BLOCKLIST & BAYES LEARN */}
        {tab === 'spam' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {!status?.supported && (
              <div style={{ fontSize: 13, color: 'var(--ink-2)' }}>
                Cloudron Spam-Listen werden über die Cloudron App Bridge synchronisiert (in der lokalen
                Vorschau deaktiviert).
              </div>
            )}

            {status?.spamLearn && (
              <div className="studio-item-card" style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>
                <strong>Cloudron SpamAssassin-Lernstatus:</strong>{' '}
                <code style={{ fontFamily: 'var(--font-mono)' }}>
                  {JSON.stringify(status.spamLearn)}
                </code>
              </div>
            )}

            <label style={{ display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer', fontSize: 13.5, fontWeight: 500 }}>
              <input
                type="checkbox"
                checked={syncSpamAcl}
                onChange={(e) => {
                  const next = e.target.checked;
                  setSyncSpamAcl(next);
                  if (status?.supported) {
                    void handleSaveSpamAcl(allowlist, blocklist, next);
                  }
                }}
              />
              Absender beim Blockieren unter „Neue Absender“ automatisch in die Cloudron-Blocklist &amp; den Spam-Ordner verschieben
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
              <div className="studio-item-card">
                <div style={{ fontWeight: 600, fontSize: 13.5, marginBottom: 8 }}>
                  Allowlist (Nie als Spam werten)
                </div>
                <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
                  <input
                    placeholder="absender@domain.de oder *@domain.de"
                    value={newAllow}
                    onChange={(e) => setNewAllow(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!status?.supported || savingSpam}
                    onClick={() => {
                      const val = newAllow.trim().toLowerCase();
                      if (!val) return;
                      const next = Array.from(new Set([...allowlist, val]));
                      setAllowlist(next);
                      setNewAllow('');
                      void handleSaveSpamAcl(next, blocklist, syncSpamAcl);
                    }}
                  >
                    <Plus size={13} />
                  </button>
                </div>
                <div className="paper-chips">
                  {allowlist.length === 0 ? (
                    <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>Keine Einträge</span>
                  ) : (
                    allowlist.map((entry) => (
                      <span key={entry} className="att-chip">
                        {entry}
                        <button
                          type="button"
                          style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'inherit', padding: '0 2px' }}
                          onClick={() => {
                            const next = allowlist.filter((x) => x !== entry);
                            setAllowlist(next);
                            void handleSaveSpamAcl(next, blocklist, syncSpamAcl);
                          }}
                        >
                          ×
                        </button>
                      </span>
                    ))
                  )}
                </div>
              </div>

              <div className="studio-item-card">
                <div style={{ fontWeight: 600, fontSize: 13.5, marginBottom: 8 }}>
                  Blocklist (Server-seitig ablehnen)
                </div>
                <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
                  <input
                    placeholder="spam@domain.de oder *@spam.biz"
                    value={newBlock}
                    onChange={(e) => setNewBlock(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!status?.supported || savingSpam}
                    onClick={() => {
                      const val = newBlock.trim().toLowerCase();
                      if (!val) return;
                      const next = Array.from(new Set([...blocklist, val]));
                      setBlocklist(next);
                      setNewBlock('');
                      void handleSaveSpamAcl(allowlist, next, syncSpamAcl);
                    }}
                  >
                    <Plus size={13} />
                  </button>
                </div>
                <div className="paper-chips">
                  {blocklist.length === 0 ? (
                    <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>Keine Einträge</span>
                  ) : (
                    blocklist.map((entry) => (
                      <span key={entry} className="att-chip">
                        {entry}
                        <button
                          type="button"
                          style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'inherit', padding: '0 2px' }}
                          onClick={() => {
                            const next = blocklist.filter((x) => x !== entry);
                            setBlocklist(next);
                            void handleSaveSpamAcl(allowlist, next, syncSpamAcl);
                          }}
                        >
                          ×
                        </button>
                      </span>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
