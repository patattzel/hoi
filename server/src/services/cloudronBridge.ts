import crypto from 'node:crypto';
import { v4 as uuidv4 } from 'uuid';
import { DbClient } from '../db/client.js';
import { config } from '../config.js';
import { decryptSecret, encryptSecret } from './crypto.js';

const TOKEN_EXCHANGE_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:token-exchange';
const ACCESS_TOKEN_TYPE = 'urn:ietf:params:oauth:token-type:access_token';
const MAIL_AUDIENCE = 'urn:cloudron:mail';
const EXCHANGED_TOKEN_EXPIRY_MARGIN_MS = 60 * 1000;
const REFRESH_MARGIN_MS = 60 * 1000;
const DISCOVERY_CACHE_TTL_MS = 10 * 60 * 1000;

export interface CloudronBridgeMailbox {
  name: string;
  domain: string;
  email: string;
  aliases: string[];
}

export interface AccountIdentity {
  id: string;
  email: string;
  displayName: string;
  signature: string;
  isPrimary: boolean;
  isDefault: boolean;
  source: 'primary' | 'cloudron_alias' | 'custom';
}

export interface OidcDiscoveryDocument {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint: string;
  end_session_endpoint?: string;
  revocation_endpoint?: string;
  scopes_supported?: string[];
  grant_types_supported?: string[];
}

interface CachedExchange {
  promise: Promise<string>;
  expiresAt: number;
}

const exchangedTokens = new Map<string, CachedExchange>();
let cachedDiscovery: { url: string; fetchedAt: number; data: OidcDiscoveryDocument } | null = null;

export function clearBridgeTokenCache(): void {
  exchangedTokens.clear();
  cachedDiscovery = null;
}

export function getOidcSettings() {
  const rawDiscoveryUrl = (
    process.env.CLOUDRON_OIDC_DISCOVERY_URL ||
    config.cloudron.oidc.discoveryUrl ||
    ''
  ).trim();
  const derivedIssuer = rawDiscoveryUrl
    ? rawDiscoveryUrl.replace(/\/\.well-known\/openid-configuration\/?$/i, '').replace(/\/$/, '')
    : '';
  const issuer = (
    process.env.CLOUDRON_OIDC_ISSUER ||
    config.cloudron.oidc.issuer ||
    derivedIssuer
  ).replace(/\/$/, '');
  const discoveryUrl =
    rawDiscoveryUrl || (issuer ? `${issuer}/.well-known/openid-configuration` : '');
  const authEndpoint =
    process.env.CLOUDRON_OIDC_AUTH_ENDPOINT || config.cloudron.oidc.authEndpoint || '';
  const tokenEndpoint =
    process.env.CLOUDRON_OIDC_TOKEN_ENDPOINT || config.cloudron.oidc.tokenEndpoint || '';
  const profileEndpoint =
    process.env.CLOUDRON_OIDC_PROFILE_ENDPOINT || config.cloudron.oidc.profileEndpoint || '';
  const clientId = config.mailboxClient?.clientId || process.env.CLOUDRON_OIDC_CLIENT_ID || config.cloudron.oidc.clientId || '';
  const clientSecret =
    config.mailboxClient?.clientSecret || process.env.CLOUDRON_OIDC_CLIENT_SECRET || config.cloudron.oidc.clientSecret || '';
  return {
    issuer,
    discoveryUrl,
    authEndpoint,
    tokenEndpoint,
    profileEndpoint,
    clientId,
    clientSecret,
  };
}

export function getAppBridgeOrigin(): string {
  const isCloudronRuntime = config.cloudron.isCloudron || Boolean(process.env.CLOUDRON);
  const raw =
    process.env.CLOUDRON_APP_BRIDGE_ORIGIN ||
    config.cloudron.appBridge.origin ||
    (isCloudronRuntime ? 'http://172.18.0.1:3006' : '');
  return raw.replace(/\/$/, '');
}

/**
 * Resolves full OIDC provider metadata by fetching `.well-known/openid-configuration`
 * first (giving accurate issuer, end_session_endpoint, revocation_endpoint, and scopes_supported),
 * falling back cleanly to explicit CLOUDRON_OIDC_*_ENDPOINT env vars if discovery fails.
 */
export async function resolveOidcDiscovery(): Promise<OidcDiscoveryDocument> {
  const settings = getOidcSettings();

  if (
    settings.discoveryUrl &&
    cachedDiscovery &&
    cachedDiscovery.url === settings.discoveryUrl &&
    Date.now() - cachedDiscovery.fetchedAt < DISCOVERY_CACHE_TTL_MS
  ) {
    return cachedDiscovery.data;
  }

  let doc: Partial<OidcDiscoveryDocument> | null = null;
  if (settings.discoveryUrl) {
    try {
      const res = await fetch(settings.discoveryUrl, { signal: AbortSignal.timeout(8_000) });
      if (res.ok) {
        doc = (await res.json()) as Partial<OidcDiscoveryDocument>;
      }
    } catch {
      doc = null;
    }
  }

  const authorization_endpoint = doc?.authorization_endpoint || settings.authEndpoint || '';
  const token_endpoint = doc?.token_endpoint || settings.tokenEndpoint || '';
  const userinfo_endpoint = doc?.userinfo_endpoint || settings.profileEndpoint;

  if (!token_endpoint) {
    throw new Error('OIDC discovery failed or token_endpoint is not configured');
  }

  let derivedIssuer = settings.issuer;
  if (!derivedIssuer && settings.discoveryUrl) {
    try {
      derivedIssuer = new URL(settings.discoveryUrl).origin;
    } catch {
      derivedIssuer = '';
    }
  }

  const data: OidcDiscoveryDocument = {
    issuer: (doc?.issuer || derivedIssuer).replace(/\/$/, ''),
    authorization_endpoint,
    token_endpoint,
    userinfo_endpoint,
    end_session_endpoint: doc?.end_session_endpoint,
    revocation_endpoint: doc?.revocation_endpoint,
    scopes_supported: Array.isArray(doc?.scopes_supported) ? doc.scopes_supported : undefined,
    grant_types_supported: Array.isArray(doc?.grant_types_supported)
      ? doc.grant_types_supported
      : undefined,
  };

  if (settings.discoveryUrl && doc) {
    cachedDiscovery = { url: settings.discoveryUrl, fetchedAt: Date.now(), data };
  }
  return data;
}

/**
 * Posts to an OIDC endpoint (token / revocation) using HTTP Basic client auth (standard RFC 6749
 * default used by openid-client / @cloudron/tegel), falling back to client_secret_post
 * if the provider rejects Basic auth with invalid_client.
 */
export async function postOidcTokenEndpoint(
  tokenEndpoint: string,
  params: Record<string, string>,
  clientId: string,
  clientSecret: string
): Promise<Response> {
  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const res = await fetch(tokenEndpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      Authorization: `Basic ${basicAuth}`,
    },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(10_000),
  });

  if (res.status === 400 || res.status === 401) {
    const cloneText = await res.clone().text().catch(() => '');
    if (/invalid_client/i.test(cloneText)) {
      return await fetch(tokenEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: new URLSearchParams({
          ...params,
          client_id: clientId,
          client_secret: clientSecret,
        }),
        signal: AbortSignal.timeout(10_000),
      });
    }
  }

  return res;
}

function makeReauthError(message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code: 'oidc_reauth_required' });
}

export async function saveUserOidcTokens(
  db: DbClient,
  userId: string,
  tokens: { accessToken: string; refreshToken?: string | null; expiresIn?: number | null }
): Promise<void> {
  const encAccess = encryptSecret(tokens.accessToken);
  const encRefresh = tokens.refreshToken ? encryptSecret(tokens.refreshToken) : null;
  const expiresAt = tokens.expiresIn
    ? new Date(Date.now() + Number(tokens.expiresIn) * 1000).toISOString()
    : null;

  if (encRefresh) {
    await db.query(
      `UPDATE users
       SET oidc_access_token = $1,
           oidc_refresh_token = $2,
           oidc_token_expires_at = $3,
           updated_at = NOW()
       WHERE id = $4`,
      [encAccess, encRefresh, expiresAt, userId]
    );
  } else {
    await db.query(
      `UPDATE users
       SET oidc_access_token = $1,
           oidc_token_expires_at = $2,
           updated_at = NOW()
       WHERE id = $3`,
      [encAccess, expiresAt, userId]
    );
  }
}

export async function revokeUserOidcTokens(db: DbClient, userId: string): Promise<void> {
  const res = await db.query<{
    oidc_access_token: string | null;
    oidc_refresh_token: string | null;
  }>(`SELECT oidc_access_token, oidc_refresh_token FROM users WHERE id = $1 LIMIT 1`, [userId]);

  const row = res.rows[0];
  await db.query(
    `UPDATE users
     SET oidc_access_token = NULL,
         oidc_refresh_token = NULL,
         oidc_token_expires_at = NULL,
         updated_at = NOW()
     WHERE id = $1`,
    [userId]
  );

  if (!row) return;
  const settings = getOidcSettings();
  if (!settings.clientId || !settings.clientSecret) return;

  try {
    const discovery = await resolveOidcDiscovery();
    if (!discovery.revocation_endpoint) return;
    const refreshToken = row.oidc_refresh_token ? decryptSecret(row.oidc_refresh_token) : '';
    const accessToken = row.oidc_access_token ? decryptSecret(row.oidc_access_token) : '';

    if (refreshToken) {
      await postOidcTokenEndpoint(
        discovery.revocation_endpoint,
        { token: refreshToken, token_type_hint: 'refresh_token' },
        settings.clientId,
        settings.clientSecret
      );
    } else if (accessToken) {
      await postOidcTokenEndpoint(
        discovery.revocation_endpoint,
        { token: accessToken, token_type_hint: 'access_token' },
        settings.clientId,
        settings.clientSecret
      );
    }
  } catch {
    // Non-fatal revocation cleanup
  }
}

export async function getUserOidcTokenStatus(
  db: DbClient,
  userId: string
): Promise<{
  hasAccessToken: boolean;
  hasRefreshToken: boolean;
  isExpired: boolean;
  needsReauth: boolean;
}> {
  const res = await db.query<{
    oidc_access_token: string | null;
    oidc_refresh_token: string | null;
    oidc_token_expires_at: string | null;
  }>(
    `SELECT oidc_access_token, oidc_refresh_token, oidc_token_expires_at
     FROM users WHERE id = $1 LIMIT 1`,
    [userId]
  );
  const row = res.rows[0];
  if (!row) {
    return { hasAccessToken: false, hasRefreshToken: false, isExpired: true, needsReauth: true };
  }
  const hasAccessToken = Boolean(row.oidc_access_token && decryptSecret(row.oidc_access_token));
  const hasRefreshToken = Boolean(row.oidc_refresh_token && decryptSecret(row.oidc_refresh_token));
  const expiresAtMs = row.oidc_token_expires_at ? new Date(row.oidc_token_expires_at).getTime() : 0;
  const isExpired = Boolean(expiresAtMs > 0 && Date.now() + REFRESH_MARGIN_MS >= expiresAtMs);
  const needsReauth = !hasAccessToken || (isExpired && !hasRefreshToken);
  return { hasAccessToken, hasRefreshToken, isExpired, needsReauth };
}

async function refreshUserAccessToken(
  db: DbClient,
  userId: string,
  refreshToken: string
): Promise<string> {
  const settings = getOidcSettings();
  const discovery = await resolveOidcDiscovery();
  const res = await postOidcTokenEndpoint(
    discovery.token_endpoint,
    {
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    },
    settings.clientId,
    settings.clientSecret
  );

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    const msg = `OIDC refresh_token failed (HTTP ${res.status}): ${detail.slice(0, 180)}`;
    if (res.status === 400 || res.status === 401) {
      throw makeReauthError(msg);
    }
    throw new Error(msg);
  }

  const json = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  if (!json.access_token) {
    throw makeReauthError('OIDC refresh_token response missing access_token');
  }

  await saveUserOidcTokens(db, userId, {
    accessToken: json.access_token,
    refreshToken: json.refresh_token || refreshToken,
    expiresIn: json.expires_in,
  });

  return json.access_token;
}

export async function getValidOidcAccessToken(
  db: DbClient,
  userId: string,
  { forceRefresh = false }: { forceRefresh?: boolean } = {}
): Promise<string> {
  const res = await db.query<{
    oidc_access_token: string | null;
    oidc_refresh_token: string | null;
    oidc_token_expires_at: string | null;
  }>(
    `SELECT oidc_access_token, oidc_refresh_token, oidc_token_expires_at
     FROM users WHERE id = $1 LIMIT 1`,
    [userId]
  );
  const row = res.rows[0];
  if (!row) throw new Error('User not found');

  const accessToken = row.oidc_access_token ? decryptSecret(row.oidc_access_token) : '';
  const refreshToken = row.oidc_refresh_token ? decryptSecret(row.oidc_refresh_token) : '';
  const expiresAtMs = row.oidc_token_expires_at ? new Date(row.oidc_token_expires_at).getTime() : 0;
  const isExpired = expiresAtMs > 0 && Date.now() + REFRESH_MARGIN_MS >= expiresAtMs;
  const needsRefresh = forceRefresh || !accessToken || isExpired;

  if (needsRefresh && refreshToken) {
    return await refreshUserAccessToken(db, userId, refreshToken);
  }
  if (!accessToken || isExpired) {
    throw makeReauthError(
      'Kein aktives Cloudron OIDC-Token vorhanden – bitte einmal erneut mit Cloudron anmelden.'
    );
  }
  return accessToken;
}

function pruneExchangedTokens(): void {
  const now = Date.now();
  for (const [key, entry] of exchangedTokens) {
    if (entry.expiresAt <= now) exchangedTokens.delete(key);
  }
}

/**
 * Exchanges the user's OIDC access token via RFC 8693 token exchange for a short-lived
 * audience-scoped token targeting an arbitrary resource (e.g. `urn:cloudron:mail`,
 * Cloudron dashboard origin, or Cloudron Contacts app origin).
 */
export async function exchangeOidcTokenForResource(
  db: DbClient,
  userId: string,
  resource: string,
  { fresh = false, scope }: { fresh?: boolean; scope?: string } = {}
): Promise<string> {
  const settings = getOidcSettings();
  if (!settings.clientId || !settings.clientSecret) {
    throw new Error('OIDC client credentials are not configured');
  }

  const discovery = await resolveOidcDiscovery();

  const runExchange = async (subjectToken: string, skipCache: boolean): Promise<string> => {
    const key = crypto
      .createHash('sha256')
      .update(subjectToken)
      .update('\0')
      .update(resource)
      .update('\0')
      .update(scope || '')
      .digest('hex');

    const cached = exchangedTokens.get(key);
    if (!skipCache && cached && Date.now() < cached.expiresAt) {
      return await cached.promise;
    }

    pruneExchangedTokens();

    const entry: CachedExchange = { expiresAt: Infinity, promise: Promise.resolve('') };
    entry.promise = (async () => {
      const params: Record<string, string> = {
        grant_type: TOKEN_EXCHANGE_GRANT_TYPE,
        subject_token: subjectToken,
        subject_token_type: ACCESS_TOKEN_TYPE,
        requested_token_type: ACCESS_TOKEN_TYPE,
        resource,
      };
      if (scope) params.scope = scope;

      const res = await postOidcTokenEndpoint(
        discovery.token_endpoint,
        params,
        settings.clientId,
        settings.clientSecret
      );
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        let code: string | undefined;
        try { code = JSON.parse(detail).error; } catch { /* non-JSON provider */ }
        if (code === 'unauthorized_client' || code === 'unsupported_grant_type') {
          throw Object.assign(new Error(
            'Cloudron erlaubt diesem Client keinen Token-Tausch. Ein Admin muss einen eigenen OIDC-Client mit Token Exchange für HOI einrichten (oidc-client.json).'
          ), { code: 'exchange_denied' });
        }
        const err = new Error(
          `OIDC token exchange for ${resource} failed (HTTP ${res.status}): ${detail.slice(0, 180)}`
        );
        (err as { status?: number }).status = res.status;
        throw err;
      }
      const json = (await res.json()) as { access_token?: string; expires_in?: number };
      if (!json.access_token) {
        throw new Error(`OIDC token exchange for ${resource} returned no access_token`);
      }
      const ttlMs = Math.max(
        0,
        Number(json.expires_in || 300) * 1000 - EXCHANGED_TOKEN_EXPIRY_MARGIN_MS
      );
      entry.expiresAt = Date.now() + ttlMs;
      return json.access_token;
    })();

    exchangedTokens.set(key, entry);
    try {
      return await entry.promise;
    } catch (err) {
      if (exchangedTokens.get(key) === entry) exchangedTokens.delete(key);
      throw err;
    }
  };

  const subjectToken = await getValidOidcAccessToken(db, userId);
  try {
    return await runExchange(subjectToken, fresh);
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 400 || status === 401) {
      let refreshed = '';
      try {
        refreshed = await getValidOidcAccessToken(db, userId, { forceRefresh: true });
      } catch (refreshErr) {
        if ((refreshErr as { code?: string }).code === 'oidc_reauth_required') {
          throw refreshErr;
        }
      }
      if (refreshed && refreshed !== subjectToken) {
        return await runExchange(refreshed, true);
      }
    }
    throw err;
  }
}

/**
 * Convenience wrapper for Cloudron's primary two audiences:
 * - 'mail'      -> resource = 'urn:cloudron:mail' (accepted as IMAP, SMTP & ManageSieve password)
 * - 'dashboard' -> resource = OIDC issuer origin (accepted as Bearer token by Cloudron App Bridge)
 */
export async function exchangeOidcToken(
  db: DbClient,
  userId: string,
  audience: 'mail' | 'dashboard',
  opts: { fresh?: boolean } = {}
): Promise<string> {
  if (audience === 'mail') {
    return await exchangeOidcTokenForResource(db, userId, MAIL_AUDIENCE, opts);
  }
  const discovery = await resolveOidcDiscovery();
  const dashboardOrigin = new URL(discovery.issuer).origin;
  return await exchangeOidcTokenForResource(db, userId, dashboardOrigin, opts);
}

async function fetchAppBridge<T>(
  db: DbClient,
  userId: string,
  apiPath: string,
  init: { method?: 'GET' | 'POST'; body?: unknown } = {}
): Promise<T> {
  const origin = getAppBridgeOrigin();
  if (!origin) {
    throw new Error('Cloudron App Bridge is not configured');
  }

  const url = `${origin}${apiPath.startsWith('/') ? apiPath : `/${apiPath}`}`;
  const method = init.method || 'GET';

  const callBridge = async (fresh: boolean) => {
    const token = await exchangeOidcToken(db, userId, 'dashboard', { fresh });
    const headers: Record<string, string> = {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    };
    const fetchInit: RequestInit = {
      method,
      headers,
      signal: AbortSignal.timeout(10_000),
    };
    if (init.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      fetchInit.body = JSON.stringify(init.body);
    }
    return await fetch(url, fetchInit);
  };

  let res = await callBridge(false);
  if (res.status === 401) {
    res = await callBridge(true);
  }

  if (!res.ok) {
    let detail = '';
    try {
      const body = (await res.json()) as { message?: string; error?: string };
      detail = body.message || body.error || '';
    } catch {
      // ignore non-json
    }
    const err = new Error(detail || `Cloudron App Bridge returned HTTP ${res.status}`);
    (err as { status?: number }).status = res.status;
    throw err;
  }

  return (await res.json()) as T;
}

/**
 * Calls Cloudron App Bridge (`GET /user/mailboxes`) with the exchanged dashboard token,
 * matching Cloudron's official s42/mail app (@cloudron/tegel appBridge.listUserMailboxes).
 */
export async function listUserMailboxesFromBridge(
  db: DbClient,
  userId: string
): Promise<CloudronBridgeMailbox[]> {
  const payload = await fetchAppBridge<{
    mailboxes?: Array<{
      name?: string;
      domain?: string;
      aliases?: Array<{ name?: string; domain?: string }>;
    }>;
  }>(db, userId, '/user/mailboxes');

  const out: CloudronBridgeMailbox[] = [];
  const seen = new Set<string>();

  // Never interpret an incomplete bridge response as revocation of all mailboxes.
  if (!Array.isArray(payload.mailboxes)) throw new Error('Ungültige Postfachliste von Cloudron');
  for (const mb of payload.mailboxes) {
    if (!mb?.name || !mb?.domain) throw new Error('Unvollständige Postfachdaten von Cloudron');
    const email = `${mb.name}@${mb.domain}`.toLowerCase();
    if (seen.has(email)) continue;
    seen.add(email);

    const aliases: string[] = [];
    const seenAlias = new Set<string>([email]);
    for (const al of mb.aliases || []) {
      if (!al?.name || !al?.domain) continue;
      const addr = `${al.name}@${al.domain}`.toLowerCase();
      if (seenAlias.has(addr)) continue;
      seenAlias.add(addr);
      aliases.push(addr);
    }

    out.push({
      name: mb.name,
      domain: mb.domain,
      email,
      aliases,
    });
  }

  return out;
}

export async function getMailboxUsageFromBridge(
  db: DbClient,
  userId: string,
  name: string,
  domain: string
): Promise<{ diskSize: number; storageQuota: number }> {
  const data = await fetchAppBridge<{ diskSize?: number; storageQuota?: number }>(
    db,
    userId,
    `/user/mailboxes/${encodeURIComponent(name)}/${encodeURIComponent(domain)}/usage`
  );
  return {
    diskSize: Number(data?.diskSize || 0),
    storageQuota: Number(data?.storageQuota || 0),
  };
}

export async function getMailboxSpamLearnFromBridge(
  db: DbClient,
  userId: string,
  name: string,
  domain: string
): Promise<Record<string, unknown>> {
  return await fetchAppBridge<Record<string, unknown>>(
    db,
    userId,
    `/user/mailboxes/${encodeURIComponent(name)}/${encodeURIComponent(domain)}/spam_learn`
  );
}

export async function getMailboxSpamAllowlistFromBridge(
  db: DbClient,
  userId: string,
  name: string,
  domain: string
): Promise<string[]> {
  const data = await fetchAppBridge<{ allowlist?: unknown[] }>(
    db,
    userId,
    `/user/mailboxes/${encodeURIComponent(name)}/${encodeURIComponent(domain)}/spam_allowlist`
  );
  return Array.isArray(data?.allowlist) ? data.allowlist.map((s) => String(s).trim()).filter(Boolean) : [];
}

export async function setMailboxSpamAllowlistOnBridge(
  db: DbClient,
  userId: string,
  name: string,
  domain: string,
  allowlist: string[]
): Promise<string[]> {
  const clean = Array.from(new Set(allowlist.map((s) => s.trim().toLowerCase()).filter(Boolean)));
  const data = await fetchAppBridge<{ allowlist?: unknown[] }>(
    db,
    userId,
    `/user/mailboxes/${encodeURIComponent(name)}/${encodeURIComponent(domain)}/spam_allowlist`,
    { method: 'POST', body: { allowlist: clean } }
  );
  return Array.isArray(data?.allowlist)
    ? data.allowlist.map((s) => String(s).trim()).filter(Boolean)
    : clean;
}

export async function getMailboxSpamBlocklistFromBridge(
  db: DbClient,
  userId: string,
  name: string,
  domain: string
): Promise<string[]> {
  const data = await fetchAppBridge<{ blocklist?: unknown[] }>(
    db,
    userId,
    `/user/mailboxes/${encodeURIComponent(name)}/${encodeURIComponent(domain)}/spam_blocklist`
  );
  return Array.isArray(data?.blocklist) ? data.blocklist.map((s) => String(s).trim()).filter(Boolean) : [];
}

export async function setMailboxSpamBlocklistOnBridge(
  db: DbClient,
  userId: string,
  name: string,
  domain: string,
  blocklist: string[]
): Promise<string[]> {
  const clean = Array.from(new Set(blocklist.map((s) => s.trim().toLowerCase()).filter(Boolean)));
  const data = await fetchAppBridge<{ blocklist?: unknown[] }>(
    db,
    userId,
    `/user/mailboxes/${encodeURIComponent(name)}/${encodeURIComponent(domain)}/spam_blocklist`,
    { method: 'POST', body: { blocklist: clean } }
  );
  return Array.isArray(data?.blocklist)
    ? data.blocklist.map((s) => String(s).trim()).filter(Boolean)
    : clean;
}

export async function getMailAutoexpungeFromBridge(
  db: DbClient,
  userId: string
): Promise<{ spam: number | 'never' | null; trash: number | 'never' | null }> {
  const data = await fetchAppBridge<{
    spam?: number | 'never' | null;
    trash?: number | 'never' | null;
  }>(db, userId, '/mail/autoexpunge');
  return {
    spam: data?.spam ?? null,
    trash: data?.trash ?? null,
  };
}

export function buildMergedIdentities(
  primaryEmail: string,
  aliases: string[],
  existingRaw: unknown,
  defaultDisplayName: string
): AccountIdentity[] {
  const primaryLower = primaryEmail.trim().toLowerCase();
  const aliasSet = new Set(aliases.map((a) => a.trim().toLowerCase()).filter(Boolean));
  const existingList: AccountIdentity[] = Array.isArray(existingRaw)
    ? existingRaw
        .filter((i): i is AccountIdentity => Boolean(i && typeof i === 'object' && 'email' in i))
        .map((i) => ({
          id: String(i.id || uuidv4()),
          email: String(i.email).trim().toLowerCase(),
          displayName: String(i.displayName || ''),
          signature: String(i.signature || ''),
          isPrimary: Boolean(i.isPrimary),
          isDefault: Boolean(i.isDefault),
          source:
            i.source === 'custom' || i.source === 'cloudron_alias' || i.source === 'primary'
              ? i.source
              : 'primary',
        }))
    : [];

  const byEmail = new Map(existingList.map((i) => [i.email, i]));
  const merged: AccountIdentity[] = [];

  const existingPrimary = byEmail.get(primaryLower);
  merged.push({
    id: existingPrimary?.id || uuidv4(),
    email: primaryLower,
    displayName: existingPrimary?.displayName || defaultDisplayName || primaryLower.split('@')[0],
    signature: existingPrimary?.signature || '',
    isPrimary: true,
    isDefault: Boolean(existingPrimary?.isDefault),
    source: 'primary',
  });

  for (const aliasEmail of aliasSet) {
    if (aliasEmail === primaryLower) continue;
    const prev = byEmail.get(aliasEmail);
    merged.push({
      id: prev?.id || uuidv4(),
      email: aliasEmail,
      displayName: prev?.displayName || defaultDisplayName || aliasEmail.split('@')[0],
      signature: prev?.signature || '',
      isPrimary: false,
      isDefault: Boolean(prev?.isDefault),
      source: 'cloudron_alias',
    });
  }

  // Keep user-created +tag / custom identities anchored to primary or aliases
  const allowedBases = new Set([primaryLower, ...aliasSet]);
  for (const item of existingList) {
    if (item.source !== 'custom') continue;
    if (merged.some((m) => m.email === item.email)) continue;
    const [local, domain] = item.email.split('@');
    const baseLocal = local?.split('+')[0] || '';
    if (domain && allowedBases.has(`${baseLocal}@${domain}`)) {
      merged.push(item);
    }
  }

  // Guarantee exactly one default identity
  let seenDefault = false;
  for (const m of merged) {
    if (m.isDefault && !seenDefault) {
      seenDefault = true;
    } else {
      m.isDefault = false;
    }
  }
  if (!seenDefault && merged.length > 0) {
    merged[0].isDefault = true;
  }

  return merged;
}

/**
 * Syncs all assigned Cloudron mailboxes from Cloudron App Bridge into `mail_accounts`
 * with `auth_mode = 'cloudron_oidc'` (passwordless, using RFC 8693 `urn:cloudron:mail` tokens).
 * Manual (`auth_mode = 'password'`) accounts are preserved untouched.
 */
export async function syncBridgeMailboxesForUser(
  db: DbClient,
  user: { id: string; email: string; display_name?: string },
  opts: { userDisplayName?: string } = {}
): Promise<{
  ok: boolean;
  mailboxes: CloudronBridgeMailbox[];
  added: number;
  hasUnsyncedAccounts: boolean;
  needsOidcReauth: boolean;
  error?: string;
}> {
  if (!getAppBridgeOrigin()) {
    return {
      ok: false,
      mailboxes: [],
      added: 0,
      hasUnsyncedAccounts: false,
      needsOidcReauth: false,
      error: 'App Bridge nicht aktiv',
    };
  }

  let mailboxes: CloudronBridgeMailbox[];
  try {
    mailboxes = await listUserMailboxesFromBridge(db, user.id);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const code = (err as { code?: string }).code;
    const tokenStatus = await getUserOidcTokenStatus(db, user.id).catch(() => ({
      needsReauth: false,
    }));
    const needsOidcReauth = code === 'oidc_reauth_required' || tokenStatus.needsReauth;
    return {
      ok: false,
      mailboxes: [],
      added: 0,
      hasUnsyncedAccounts: false,
      needsOidcReauth,
      error: message,
    };
  }

  const imapHost = process.env.CLOUDRON_EMAIL_IMAP_SERVER || config.cloudron.email.imapHost || 'mail';
  const imapPlainPort = Number(process.env.CLOUDRON_EMAIL_IMAP_PORT || 0);
  const imapTlsPort = Number(process.env.CLOUDRON_EMAIL_IMAPS_PORT || 0);
  const imapPort = imapPlainPort || imapTlsPort || config.cloudron.email.imapPort || 993;
  const imapSecure = imapPlainPort
    ? false
    : Boolean(imapTlsPort) || config.cloudron.email.imapSecure;

  const smtpHost = process.env.CLOUDRON_EMAIL_SMTP_SERVER || config.cloudron.email.smtpHost || 'mail';
  const smtpPlainPort = Number(process.env.CLOUDRON_EMAIL_SMTP_PORT || 0);
  const smtpPort = smtpPlainPort || config.cloudron.email.smtpPort || 587;
  const smtpSecure = smtpPlainPort ? false : config.cloudron.email.smtpSecure;

  const sieveHost =
    process.env.CLOUDRON_EMAIL_SIEVE_SERVER ||
    config.cloudron.email.sieveHost ||
    imapHost;
  const sievePort = Number(
    process.env.CLOUDRON_EMAIL_SIEVE_PORT || config.cloudron.email.sievePort || 4190
  );
  const sieveTlsEnv = process.env.CLOUDRON_EMAIL_SIEVE_TLS;
  const sieveSecure =
    typeof sieveTlsEnv === 'string' && sieveTlsEnv.length > 0
      ? sieveTlsEnv === 'true'
      : config.cloudron.email.sieveSecure;

  const existingRes = await db.query<{
    id: string;
    email_address: string;
    auth_mode: string;
    is_primary: boolean;
    identities_json: unknown;
    last_synced_at: string | null;
  }>(
    `SELECT id, email_address, auth_mode, is_primary, identities_json, last_synced_at
     FROM mail_accounts WHERE user_id = $1`,
    [user.id]
  );

  const existingByEmail = new Map(
    existingRes.rows.map((r) => [r.email_address.trim().toLowerCase(), r])
  );
  let hasPrimary = existingRes.rows.some((r) => r.is_primary);
  const activeEmails = new Set<string>();
  const defaultDisplayName = opts.userDisplayName || user.display_name || '';
  let added = 0;
  let hasUnsyncedAccounts = false;

  for (const mb of mailboxes) {
    activeEmails.add(mb.email);
    const existing = existingByEmail.get(mb.email);
    const label =
      mb.email === user.email.toLowerCase()
        ? `Cloudron (${mb.email})`
        : `Cloudron · ${mb.email}`;
    const mergedIdentities = buildMergedIdentities(
      mb.email,
      mb.aliases,
      existing?.identities_json,
      defaultDisplayName || mb.name
    );

    if (existing) {
      if (!existing.last_synced_at) hasUnsyncedAccounts = true;
      await db.query(
        `UPDATE mail_accounts
         SET label = $1,
             imap_host = $2, imap_port = $3, imap_secure = $4, imap_user = $5,
             smtp_host = $6, smtp_port = $7, smtp_secure = $8, smtp_user = $9,
             sieve_host = $10, sieve_port = $11, sieve_secure = $12,
             auth_mode = 'cloudron_oidc',
             aliases_json = $13::jsonb,
             identities_json = $14::jsonb,
             is_cloudron_default = TRUE,
             enabled = TRUE,
             last_error = NULL
         WHERE id = $15 AND user_id = $16`,
        [
          label,
          imapHost,
          imapPort,
          imapSecure,
          mb.email,
          smtpHost,
          smtpPort,
          smtpSecure,
          mb.email,
          sieveHost,
          sievePort,
          sieveSecure,
          JSON.stringify(mb.aliases),
          JSON.stringify(mergedIdentities),
          existing.id,
          user.id,
        ]
      );
    } else {
      hasUnsyncedAccounts = true;
      const id = uuidv4();
      const makePrimary =
        !hasPrimary && (mb.email === user.email.toLowerCase() || mailboxes[0].email === mb.email);
      if (makePrimary) hasPrimary = true;

      await db.query(
        `INSERT INTO mail_accounts (
           id, user_id, label, email_address,
           imap_host, imap_port, imap_secure, imap_user, imap_pass,
           smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass,
           sieve_host, sieve_port, sieve_secure,
           is_cloudron_default, is_primary, auth_mode, aliases_json, identities_json, enabled
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'',$9,$10,$11,$12,'',$13,$14,$15,TRUE,$16,'cloudron_oidc',$17::jsonb,$18::jsonb,TRUE)`,
        [
          id,
          user.id,
          label,
          mb.email,
          imapHost,
          imapPort,
          imapSecure,
          mb.email,
          smtpHost,
          smtpPort,
          smtpSecure,
          mb.email,
          sieveHost,
          sievePort,
          sieveSecure,
          makePrimary,
          JSON.stringify(mb.aliases),
          JSON.stringify(mergedIdentities),
        ]
      );
      added++;
    }
  }

  // Remove stale Cloudron OIDC accounts that are no longer assigned to the user
  for (const row of existingRes.rows) {
    if (
      row.auth_mode === 'cloudron_oidc' &&
      !activeEmails.has(row.email_address.trim().toLowerCase())
    ) {
      await db.query(`DELETE FROM mail_accounts WHERE id = $1 AND user_id = $2`, [row.id, user.id]);
    }
  }

  // Ensure at least one primary account exists if user has mailboxes
  if (!hasPrimary && mailboxes.length > 0) {
    await db.query(
      `UPDATE mail_accounts SET is_primary = TRUE
       WHERE id = (
         SELECT id FROM mail_accounts WHERE user_id = $1 ORDER BY created_at ASC LIMIT 1
       )`,
      [user.id]
    );
  }

  return {
    ok: true,
    mailboxes,
    added,
    hasUnsyncedAccounts,
    needsOidcReauth: false,
  };
}
