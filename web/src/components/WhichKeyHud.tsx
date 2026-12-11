import React from 'react';
import {
  BellRing,
  BookOpen,
  Calendar,
  Clock,
  Columns2,
  FileText,
  Hourglass,
  Inbox,
  Layers,
  Palette,
  Receipt,
  Scissors,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { LayoutMode, ViewMode } from '../types';
import { Locale, strings } from '../i18n';

interface WhichKeyHudProps {
  locale: Locale;
  layoutMode: LayoutMode;
  onNavigate: (view: ViewMode) => void;
  onCycleTheme: () => void;
  onToggleLayout: () => void;
  onClose: () => void;
}

export const WhichKeyHud: React.FC<WhichKeyHudProps> = ({
  locale,
  layoutMode,
  onNavigate,
  onCycleTheme,
  onToggleLayout,
  onClose,
}) => {
  const t = strings[locale];
  const de = locale === 'de';

  const items: Array<{
    keyCap: string;
    label: string;
    icon: React.ReactNode;
    run: () => void;
  }> = [
    { keyCap: 'I', label: t.imbox, icon: <Inbox size={13} />, run: () => onNavigate('imbox') },
    { keyCap: 'F', label: t.feed, icon: <BookOpen size={13} />, run: () => onNavigate('feed') },
    {
      keyCap: 'P',
      label: t.paperTrail,
      icon: <Receipt size={13} />,
      run: () => onNavigate('paper_trail'),
    },
    {
      keyCap: 'S',
      label: t.screener,
      icon: <ShieldCheck size={13} />,
      run: () => onNavigate('screener'),
    },
    {
      keyCap: 'C',
      label: t.calendar,
      icon: <Calendar size={13} />,
      run: () => onNavigate('calendar'),
    },
    {
      keyCap: 'R',
      label: t.replyLater,
      icon: <Clock size={13} />,
      run: () => onNavigate('reply_later'),
    },
    {
      keyCap: 'A',
      label: t.setAside,
      icon: <Layers size={13} />,
      run: () => onNavigate('set_aside'),
    },
    {
      keyCap: 'W',
      label: t.waitingOn,
      icon: <Hourglass size={13} />,
      run: () => onNavigate('waiting_on'),
    },
    {
      keyCap: 'B',
      label: t.bubbleUpView,
      icon: <BellRing size={13} />,
      run: () => onNavigate('bubble_up'),
    },
    { keyCap: 'D', label: t.files, icon: <FileText size={13} />, run: () => onNavigate('files') },
    { keyCap: 'X', label: t.clips, icon: <Scissors size={13} />, run: () => onNavigate('clips') },
    {
      keyCap: 'T',
      label: de ? 'Theme wechseln' : 'Next theme',
      icon: <Palette size={13} />,
      run: onCycleTheme,
    },
    {
      keyCap: 'V',
      label: layoutMode === 'split' ? t.deskMode : t.splitMode,
      icon: <Columns2 size={13} />,
      run: onToggleLayout,
    },
  ];

  return (
    <div id="whichkey-hud" className="whichkey-hud" role="dialog" aria-label="G-Navigation">
      <div className="whichkey-head">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
          <kbd>G</kbd>
          <span>{de ? 'Direkt springen oder umschalten…' : 'Jump or switch…'}</span>
        </span>
        <button type="button" className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Esc">
          <X size={13} />
        </button>
      </div>
      <div className="whichkey-grid">
        {items.map((item) => (
          <button
            key={item.keyCap}
            type="button"
            className="whichkey-item"
            onClick={() => {
              onClose();
              item.run();
            }}
          >
            <kbd>{item.keyCap}</kbd>
            <span style={{ color: 'var(--ink-3)', display: 'inline-flex' }}>{item.icon}</span>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {item.label}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
};
