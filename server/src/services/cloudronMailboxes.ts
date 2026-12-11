import { ImapFlow } from 'imapflow';
import { config } from '../config.js';
import { AuthUser } from './auth.js';

export interface DiscoveredCloudronMailbox {
  email: string;
  label: string;
  domain: string;
  ownerType: 'oidc' | 'user' | 'group';
  aliases?: string[];
  connected: boolean;
}

interface CloudronApiUser {
  id: string;
  username?: string;
  email?: string;
  displayName?: string;
  groups?: Array<{ id?: string; name?: string } | string>;
}

interface CloudronApiMailbox {
  name?: string;
  address?: string;
  displayName?: string;
  ownerId?: string;
  ownerType?: string;
  enabled?: boolean;
}

async function fetchCloudronApi<T>(apiPath: string): Promise<T | null> {
  if (!config.cloudron.api.enabled) return null;
  try {
    const res = await fetch(`${config.cloudron.api.origin}${apiPath}`, {
      headers: {
        Authorization: `Bearer ${config.cloudron.api.token}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/**
 * Discovers Cloudron mailboxes assigned to the signed-in OIDC user.
 * - Always includes the user's primary OIDC email address.
 * - If optional CLOUDRON_API_TOKEN (readonly) is configured, queries Cloudron's
 *   Mail API across all configured Cloudron mail domains and returns every
 *   personal and group-owned mailbox assigned to this user.
 */
export async function discoverAssignedMailboxes(
  user: AuthUser,
  connectedEmails: Set<string>
): Promise<{
  mailboxes: DiscoveredCloudronMailbox[];
  discoverySource: 'cloudron-api' | 'oidc-profile';
}> {
  const byEmail = new Map<string, DiscoveredCloudronMailbox>();

  const addCandidate = (
    emailRaw: string,
    label: string,
    ownerType: 'oidc' | 'user' | 'group'
  ) => {
    const email = emailRaw.trim().toLowerCase();
    if (!email || !email.includes('@')) return;
    const domain = email.split('@')[1] || '';
    if (!byEmail.has(email)) {
      byEmail.set(email, {
        email,
        label: label || email,
        domain,
        ownerType,
        connected: connectedEmails.has(email),
      });
    }
  };

  let usedCloudronApi = false;

  if (config.cloudron.api.enabled) {
    const usersPayload = await fetchCloudronApi<{ users?: CloudronApiUser[] }>('/api/v1/users');
    const allUsers = usersPayload?.users || [];
    const matchedUser = allUsers.find(
      (u) =>
        (user.oidc_sub && u.id === user.oidc_sub) ||
        (user.oidc_username && u.username?.toLowerCase() === user.oidc_username.toLowerCase()) ||
        (u.email && u.email.toLowerCase() === user.email.toLowerCase())
    );

    if (matchedUser) {
      usedCloudronApi = true;
      const groupIds = new Set<string>();
      for (const g of matchedUser.groups || []) {
        if (typeof g === 'string') groupIds.add(g);
        else if (g?.id) groupIds.add(g.id);
      }

      // Also fetch group memberships via /api/v1/groups if user object didn't inline them
      if (groupIds.size === 0) {
        const groupsPayload = await fetchCloudronApi<{
          groups?: Array<{ id: string; members?: Array<string | { id?: string }> }>;
        }>('/api/v1/groups');
        for (const grp of groupsPayload?.groups || []) {
          const members = grp.members || [];
          const isMember = members.some((m) =>
            typeof m === 'string' ? m === matchedUser.id : m?.id === matchedUser.id
          );
          if (isMember && grp.id) groupIds.add(grp.id);
        }
      }

      let domains = [...config.cloudron.email.domains];
      if (domains.length === 0) {
        const domainsPayload = await fetchCloudronApi<{ domains?: Array<{ domain: string }> }>(
          '/api/v1/domains'
        );
        domains = (domainsPayload?.domains || []).map((d) => d.domain).filter(Boolean);
      }

      for (const domain of domains) {
        const mbPayload = await fetchCloudronApi<{ mailboxes?: CloudronApiMailbox[] }>(
          `/api/v1/mail/${encodeURIComponent(domain)}/mailboxes`
        );
        for (const mb of mbPayload?.mailboxes || []) {
          if (mb.enabled === false) continue;
          const address = (mb.address || (mb.name ? `${mb.name}@${domain}` : '')).toLowerCase();
          if (!address.includes('@')) continue;

          const isOwner = mb.ownerId === matchedUser.id;
          const isGroup = mb.ownerType === 'group' && Boolean(mb.ownerId && groupIds.has(mb.ownerId));
          if (isOwner || isGroup) {
            addCandidate(
              address,
              mb.displayName || (isGroup ? `Gruppe: ${address}` : address),
              isGroup ? 'group' : 'user'
            );
          }
        }
      }
    }
  }

  // Always ensure the user's OIDC primary email is available as a 1-click option
  if (user.email && user.email.includes('@')) {
    addCandidate(user.email, `${user.display_name} (${user.email})`, 'oidc');
  }

  // Also include already-connected Cloudron accounts
  for (const email of connectedEmails) {
    addCandidate(email, email, 'user');
  }

  return {
    mailboxes: Array.from(byEmail.values()),
    discoverySource: usedCloudronApi ? 'cloudron-api' : 'oidc-profile',
  };
}

/**
 * Live-verifies credentials for a Cloudron mailbox directly against the internal
 * Cloudron IMAP server (Dovecot), which enforces per-user & group mailbox ownership.
 */
export async function verifyCloudronImapCredentials(
  emailAddress: string,
  password: string
): Promise<{ ok: boolean; error?: string }> {
  const host = config.cloudron.email.imapHost || config.cloudron.imap.host;
  const port = config.cloudron.email.enabled
    ? config.cloudron.email.imapPort
    : config.cloudron.imap.port;
  const secure = config.cloudron.email.enabled
    ? config.cloudron.email.imapSecure
    : config.cloudron.imap.secure;

  if (!host) {
    return {
      ok: false,
      error: 'Cloudron Mail-Server (CLOUDRON_EMAIL_IMAP_SERVER) ist in dieser Umgebung nicht aktiv.',
    };
  }

  const client = new ImapFlow({
    host,
    port,
    secure,
    auth: {
      user: emailAddress,
      pass: password,
    },
    tls: {
      rejectUnauthorized: false,
    },
    logger: false,
    connectionTimeout: 10_000,
    greetingTimeout: 8_000,
  });

  try {
    await client.connect();
    await client.logout().catch(() => {});
    return { ok: true };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const friendly = /auth|login|credentials|command failed/i.test(raw)
      ? `Zugriff auf ${emailAddress} abgelehnt – prüfe, ob dir dieses Postfach in Cloudron zugeteilt ist und ob dein Cloudron-Passwort bzw. E-Mail-App-Passwort stimmt.`
      : `Verbindung zu ${host}:${port} fehlgeschlagen: ${raw}`;
    return { ok: false, error: friendly };
  }
}
