import crypto from 'node:crypto';
import { config } from '../config.js';

const PREFIX = 'enc:v1:';

function deriveKey(): Buffer {
  return crypto.createHash('sha256').update(`hoi-mail-key:${config.sessionSecret}`).digest();
}

export function encryptSecret(plain: string): string {
  if (!plain) return '';
  if (plain.startsWith(PREFIX)) return plain;

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptSecret(stored: string): string {
  if (!stored) return '';
  if (!stored.startsWith(PREFIX)) return stored;

  try {
    const rest = stored.slice(PREFIX.length);
    const [ivB64, tagB64, dataB64] = rest.split('.');
    if (!ivB64 || !tagB64 || !dataB64) return '';

    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      deriveKey(),
      Buffer.from(ivB64, 'base64url')
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64url')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}
