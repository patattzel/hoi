import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Request, Response, NextFunction } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { DbClient } from '../db/client.js';
import { config } from '../config.js';
import { decryptSecret, encryptSecret } from './crypto.js';
import { saveUserOidcTokens, syncBridgeMailboxesForUser } from './cloudronBridge.js';

export interface AuthUser {
  id: string;
  email: string;
  display_name: string;
  oidc_sub?: string | null;
  oidc_username?: string | null;
  oidc_groups?: string[];
  signature: string;
  locale: 'de' | 'en';
  theme: 'light' | 'dark';
  spy_pixel_blocking: boolean;
  world_slug: string;
  world_title: string;
  world_bio: string;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
}

const SESSION_COOKIE = 'hoi_session';
const OIDC_STATE_COOKIE = 'hoi_oidc_state';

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

export async function createSession(db: DbClient, userId: string, res: Response): Promise<void> {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days

  await db.query(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)`,
    [uuidv4(), userId, tokenHash, expiresAt.toISOString()]
  );

  res.cookie(SESSION_COOKIE, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProduction && config.appOrigin.startsWith('https://'),
    expires: expiresAt,
    path: '/',
  });
}

export async function destroySession(db: DbClient, req: Request, res: Response): Promise<void> {
  const rawToken = req.cookies?.[SESSION_COOKIE];
  if (rawToken) {
    await db.query(`DELETE FROM sessions WHERE token_hash = $1`, [hashToken(rawToken)]);
  }
  res.clearCookie(SESSION_COOKIE, { path: '/' });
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
  const passwordHash = await bcrypt.hash('hoi-local-admin', 10);

  await db.query(
    `INSERT INTO users (id, email, display_name, password_hash, signature, locale, theme, world_slug, world_title, world_bio)
     VALUES ($1, $2, $3, $4, $5, 'de', 'light', 'hoi', 'HOI World', 'Notizen & Updates – direkt aus meinem HOI-Postfach veröffentlicht.')`,
    [id, email.toLowerCase(), displayName, passwordHash, `Viele Grüße\n${displayName}`]
  );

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
      const rawToken = req.cookies?.[SESSION_COOKIE];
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
        if (sessionRes.rows.length > 0) {
          req.user = sessionRes.rows[0];
          next();
          return;
        }
      }

      // In local / demo mode without OIDC, automatically sign in the local owner so the app works immediately
      if (!config.cloudron.oidc.enabled && config.demoMode) {
        const defaultUser = await getOrCreateDefaultUser(db);
        await createSession(db, defaultUser.id, res);
        req.user = defaultUser;
        next();
        return;
      }

      res.status(401).json({
        error: 'Unauthorized',
        isCloudron: config.cloudron.isCloudron,
        oidcEnabled: config.cloudron.oidc.enabled,
        providerName: config.cloudron.oidc.providerName,
      });
    } catch (err) {
      next(err);
    }
  };
}

interface OidcDiscovery {
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint: string;
  end_session_endpoint?: string;
}

async function discoverOidc(): Promise<OidcDiscovery> {
  if (
    config.cloudron.oidc.authEndpoint &&
    config.cloudron.oidc.tokenEndpoint &&
    config.cloudron.oidc.profileEndpoint
  ) {
    return {
      authorization_endpoint: config.cloudron.oidc.authEndpoint,
      token_endpoint: config.cloudron.oidc.tokenEndpoint,
      userinfo_endpoint: config.cloudron.oidc.profileEndpoint,
    };
  }
  const res = await fetch(config.cloudron.oidc.discoveryUrl);
  if (!res.ok) {
    throw new Error(`OIDC discovery failed with ${res.status}`);
  }
  return (await res.json()) as OidcDiscovery;
}

export async function buildOidcLoginUrl(res: Response): Promise<string> {
  const discovery = await discoverOidc();
  const state = crypto.randomBytes(24).toString('hex');
  const pkce = createPkcePair();

  const cookiePayload = encryptSecret(JSON.stringify({ state, verifier: pkce.verifier }));
  res.cookie(OIDC_STATE_COOKIE, cookiePayload, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProduction && config.appOrigin.startsWith('https://'),
    maxAge: 10 * 60 * 1000,
    path: '/',
  });

  const redirectUri = `${config.appOrigin}/api/auth/oidc/callback`;
  const url = new URL(discovery.authorization_endpoint);
  url.searchParams.set('client_id', config.cloudron.oidc.clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  // Request offline_access + prompt=consent (same as @cloudron/tegel) so Cloudron grants a refresh_token
  url.searchParams.set('scope', 'openid profile email offline_access');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', pkce.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

export async function buildOidcLogoutUrl(): Promise<string | null> {
  if (!config.cloudron.oidc.enabled) return null;
  try {
    const discovery = await discoverOidc();
    if (!discovery.end_session_endpoint) return null;
    const url = new URL(discovery.end_session_endpoint);
    url.searchParams.set('post_logout_redirect_uri', `${config.appOrigin}/`);
    url.searchParams.set('client_id', config.cloudron.oidc.clientId);
    return url.toString();
  } catch {
    return null;
  }
}

export async function handleOidcCallback(
  db: DbClient,
  req: Request,
  res: Response
): Promise<AuthUser> {
  const code = String(req.query.code || '');
  const state = String(req.query.state || '');
  const rawCookie = req.cookies?.[OIDC_STATE_COOKIE];

  let expectedState = '';
  let codeVerifier = '';
  if (rawCookie) {
    try {
      const parsed = JSON.parse(decryptSecret(String(rawCookie))) as {
        state?: string;
        verifier?: string;
      };
      expectedState = parsed.state || '';
      codeVerifier = parsed.verifier || '';
    } catch {
      expectedState = String(rawCookie);
    }
  }

  if (!code || !state || !expectedState || state !== expectedState) {
    throw Object.assign(new Error('Invalid OIDC state or code'), { statusCode: 400 });
  }
  res.clearCookie(OIDC_STATE_COOKIE, { path: '/' });

  const discovery = await discoverOidc();
  const redirectUri = `${config.appOrigin}/api/auth/oidc/callback`;

  const tokenParams = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    client_id: config.cloudron.oidc.clientId,
    client_secret: config.cloudron.oidc.clientSecret,
  });
  if (codeVerifier) {
    tokenParams.set('code_verifier', codeVerifier);
  }

  const tokenRes = await fetch(discovery.token_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: tokenParams,
  });

  if (!tokenRes.ok) {
    throw Object.assign(new Error('OIDC token exchange failed'), { statusCode: 401 });
  }
  const tokenJson = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  if (!tokenJson.access_token) {
    throw Object.assign(new Error('Missing access_token from OIDC provider'), { statusCode: 401 });
  }

  const profileRes = await fetch(discovery.userinfo_endpoint, {
    headers: { Authorization: `Bearer ${tokenJson.access_token}` },
  });
  if (!profileRes.ok) {
    throw Object.assign(new Error('OIDC userinfo request failed'), { statusCode: 401 });
  }
  const profile = (await profileRes.json()) as {
    sub: string;
    email?: string;
    name?: string;
    preferred_username?: string;
    groups?: string[];
  };

  const defaultDomain = config.cloudron.email.domain || config.cloudron.smtp.domain || 'hoi.local';
  const email = (
    profile.email ||
    `${profile.preferred_username || profile.sub}@${defaultDomain}`
  ).toLowerCase();
  const displayName = profile.name || profile.preferred_username || email.split('@')[0];
  const oidcUsername = (profile.preferred_username || profile.sub || email.split('@')[0] || '').toLowerCase();
  const oidcGroups = Array.isArray(profile.groups)
    ? profile.groups.map((g) => String(g).trim()).filter(Boolean)
    : [];

  const existing = await db.query<AuthUser>(
    `SELECT id, email, display_name, oidc_sub, oidc_username, oidc_groups,
            signature, locale, theme, spy_pixel_blocking, world_slug, world_title, world_bio
     FROM users WHERE oidc_sub = $1 OR email = $2 LIMIT 1`,
    [profile.sub, email]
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
  const bridgeSync = await syncBridgeMailboxesForUser(db, user);
  if (!bridgeSync.ok && config.cloudron.isCloudron) {
    console.warn('[HOI Cloudron Bridge] Initial mailbox sync note:', bridgeSync.error);
  }

  await createSession(db, user.id, res);
  return user;
}
