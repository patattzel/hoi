import React, { useEffect, useMemo, useState } from 'react';

interface SandboxedMailFrameProps {
  html: string;
  title?: string;
  compact?: boolean;
  maxHeight?: number;
  className?: string;
}

function estimateFrameHeight(html: string, compact: boolean, maxHeight: number): number {
  const textOnly = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const blockMatches = html.match(/<(p|div|li|tr|br|h[1-6]|blockquote|hr)\b/gi);
  const imgMatches = html.match(/<img\b/gi);
  const tableMatches = html.match(/<table\b/gi);

  const lines = Math.ceil(textOnly.length / (compact ? 56 : 72));
  const blockCount = blockMatches ? blockMatches.length : 0;
  const imgCount = imgMatches ? imgMatches.length : 0;
  const tableCount = tableMatches ? tableMatches.length : 0;

  const estimated =
    32 +
    lines * 22 +
    Math.min(blockCount, 40) * 10 +
    imgCount * (compact ? 140 : 240) +
    tableCount * 90;

  const minH = compact ? 88 : 112;
  return Math.max(minH, Math.min(maxHeight, estimated));
}

interface FrameThemeColors {
  isDark: boolean;
  bg: string;
  fg: string;
  link: string;
  muted: string;
  border: string;
  codeBg: string;
}

function readActiveTheme(): string {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.getAttribute('data-theme') || 'light';
}

function getThemeColors(theme: string): FrameThemeColors {
  if (theme === 'dark') {
    return {
      isDark: true,
      bg: '#1c1917',
      fg: '#e7e5e4',
      link: '#7aa2f7',
      muted: '#a8a29e',
      border: '#3f3f46',
      codeBg: '#27272a',
    };
  }
  if (theme === 'tokyo_night') {
    return {
      isDark: true,
      bg: '#1a1b26',
      fg: '#c0caf5',
      link: '#7aa2f7',
      muted: '#9aa5ce',
      border: '#3b4261',
      codeBg: '#24283b',
    };
  }
  if (theme === 'everforest') {
    return {
      isDark: true,
      bg: '#2b3339',
      fg: '#d3c6aa',
      link: '#7fbbb3',
      muted: '#9da9a0',
      border: '#475258',
      codeBg: '#323c41',
    };
  }
  if (theme === 'nordic_sand') {
    return {
      isDark: false,
      bg: '#faf7f2',
      fg: '#1f1d1a',
      link: '#2557d6',
      muted: '#5c5852',
      border: '#e5dfd5',
      codeBg: '#f2ede4',
    };
  }
  return {
    isDark: false,
    bg: '#ffffff',
    fg: '#1c1917',
    link: '#2557d6',
    muted: '#57534e',
    border: '#e7e5e4',
    codeBg: '#f5f5f4',
  };
}

export const SandboxedMailFrame: React.FC<SandboxedMailFrameProps> = ({
  html,
  title = 'E-Mail-Inhalt',
  compact = false,
  maxHeight = 680,
  className = '',
}) => {
  const [expanded, setExpanded] = useState(false);
  const [theme, setTheme] = useState<string>(() => readActiveTheme());

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(() => {
      setTheme(readActiveTheme());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    return () => observer.disconnect();
  }, []);

  const colors = useMemo(() => getThemeColors(theme), [theme]);

  const baseHeight = useMemo(
    () => estimateFrameHeight(html || '', compact, expanded ? 1800 : maxHeight),
    [html, compact, maxHeight, expanded]
  );

  const isLong = useMemo(
    () => estimateFrameHeight(html || '', compact, 2000) > maxHeight,
    [html, compact, maxHeight]
  );

  const srcDoc = useMemo(() => {
    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : '';
    const baseTag = origin
      ? `<base href="${origin.replace(/"/g, '&quot;')}/" target="_blank" />`
      : '<base target="_blank" />';
    const scheme = colors.isDark ? 'dark' : 'light';

    return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="color-scheme" content="${scheme}" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src http: https: data: cid:; style-src 'unsafe-inline'; font-src 'none'; script-src 'none'; object-src 'none'; form-action 'none';" />
${baseTag}
<style>
  :root { color-scheme: ${scheme}; }
  html, body {
    margin: 0;
    padding: 0;
    background-color: ${colors.bg};
    color: ${colors.fg};
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    font-size: ${compact ? '14px' : '15px'};
    line-height: 1.62;
    overflow-wrap: anywhere;
    word-break: break-word;
    -webkit-text-size-adjust: 100%;
    -webkit-overflow-scrolling: touch;
  }
  body { padding: ${compact ? '2px 0' : '4px 2px'}; }
  a { color: ${colors.link}; }
  img { max-width: 100%; height: auto; border-radius: 4px; }
  table { max-width: 100% !important; border-collapse: collapse; }
  blockquote {
    margin: 10px 0;
    padding: 4px 12px;
    border-left: 3px solid ${colors.border};
    color: ${colors.muted};
  }
  pre, code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    background: ${colors.codeBg};
    border-radius: 4px;
  }
  pre { padding: 10px 12px; overflow-x: auto; }
  code { padding: 1px 4px; font-size: 0.92em; }
  hr { border: 0; border-top: 1px solid ${colors.border}; margin: 14px 0; }
</style>
</head>
<body>${html || ''}</body>
</html>`;
  }, [html, compact, colors]);

  return (
    <div className={`hoi-mail-frame-wrap ${className}`.trim()}>
      <iframe
        title={title}
        sandbox="allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        srcDoc={srcDoc}
        style={{
          width: '100%',
          height: `${baseHeight}px`,
          border: 0,
          display: 'block',
          backgroundColor: colors.bg,
          colorScheme: colors.isDark ? 'dark' : 'light',
          borderRadius: '6px',
        }}
      />
      {isLong && !compact && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
          <button
            type="button"
            className="btn btn-xs btn-ghost"
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? 'Ansicht verkleinern' : 'Vollständige Nachricht ausklappen'}
          </button>
        </div>
      )}
    </div>
  );
};
