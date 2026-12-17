import crypto from 'node:crypto';
import sanitizeHtml from 'sanitize-html';
import { config } from '../config.js';

export interface BlockedPixel {
  url: string;
  domain: string;
  reason: string;
}

export interface SanitizeResult {
  html: string;
  textSnippet: string;
  spyPixelsBlocked: BlockedPixel[];
  hasRemoteImages: boolean;
  unsubscribeUrl: string | null;
  unsubscribeMailto: string | null;
}

const UNSUBSCRIBE_MATCH_RE =
  /\b(unsubscribe|abbestellen|abmelden|opt[-_]?out|manage[-_\s]?preferences|benachrichtigungen\s*verwalten|email[-_\s]?preferences)\b/i;

export function extractUnsubscribeFromHtml(rawHtml: string): {
  unsubscribeUrl: string | null;
  unsubscribeMailto: string | null;
} {
  let unsubscribeUrl: string | null = null;
  let unsubscribeMailto: string | null = null;
  if (!rawHtml) return { unsubscribeUrl, unsubscribeMailto };

  const anchorRe = /<a\b[^>]*\bhref\s*=\s*(['"])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = anchorRe.exec(rawHtml)) !== null) {
    const rawHref = (m[2] || '').trim().replace(/&amp;/gi, '&');
    const labelText = (m[3] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const isMatch = UNSUBSCRIBE_MATCH_RE.test(labelText) || UNSUBSCRIBE_MATCH_RE.test(rawHref);
    if (!isMatch) continue;

    if (!unsubscribeUrl && /^https?:\/\/[^\s<>"]+$/i.test(rawHref)) {
      unsubscribeUrl = rawHref;
    } else if (!unsubscribeMailto && /^mailto:[^\s<>"]+$/i.test(rawHref)) {
      unsubscribeMailto = rawHref;
    }
    if (unsubscribeUrl && unsubscribeMailto) break;
  }

  return { unsubscribeUrl, unsubscribeMailto };
}

/**
 * Curated list of known email tracking / spy-pixel domains and path patterns.
 */
const TRACKER_DOMAINS: string[] = [
  'track.hubspot.com',
  't.sidekickopen',
  'open.substack.com',
  'eotrx.substackcdn.com',
  'list-manage.com',
  'mandrillapp.com',
  'sendgrid.net',
  'ct.sendgrid.net',
  'u12345.ct.sendgrid.net',
  'pixel.mailchimp.com',
  'trk.klclick.com',
  'trk.klclick1.com',
  'trk.klclick2.com',
  'trk.klclick3.com',
  't.dripemail2.com',
  'clicks.aweber.com',
  'open.aweber.com',
  'email.mg.',
  'links.mixmax.com',
  'app.mixmax.com',
  'mailtrack.io',
  't.yesware.com',
  'pixel.app.returnpath.net',
  'r.superhuman.com',
  'mailfoogae.appspot.com',
  'pixel.inbox.exacttarget.com',
  'cl.exct.net',
  'click.convertkit-mail',
  'open.convertkit-mail',
  'postmarkapp.com',
  'pstmrk.it',
  'track.customer.io',
  'e.customeriomail.com',
  'intercom-mail.com',
  'via.intercom.io',
  'cmail19.com',
  'cmail20.com',
  'createsend1.com',
  'salesloft.com',
  'outreach.io',
  'go.pardot.com',
  'mkto',
  'emltrk.com',
  'litmus.com',
  'doubleclick.net',
  'google-analytics.com',
  'facebook.com/tr',
  'px.ads.linkedin.com',
  'analytics.twitter.com',
  'beehiiv.com/o/',
];

const TRACKER_PATH_PATTERNS: RegExp[] = [
  /\/(open|track|pixel|beacon|spy|wf\/open|o\/[a-z0-9_-]{12,})(\/|\?|\.gif|\.png|$)/i,
  /\/(1x1|spacer|clear|transparent)\.(gif|png)/i,
  /[?&](utm_medium=email|trackid|open_id|mc_eid|pixel|beacon)=/i,
];

export function signProxyUrl(rawUrl: string): string {
  const sig = crypto
    .createHmac('sha256', config.proxySecret)
    .update(rawUrl)
    .digest('hex')
    .slice(0, 32);
  return `/api/proxy/image?url=${encodeURIComponent(rawUrl)}&sig=${sig}`;
}

export function verifyProxySignature(rawUrl: string, sig: string): boolean {
  const expected = crypto
    .createHmac('sha256', config.proxySecret)
    .update(rawUrl)
    .digest('hex')
    .slice(0, 32);
  try {
    return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  } catch {
    return false;
  }
}

function detectSpyPixel(
  src: string,
  attribs: Record<string, string>
): BlockedPixel | null {
  let parsed: URL;
  try {
    parsed = new URL(src);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const full = src.toLowerCase();

  // 1. Check explicit 0x0 / 1x1 dimensions
  const widthAttr = attribs.width ? parseInt(attribs.width.replace(/[^0-9]/g, ''), 10) : NaN;
  const heightAttr = attribs.height ? parseInt(attribs.height.replace(/[^0-9]/g, ''), 10) : NaN;
  const style = (attribs.style || '').toLowerCase();
  const hiddenByStyle =
    /display\s*:\s*none/.test(style) ||
    /visibility\s*:\s*hidden/.test(style) ||
    /opacity\s*:\s*0(?:\.0+)?(?:\s|;|$)/.test(style) ||
    /(?:width|height)\s*:\s*[01]px/.test(style);

  if (
    (!Number.isNaN(widthAttr) && widthAttr <= 1) ||
    (!Number.isNaN(heightAttr) && heightAttr <= 1) ||
    hiddenByStyle
  ) {
    return {
      url: src,
      domain: host,
      reason: 'Hidden 1×1 tracking pixel',
    };
  }

  // 2. Known spy-pixel tracker domains
  for (const domainPattern of TRACKER_DOMAINS) {
    if (host === domainPattern || host.endsWith(`.${domainPattern}`) || full.includes(domainPattern)) {
      return {
        url: src,
        domain: host,
        reason: `Known tracker domain (${domainPattern})`,
      };
    }
  }

  // 3. Suspicious open/beacon path patterns
  for (const regex of TRACKER_PATH_PATTERNS) {
    if (regex.test(parsed.pathname + parsed.search)) {
      return {
        url: src,
        domain: host,
        reason: 'Tracking beacon URL pattern',
      };
    }
  }

  return null;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function plainTextToHtml(text: string): string {
  const escaped = escapeHtml(text.trim());
  if (!escaped) return '<p></p>';
  return escaped
    .split(/\n{2,}/)
    .map((para) => `<p>${para.replace(/\n/g, '<br />')}</p>`)
    .join('\n');
}

function formatInlineMarkdown(escapedLine: string): string {
  return escapedLine
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
    );
}

export function formatComposedTextToHtml(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '<p></p>';

  const sigMatch = trimmed.match(/\n--\n([\s\S]+)$/);
  const mainBody = sigMatch ? trimmed.slice(0, sigMatch.index).trim() : trimmed;
  const sigText = sigMatch ? sigMatch[1].trim() : '';

  const blocks = mainBody
    .split(/\n{2,}/)
    .map((block) => {
      const lines = block.split('\n');
      if (lines.every((l) => /^>\s?/.test(l))) {
        const inner = lines
          .map((l) => formatInlineMarkdown(escapeHtml(l.replace(/^>\s?/, ''))))
          .join('<br />');
        return `<blockquote>${inner}</blockquote>`;
      }
      if (lines.every((l) => /^[-*]\s+/.test(l))) {
        const items = lines
          .map((l) => `<li>${formatInlineMarkdown(escapeHtml(l.replace(/^[-*]\s+/, '')))}</li>`)
          .join('');
        return `<ul>${items}</ul>`;
      }
      const rendered = lines.map((l) => formatInlineMarkdown(escapeHtml(l))).join('<br />');
      return `<p>${rendered}</p>`;
    })
    .join('\n');

  if (!sigText) return blocks;
  const sigHtml = escapeHtml(sigText).replace(/\n/g, '<br />');
  return `${blocks}\n<div class="hoi-signature">--<br />${sigHtml}</div>`;
}

export function stripHtmlToSnippet(html: string, maxLen = 180): string {
  const text = sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} })
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1).trimEnd()}…`;
}

export function sanitizeEmailHtml(
  rawHtml: string | null | undefined,
  fallbackText = '',
  options: { blockSpyPixels?: boolean; proxyImages?: boolean } = {}
): SanitizeResult {
  const blockSpyPixels = options.blockSpyPixels !== false;
  const proxyImages = options.proxyImages !== false;
  const spyPixelsBlocked: BlockedPixel[] = [];
  let hasRemoteImages = false;

  const input = rawHtml && rawHtml.trim().length > 0 ? rawHtml : plainTextToHtml(fallbackText);

  const sanitizeInlineStyle = (rawStyle: string): string => {
    if (!rawStyle) return '';
    // Strip dangerous CSS constructs and remote url() fetches (prevents CSS tracking pixels)
    const declarations = rawStyle
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean)
      .filter((decl) => {
        const lower = decl.toLowerCase();
        if (
          lower.includes('expression(') ||
          lower.includes('javascript:') ||
          lower.includes('vbscript:') ||
          lower.includes('behavior:') ||
          lower.includes('-moz-binding') ||
          lower.includes('@import') ||
          lower.includes('url(')
        ) {
          return false;
        }
        // Only allow standard property: value pairs
        return /^[a-z-]+\s*:\s*[^<>]+$/i.test(decl);
      });
    return declarations.join('; ');
  };

  const cleaned = sanitizeHtml(input, {
    allowedTags: sanitizeHtml.defaults.allowedTags.concat([
      'img',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'figure',
      'figcaption',
      'hr',
      'pre',
      'code',
      'span',
      'div',
      'section',
      'article',
      'header',
      'footer',
      'table',
      'thead',
      'tbody',
      'tfoot',
      'tr',
      'th',
      'td',
      'details',
      'summary',
      'center',
      'font',
    ]),
    allowedAttributes: {
      a: ['href', 'name', 'target', 'rel', 'title', 'style'],
      img: ['src', 'alt', 'title', 'width', 'height', 'style', 'data-hoi-proxied', 'data-hoi-original-src'],
      table: ['width', 'height', 'bgcolor', 'cellpadding', 'cellspacing', 'border', 'align', 'valign', 'style'],
      td: ['width', 'height', 'bgcolor', 'align', 'valign', 'colspan', 'rowspan', 'style'],
      th: ['width', 'height', 'bgcolor', 'align', 'valign', 'colspan', 'rowspan', 'style'],
      tr: ['bgcolor', 'align', 'valign', 'style'],
      font: ['color', 'size', 'face', 'style'],
      '*': ['style', 'align', 'valign', 'colspan', 'rowspan', 'dir', 'width', 'height', 'bgcolor'],
    },
    allowedSchemes: ['http', 'https', 'mailto', 'data', 'cid'],
    allowedSchemesByTag: {
      img: ['http', 'https', 'data', 'cid'],
    },
    parseStyleAttributes: false,
    disallowedTagsMode: 'discard',
    transformTags: {
      '*': (tagName, attribs) => {
        if (attribs.style) {
          const safeStyle = sanitizeInlineStyle(attribs.style);
          if (safeStyle) {
            return { tagName, attribs: { ...attribs, style: safeStyle } };
          }
          const rest = { ...attribs };
          delete rest.style;
          return { tagName, attribs: rest };
        }
        return { tagName, attribs };
      },
      a: (tagName, attribs) => {
        const next: Record<string, string> = {
          ...attribs,
          target: '_blank',
          rel: 'noopener noreferrer nofollow',
        };
        if (next.style) {
          const safeStyle = sanitizeInlineStyle(next.style);
          if (safeStyle) next.style = safeStyle;
          else delete next.style;
        }
        return { tagName, attribs: next };
      },
      img: (tagName, attribs) => {
        const src = (attribs.src || '').trim();
        if (!src) {
          return { tagName: 'span', attribs: {} };
        }

        const safeStyle = attribs.style ? sanitizeInlineStyle(attribs.style) : '';

        if (/^https?:\/\//i.test(src)) {
          if (blockSpyPixels) {
            const blocked = detectSpyPixel(src, attribs);
            if (blocked) {
              spyPixelsBlocked.push(blocked);
              return { tagName: 'span', attribs: { 'data-hoi-blocked-pixel': blocked.domain } };
            }
          }

          hasRemoteImages = true;
          const proxiedSrc = proxyImages ? signProxyUrl(src) : src;
          const imgAttribs: Record<string, string> = {
            src: proxiedSrc,
            alt: attribs.alt || '',
            title: attribs.title || '',
            'data-hoi-proxied': 'true',
            'data-hoi-original-src': src,
          };
          if (attribs.width) imgAttribs.width = attribs.width;
          if (attribs.height) imgAttribs.height = attribs.height;
          if (safeStyle) imgAttribs.style = safeStyle;
          return { tagName, attribs: imgAttribs };
        }

        const next = { ...attribs };
        if (safeStyle) next.style = safeStyle;
        else delete next.style;
        return { tagName, attribs: next };
      },
    },
    exclusiveFilter: (frame) => {
      return frame.tag === 'span' && Boolean(frame.attribs['data-hoi-blocked-pixel']);
    },
  });

  const unsub = extractUnsubscribeFromHtml(cleaned);

  return {
    html: cleaned,
    textSnippet: stripHtmlToSnippet(cleaned || fallbackText),
    spyPixelsBlocked,
    hasRemoteImages,
    unsubscribeUrl: unsub.unsubscribeUrl,
    unsubscribeMailto: unsub.unsubscribeMailto,
  };
}
