import React from 'react';
import { Inbox, Mail, RefreshCw, SlidersHorizontal } from 'lucide-react';
import type { MailAccount, PerAccountSummary } from '../types';
import type { Locale } from '../i18n';

interface MailboxSwitcherProps {
  accounts: MailAccount[];
  activeAccountId: string;
  perAccount?: PerAccountSummary[];
  totalUnseen: number;
  locale: Locale;
  syncing: boolean;
  onSelectAccount: (accountId: string) => void;
  onSyncNow: () => void;
  onOpenStudio: (accountId?: string) => void;
}

export const MailboxSwitcher: React.FC<MailboxSwitcherProps> = ({
  accounts,
  activeAccountId,
  perAccount = [],
  totalUnseen,
  locale,
  syncing,
  onSelectAccount,
  onSyncNow,
  onOpenStudio,
}) => {
  if (accounts.length === 0) return null;

  const statsMap = new Map(perAccount.map((p) => [p.accountId, p]));
  const allUnseenSum =
    perAccount.length > 0
      ? perAccount.reduce((acc, p) => acc + p.imboxUnseen, 0)
      : totalUnseen;

  return (
    <div className="mailbox-switcher-bar" role="region" aria-label={locale === 'de' ? 'Postfächer' : 'Mailboxes'}>
      <div className="mailbox-switcher-inner">
        <div className="mailbox-pills-scroll">
          {accounts.length > 1 && (
            <button
              id="mailbox-pill-all"
              type="button"
              className={`mailbox-pill ${activeAccountId === 'all' ? 'active' : ''}`}
              onClick={() => onSelectAccount('all')}
            >
              <Inbox size={13} />
              <span>{locale === 'de' ? 'Alle Postfächer' : 'All Mailboxes'}</span>
              <span className="mailbox-count-chip">{accounts.length}</span>
              {allUnseenSum > 0 && <span className="tab-badge">{allUnseenSum}</span>}
            </button>
          )}

          {accounts.map((acc) => {
            const st = statsMap.get(acc.id);
            const aliasCount = Array.isArray(acc.aliases_json) ? acc.aliases_json.length : 0;
            const isSelected = activeAccountId === acc.id;
            return (
              <button
                key={acc.id}
                id={`mailbox-pill-${acc.id}`}
                type="button"
                className={`mailbox-pill ${isSelected ? 'active' : ''}`}
                onClick={() => onSelectAccount(acc.id)}
                title={
                  aliasCount > 0
                    ? `${acc.email_address} (+${aliasCount} ${aliasCount === 1 ? 'Alias' : 'Aliase'})`
                    : acc.email_address
                }
              >
                <span className={acc.last_error ? 'dot-clay' : 'dot-green'} />
                <Mail size={12.5} />
                <span className="mailbox-pill-email">{acc.email_address}</span>
                {aliasCount > 0 && (
                  <span className="mailbox-alias-tag">+{aliasCount}</span>
                )}
                {st && st.imboxUnseen > 0 && (
                  <span className="tab-badge">{st.imboxUnseen}</span>
                )}
              </button>
            );
          })}
        </div>

        <div className="mailbox-switcher-actions">
          <button
            id="btn-mailbox-sync-quick"
            type="button"
            className="btn btn-xs btn-ghost"
            onClick={onSyncNow}
            disabled={syncing}
            title={locale === 'de' ? 'Postfächer & Cloudron abgleichen' : 'Sync mailboxes'}
          >
            <RefreshCw size={12.5} className={syncing ? 'spin-icon' : ''} />
            <span>{syncing ? (locale === 'de' ? 'Sync…' : 'Syncing…') : 'Sync'}</span>
          </button>

          <button
            id="btn-open-mail-studio"
            type="button"
            className="btn btn-xs btn-ghost"
            onClick={() =>
              onOpenStudio(activeAccountId !== 'all' ? activeAccountId : accounts[0]?.id)
            }
            title={
              locale === 'de'
                ? 'Cloudron Mail Studio (Aliase, Abwesenheit, Filter & Spam)'
                : 'Cloudron Mail Studio'
            }
          >
            <SlidersHorizontal size={12.5} />
            <span>{locale === 'de' ? 'Mail Studio' : 'Mail Studio'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
