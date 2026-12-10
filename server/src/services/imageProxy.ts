import dns from 'node:dns/promises';
import net from 'node:net';
import { verifyProxySignature } from './sanitizer.js';

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    return (
      lower === '::1' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80') ||
      lower.startsWith('::ffff:127.') ||
      lower.startsWith('::ffff:10.') ||
      lower.startsWith('::ffff:192.168.')
    );
  }
  return true;
}

export interface ProxiedImage {
  buffer: Buffer;
  contentType: string;
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB

export async function fetchProxiedImage(rawUrl: string, sig: string): Promise<ProxiedImage> {
  if (!verifyProxySignature(rawUrl, sig)) {
    throw Object.assign(new Error('Invalid image proxy signature'), { statusCode: 403 });
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw Object.assign(new Error('Invalid URL'), { statusCode: 400 });
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw Object.assign(new Error('Unsupported protocol'), { statusCode: 400 });
  }

  // SSRF protection: resolve DNS and block private/loopback ranges
  if (net.isIP(parsed.hostname)) {
    if (isPrivateIp(parsed.hostname)) {
      throw Object.assign(new Error('Blocked private host'), { statusCode: 403 });
    }
  } else {
    const records = await dns.lookup(parsed.hostname, { all: true });
    if (records.length === 0 || records.some((r) => isPrivateIp(r.address))) {
      throw Object.assign(new Error('Blocked private host'), { statusCode: 403 });
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(parsed.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        // Privacy-preserving generic headers: no referrer, no cookies, no personal UA
        'User-Agent': 'HOI-Privacy-Image-Proxy/1.0',
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
    });

    if (!res.ok) {
      throw Object.assign(new Error(`Upstream error ${res.status}`), { statusCode: 502 });
    }

    const contentType = res.headers.get('content-type') || 'application/octet-stream';
    if (!contentType.toLowerCase().startsWith('image/')) {
      throw Object.assign(new Error('Upstream did not return an image'), { statusCode: 415 });
    }

    const arrayBuffer = await res.arrayBuffer();
    if (arrayBuffer.byteLength > MAX_IMAGE_BYTES) {
      throw Object.assign(new Error('Image exceeds size limit'), { statusCode: 413 });
    }

    return {
      buffer: Buffer.from(arrayBuffer),
      contentType,
    };
  } finally {
    clearTimeout(timeout);
  }
}
