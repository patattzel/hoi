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

export interface CloudronBridgeMailbox {
  name: string;
  domain: string;
  email: string;
  aliases: string[];
}

interface OidcEndpoints {
  issuer: string;
  token_endpoint: string;
}

interface CachedExchange {
  promise: Promise<string>;
  expiresAt: number;
}

const exchangedTokens = new Map<string, CachedExchange>();
let cachedEndpoints: { url: string; data: OidcEndpoints } | null = null;

export function clearBridgeTokenCache(): void {
  exchangedTokens.clear();
  cachedEndpoints = null;
}

function getOidcSettings() {
  const issuer = (process.env.CLOUDRON_OIDC_ISSUER || config.cloudron.oidc.issuer || '').replace(
    /\/$/,
    ''
  );
  const discoveryUrl =
    process.env.CLOUDRON_OIDC_DISCOVERY_URL ||
    config.cloudron.oidc.discoveryUrl ||
    (issuer ? `${issuer}/.well-known/openid-configuration` : '');
  const tokenEndpoint =
    process.env.CLOUDRON_OIDC_TOKEN_ENDPOINT || config.cloudron.oidc.tokenEndpoint || '';
  const clientId = process.env.CLOUDRON_OIDC_CLIENT_ID || config.cloudron.oidc.clientId || '';
  const clientSecret =
    process.env.CLOUDRON_OIDC_CLIENT_SECRET || config.cloudron.oidc.clientSecret || '';
  return { issuer, discoveryUrl, tokenEndpoint, clientId, clientSecret };
}

export function getAppBridgeOrigin(): string {
  const raw =
    process.env.CLOUDRON_APP_BRIDGE_ORIGIN ||
    config.cloudron.appBridge.origin ||
    (config.cloudron.isCloudron ? 'http://172.18.0.1:3006' : '');
  return raw.replace(/\/$/, '');
}

async function resolveOidcEndpoints(): Promise<OidcEndpoints> {
  const settings = getOidcSettings();
  if (settings.issuer && settings.tokenEndpoint) {
    return { issuer: settings.issuer, token_endpoint: settings.tokenEndpoint };
  }
  if (!settings.discoveryUrl) {
    throw new Error('OIDC discovery URL is not configured');
  }
  if (cachedEndpoints && cachedEndpoints.url === settings.discoveryUrl) {
    return cachedEndpoints.data;
  }
  const res = await fetch(settings.discoveryUrl, { signal: AbortSignal.timeout(8_000) });
  if (!res.ok) {
    throw new Error(`OIDC discovery failed with HTTP ${res.status}`);
  }
  const doc = (await res.json()) as { issuer?: string; token_endpoint?: string };
  if (!doc.token_endpoint) {
    throw new Error('OIDC discovery response missing token_endpoint');
  }
  const data: OidcEndpoints = {
    issuer: (doc.issuer || settings.issuer || new URL(settings.discoveryUrl).origin).replace(
      /\/$/,
      ''
    ),
    token_endpoint: doc.token_endpoint,
  };
  cachedEndpoints = { url: settings.discoveryUrl, data };
  return data;
}

/**
 * Posts to the OIDC token endpoint using HTTP Basic client auth (standard RFC 6749
 * default used by openid-client / @cloudron/tegel), falling back to client_secret_post
 * if the provider rejects Basic auth with invalid_client.
 */
async function postOidcTokenEndpoint(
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

async function refreshUserAccessToken(
  db: DbClient,
  userId: string,
  refreshToken: string
): Promise<string> {
  const settings = getOidcSettings();
  const endpoints = await resolveOidcEndpoints();
  const res = await postOidcTokenEndpoint(
    endpoints.token_endpoint,
    {
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    },
    settings.clientId,
    settings.clientSecret
  );

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`OIDC refresh_token failed (HTTP ${res.status}): ${detail.slice(0, 180)}`);
  }

  const json = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  if (!json.access_token) {
    throw new Error('OIDC refresh_token response missing access_token');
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
  const needsRefresh =
    forceRefresh || !accessToken || (expiresAtMs > 0 && Date.now() + REFRESH_MARGIN_MS >= expiresAtMs);

  if (needsRefresh && refreshToken) {
    return await refreshUserAccessToken(db, userId, refreshToken);
  }
  if (!accessToken) {
    throw new Error('Kein aktives Cloudron OIDC-Token vorhanden – bitte erneut mit Cloudron anmelden.');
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
 * audience-scoped token:
 * - 'mail'      -> resource = 'urn:cloudron:mail' (accepted as IMAP & SMTP password by Cloudron!)
 * - 'dashboard' -> resource = OIDC issuer origin (accepted as Bearer token by Cloudron App Bridge!)
 */
export async function exchangeOidcToken(
  db: DbClient,
  userId: string,
  audience: 'mail' | 'dashboard',
  { fresh = false }: { fresh?: boolean } = {}
): Promise<string> {
  const settings = getOidcSettings();
  if (!settings.clientId || !settings.clientSecret) {
    throw new Error('OIDC client credentials are not configured');
  }

  const endpoints = await resolveOidcEndpoints();
  const resource = audience === 'mail' ? MAIL_AUDIENCE : new URL(endpoints.issuer).origin;

  const runExchange = async (subjectToken: string, skipCache: boolean): Promise<string> => {
    const key = crypto
      .createHash('sha256')
      .update(subjectToken)
      .update('\0')
      .update(resource)
      .digest('hex');

    const cached = exchangedTokens.get(key);
    if (!skipCache && cached && Date.now() < cached.expiresAt) {
      return await cached.promise;
    }

    pruneExchangedTokens();

    const entry: CachedExchange = { expiresAt: Infinity, promise: Promise.resolve('') };
    entry.promise = (async () => {
      const res = await postOidcTokenEndpoint(
        endpoints.token_endpoint,
        {
          grant_type: TOKEN_EXCHANGE_GRANT_TYPE,
          subject_token: subjectToken,
          subject_token_type: ACCESS_TOKEN_TYPE,
          requested_token_type: ACCESS_TOKEN_TYPE,
          resource,
        },
        settings.clientId,
        settings.clientSecret
      );
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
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
      const ttlMs = Math.max(0, Number(json.expires_in || 300) * 1000 - EXCHANGED_TOKEN_EXPIRY_MARGIN_MS);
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
      // Subject token may have expired or been revoked; refresh once if a refresh_token exists
      try {
        const refreshed = await getValidOidcAccessToken(db, userId, { forceRefresh: true });
        if (refreshed && refreshed !== subjectToken) {
          return await runExchange(refreshed, true);
        }
      } catch {
        // Fall through to original error
      }
    }
    throw err;
  }
}

/**
 * Calls Cloudron App Bridge (`GET /user/mailboxes`) with the exchanged dashboard token,
 * exactly like Cloudron's official s42/mail app (@cloudron/tegel appBridge.listUserMailboxes).
 */
export async function listUserMailboxesFromBridge(
  db: DbClient,
  userId: string
): Promise<CloudronBridgeMailbox[]> {
  const origin = getAppBridgeOrigin();
  if (!origin) {
    throw new Error('Cloudron App Bridge is not configured');
  }

  const url = `${origin}/user/mailboxes`;

  const callBridge = async (fresh: boolean) => {
    const token = await exchangeOidcToken(db, userId, 'dashboard', { fresh });
    return await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      signal: AbortSignal.timeout(10_000),
    });
  };

  let res = await callBridge(false);
  if (res.status === 401) {
    res = await callBridge(true);
  }

  if (!res.ok) {
    let detail = '';
    try {
      const body = (await res.json()) as { message?: string };
      detail = body.message || '';
    } catch {
      // ignore non-json
    }
    throw new Error(detail || `Cloudron App Bridge returned HTTP ${res.status}`);
  }

  const payload = (await res.json()) as {
    mailboxes?: Array<{
      name?: string;
      domain?: string;
      aliases?: Array<{ name?: string; domain?: string }>;
    }>;
  };

  const out: CloudronBridgeMailbox[] = [];
  const seen = new Set<string>();

  for (const mb of payload.mailboxes || []) {
    if (!mb?.name || !mb?.domain) continue;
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

/**
 * Syncs all assigned Cloudron mailboxes from Cloudron App Bridge into `mail_accounts`
 * with `auth_mode = 'cloudron_oidc'` (passwordless, using RFC 8693 `urn:cloudron:mail` tokens).
 * Manual (`auth_mode = 'password'`) accounts are preserved untouched.
 */
export async function syncBridgeMailboxesForUser(
  db: DbClient,
  user: { id: string; email: string }
): Promise<{
  ok: boolean;
  mailboxes: CloudronBridgeMailbox[];
  added: number;
  error?: string;
}> {
  if (!getAppBridgeOrigin()) {
    return { ok: false, mailboxes: [], added: 0, error: 'App Bridge nicht aktiv' };
  }

  let mailboxes: CloudronBridgeMailbox[];
  try {
    mailboxes = await listUserMailboxesFromBridge(db, user.id);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, mailboxes: [], added: 0, error: message };
  }

  const imapHost = process.env.CLOUDRON_EMAIL_IMAP_SERVER || config.cloudron.email.imapHost || 'mail';
  const imapPlainPort = Number(process.env.CLOUDRON_EMAIL_IMAP_PORT || 0);
  const imapTlsPort = Number(process.env.CLOUDRON_EMAIL_IMAPS_PORT || 0);
  const imapPort = imapPlainPort || imapTlsPort || config.cloudron.email.imapPort || 993;
  const imapSecure = imapPlainPort ? false : Boolean(imapTlsPort) || config.cloudron.email.imapSecure;

  const smtpHost = process.env.CLOUDRON_EMAIL_SMTP_SERVER || config.cloudron.email.smtpHost || 'mail';
  const smtpPlainPort = Number(process.env.CLOUDRON_EMAIL_SMTP_PORT || 0);
  const smtpPort = smtpPlainPort || config.cloudron.email.smtpPort || 587;
  const smtpSecure = smtpPlainPort ? false : config.cloudron.email.smtpSecure;

  const existingRes = await db.query<{
    id: string;
    email_address: string;
    auth_mode: string;
    is_primary: boolean;
  }>(
    `SELECT id, email_address, auth_mode, is_primary FROM mail_accounts WHERE user_id = $1`,
    [user.id]
  );

  const existingByEmail = new Map(
    existingRes.rows.map((r) => [r.email_address.trim().toLowerCase(), r])
  );
  let hasPrimary = existingRes.rows.some((r) => r.is_primary);
  const activeEmails = new Set<string>();
  let added = 0;

  for (const mb of mailboxes) {
    activeEmails.add(mb.email);
    const existing = existingByEmail.get(mb.email);
    const label =
      mb.email === user.email.toLowerCase()
        ? `Cloudron (${mb.email})`
        : `Cloudron · ${mb.email}`;

    if (existing) {
      await db.query(
        `UPDATE mail_accounts
         SET label = $1,
             imap_host = $2, imap_port = $3, imap_secure = $4, imap_user = $5,
             smtp_host = $6, smtp_port = $7, smtp_secure = $8, smtp_user = $9,
             auth_mode = 'cloudron_oidc',
             aliases_json = $10::jsonb,
             is_cloudron_default = TRUE,
             enabled = TRUE,
             last_error = NULL
         WHERE id = $11 AND user_id = $12`,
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
          JSON.stringify(mb.aliases),
          existing.id,
          user.id,
        ]
      );
    } else {
      const id = uuidv4();
      const makePrimary = !hasPrimary && (mb.email === user.email.toLowerCase() || mailboxes[0].email === mb.email);
      if (makePrimary) hasPrimary = true;

      await db.query(
        `INSERT INTO mail_accounts (
           id, user_id, label, email_address,
           imap_host, imap_port, imap_secure, imap_user, imap_pass,
           smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass,
           is_cloudron_default, is_primary, auth_mode, aliases_json, enabled
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'',$9,$10,$11,$12,'',TRUE,$13,'cloudron_oidc',$14::jsonb,TRUE)`,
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
          makePrimary,
          JSON.stringify(mb.aliases),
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

  return { ok: true, mailboxes, added };
}
