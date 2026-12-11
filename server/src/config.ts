import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Custom dashboard clients are independent of the addon's app access rules.
export function parseMailboxClient(raw: string) {
  const invalid = new Error('oidc-client.json: clientId, clientSecret und allowedUsers prüfen.');
  let data;
  try { data = JSON.parse(raw); } catch { throw invalid; }
  if (!data || typeof data.clientId !== 'string' || !data.clientId.trim() ||
      typeof data.clientSecret !== 'string' || !data.clientSecret.trim() ||
      !Array.isArray(data.allowedUsers) || !data.allowedUsers.length ||
      !data.allowedUsers.every((u: unknown) => typeof u === 'string' && u.trim() && u !== '*')) {
    throw invalid;
  }
  return {
    clientId: String(data.clientId).trim(),
    clientSecret: String(data.clientSecret).trim(),
    allowedUsers: data.allowedUsers.map((u: string) => u.trim()) as string[],
  };
}

export interface HoiConfig {
  mailboxClient?: ReturnType<typeof parseMailboxClient>;
  port: number;
  nodeEnv: string;
  isProduction: boolean;
  appOrigin: string;
  dataDir: string;
  attachmentsDir: string;
  databaseUrl: string | null;
  redisUrl: string | null;
  sessionSecret: string;
  proxySecret: string;
  demoMode: boolean;
  cloudron: {
    isCloudron: boolean;
    appDomain: string | null;
    email: {
      enabled: boolean;
      imapHost: string;
      imapPort: number;
      imapsPort: number;
      imapSecure: boolean;
      smtpHost: string;
      smtpPort: number;
      smtpsPort: number;
      starttlsPort: number;
      smtpSecure: boolean;
      domain: string;
      domains: string[];
      serverHost: string;
      sieveHost: string;
      sievePort: number;
      sieveSecure: boolean;
    };
    api: {
      enabled: boolean;
      origin: string;
      token: string;
    };
    appBridge: {
      enabled: boolean;
      origin: string;
    };
    scim: {
      enabled: boolean;
      origin: string;
      token: string;
    };
    contactsOrigin: string;
    imap: {
      enabled: boolean;
      host: string;
      port: number;
      secure: boolean;
      user: string;
      pass: string;
      toAddress: string;
      toDomain: string;
    };
    smtp: {
      enabled: boolean;
      host: string;
      port: number;
      secure: boolean;
      user: string;
      pass: string;
      from: string;
      fromDisplayName: string;
      domain: string;
    };
    oidc: {
      enabled: boolean;
      providerName: string;
      issuer: string;
      discoveryUrl: string;
      authEndpoint: string;
      tokenEndpoint: string;
      profileEndpoint: string;
      clientId: string;
      clientSecret: string;
    };
  };
}

function getOrCreateSecret(dataDir: string, envName: string, fileName: string): string {
  const fromEnv = process.env[envName];
  if (fromEnv && fromEnv.trim().length >= 16) {
    return fromEnv.trim();
  }
  const secretPath = path.join(dataDir, fileName);
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    if (fs.existsSync(secretPath)) {
      const existing = fs.readFileSync(secretPath, 'utf8').trim();
      if (existing.length >= 16) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretPath, generated, { mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

function loadConfig(): HoiConfig {
  const port = Number(process.env.PORT || 3000);
  const nodeEnv = process.env.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';

  const isCloudron = Boolean(
    process.env.CLOUDRON ||
      process.env.CLOUDRON_APP_ORIGIN ||
      process.env.CLOUDRON_POSTGRESQL_URL
  );

  const defaultDataDir = isCloudron ? '/app/data' : path.resolve(process.cwd(), 'data');
  const dataDir = process.env.HOI_DATA_DIR || process.env.DATA_DIR || defaultDataDir;
  const attachmentsDir = path.join(dataDir, 'attachments');

  const appOrigin =
    process.env.CLOUDRON_APP_ORIGIN ||
    process.env.APP_ORIGIN ||
    `http://localhost:${port}`;

  const databaseUrl =
    process.env.CLOUDRON_POSTGRESQL_URL ||
    process.env.DATABASE_URL ||
    null;

  const redisUrl =
    process.env.CLOUDRON_REDIS_URL ||
    process.env.REDIS_URL ||
    null;

  // Official Cloudron `email` addon (multi-user webmail)
  // Matches s42/mail: CLOUDRON_EMAIL_IMAP_PORT uses secure=false on Cloudron internal network; IMAPS uses TLS
  const emailImapHost = process.env.CLOUDRON_EMAIL_IMAP_SERVER || '';
  const emailImapsPort = Number(process.env.CLOUDRON_EMAIL_IMAPS_PORT || 0);
  const emailImapPlainPort = Number(process.env.CLOUDRON_EMAIL_IMAP_PORT || 0);
  const emailImapSecure = emailImapPlainPort
    ? false
    : Boolean(emailImapsPort) || !isCloudron;
  const emailImapEffectivePort = emailImapPlainPort || emailImapsPort || 993;

  const emailSmtpHost = process.env.CLOUDRON_EMAIL_SMTP_SERVER || '';
  const emailSmtpPlainPort = Number(process.env.CLOUDRON_EMAIL_SMTP_PORT || 0);
  const emailSmtpsPort = Number(process.env.CLOUDRON_EMAIL_SMTPS_PORT || 0);
  const emailStarttlsPort = Number(process.env.CLOUDRON_EMAIL_STARTTLS_PORT || 0);
  // Per Cloudron docs & s42/mail: CLOUDRON_EMAIL_SMTP_PORT uses secure=false
  const emailSmtpSecure = Boolean(!emailSmtpPlainPort && emailSmtpsPort);
  const emailSmtpEffectivePort = emailSmtpPlainPort || emailSmtpsPort || emailStarttlsPort || 587;

  const emailDomain = process.env.CLOUDRON_EMAIL_DOMAIN || '';
  const rawEmailDomains = (process.env.CLOUDRON_EMAIL_DOMAINS || '')
    .split(/[\s,;]+/)
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
  const emailDomains = Array.from(
    new Set([emailDomain.trim().toLowerCase(), ...rawEmailDomains].filter(Boolean))
  );
  const emailServerHost = process.env.CLOUDRON_EMAIL_SERVER_HOST || '';
  const emailSieveHost =
    process.env.CLOUDRON_EMAIL_SIEVE_SERVER || emailImapHost || emailSmtpHost || '';
  const emailSievePort = Number(process.env.CLOUDRON_EMAIL_SIEVE_PORT || 4190);
  const sieveTlsEnv = process.env.CLOUDRON_EMAIL_SIEVE_TLS;
  const emailSieveSecure =
    typeof sieveTlsEnv === 'string' && sieveTlsEnv.length > 0
      ? sieveTlsEnv === 'true'
      : !isCloudron;

  const imapHost = process.env.CLOUDRON_MAIL_IMAP_SERVER || process.env.IMAP_HOST || '';
  const imapImapsPort = Number(process.env.CLOUDRON_MAIL_IMAPS_PORT || 0);
  const imapPlainPort = Number(process.env.CLOUDRON_MAIL_IMAP_PORT || process.env.IMAP_PORT || 0);
  const imapUseTls = Boolean(imapImapsPort) || process.env.IMAP_SECURE === 'true';
  const imapPort = imapUseTls ? (imapImapsPort || 993) : (imapPlainPort || 143);
  const imapUser = process.env.CLOUDRON_MAIL_IMAP_USERNAME || process.env.IMAP_USER || '';
  const imapPass = process.env.CLOUDRON_MAIL_IMAP_PASSWORD || process.env.IMAP_PASS || '';
  const imapTo = process.env.CLOUDRON_MAIL_TO || process.env.MAIL_TO || '';
  const imapDomain =
    process.env.CLOUDRON_MAIL_TO_DOMAIN || emailDomain || process.env.MAIL_DOMAIN || 'hoi.local';

  const smtpHost = process.env.CLOUDRON_MAIL_SMTP_SERVER || process.env.SMTP_HOST || '';
  const smtpSmtpsPort = Number(process.env.CLOUDRON_MAIL_SMTPS_PORT || 0);
  const smtpPlainPort = Number(process.env.CLOUDRON_MAIL_SMTP_PORT || process.env.SMTP_PORT || 0);
  // Per Cloudron docs: CLOUDRON_MAIL_SMTP_PORT disables TLS/STARTTLS; CLOUDRON_MAIL_SMTPS_PORT is TLS.
  const smtpSecure = Boolean(smtpSmtpsPort && !smtpPlainPort) || process.env.SMTP_SECURE === 'true';
  const smtpPort = smtpPlainPort || smtpSmtpsPort || 587;
  const smtpUser = process.env.CLOUDRON_MAIL_SMTP_USERNAME || process.env.SMTP_USER || '';
  const smtpPass = process.env.CLOUDRON_MAIL_SMTP_PASSWORD || process.env.SMTP_PASS || '';
  const smtpFrom = process.env.CLOUDRON_MAIL_FROM || process.env.SMTP_FROM || `hoi@${imapDomain}`;
  const smtpFromDisplayName =
    process.env.CLOUDRON_MAIL_FROM_DISPLAY_NAME || process.env.SMTP_FROM_NAME || '';
  const smtpDomain = process.env.CLOUDRON_MAIL_DOMAIN || emailDomain || imapDomain;

  const rawDiscoveryUrl = (
    process.env.CLOUDRON_OIDC_DISCOVERY_URL ||
    process.env.OIDC_DISCOVERY_URL ||
    ''
  ).trim();
  const derivedIssuerFromDiscovery = rawDiscoveryUrl
    ? rawDiscoveryUrl.replace(/\/\.well-known\/openid-configuration\/?$/i, '').replace(/\/$/, '')
    : '';
  const oidcIssuer = (
    process.env.CLOUDRON_OIDC_ISSUER ||
    process.env.OIDC_ISSUER ||
    derivedIssuerFromDiscovery
  ).replace(/\/$/, '');
  const oidcDiscoveryUrl =
    rawDiscoveryUrl || (oidcIssuer ? `${oidcIssuer}/.well-known/openid-configuration` : '');
  const clientPath = path.join(dataDir, 'oidc-client.json');
  const mailboxClient = fs.existsSync(clientPath)
    ? parseMailboxClient(fs.readFileSync(clientPath, 'utf8')) : undefined;
  if (mailboxClient && !oidcIssuer) throw new Error('Cloudron OIDC issuer required');
  const oidcClientId = mailboxClient?.clientId || process.env.CLOUDRON_OIDC_CLIENT_ID || process.env.OIDC_CLIENT_ID || '';
  const oidcClientSecret =
    mailboxClient?.clientSecret || process.env.CLOUDRON_OIDC_CLIENT_SECRET || process.env.OIDC_CLIENT_SECRET || '';

  // Optional readonly Cloudron API token to auto-discover all assigned mailboxes (user + group mailboxes)
  let derivedApiOrigin = '';
  if (oidcIssuer) {
    try {
      derivedApiOrigin = new URL(oidcIssuer).origin;
    } catch {
      derivedApiOrigin = '';
    }
  }
  const cloudronApiOrigin = (process.env.CLOUDRON_API_ORIGIN || derivedApiOrigin).replace(/\/$/, '');
  const cloudronApiToken = (process.env.CLOUDRON_API_TOKEN || '').trim();

  // Cloudron App Bridge (used by s42/mail via @cloudron/tegel for passwordless mailbox discovery & RFC 8693 token exchange)
  const appBridgeOrigin = (
    process.env.CLOUDRON_APP_BRIDGE_ORIGIN ||
    (isCloudron ? 'http://172.18.0.1:3006' : '')
  ).replace(/\/$/, '');

  // Optional Cloudron SCIM user directory addon
  const scimOrigin = (process.env.CLOUDRON_SCIM_ORIGIN || '').replace(/\/$/, '');
  const scimToken = (process.env.CLOUDRON_SCIM_TOKEN || '').trim();

  // Optional Cloudron Contacts origin
  const rawContactsDomain = (process.env.CONTACTS_DOMAIN || '').trim();
  const contactsOrigin = (
    process.env.CLOUDRON_CONTACTS_ORIGIN ||
    (rawContactsDomain ? `https://${rawContactsDomain.replace(/^https?:\/\//, '')}` : '')
  ).replace(/\/$/, '');

  const demoModeEnv = process.env.HOI_DEMO_MODE;
  const demoMode =
    demoModeEnv !== undefined
      ? demoModeEnv === 'true' || demoModeEnv === '1'
      : !isCloudron;

  return {
    mailboxClient,
    port,
    nodeEnv,
    isProduction,
    appOrigin: appOrigin.replace(/\/$/, ''),
    dataDir,
    attachmentsDir,
    databaseUrl,
    redisUrl,
    sessionSecret: getOrCreateSecret(dataDir, 'SESSION_SECRET', '.session_secret'),
    proxySecret: getOrCreateSecret(dataDir, 'PROXY_SECRET', '.proxy_secret'),
    demoMode,
    cloudron: {
      isCloudron,
      appDomain: process.env.CLOUDRON_APP_DOMAIN || null,
      email: {
        enabled: Boolean(emailImapHost || emailSmtpHost),
        imapHost: emailImapHost,
        imapPort: emailImapEffectivePort,
        imapsPort: emailImapsPort || 993,
        imapSecure: emailImapSecure,
        smtpHost: emailSmtpHost,
        smtpPort: emailSmtpEffectivePort,
        smtpsPort: emailSmtpsPort || 465,
        starttlsPort: emailStarttlsPort || 587,
        smtpSecure: emailSmtpSecure,
        domain: emailDomain || emailDomains[0] || '',
        domains: emailDomains,
        serverHost: emailServerHost,
        sieveHost: emailSieveHost,
        sievePort: emailSievePort || 4190,
        sieveSecure: emailSieveSecure,
      },
      api: {
        enabled: Boolean(cloudronApiOrigin && cloudronApiToken),
        origin: cloudronApiOrigin,
        token: cloudronApiToken,
      },
      appBridge: {
        enabled: Boolean(appBridgeOrigin),
        origin: appBridgeOrigin,
      },
      scim: {
        enabled: Boolean(scimOrigin && scimToken),
        origin: scimOrigin,
        token: scimToken,
      },
      contactsOrigin,
      imap: {
        enabled: Boolean(imapHost && imapUser && imapPass),
        host: imapHost,
        port: imapPort,
        secure: imapUseTls,
        user: imapUser,
        pass: imapPass,
        toAddress: imapTo || smtpFrom,
        toDomain: imapDomain,
      },
      smtp: {
        enabled: Boolean(smtpHost),
        host: smtpHost,
        port: smtpPort,
        secure: smtpSecure,
        user: smtpUser,
        pass: smtpPass,
        from: smtpFrom,
        fromDisplayName: smtpFromDisplayName,
        domain: smtpDomain,
      },
      oidc: {
        enabled: Boolean((oidcIssuer || oidcDiscoveryUrl) && oidcClientId && oidcClientSecret),
        providerName: process.env.CLOUDRON_OIDC_PROVIDER_NAME || 'Cloudron',
        issuer: oidcIssuer,
        discoveryUrl: oidcDiscoveryUrl,
        authEndpoint: process.env.CLOUDRON_OIDC_AUTH_ENDPOINT || '',
        tokenEndpoint: process.env.CLOUDRON_OIDC_TOKEN_ENDPOINT || '',
        profileEndpoint: process.env.CLOUDRON_OIDC_PROFILE_ENDPOINT || '',
        clientId: oidcClientId,
        clientSecret: oidcClientSecret,
      },
    },
  };
}

export const config = loadConfig();
