import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Request, Response, NextFunction } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { DbClient } from '../db/client.js';
import { config } from '../config.js';
import { decryptSecret, encryptSecret } from './crypto.js';
import {
  getOidcSettings,
  postOidcTokenEndpoint,
  resolveOidcDiscovery,
  revokeUserOidcTokens,
  saveUserOidcTokens,
  syncBridgeMailboxesForUser,
} from './cloudronBridge.js';

export type ThemeId = 'light' | 'nordic_sand' | 'dark' | 'tokyo_night' | 'everforest';

export interface AuthUser {
  id: string;
  email: string;
  display_name: string;
  oidc_sub?: string | null;
  oidc_username?: string | null;
  oidc_groups?: string[];
  signature: string;
  locale: 'de' | 'en';
  theme: ThemeId;
  spy_pixel_blocking: boolean;
  world_slug: string;
  world_title: string;
  world_bio: string;
}

export async function seedStarterSnippets(db: DbClient, userId: string): Promise<void> {
  const starters = [
    {
      shortcut: 'danke',
      title: 'Kurzes Danke & Bestätigung',
      body: 'Vielen Dank für die Nachricht! Ich schaue mir das gleich in Ruhe an und melde mich kurzfristig zurück.',
    },
    {
      shortcut: 'termin',
      title: 'Terminvorschlag-Einleitung',
      body: 'Gerne können wir dazu kurz telefonieren oder uns online treffen. Passen dir folgende Zeitfenster?',
    },
    {
      shortcut: 'kaffee',
      title: 'Kaffee / Catch-up',
      body: 'Lass uns doch demnächst mal wieder auf einen Kaffee zusammensitzen und kurz abgleichen, was ansteht.',
    },
    {
      shortcut: 'kurz',
      title: 'Eingang bestätigt',
      body: 'Erhalten – danke dir! Ich kümmere mich darum.',
    },
  ];
  for (const s of starters) {
    await db.query(
      `INSERT INTO snippets (id, user_id, shortcut, title, body)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, shortcut) DO NOTHING`,
      [uuidv4(), userId, s.shortcut, s.title, s.body]
    );
  }
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
}

const SESSION_COOKIE_PLAIN = 'hoi_session';
const SESSION_COOKIE_HOST = '__Host-hoi_session';
const OIDC_STATE_COOKIE_PLAIN = 'hoi_oidc_state';
const OIDC_STATE_COOKIE_HOST = '__Host-hoi_oidc_state';

function isSecureCookieOrigin(origin?: string): boolean {
  const effectiveOrigin = origin || config.appOrigin;
  return config.isProduction && effectiveOrigin.startsWith('https://');
}

export function getSessionCookieName(origin?: string): string {
  return isSecureCookieOrigin(origin) ? SESSION_COOKIE_HOST : SESSION_COOKIE_PLAIN;
}

function getOidcStateCookieName(origin?: string): string {
  return isSecureCookieOrigin(origin) ? OIDC_STATE_COOKIE_HOST : OIDC_STATE_COOKIE_PLAIN;
}

function readSessionCookie(req: Request): string | undefined {
  return req.cookies?.[SESSION_COOKIE_HOST] || req.cookies?.[SESSION_COOKIE_PLAIN];
}

function readOidcStateCookie(req: Request): string | undefined {
  return req.cookies?.[OIDC_STATE_COOKIE_HOST] || req.cookies?.[OIDC_STATE_COOKIE_PLAIN];
}

// In-memory sliding-window rate limiter for /api/auth/login (max 10 attempts per 15 min)
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;
const loginAttempts = new Map<string, number[]>();

export function checkLoginRateLimit(key: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - LOGIN_WINDOW_MS;
  const recent = (loginAttempts.get(key) || []).filter((ts) => ts > cutoff);
  if (recent.length >= LOGIN_MAX_ATTEMPTS) {
    const oldest = recent[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + LOGIN_WINDOW_MS - now) / 1000));
    loginAttempts.set(key, recent);
    return { allowed: false, retryAfterSec };
  }
  recent.push(now);
  loginAttempts.set(key, recent);
  // Prevent unbounded growth
  if (loginAttempts.size > 5000) {
    for (const [k, list] of loginAttempts.entries()) {
      const pruned = list.filter((ts) => ts > cutoff);
      if (pruned.length === 0) loginAttempts.delete(k);
      else loginAttempts.set(k, pruned);
    }
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function resetLoginRateLimit(key?: string): void {
  if (key) loginAttempts.delete(key);
  else loginAttempts.clear();
}

function hashToken(raw: string): string {
  return crypto
    .createHmac('sha256', config.sessionSecret)
    .update(raw)
    .digest('hex');
}

export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function resolveRequestOrigin(req?: Request): string {
  const envOrigin = (process.env.CLOUDRON_APP_ORIGIN || process.env.APP_ORIGIN || '').replace(
    /\/$/,
    ''
  );
  if (envOrigin) return envOrigin;

  if (req) {
    const rawProto = req.get('x-forwarded-proto') || req.protocol || 'http';
    const proto = rawProto.split(',')[0].trim();
    const rawHost = req.get('x-forwarded-host') || req.get('host') || '';
    const host = rawHost.split(',')[0].trim();
    if (host) {
      return `${proto}://${host}`.replace(/\/$/, '');
    }
  }

  return config.appOrigin;
}

export async function createSession(db: DbClient, userId: string, res: Response): Promise<void> {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days

  await db.query(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)`,
    [uuidv4(), userId, tokenHash, expiresAt.toISOString()]
  );

  const secure = isSecureCookieOrigin();
  const cookieName = getSessionCookieName();
  res.cookie(cookieName, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    expires: expiresAt,
    path: '/',
  });
}

export async function destroySession(db: DbClient, req: Request, res: Response): Promise<void> {
  const rawToken = readSessionCookie(req);
  if (rawToken) {
    const tokenHash = hashToken(rawToken);
    const sess = await db.query<{ user_id: string }>(
      `SELECT user_id FROM sessions WHERE token_hash = $1 LIMIT 1`,
      [tokenHash]
    );
    await db.query(`DELETE FROM sessions WHERE token_hash = $1`, [tokenHash]);
    if (sess.rows[0]?.user_id) {
      await revokeUserOidcTokens(db, sess.rows[0].user_id).catch(() => {});
    }
  }
  const secure = isSecureCookieOrigin();
  res.clearCookie(SESSION_COOKIE_PLAIN, { path: '/' });
  res.clearCookie(SESSION_COOKIE_HOST, { path: '/', secure });
}

export async function getOrCreateDefaultUser(db: DbClient): Promise<AuthUser> {
  const existing = await db.query<AuthUser>(
    `SELECT id, email, display_name, oidc_sub, oidc_username, oidc_groups,
            signature, locale, theme, spy_pixel_blocking, world_slug, world_title, world_bio
     FROM users ORDER BY created_at ASC LIMIT 1`
  );
  if (existing.rows.length > 0) {
    return existing.rows[0];
  }

  const id = uuidv4();
  const email = config.cloudron.smtp.from || 'hallo@hoi.local';
  const displayName = config.cloudron.smtp.fromDisplayName || 'Pat';
  // Never create a hardcoded default password; only hash an explicit env password if provided.
  const explicitPassword = (process.env.HOI_ADMIN_PASSWORD || '').trim();
  const passwordHash = explicitPassword ? await bcrypt.hash(explicitPassword, 10) : null;

  await db.query(
    `INSERT INTO users (id, email, display_name, password_hash, signature, locale, theme, world_slug, world_title, world_bio)
     VALUES ($1, $2, $3, $4, $5, 'de', 'light', 'hoi', 'HOI World', 'Notizen & Updates – direkt aus meinem HOI-Postfach veröffentlicht.')`,
    [id, email.toLowerCase(), displayName, passwordHash, `Viele Grüße\n${displayName}`]
  );

  await seedStarterSnippets(db, id);

  const created = await db.query<AuthUser>(
    `SELECT id, email, display_name, oidc_sub, oidc_username, oidc_groups,
            signature, locale, theme, spy_pixel_blocking, world_slug, world_title, world_bio
     FROM users WHERE id = $1`,
    [id]
  );
  return created.rows[0];
}

export function createAuthMiddleware(db: DbClient) {
  return async function requireAuth(
    req: AuthedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const rawToken = readSessionCookie(req);
      if (rawToken) {
        const tokenHash = hashToken(rawToken);
        const sessionRes = await db.query<AuthUser>(
          `SELECT u.id, u.email, u.display_name, u.oidc_sub, u.oidc_username, u.oidc_groups,
                  u.signature, u.locale, u.theme,
                  u.spy_pixel_blocking, u.world_slug, u.world_title, u.world_bio
           FROM sessions s
           JOIN users u ON u.id = s.user_id
           WHERE s.token_hash = $1 AND s.expires_at > NOW()
           LIMIT 1`,
          [tokenHash]
        );
        if (sessionRes.rows.length > 0 && (!config.mailboxClient ||
            config.mailboxClient.allowedUsers.includes(sessionRes.rows[0].oidc_sub ?? ''))) {
          req.user = sessionRes.rows[0];
          next();
          return;
        }
      }

      // Only auto-login when HOI_DEMO_MODE=true is explicitly set and OIDC is not active
      const oidcActive =
        config.cloudron.oidc.enabled ||
        Boolean(
          (process.env.CLOUDRON_OIDC_ISSUER || process.env.CLOUDRON_OIDC_DISCOVERY_URL) &&
            process.env.CLOUDRON_OIDC_CLIENT_ID
        );
      const demoActive =
        config.demoMode ||
        process.env.HOI_DEMO_MODE === 'true' ||
        process.env.HOI_DEMO_MODE === '1';
      if (!oidcActive && demoActive) {
        const defaultUser = await getOrCreateDefaultUser(db);
        await createSession(db, defaultUser.id, res);
        req.user = defaultUser;
        next();
        return;
      }

      res.status(401).json({
        error: 'Unauthorized',
        isCloudron: config.cloudron.isCloudron,
        oidcEnabled: oidcActive,
        providerName: config.cloudron.oidc.providerName,
      });
    } catch (err) {
      next(err);
    }
  };
}

export async function buildOidcLoginUrl(res: Response, req?: Request): Promise<string> {
  const discovery = await resolveOidcDiscovery();
  if (!discovery.authorization_endpoint) {
    throw new Error('OIDC authorization_endpoint is not configured');
  }
  const settings = getOidcSettings();
  const state = crypto.randomBytes(24).toString('hex');
  const pkce = createPkcePair();
  const origin = resolveRequestOrigin(req);
  const redirectUri = `${origin}/api/auth/oidc/callback`;

  const cookiePayload = encryptSecret(
    JSON.stringify({ state, verifier: pkce.verifier, redirectUri })
  );
  const secure = isSecureCookieOrigin(origin);
  res.cookie(getOidcStateCookieName(origin), cookiePayload, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    maxAge: 10 * 60 * 1000,
    path: '/',
  });

  const scopes = ['openid', 'profile', 'email'];
  const supported = discovery.scopes_supported;
  const supportsOffline = !supported || supported.includes('offline_access');
  if (supportsOffline) {
    scopes.push('offline_access');
  }
  if (supported?.includes('contacts')) {
    scopes.push('contacts');
  }

  const url = new URL(discovery.authorization_endpoint);
  url.searchParams.set('client_id', settings.clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', scopes.join(' '));
  if (supportsOffline) {
    // Same as @cloudron/tegel: Cloudron grants a refresh_token when prompt=consent + offline_access
    url.searchParams.set('prompt', 'consent');
  }
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', pkce.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

export async function buildOidcLogoutUrl(req?: Request): Promise<string | null> {
  if (!config.cloudron.oidc.enabled && !process.env.CLOUDRON_OIDC_DISCOVERY_URL && !process.env.CLOUDRON_OIDC_ISSUER) {
    return null;
  }
  try {
    const discovery = await resolveOidcDiscovery();
    const settings = getOidcSettings();
    if (!discovery.end_session_endpoint) return null;
    const origin = resolveRequestOrigin(req);
    const url = new URL(discovery.end_session_endpoint);
    url.searchParams.set('post_logout_redirect_uri', `${origin}/`);
    url.searchParams.set('client_id', settings.clientId);
    return url.toString();
  } catch {
    return null;
  }
}

async function enrichProfileFromScim(
  username: string
): Promise<{ displayName?: string; groups?: string[] }> {
  const origin = (process.env.CLOUDRON_SCIM_ORIGIN || config.cloudron.scim.origin || '').replace(
    /\/$/,
    ''
  );
  const token = (process.env.CLOUDRON_SCIM_TOKEN || config.cloudron.scim.token || '').trim();
  if (!origin || !token || !username) return {};

  try {
    const url = `${origin}/Users?filter=${encodeURIComponent(`userName eq "${username}"`)}`;
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/scim+json, application/json',
      },
      signal: AbortSignal.timeout(4_000),
    });
    if (!res.ok) return {};
    const json = (await res.json()) as {
      Resources?: Array<{
        displayName?: string;
        groups?: Array<{ display?: string; value?: string }>;
      }>;
    };
    const record = json.Resources?.[0];
    if (!record) return {};
    const groups = Array.isArray(record.groups)
      ? record.groups.map((g) => String(g.display || g.value || '').trim()).filter(Boolean)
      : undefined;
    return {
      displayName: record.displayName || undefined,
      groups,
    };
  } catch {
    return {};
  }
}

export async function handleOidcCallback(
  db: DbClient,
  req: Request,
  res: Response
): Promise<AuthUser> {
  const code = String(req.query.code || '');
  const state = String(req.query.state || '');
  const rawCookie = readOidcStateCookie(req);

  let expectedState = '';
  let codeVerifier = '';
  let cookieRedirectUri = '';
  if (rawCookie) {
    try {
      const parsed = JSON.parse(decryptSecret(String(rawCookie))) as {
        state?: string;
        verifier?: string;
        redirectUri?: string;
      };
      expectedState = parsed.state || '';
      codeVerifier = parsed.verifier || '';
      cookieRedirectUri = parsed.redirectUri || '';
    } catch {
      expectedState = String(rawCookie);
    }
  }

  if (!code || !state || !expectedState || state !== expectedState) {
    throw Object.assign(new Error('Invalid OIDC state or code'), { statusCode: 400 });
  }
  const secure = isSecureCookieOrigin(resolveRequestOrigin(req));
  res.clearCookie(OIDC_STATE_COOKIE_PLAIN, { path: '/' });
  res.clearCookie(OIDC_STATE_COOKIE_HOST, { path: '/', secure });

  const discovery = await resolveOidcDiscovery();
  const settings = getOidcSettings();
  const redirectUri = cookieRedirectUri || `${resolveRequestOrigin(req)}/api/auth/oidc/callback`;

  const tokenParams: Record<string, string> = {
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
  };
  if (codeVerifier) {
    tokenParams.code_verifier = codeVerifier;
  }

  // Use RFC 6749 HTTP Basic client auth (standard used by @cloudron/tegel / openid-client)
  // with automatic client_secret_post fallback.
  const tokenRes = await postOidcTokenEndpoint(
    discovery.token_endpoint,
    tokenParams,
    settings.clientId,
    settings.clientSecret
  );

  if (!tokenRes.ok) {
    const detail = await tokenRes.text().catch(() => '');
    throw Object.assign(new Error(`OIDC token exchange failed: ${detail.slice(0, 160)}`), {
      statusCode: 401,
    });
  }
  const tokenJson = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    id_token?: string;
  };
  if (!tokenJson.access_token) {
    throw Object.assign(new Error('Missing access_token from OIDC provider'), { statusCode: 401 });
  }

  let idClaims: Record<string, unknown> = {};
  if (tokenJson.id_token) {
    const parts = String(tokenJson.id_token).split('.');
    if (parts.length === 3 && parts[1]) {
      try {
        const parsed = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          idClaims = parsed as Record<string, unknown>;
        }
      } catch {
        idClaims = {};
      }
    }
  }

  let userinfoData: Record<string, unknown> = {};
  if (discovery.userinfo_endpoint) {
    try {
      const profileRes = await fetch(discovery.userinfo_endpoint, {
        headers: { Authorization: `Bearer ${tokenJson.access_token}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(8_000),
      });
      if (profileRes.ok) {
        const parsed = (await profileRes.json()) as Record<string, unknown>;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          userinfoData = parsed;
        }
      } else if (!idClaims.sub) {
        throw Object.assign(new Error('OIDC userinfo request failed'), { statusCode: 401 });
      }
    } catch (err) {
      if (!idClaims.sub) {
        throw Object.assign(
          new Error(err instanceof Error ? err.message : 'OIDC userinfo request failed'),
          { statusCode: 401 }
        );
      }
    }
  }

  const mergedProfile = { ...idClaims, ...userinfoData };
  if (!mergedProfile.sub) {
    throw Object.assign(new Error('OIDC profile is missing required sub claim'), {
      statusCode: 401,
    });
  }
  const profile = mergedProfile as {
    sub: string;
    email?: string;
    name?: string;
    preferred_username?: string;
    groups?: string[];
  };

  if (config.mailboxClient && !config.mailboxClient.allowedUsers.includes(profile.sub)) {
    throw Object.assign(new Error('Kein HOI-Zugang für dieses Cloudron-Konto.'), { statusCode: 403 });
  }
  const defaultDomain = config.cloudron.email.domain || config.cloudron.smtp.domain || 'hoi.local';
  const email = (
    profile.email ||
    `${profile.preferred_username || profile.sub}@${defaultDomain}`
  ).toLowerCase();
  const oidcUsername = (
    profile.preferred_username ||
    profile.sub ||
    email.split('@')[0] ||
    ''
  ).toLowerCase();

  // Opportunistic SCIM enrichment if available on Cloudron
  const scim = await enrichProfileFromScim(oidcUsername);
  const displayName =
    profile.name || scim.displayName || profile.preferred_username || email.split('@')[0];
  const oidcGroups = Array.isArray(profile.groups)
    ? profile.groups.map((g) => String(g).trim()).filter(Boolean)
    : scim.groups || [];

  const existing = await db.query<AuthUser>(
    `SELECT id, email, display_name, oidc_sub, oidc_username, oidc_groups,
            signature, locale, theme, spy_pixel_blocking, world_slug, world_title, world_bio
     FROM users
     WHERE oidc_sub = $1 OR LOWER(oidc_username) = LOWER($2) OR LOWER(email) = LOWER($3)
     LIMIT 1`,
    [profile.sub, oidcUsername, email]
  );

  let user: AuthUser;
  if (existing.rows.length > 0) {
    user = existing.rows[0];
    await db.query(
      `UPDATE users
       SET oidc_sub = $1, oidc_username = $2, oidc_groups = $3::jsonb, display_name = $4, updated_at = NOW()
       WHERE id = $5`,
      [profile.sub, oidcUsername, JSON.stringify(oidcGroups), displayName, user.id]
    );
    user = {
      ...user,
      oidc_sub: profile.sub,
      oidc_username: oidcUsername,
      oidc_groups: oidcGroups,
      display_name: displayName,
    };
  } else {
    const id = uuidv4();
    await db.query(
      `INSERT INTO users (id, email, display_name, oidc_sub, oidc_username, oidc_groups, signature, locale, theme, world_slug, world_title)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, 'de', 'light', $8, $9)`,
      [
        id,
        email,
        displayName,
        profile.sub,
        oidcUsername,
        JSON.stringify(oidcGroups),
        `Viele Grüße\n${displayName}`,
        oidcUsername || 'world',
        `${displayName} — HOI World`,
      ]
    );
    await seedStarterSnippets(db, id);
    const created = await db.query<AuthUser>(
      `SELECT id, email, display_name, oidc_sub, oidc_username, oidc_groups,
              signature, locale, theme, spy_pixel_blocking, world_slug, world_title, world_bio
       FROM users WHERE id = $1`,
      [id]
    );
    user = created.rows[0];
  }

  // Persist OIDC access/refresh tokens (encrypted) so HOI can query Cloudron App Bridge & mint mail tokens
  await saveUserOidcTokens(db, user.id, {
    accessToken: tokenJson.access_token,
    refreshToken: tokenJson.refresh_token || null,
    expiresIn: tokenJson.expires_in || null,
  });

  // Immediately discover and provision all assigned Cloudron mailboxes via App Bridge (non-fatal fallback)
  const bridgeSync = await syncBridgeMailboxesForUser(db, user, {
    userDisplayName: user.display_name,
  });
  if (!bridgeSync.ok && config.cloudron.isCloudron) {
    console.warn('[HOI Cloudron Bridge] Initial mailbox sync note:', bridgeSync.error);
  }

  await createSession(db, user.id, res);
  return user;
}
