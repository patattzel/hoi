import type { MailAccount, MessageItem, ThreadSummary } from '../types';

export interface ReplyIdentityOption {
  key: string;
  accountId: string;
  email: string;
  displayName: string;
  sourceLabel?: string;
}

export function collectSendableIdentities(accounts: MailAccount[]): ReplyIdentityOption[] {
  const out: ReplyIdentityOption[] = [];
  for (const acc of accounts.filter((a) => a.enabled)) {
    const seen = new Set<string>();
    const ids = Array.isArray(acc.identities_json) ? acc.identities_json : [];
    for (const idItem of ids) {
      const email = (idItem.email || '').trim().toLowerCase();
      if (!email || seen.has(email)) continue;
      seen.add(email);
      out.push({
        key: `${acc.id}::${email}`,
        accountId: acc.id,
        email,
        displayName: idItem.displayName || '',
        sourceLabel:
          idItem.source === 'cloudron_alias'
            ? 'Alias'
            : idItem.source === 'custom'
            ? '+Tag'
            : undefined,
      });
    }
    const primary = acc.email_address.trim().toLowerCase();
    if (primary && !seen.has(primary)) {
      seen.add(primary);
      out.push({
        key: `${acc.id}::${primary}`,
        accountId: acc.id,
        email: primary,
        displayName: '',
      });
    }
    for (const al of acc.aliases_json || []) {
      const clean = String(al || '').trim().toLowerCase();
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      out.push({
        key: `${acc.id}::${clean}`,
        accountId: acc.id,
        email: clean,
        displayName: '',
        sourceLabel: 'Alias',
      });
    }
  }
  return out;
}

export function resolveSmartReplyIdentityKey(
  options: ReplyIdentityOption[],
  messages: MessageItem[],
  thread?: ThreadSummary | null
): string {
  if (options.length === 0) return '';

  // 1. Inspect inbound messages from newest to oldest: match delivered_to / To / Cc
  const inbounds = [...messages].reverse().filter((m) => m.direction === 'inbound');
  for (const msg of inbounds) {
    const candidates: string[] = [];
    if (msg.delivered_to) candidates.push(msg.delivered_to.toLowerCase());
    for (const addr of [...(msg.to_addresses || []), ...(msg.cc_addresses || [])]) {
      if (addr?.address) candidates.push(addr.address.toLowerCase());
    }

    for (const cand of candidates) {
      const exact = options.find((o) => o.email === cand);
      if (exact) return exact.key;
      // Check +tag subaddress match
      if (cand.includes('+')) {
        const at = cand.indexOf('@');
        const base = `${cand.slice(0, cand.indexOf('+'))}@${cand.slice(at + 1)}`;
        const baseMatch = options.find((o) => o.email === base);
        if (baseMatch) return baseMatch.key;
      }
    }
  }

  // 2. Fallback to thread.account_id
  if (thread?.account_id) {
    const accMatch = options.find((o) => o.accountId === thread.account_id);
    if (accMatch) return accMatch.key;
  }

  return options[0].key;
}
