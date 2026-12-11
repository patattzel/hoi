import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import { DbClient } from '../db/client.js';
import { config } from '../config.js';
import { decryptSecret } from './crypto.js';
import { exchangeOidcToken } from './cloudronBridge.js';

const MANAGED_BLOCK_START = '# BEGIN cloudron-mail-filters';
const MANAGED_BLOCK_END = '# END cloudron-mail-filters';
const DISCARD_BLOCK_START = '# BEGIN cloudron-mail-filters-discard';
const DISCARD_BLOCK_END = '# END cloudron-mail-filters-discard';
const VACATION_BLOCK_START = '# BEGIN cloudron-mail-vacation';
const VACATION_BLOCK_END = '# END cloudron-mail-vacation';
const FORWARDING_BLOCK_START = '# BEGIN cloudron-mail-forwarding';
const FORWARDING_BLOCK_END = '# END cloudron-mail-forwarding';
const DEFAULT_SCRIPT_NAME = 'cloudron-mail-filters';

const VACATION_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const CONDITION_FIELDS = ['from', 'to', 'cc', 'subject', 'body', 'size'] as const;
const ADDRESS_CONDITION_FIELDS = new Set(['from', 'to', 'cc']);
const HEADER_MODES = ['contains', 'is', 'matches'] as const;
const SIZE_MODES = ['over', 'under'] as const;
const CONDITION_JOINS = ['allof', 'anyof'] as const;
const ACTION_TYPES = ['delete', 'spam', 'move', 'addflag', 'keep', 'redirect'] as const;
const FILING_ACTION_TYPES = new Set(['move', 'spam', 'delete']);
const SEEN_FLAG = '\\Seen';

export interface SieveAccountConfig {
  sieveHost: string;
  sievePort: number;
  sieveSecure: boolean;
  sieveUser: string;
  sievePassword: string;
}

export interface VacationConfig {
  enabled: boolean;
  subject: string;
  message: string;
  days: number;
  startDate: string;
  endDate: string;
  addresses: string[];
}

export interface ForwardingConfig {
  enabled: boolean;
  address: string;
}

export interface SieveFilterCondition {
  field: 'from' | 'to' | 'cc' | 'subject' | 'body' | 'size';
  mode: 'contains' | 'is' | 'matches' | 'over' | 'under';
  value: string;
}

export interface SieveFilterAction {
  type: 'move' | 'addflag' | 'spam' | 'delete' | 'redirect' | 'keep';
  folder?: string;
  address?: string;
  flag?: string;
}

export interface SieveFilterRule {
  id: string;
  name: string;
  enabled: boolean;
  conditionJoin: 'allof' | 'anyof';
  conditions: SieveFilterCondition[];
  actions: SieveFilterAction[];
  stop: boolean;
}

export class SieveError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number = 400
  ) {
    super(message);
  }
}

function toQuoted(str: string): string {
  return `"${String(str)
    .replace(/\r/g, ' ')
    .replace(/\n/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')}"`;
}

function fromQuoted(input: string): string {
  const raw = input.slice(1, -1);
  return raw.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
}

function escapeSievePattern(pattern: string): string {
  return pattern
    .replace(/\\/g, '\\\\')
    .replace(/\?/g, '\\?')
    .replace(/"/g, '\\"');
}

function toSieveTextLiteral(str: string): string {
  const normalized = String(str).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n').map((line) => (line.startsWith('.') ? `.${line}` : line));
  return `text:\n${lines.join('\n')}\n.`;
}

function parseCapabilities(lines: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of lines || []) {
    const m = line.match(/^"([^"]+)"(?:\s+"([^"]*)")?$/);
    if (!m) continue;
    out[m[1].toUpperCase()] = m[2] ?? '';
  }
  return out;
}

function findClosingParenIndex(input: string): number {
  if (!input.startsWith('(')) return -1;
  let depth = 0;
  let inQuote = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuote) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === '"') inQuote = false;
      continue;
    }
    if (ch === '"') {
      inQuote = true;
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function formatCheckScriptError(rawMessage: string): string {
  const message = String(rawMessage || '').trim();
  if (!message) return 'Sieve-Skript ungültig';
  const quotedMessages = [...message.matchAll(/"((?:\\.|[^"\\])*)"/g)].map((m) =>
    m[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\')
  );
  return (quotedMessages.length > 0 ? quotedMessages[quotedMessages.length - 1] : message) || 'Sieve-Skript ungültig';
}

export class ManageSieveConnection {
  private socket: net.Socket | tls.TLSSocket | null = null;
  private buffer = Buffer.alloc(0);
  public capabilities: Record<string, string> = {};

  constructor(private readonly sieveConfig: SieveAccountConfig) {}

  async connect(): Promise<void> {
    this.socket = await new Promise<net.Socket | tls.TLSSocket>((resolve, reject) => {
      const onError = (err: Error) => reject(err);
      const sock = this.sieveConfig.sieveSecure
        ? tls.connect(
            {
              host: this.sieveConfig.sieveHost,
              port: this.sieveConfig.sievePort,
              rejectUnauthorized: false,
            },
            () => {
              sock.off('error', onError);
              resolve(sock);
            }
          )
        : net.connect(
            {
              host: this.sieveConfig.sieveHost,
              port: this.sieveConfig.sievePort,
            },
            () => {
              sock.off('error', onError);
              resolve(sock);
            }
          );

      sock.once('error', onError);
    });

    this.socket.setNoDelay(true);
    this.socket.setTimeout(15_000, () => {
      this.socket?.destroy(new Error('ManageSieve socket timeout'));
    });

    const greeting = await this._readUntilTerminalResponse();
    this.capabilities = parseCapabilities(greeting);

    // Upgrade to STARTTLS if server requires TLS before SASL PLAIN
    if (
      !this.sieveConfig.sieveSecure &&
      this.capabilities['STARTTLS'] !== undefined &&
      !this.capabilities['SASL']
    ) {
      await this._sendCommand('STARTTLS');
      const plainSocket = this.socket as net.Socket;
      this.buffer = Buffer.alloc(0);
      this.socket = await new Promise<tls.TLSSocket>((resolve, reject) => {
        const tlsSock = tls.connect(
          {
            socket: plainSocket,
            servername: this.sieveConfig.sieveHost,
            rejectUnauthorized: false,
          },
          () => resolve(tlsSock)
        );
        tlsSock.once('error', reject);
      });
      const postTlsGreeting = await this._readUntilTerminalResponse();
      this.capabilities = parseCapabilities(postTlsGreeting);
    }

    await this._authenticate();
  }

  async logout(): Promise<void> {
    if (!this.socket) return;
    try {
      await this._sendCommand('LOGOUT');
    } catch {
      // ignore close errors
    }
    this.socket.destroy();
    this.socket = null;
    this.buffer = Buffer.alloc(0);
  }

  async listScripts(): Promise<Array<{ name: string; active: boolean }>> {
    const lines = await this._sendCommand('LISTSCRIPTS');
    const scripts: Array<{ name: string; active: boolean }> = [];
    for (const line of lines) {
      const m = line.match(/^"([^"]+)"(\s+ACTIVE)?$/);
      if (!m) continue;
      scripts.push({ name: m[1], active: Boolean(m[2]) });
    }
    return scripts;
  }

  async getScript(name: string): Promise<string> {
    const lines = await this._sendCommand(`GETSCRIPT ${toQuoted(name)}`);
    const literalLine = lines.find((l) => l.startsWith('__LITERAL__:'));
    if (literalLine) {
      return literalLine.substring('__LITERAL__:'.length);
    }
    const quotedLine = lines.find((l) => l.startsWith('"') && l.endsWith('"'));
    return quotedLine ? fromQuoted(quotedLine) : '';
  }

  async checkScript(content: string): Promise<void> {
    const payload = Buffer.from(content, 'utf8');
    await this._sendRaw(`CHECKSCRIPT {${payload.length}+}\r\n`);
    await this._sendRaw(payload);
    await this._sendRaw('\r\n');
    try {
      await this._readUntilTerminalResponse();
    } catch (err) {
      throw new SieveError(
        formatCheckScriptError(err instanceof Error ? err.message : String(err)),
        400
      );
    }
  }

  async putScript(name: string, content: string): Promise<void> {
    const payload = Buffer.from(content, 'utf8');
    await this._sendRaw(`PUTSCRIPT ${toQuoted(name)} {${payload.length}+}\r\n`);
    await this._sendRaw(payload);
    await this._sendRaw('\r\n');
    await this._readUntilTerminalResponse();
  }

  async setActive(name: string): Promise<void> {
    await this._sendCommand(`SETACTIVE ${toQuoted(name)}`);
  }

  private async _authenticate(): Promise<void> {
    const authString = `\u0000${this.sieveConfig.sieveUser}\u0000${this.sieveConfig.sievePassword}`;
    const payload = Buffer.from(authString, 'utf8').toString('base64');
    const lines = await this._sendCommand(`AUTHENTICATE "PLAIN" ${toQuoted(payload)}`);
    const nextCaps = parseCapabilities(lines);
    if (Object.keys(nextCaps).length > 0) {
      this.capabilities = { ...this.capabilities, ...nextCaps };
    }
  }

  private async _sendCommand(command: string): Promise<string[]> {
    await this._sendRaw(`${command}\r\n`);
    return await this._readUntilTerminalResponse();
  }

  private async _sendRaw(data: string | Buffer): Promise<void> {
    if (!this.socket) throw new SieveError('ManageSieve-Verbindung nicht geöffnet', 503);
    const payload = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    await new Promise<void>((resolve, reject) => {
      this.socket!.write(payload, (err) => (err ? reject(err) : resolve()));
    });
  }

  private async _readUntilTerminalResponse(): Promise<string[]> {
    const lines: string[] = [];
    while (true) {
      const line = await this._readLine();
      const literalMatch = line.match(/^\{(\d+)\+?\}$/);
      if (literalMatch) {
        const len = parseInt(literalMatch[1], 10);
        const literal = await this._readBytes(len);
        lines.push(`__LITERAL__:${literal.toString('utf8')}`);
        await this._readLine();
        continue;
      }

      if (line.startsWith('OK')) return lines;
      if (line.startsWith('NO') || line.startsWith('BYE')) {
        const msg = await this._readNobyeMessage(line);
        const isAuth = /auth|credentials|password|login|authentication/i.test(msg);
        throw new SieveError(msg, isAuth ? 401 : 400);
      }

      lines.push(line);
    }
  }

  private async _readNobyeMessage(statusLine: string): Promise<string> {
    let rest = statusLine.replace(/^(NO|BYE)\s*/u, '').trim();
    if (!rest) return 'ManageSieve-Befehl fehlgeschlagen';
    if (rest.startsWith('(')) {
      const closeIdx = findClosingParenIndex(rest);
      if (closeIdx !== -1) rest = rest.slice(closeIdx + 1).trim();
    }
    if (!rest) return 'ManageSieve-Befehl fehlgeschlagen';
    const literalMatch = rest.match(/^\{(\d+)\+?\}$/);
    if (literalMatch) {
      const literal = await this._readBytes(parseInt(literalMatch[1], 10));
      return literal.toString('utf8') || 'ManageSieve-Befehl fehlgeschlagen';
    }
    return rest.replace(/^"|"$/g, '');
  }

  private async _readLine(): Promise<string> {
    while (true) {
      const idx = this.buffer.indexOf('\r\n');
      if (idx !== -1) {
        const line = this.buffer.subarray(0, idx).toString('utf8');
        this.buffer = this.buffer.subarray(idx + 2);
        return line;
      }
      const chunk = await this._readChunk();
      this.buffer = Buffer.concat([this.buffer, chunk]);
    }
  }

  private async _readBytes(n: number): Promise<Buffer> {
    while (this.buffer.length < n) {
      const chunk = await this._readChunk();
      this.buffer = Buffer.concat([this.buffer, chunk]);
    }
    const out = this.buffer.subarray(0, n);
    this.buffer = this.buffer.subarray(n);
    return out;
  }

  private async _readChunk(): Promise<Buffer> {
    if (!this.socket) throw new SieveError('ManageSieve-Verbindung geschlossen', 503);
    return await new Promise<Buffer>((resolve, reject) => {
      const sock = this.socket!;
      const onData = (data: Buffer) => {
        cleanup();
        resolve(data);
      };
      const onError = (err: Error) => {
        cleanup();
        reject(err);
      };
      const onEnd = () => {
        cleanup();
        reject(new Error('ManageSieve-Verbindung unerwartet beendet'));
      };
      const cleanup = () => {
        sock.off('data', onData);
        sock.off('error', onError);
        sock.off('end', onEnd);
      };
      sock.once('data', onData);
      sock.once('error', onError);
      sock.once('end', onEnd);
    });
  }
}

// ===========================================================================
// Cloudron-compatible Sieve Script Block Parser & Generator
// ===========================================================================
function indexOfExactMarker(content: string, marker: string, fromIndex = 0): number {
  let pos = content.indexOf(marker, fromIndex);
  while (pos !== -1) {
    const beforeOk = pos === 0 || content[pos - 1] === '\n';
    const endPos = pos + marker.length;
    const afterOk = endPos === content.length || content[endPos] === '\n' || content[endPos] === '\r';
    if (beforeOk && afterOk) return pos;
    pos = content.indexOf(marker, pos + marker.length);
  }
  return -1;
}

function getMarkedBlock(content: string, startMarker: string, endMarker: string): string | null {
  if (!content) return null;
  const start = indexOfExactMarker(content, startMarker);
  if (start === -1) return null;
  const end = indexOfExactMarker(content, endMarker, start + startMarker.length);
  if (end === -1) return null;
  return content.slice(start, end + endMarker.length);
}

function removeMarkedBlock(content: string, startMarker: string, endMarker: string): string {
  const start = indexOfExactMarker(content, startMarker);
  if (start === -1) return content;
  const end = indexOfExactMarker(content, endMarker, start + startMarker.length);
  if (end === -1) return content;
  return `${content.slice(0, start)}\n${content.slice(end + endMarker.length)}`;
}

function stripOwnedBlocks(scriptContent: string): string {
  let content = scriptContent || '';
  content = removeMarkedBlock(content, DISCARD_BLOCK_START, DISCARD_BLOCK_END);
  content = removeMarkedBlock(content, MANAGED_BLOCK_START, MANAGED_BLOCK_END);
  content = removeMarkedBlock(content, FORWARDING_BLOCK_START, FORWARDING_BLOCK_END);
  content = removeMarkedBlock(content, VACATION_BLOCK_START, VACATION_BLOCK_END);
  return content.replace(/\n{3,}/g, '\n\n').trim();
}

function stripAndCollectRequires(scriptContent: string): { extensions: string[]; content: string } {
  const extensions: string[] = [];
  const content = String(scriptContent || '').replace(
    /^\s*require\s*\[([^\]]*)\]\s*;\s*$/gm,
    (_m, list: string) => {
      for (const match of String(list).matchAll(/"([^"]+)"/g)) {
        if (!extensions.includes(match[1])) extensions.push(match[1]);
      }
      return '';
    }
  );
  return { extensions, content: content.replace(/\n{3,}/g, '\n\n').trim() };
}

function mergeExtensionLists(existing: string[], needed: string[]): string[] {
  const out: string[] = [];
  for (const ext of [...existing, ...needed]) {
    if (ext && !out.includes(ext)) out.push(ext);
  }
  return out;
}

export function normalizeVacationInput(input: unknown): VacationConfig {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new SieveError('Abwesenheits-Konfiguration fehlt');
  }
  const obj = input as Record<string, unknown>;
  const enabled = obj.enabled === true;
  const subject =
    (typeof obj.subject === 'string' ? obj.subject.trim() : '') || 'Abwesenheitsnotiz';
  const message = typeof obj.message === 'string' ? obj.message : '';
  const startDate = typeof obj.startDate === 'string' ? obj.startDate.trim() : '';
  const endDate = typeof obj.endDate === 'string' ? obj.endDate.trim() : '';
  const daysRaw = Number(obj.days || 4);
  const days = Number.isFinite(daysRaw) && daysRaw >= 1 ? Math.min(30, Math.floor(daysRaw)) : 4;

  const addresses: string[] = [];
  if (Array.isArray(obj.addresses)) {
    for (const item of obj.addresses) {
      const addr = String(item || '').trim().toLowerCase();
      if (addr && EMAIL_RE.test(addr) && !addresses.includes(addr)) {
        addresses.push(addr);
      }
    }
  }

  if (startDate && !VACATION_DATE_RE.test(startDate) && Number.isNaN(Date.parse(startDate))) {
    throw new SieveError('Ungültiges Startdatum');
  }
  if (endDate && !VACATION_DATE_RE.test(endDate) && Number.isNaN(Date.parse(endDate))) {
    throw new SieveError('Ungültiges Enddatum');
  }
  if (startDate && endDate && startDate > endDate) {
    throw new SieveError('Enddatum muss nach dem Startdatum liegen');
  }
  if (enabled && !message.replace(/<[^>]+>/g, '').trim()) {
    throw new SieveError('Bitte eine Abwesenheitsnachricht eingeben');
  }

  return { enabled, subject, message, days, startDate, endDate, addresses };
}

export function parseVacation(scriptContent: string): VacationConfig {
  const block = getMarkedBlock(scriptContent, VACATION_BLOCK_START, VACATION_BLOCK_END);
  const fallback: VacationConfig = {
    enabled: false,
    subject: 'Abwesenheitsnotiz',
    message: '',
    days: 4,
    startDate: '',
    endDate: '',
    addresses: [],
  };
  if (!block) return fallback;

  for (const line of block.split('\n')) {
    const m = line.match(/^# VACATION (.+)$/);
    if (!m) continue;
    try {
      return normalizeVacationInput(JSON.parse(m[1]));
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function buildCurrentdateTest(op: 'ge' | 'le', value: string): string {
  if (VACATION_DATE_RE.test(value)) {
    return `currentdate :value "${op}" "date" "${value}"`;
  }
  return `currentdate :value "${op}" "iso8601" "${new Date(value).toISOString()}"`;
}

export function buildVacationBlock(vacation: VacationConfig): string {
  const out = [VACATION_BLOCK_START];
  out.push(
    `# VACATION ${JSON.stringify({
      enabled: vacation.enabled,
      subject: vacation.subject,
      message: vacation.message,
      days: vacation.days,
      startDate: vacation.startDate,
      endDate: vacation.endDate,
      addresses: vacation.addresses,
    })}`
  );

  if (vacation.enabled) {
    const tests: string[] = [];
    if (vacation.startDate) tests.push(buildCurrentdateTest('ge', vacation.startDate));
    if (vacation.endDate) tests.push(buildCurrentdateTest('le', vacation.endDate));

    const args = [`:days ${vacation.days}`, ':mime'];
    if (vacation.subject) args.push(`:subject ${toQuoted(vacation.subject)}`);
    if (vacation.addresses.length > 0) {
      args.push(`:addresses [${vacation.addresses.map((a) => toQuoted(a)).join(', ')}]`);
    }

    const isHtml = /<[a-z][\s\S]*>/i.test(vacation.message);
    const bodyContent = isHtml
      ? vacation.message
      : `<p>${vacation.message.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>')}</p>`;
    const mimeBody = ['Content-Type: text/html; charset=UTF-8', '', bodyContent].join('\n');
    const command = `vacation ${args.join(' ')} ${toSieveTextLiteral(mimeBody)}\n;`;

    if (tests.length === 0) {
      out.push(command);
    } else if (tests.length === 1) {
      out.push(`if ${tests[0]} {`);
      out.push(`  ${command}`);
      out.push('}');
    } else {
      out.push(`if allof (${tests.join(', ')}) {`);
      out.push(`  ${command}`);
      out.push('}');
    }
  }

  out.push(VACATION_BLOCK_END);
  return out.join('\n');
}

export function normalizeForwardingInput(input: unknown): ForwardingConfig {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new SieveError('Weiterleitungs-Konfiguration fehlt');
  }
  const obj = input as Record<string, unknown>;
  const enabled = obj.enabled === true;
  const address = typeof obj.address === 'string' ? obj.address.trim().toLowerCase() : '';
  if (enabled && !address) {
    throw new SieveError('Bitte eine Ziel-E-Mail-Adresse für die Weiterleitung angeben');
  }
  if (address && !EMAIL_RE.test(address)) {
    throw new SieveError(`Ungültige E-Mail-Adresse: ${address}`);
  }
  return { enabled, address };
}

export function parseForwarding(scriptContent: string): ForwardingConfig {
  const block = getMarkedBlock(scriptContent, FORWARDING_BLOCK_START, FORWARDING_BLOCK_END);
  if (!block) return { enabled: false, address: '' };
  for (const line of block.split('\n')) {
    const m = line.match(/^# FORWARDING (.+)$/);
    if (!m) continue;
    try {
      return normalizeForwardingInput(JSON.parse(m[1]));
    } catch {
      return { enabled: false, address: '' };
    }
  }
  return { enabled: false, address: '' };
}

export function buildForwardingBlock(forwarding: ForwardingConfig): string {
  const out = [FORWARDING_BLOCK_START];
  out.push(`# FORWARDING ${JSON.stringify(forwarding)}`);
  if (forwarding.enabled) {
    out.push(`redirect :copy ${toQuoted(forwarding.address)};`);
  }
  out.push(FORWARDING_BLOCK_END);
  return out.join('\n');
}

export function normalizeFilterInput(
  input: unknown,
  { requireDestination = true }: { requireDestination?: boolean } = {}
): Omit<SieveFilterRule, 'id'> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new SieveError('Filterdaten fehlen');
  }
  const obj = input as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 200) : '';
  if (!name) throw new SieveError('Filtername ist erforderlich');

  const conditionJoin: 'allof' | 'anyof' =
    obj.conditionJoin === 'anyof' ? 'anyof' : 'allof';
  if (!Array.isArray(obj.conditions) || obj.conditions.length === 0) {
    throw new SieveError('Mindestens eine Bedingung erforderlich');
  }
  if (!Array.isArray(obj.actions) || obj.actions.length === 0) {
    throw new SieveError('Mindestens eine Aktion erforderlich');
  }

  const conditions: SieveFilterCondition[] = obj.conditions.map((raw, i) => {
    const c = (raw || {}) as Record<string, unknown>;
    const field = String(c.field || '') as SieveFilterCondition['field'];
    const mode = String(c.mode || '') as SieveFilterCondition['mode'];
    const value = String(c.value ?? '').trim();
    if (!(CONDITION_FIELDS as readonly string[]).includes(field)) {
      throw new SieveError(`Ungültiges Bedingungsfeld (${i + 1})`);
    }
    if (field === 'size') {
      if (!(SIZE_MODES as readonly string[]).includes(mode)) {
        throw new SieveError(`Ungültiger Größenvergleich (${i + 1})`);
      }
      if (!/^\d+$/.test(value) || value === '0') {
        throw new SieveError(`Ungültige Größe in Bytes (${i + 1})`);
      }
    } else {
      if (!(HEADER_MODES as readonly string[]).includes(mode)) {
        throw new SieveError(`Ungültiger Vergleichsmodus (${i + 1})`);
      }
      if (!value) throw new SieveError(`Vergleichswert fehlt (${i + 1})`);
    }
    return { field, mode, value };
  });

  const actions: SieveFilterAction[] = obj.actions.map((raw, i) => {
    const a = (raw || {}) as Record<string, unknown>;
    const type = String(a.type || '') as SieveFilterAction['type'];
    if (!(ACTION_TYPES as readonly string[]).includes(type)) {
      throw new SieveError(`Ungültige Aktion (${i + 1})`);
    }
    const folder = typeof a.folder === 'string' ? a.folder.trim() : undefined;
    const address = typeof a.address === 'string' ? a.address.trim().toLowerCase() : undefined;
    const flag = typeof a.flag === 'string' ? a.flag.trim() : undefined;

    if (type === 'move' && requireDestination && !folder) {
      throw new SieveError('Zielordner fehlt');
    }
    if (type === 'redirect' && (!address || !EMAIL_RE.test(address))) {
      throw new SieveError('Gültige Weiterleitungs-Adresse erforderlich');
    }
    return {
      type,
      ...(folder ? { folder } : {}),
      ...(address ? { address } : {}),
      ...(type === 'addflag' ? { flag: flag || SEEN_FLAG } : {}),
    };
  });

  return {
    name,
    enabled: obj.enabled !== false,
    conditionJoin: (CONDITION_JOINS as readonly string[]).includes(conditionJoin)
      ? conditionJoin
      : 'allof',
    conditions,
    actions,
    stop: obj.stop !== false,
  };
}

function parseFiltersFromBlock(block: string | null): SieveFilterRule[] {
  if (!block) return [];
  const filters: SieveFilterRule[] = [];
  for (const line of block.split('\n')) {
    const m = line.match(/^# FILTER (.+)$/);
    if (!m) continue;
    try {
      const raw = JSON.parse(m[1]) as Record<string, unknown>;
      const normalized = normalizeFilterInput(raw, { requireDestination: false });
      filters.push({
        id: String(raw.id || crypto.randomUUID()),
        ...normalized,
      });
    } catch {
      // ignore malformed rule line
    }
  }
  return filters;
}

function isDiscardFilter(filter: SieveFilterRule): boolean {
  return filter.actions.some((a) => a.type === 'spam' || a.type === 'delete');
}

function partitionFilters(filters: SieveFilterRule[]) {
  const discard: SieveFilterRule[] = [];
  const rest: SieveFilterRule[] = [];
  for (const f of filters) {
    if (isDiscardFilter(f)) discard.push(f);
    else rest.push(f);
  }
  return { discard, rest };
}

export function parseManagedFilters(scriptContent: string): SieveFilterRule[] {
  const discard = parseFiltersFromBlock(
    getMarkedBlock(scriptContent, DISCARD_BLOCK_START, DISCARD_BLOCK_END)
  );
  const rest = parseFiltersFromBlock(
    getMarkedBlock(scriptContent, MANAGED_BLOCK_START, MANAGED_BLOCK_END)
  );
  const partitioned = partitionFilters([...discard, ...rest]);
  return [...partitioned.discard, ...partitioned.rest];
}

function buildConditionTest(condition: SieveFilterCondition): string {
  if (condition.field === 'size') {
    const op = condition.mode === 'under' ? ':under' : ':over';
    return `size ${op} ${condition.value}`;
  }
  const op =
    condition.mode === 'contains'
      ? ':contains'
      : condition.mode === 'is'
      ? ':is'
      : ':matches';
  const val = toQuoted(
    condition.mode === 'matches' ? escapeSievePattern(condition.value) : condition.value
  );
  if (condition.field === 'body') return `body :text ${op} ${val}`;
  if (ADDRESS_CONDITION_FIELDS.has(condition.field)) {
    return `address ${op} "${condition.field}" ${val}`;
  }
  return `header ${op} "subject" ${val}`;
}

function buildManagedBlock(
  filters: SieveFilterRule[],
  blockStart: string,
  blockEnd: string
): string {
  const out = [blockStart];
  for (const filter of filters) {
    out.push(`# FILTER ${JSON.stringify(filter)}`);
    if (!filter.enabled) {
      out.push(`# Disabled filter ${filter.id}`);
      out.push('');
      continue;
    }

    const tests = filter.conditions.map(buildConditionTest);
    if (tests.length === 1) {
      out.push(`if ${tests[0]} {`);
    } else {
      out.push(`if ${filter.conditionJoin} (${tests.join(', ')}) {`);
    }

    const hasFiling = filter.actions.some((a) => FILING_ACTION_TYPES.has(a.type));
    for (const action of filter.actions) {
      if (action.type === 'addflag') {
        out.push(`  addflag ${toQuoted(action.flag || SEEN_FLAG)};`);
      } else if (action.type === 'keep') {
        out.push('  keep;');
      } else if (action.type === 'redirect' && action.address) {
        out.push(hasFiling ? `  redirect ${toQuoted(action.address)};` : `  redirect :copy ${toQuoted(action.address)};`);
      } else if (FILING_ACTION_TYPES.has(action.type) && action.folder) {
        out.push(`  fileinto ${toQuoted(action.folder)};`);
      }
    }

    if (filter.stop) out.push('  stop;');
    out.push('}');
    out.push('');
  }
  out.push(blockEnd);
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}

function collectManagedExtensions(filters: SieveFilterRule[]): string[] {
  const exts: string[] = [];
  const active = filters.filter((f) => f.enabled);
  if (active.some((f) => f.actions.some((a) => FILING_ACTION_TYPES.has(a.type)))) {
    exts.push('fileinto');
  }
  if (active.some((f) => f.actions.some((a) => a.type === 'addflag'))) {
    exts.push('imap4flags');
  }
  if (active.some((f) => f.conditions.some((c) => c.field === 'body'))) {
    exts.push('body');
  }
  if (
    active.some(
      (f) =>
        f.actions.some((a) => a.type === 'redirect') &&
        !f.actions.some((a) => FILING_ACTION_TYPES.has(a.type))
    )
  ) {
    exts.push('copy');
  }
  return exts;
}

export function rebuildOwnedScript(
  scriptContent: string,
  state: {
    filters: SieveFilterRule[];
    vacation: VacationConfig | null;
    includeVacation: boolean;
    forwarding: ForwardingConfig | null;
    includeForwarding: boolean;
  }
): string {
  const foreign = stripOwnedBlocks(scriptContent || '');
  const foreignParsed = stripAndCollectRequires(foreign);
  const { discard, rest } = partitionFilters(state.filters);

  let needed = collectManagedExtensions(state.filters);
  if (state.includeVacation && state.vacation?.enabled) {
    needed = mergeExtensionLists(needed, ['vacation']);
    if (state.vacation.startDate || state.vacation.endDate) {
      needed = mergeExtensionLists(needed, ['date', 'relational']);
    }
  }
  if (state.includeForwarding && state.forwarding?.enabled) {
    needed = mergeExtensionLists(needed, ['copy']);
  }

  const mergedExtensions = mergeExtensionLists(foreignParsed.extensions, needed);
  const parts: string[] = [];
  if (mergedExtensions.length > 0) {
    parts.push(`require [${mergedExtensions.map((e) => `"${e}"`).join(', ')}];`);
  }
  if (foreignParsed.content) parts.push(foreignParsed.content);
  if (discard.length > 0) {
    parts.push(buildManagedBlock(discard, DISCARD_BLOCK_START, DISCARD_BLOCK_END).trim());
  }
  if (state.includeForwarding && state.forwarding) {
    parts.push(buildForwardingBlock(state.forwarding).trim());
  }
  if (state.includeVacation && state.vacation) {
    parts.push(buildVacationBlock(state.vacation).trim());
  }
  if (rest.length > 0) {
    parts.push(buildManagedBlock(rest, MANAGED_BLOCK_START, MANAGED_BLOCK_END).trim());
  }

  return parts.length > 0 ? `${parts.join('\n\n').trim()}\n` : '';
}

export const sieveScript = {
  parseManagedFilters,
  parseVacation,
  buildVacationBlock,
  normalizeVacationInput,
  parseForwarding,
  buildForwardingBlock,
  normalizeForwardingInput,
  normalizeFilterInput,
  rebuildOwnedScript,
};

// ===========================================================================
// High-Level DB-backed Account Helpers
// ===========================================================================
export interface DbAccountForSieve {
  id: string;
  email_address: string;
  imap_host: string;
  imap_user: string;
  imap_pass: string;
  sieve_host?: string | null;
  sieve_port?: number | null;
  sieve_secure?: boolean | null;
  auth_mode?: string | null;
  is_cloudron_default?: boolean;
}

export async function resolveSieveConfigForAccount(
  db: DbClient,
  userId: string,
  account: DbAccountForSieve,
  fresh = false
): Promise<SieveAccountConfig | null> {
  const isOidc = account.auth_mode === 'cloudron_oidc';
  const useLiveEnv = Boolean(account.is_cloudron_default && config.cloudron.email.sieveHost);

  const sieveHost =
    (useLiveEnv ? config.cloudron.email.sieveHost : account.sieve_host) ||
    config.cloudron.email.sieveHost ||
    account.imap_host;
  if (!sieveHost) return null;

  const sievePort =
    (useLiveEnv ? config.cloudron.email.sievePort : Number(account.sieve_port || 0)) ||
    config.cloudron.email.sievePort ||
    4190;
  const sieveSecure = useLiveEnv
    ? config.cloudron.email.sieveSecure
    : Boolean(account.sieve_secure);
  const sieveUser = account.imap_user || account.email_address;

  const sievePassword = isOidc
    ? await exchangeOidcToken(db, userId, 'mail', { fresh })
    : decryptSecret(account.imap_pass);

  return {
    sieveHost,
    sievePort,
    sieveSecure,
    sieveUser,
    sievePassword,
  };
}

export async function withSieveState<T>(
  db: DbClient,
  userId: string,
  account: DbAccountForSieve,
  fn: (ctx: {
    conn: ManageSieveConnection;
    scriptName: string;
    scriptContent: string;
    capabilities: Record<string, string>;
  }) => Promise<T>
): Promise<T> {
  const isOidc = account.auth_mode === 'cloudron_oidc';

  const run = async (fresh: boolean): Promise<T> => {
    const sieveCfg = await resolveSieveConfigForAccount(db, userId, account, fresh);
    if (!sieveCfg) {
      throw new SieveError('ManageSieve-Server ist für dieses Postfach nicht konfiguriert.', 400);
    }

    const conn = new ManageSieveConnection(sieveCfg);
    await conn.connect();
    try {
      const scripts = await conn.listScripts();
      const activeScript = scripts.find((s) => s.active);
      const scriptName = activeScript?.name || DEFAULT_SCRIPT_NAME;
      const scriptContent = activeScript ? await conn.getScript(activeScript.name) : '';
      return await fn({
        conn,
        scriptName,
        scriptContent,
        capabilities: conn.capabilities,
      });
    } finally {
      await conn.logout();
    }
  };

  try {
    return await run(false);
  } catch (err) {
    if (isOidc && err instanceof SieveError && err.statusCode === 401) {
      return await run(true);
    }
    throw err;
  }
}

export async function saveManagedScript(
  conn: ManageSieveConnection,
  scriptName: string,
  mergedContent: string
): Promise<void> {
  const safeContent = mergedContent.trim() ? mergedContent : '# HOI Sieve Script\n';
  await conn.checkScript(safeContent);
  await conn.putScript(scriptName, safeContent);
  await conn.setActive(scriptName);
}

export async function getSieveOverview(
  db: DbClient,
  userId: string,
  account: DbAccountForSieve
): Promise<{
  available: boolean;
  scriptName: string;
  vacation: VacationConfig;
  forwarding: ForwardingConfig;
  filters: SieveFilterRule[];
  capabilities: Record<string, string>;
}> {
  return await withSieveState(db, userId, account, async ({ scriptName, scriptContent, capabilities }) => ({
    available: true,
    scriptName,
    vacation: parseVacation(scriptContent),
    forwarding: parseForwarding(scriptContent),
    filters: parseManagedFilters(scriptContent),
    capabilities,
  }));
}

export async function setSieveVacation(
  db: DbClient,
  userId: string,
  account: DbAccountForSieve,
  input: unknown
): Promise<VacationConfig> {
  const vacation = normalizeVacationInput(input);
  return await withSieveState(db, userId, account, async ({ conn, scriptName, scriptContent }) => {
    const merged = rebuildOwnedScript(scriptContent, {
      filters: parseManagedFilters(scriptContent),
      vacation,
      includeVacation: true,
      forwarding: parseForwarding(scriptContent),
      includeForwarding: getMarkedBlock(scriptContent, FORWARDING_BLOCK_START, FORWARDING_BLOCK_END) !== null,
    });
    await saveManagedScript(conn, scriptName, merged);
    return vacation;
  });
}

export async function setSieveForwarding(
  db: DbClient,
  userId: string,
  account: DbAccountForSieve,
  input: unknown
): Promise<ForwardingConfig> {
  const forwarding = normalizeForwardingInput(input);
  return await withSieveState(db, userId, account, async ({ conn, scriptName, scriptContent }) => {
    const merged = rebuildOwnedScript(scriptContent, {
      filters: parseManagedFilters(scriptContent),
      vacation: parseVacation(scriptContent),
      includeVacation: getMarkedBlock(scriptContent, VACATION_BLOCK_START, VACATION_BLOCK_END) !== null,
      forwarding,
      includeForwarding: true,
    });
    await saveManagedScript(conn, scriptName, merged);
    return forwarding;
  });
}

export async function createSieveFilter(
  db: DbClient,
  userId: string,
  account: DbAccountForSieve,
  input: unknown
): Promise<SieveFilterRule> {
  const normalized = normalizeFilterInput(input, { requireDestination: true });
  return await withSieveState(db, userId, account, async ({ conn, scriptName, scriptContent }) => {
    const existing = parseManagedFilters(scriptContent);
    const created: SieveFilterRule = {
      id: crypto.randomUUID(),
      ...normalized,
    };
    const merged = rebuildOwnedScript(scriptContent, {
      filters: [...existing, created],
      vacation: parseVacation(scriptContent),
      includeVacation: getMarkedBlock(scriptContent, VACATION_BLOCK_START, VACATION_BLOCK_END) !== null,
      forwarding: parseForwarding(scriptContent),
      includeForwarding: getMarkedBlock(scriptContent, FORWARDING_BLOCK_START, FORWARDING_BLOCK_END) !== null,
    });
    await saveManagedScript(conn, scriptName, merged);
    return created;
  });
}

export async function updateSieveFilter(
  db: DbClient,
  userId: string,
  account: DbAccountForSieve,
  filterId: string,
  patch: Record<string, unknown>
): Promise<SieveFilterRule> {
  return await withSieveState(db, userId, account, async ({ conn, scriptName, scriptContent }) => {
    const existing = parseManagedFilters(scriptContent);
    const idx = existing.findIndex((f) => f.id === filterId);
    if (idx === -1) throw new SieveError('Filter nicht gefunden', 404);

    const candidate = { ...existing[idx], ...patch };
    const normalized = normalizeFilterInput(candidate, { requireDestination: true });
    const updatedRule: SieveFilterRule = { id: filterId, ...normalized };
    const nextFilters = [...existing];
    nextFilters[idx] = updatedRule;

    const merged = rebuildOwnedScript(scriptContent, {
      filters: nextFilters,
      vacation: parseVacation(scriptContent),
      includeVacation: getMarkedBlock(scriptContent, VACATION_BLOCK_START, VACATION_BLOCK_END) !== null,
      forwarding: parseForwarding(scriptContent),
      includeForwarding: getMarkedBlock(scriptContent, FORWARDING_BLOCK_START, FORWARDING_BLOCK_END) !== null,
    });
    await saveManagedScript(conn, scriptName, merged);
    return updatedRule;
  });
}

export async function deleteSieveFilter(
  db: DbClient,
  userId: string,
  account: DbAccountForSieve,
  filterId: string
): Promise<void> {
  await withSieveState(db, userId, account, async ({ conn, scriptName, scriptContent }) => {
    const existing = parseManagedFilters(scriptContent);
    const nextFilters = existing.filter((f) => f.id !== filterId);
    if (nextFilters.length === existing.length) {
      throw new SieveError('Filter nicht gefunden', 404);
    }
    const merged = rebuildOwnedScript(scriptContent, {
      filters: nextFilters,
      vacation: parseVacation(scriptContent),
      includeVacation: getMarkedBlock(scriptContent, VACATION_BLOCK_START, VACATION_BLOCK_END) !== null,
      forwarding: parseForwarding(scriptContent),
      includeForwarding: getMarkedBlock(scriptContent, FORWARDING_BLOCK_START, FORWARDING_BLOCK_END) !== null,
    });
    await saveManagedScript(conn, scriptName, merged);
  });
}
