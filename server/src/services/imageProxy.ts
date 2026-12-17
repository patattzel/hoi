import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { verifyProxySignature } from './sanitizer.js';

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast
  return false;
}

export function isPrivateIp(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  if (net.isIPv4(ip)) {
    return isPrivateIpv4(ip);
  }
  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    // IPv4-mapped IPv6 in dotted form: ::ffff:a.b.c.d
    const v4Dotted = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (v4Dotted) {
      return isPrivateIpv4(v4Dotted[1]);
    }
    // IPv4-mapped IPv6 in hex form: ::ffff:xxxx:yyyy
    const v4Hex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (v4Hex) {
      const hi = parseInt(v4Hex[1], 16);
      const lo = parseInt(v4Hex[2], 16);
      const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
      return isPrivateIpv4(ipv4);
    }
    // Unique local fc00::/7, link-local fe80::/10, multicast ff00::/8
    if (
      ip.startsWith('fc') ||
      ip.startsWith('fd') ||
      ip.startsWith('fe8') ||
      ip.startsWith('fe9') ||
      ip.startsWith('fea') ||
      ip.startsWith('feb') ||
      ip.startsWith('ff')
    ) {
      return true;
    }
    return false;
  }
  return true;
}

export interface ProxiedImage {
  buffer: Buffer;
  contentType: string;
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB
const MAX_REDIRECTS = 5;
const REQUEST_TIMEOUT_MS = 8000;

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
  'image/x-icon',
  'image/vnd.microsoft.icon',
]);

async function resolveSafeAddress(hostname: string): Promise<{ address: string; family: 4 | 6 }> {
  const cleanHost = hostname.replace(/^\[|\]$/g, '');
  const ipVersion = net.isIP(cleanHost);
  if (ipVersion === 4 || ipVersion === 6) {
    if (isPrivateIp(cleanHost)) {
      throw Object.assign(new Error('Blocked private host'), { statusCode: 403 });
    }
    return { address: cleanHost, family: ipVersion };
  }

  const records = await dns.lookup(cleanHost, { all: true });
  if (records.length === 0 || records.some((r) => isPrivateIp(r.address))) {
    throw Object.assign(new Error('Blocked private host'), { statusCode: 403 });
  }
  const chosen = records[0];
  return { address: chosen.address, family: chosen.family === 6 ? 6 : 4 };
}

function requestDirect(
  parsed: URL,
  resolved: { address: string; family: 4 | 6 }
): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; buffer: Buffer }> {
  return new Promise((resolve, reject) => {
    const isHttps = parsed.protocol === 'https:';
    const port = parsed.port ? Number(parsed.port) : isHttps ? 443 : 80;
    const reqPath = `${parsed.pathname}${parsed.search}` || '/';
    const hostHeader = parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;

    const options: https.RequestOptions = {
      host: resolved.address,
      family: resolved.family,
      port,
      path: reqPath,
      method: 'GET',
      timeout: REQUEST_TIMEOUT_MS,
      headers: {
        Host: hostHeader,
        // Privacy-preserving generic headers: no referrer, no cookies, no personal UA
        'User-Agent': 'HOI-Privacy-Image-Proxy/1.0',
        Accept: 'image/avif,image/webp,image/apng,image/png,image/jpeg,image/gif,*/*;q=0.5',
      },
      ...(isHttps ? { servername: parsed.hostname } : {}),
    };

    const transport = isHttps ? https : http;
    const req = transport.request(options, (res) => {
      const statusCode = res.statusCode || 0;
      const chunks: Buffer[] = [];
      let totalBytes = 0;

      // For redirects, drain immediately without buffering body
      if (statusCode >= 300 && statusCode < 400 && res.headers.location) {
        res.resume();
        resolve({ statusCode, headers: res.headers, buffer: Buffer.alloc(0) });
        return;
      }

      const contentLength = Number(res.headers['content-length'] || 0);
      if (contentLength > MAX_IMAGE_BYTES) {
        req.destroy();
        reject(Object.assign(new Error('Image exceeds size limit'), { statusCode: 413 }));
        return;
      }

      res.on('data', (chunk: Buffer) => {
        totalBytes += chunk.byteLength;
        if (totalBytes > MAX_IMAGE_BYTES) {
          req.destroy();
          reject(Object.assign(new Error('Image exceeds size limit'), { statusCode: 413 }));
          return;
        }
        chunks.push(chunk);
      });

      res.on('end', () => {
        resolve({ statusCode, headers: res.headers, buffer: Buffer.concat(chunks) });
      });

      res.on('error', (err) => reject(err));
    });

    req.on('timeout', () => {
      req.destroy();
      reject(Object.assign(new Error('Upstream timeout'), { statusCode: 504 }));
    });
    req.on('error', (err) => reject(err));
    req.end();
  });
}

export async function fetchProxiedImage(rawUrl: string, sig: string): Promise<ProxiedImage> {
  if (!verifyProxySignature(rawUrl, sig)) {
    throw Object.assign(new Error('Invalid image proxy signature'), { statusCode: 403 });
  }

  let currentUrl = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let parsed: URL;
    try {
      parsed = new URL(currentUrl);
    } catch {
      throw Object.assign(new Error('Invalid URL'), { statusCode: 400 });
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw Object.assign(new Error('Unsupported protocol'), { statusCode: 400 });
    }

    // SSRF + DNS rebinding protection: resolve once and connect directly to that IP
    const resolved = await resolveSafeAddress(parsed.hostname);
    const res = await requestDirect(parsed, resolved);

    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      if (hop === MAX_REDIRECTS) {
        throw Object.assign(new Error('Too many redirects'), { statusCode: 502 });
      }
      currentUrl = new URL(String(res.headers.location), parsed).toString();
      continue;
    }

    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw Object.assign(new Error(`Upstream error ${res.statusCode}`), { statusCode: 502 });
    }

    const rawContentType = String(res.headers['content-type'] || 'application/octet-stream');
    const mimeType = rawContentType.split(';')[0].trim().toLowerCase();

    // Explicitly reject SVG and any non-raster image types
    if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) {
      throw Object.assign(new Error(`Unsupported image type: ${mimeType}`), { statusCode: 415 });
    }

    return {
      buffer: res.buffer,
      contentType: mimeType,
    };
  }

  throw Object.assign(new Error('Too many redirects'), { statusCode: 502 });
}
