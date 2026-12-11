#!/usr/bin/env node
/**
 * Generates and validates CloudronVersions.json from CloudronManifest.json
 * according to the official Cloudron Community App specification:
 * https://docs.cloudron.io/packaging/versions/
 *
 * Usage:
 *   node scripts/update-cloudron-versions.mjs [--image ghcr.io/patattzel/hoi:1.0.0] [--version 1.0.0] [--state published] [--check]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--check') {
      args.check = true;
    } else if (token.startsWith('--')) {
      const key = token.slice(2);
      const val = argv[i + 1];
      if (val && !val.startsWith('--')) {
        args[key] = val;
        i++;
      } else {
        args[key] = true;
      }
    }
  }
  return args;
}

function resolveFileRef(value) {
  if (typeof value !== 'string' || !value.startsWith('file://')) {
    return value;
  }
  const relPath = value.slice('file://'.length);
  const fullPath = path.resolve(ROOT, relPath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Referenced file not found: ${relPath}`);
  }
  return fs.readFileSync(fullPath, 'utf8').trim();
}

function extractVersionChangelog(fullChangelog, version) {
  const lines = fullChangelog.split(/\r?\n/);
  const section = [];
  let inVersion = false;

  for (const line of lines) {
    const headerMatch = line.match(/^\[([^\]]+)\]\s*$/);
    if (headerMatch) {
      if (inVersion) break;
      if (headerMatch[1].trim() === version) {
        inVersion = true;
      }
      continue;
    }
    if (inVersion) {
      section.push(line);
    }
  }

  const trimmed = section.join('\n').trim();
  return trimmed || fullChangelog.trim();
}

function validateManifest(manifest, versionKey) {
  const requiredStrings = [
    'id',
    'title',
    'description',
    'tagline',
    'version',
    'minBoxVersion',
    'healthCheckPath',
    'website',
    'packagerName',
    'packagerUrl',
    'iconUrl',
    'changelog',
    'dockerImage',
  ];

  for (const field of requiredStrings) {
    if (typeof manifest[field] !== 'string' || manifest[field].trim().length === 0) {
      throw new Error(`CloudronVersions.json manifest missing required field "${field}"`);
    }
  }

  if (manifest.version !== versionKey) {
    throw new Error(`Manifest version "${manifest.version}" does not match key "${versionKey}"`);
  }
  if (manifest.manifestVersion !== 2) {
    throw new Error(`manifestVersion must be 2, got ${manifest.manifestVersion}`);
  }
  if (typeof manifest.httpPort !== 'number' || manifest.httpPort <= 0) {
    throw new Error(`httpPort must be a positive number`);
  }
  if (!Array.isArray(manifest.tags) || manifest.tags.length === 0) {
    throw new Error(`tags must be a non-empty array`);
  }
  if (!Array.isArray(manifest.mediaLinks) || manifest.mediaLinks.length === 0) {
    throw new Error(`mediaLinks must be a non-empty array of public HTTPS URLs`);
  }
  for (const url of [manifest.iconUrl, ...manifest.mediaLinks]) {
    if (!String(url).startsWith('https://')) {
      throw new Error(`Media/icon URL must use https://: ${url}`);
    }
  }
  if (!manifest.addons || typeof manifest.addons !== 'object') {
    throw new Error(`addons must be an object`);
  }
  if (manifest.addons.scim) {
    const [maj = 0, min = 0] = String(manifest.minBoxVersion).split('.').map(Number);
    if (maj < 9 || (maj === 9 && min < 2)) {
      throw new Error(`scim addon requires minBoxVersion >= 9.2.0, got ${manifest.minBoxVersion}`);
    }
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const manifestPath = path.join(ROOT, 'CloudronManifest.json');
  const versionsPath = path.join(ROOT, 'CloudronVersions.json');

  const rawManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const version = String(args.version || rawManifest.version).replace(/^v/, '');
  const publishState = args.state === 'testing' ? 'testing' : 'published';
  const dockerImage = String(
    args.image || `ghcr.io/patattzel/hoi:${version}`
  ).toLowerCase();

  if (args.check) {
    if (!fs.existsSync(versionsPath)) {
      throw new Error('CloudronVersions.json does not exist');
    }
    const existing = JSON.parse(fs.readFileSync(versionsPath, 'utf8'));
    if (existing.stable !== true || !existing.versions || typeof existing.versions !== 'object') {
      throw new Error('CloudronVersions.json must contain "stable": true and a "versions" object');
    }
    const keys = Object.keys(existing.versions);
    if (keys.length === 0) {
      throw new Error('CloudronVersions.json contains no versions');
    }
    for (const key of keys) {
      const entry = existing.versions[key];
      if (!entry.manifest || !entry.creationDate || !entry.ts || !entry.publishState) {
        throw new Error(`Version entry "${key}" is missing required fields`);
      }
      validateManifest(entry.manifest, key);
    }
    console.log(`CloudronVersions.json is valid (${keys.length} version(s): ${keys.join(', ')})`);
    return;
  }

  // If --version was explicitly passed and differs from CloudronManifest.json, keep manifest synced
  if (args.version && rawManifest.version !== version) {
    rawManifest.version = version;
    fs.writeFileSync(manifestPath, `${JSON.stringify(rawManifest, null, 2)}\n`, 'utf8');
  }

  const resolvedDescription = resolveFileRef(rawManifest.description);
  const fullChangelog = resolveFileRef(rawManifest.changelog);
  const resolvedChangelog = extractVersionChangelog(fullChangelog, version);
  const resolvedPostInstall = rawManifest.postInstallMessage
    ? resolveFileRef(rawManifest.postInstallMessage)
    : undefined;

  const embeddedManifest = {
    ...rawManifest,
    version,
    description: resolvedDescription,
    changelog: resolvedChangelog,
    ...(resolvedPostInstall ? { postInstallMessage: resolvedPostInstall } : {}),
    dockerImage,
  };
  // Local relative icon filename isn't needed when iconUrl is set in CloudronVersions.json
  delete embeddedManifest.icon;

  validateManifest(embeddedManifest, version);

  let catalog = { stable: true, versions: {} };
  if (fs.existsSync(versionsPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(versionsPath, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.versions) {
        catalog = {
          stable: true,
          versions: { ...parsed.versions },
        };
      }
    } catch {
      catalog = { stable: true, versions: {} };
    }
  }

  const nowUtc = new Date().toUTCString();
  const prevEntry = catalog.versions[version];
  catalog.versions[version] = {
    manifest: embeddedManifest,
    creationDate: prevEntry?.creationDate || nowUtc,
    ts: nowUtc,
    publishState,
  };

  fs.writeFileSync(versionsPath, `${JSON.stringify(catalog, null, 2)}\n`, 'utf8');
  console.log(
    `Updated CloudronVersions.json -> version ${version} (${publishState}) using ${dockerImage}`
  );
}

main();
