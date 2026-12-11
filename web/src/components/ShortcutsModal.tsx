import React from 'react';
import { Keyboard, X } from 'lucide-react';
import type { Locale } from '../i18n';

interface ShortcutsModalProps {
  locale: Locale;
  onClose: () => void;
}

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ locale, onClose }) => {
  const de = locale === 'de';

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div id="shortcuts-modal" className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Keyboard size={18} />
            {de ? 'Tastaturkürzel' : 'Keyboard shortcuts'}
          </h2>
          <button type="button" className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div className="shortcuts-grid">
            <div className="shortcut-group">
              <h3>{de ? 'Navigation' : 'Navigation'}</h3>
              <div className="shortcut-row">
                <span>Imbox</span>
                <kbd>1</kbd>
              </div>
              <div className="shortcut-row">
                <span>The Feed</span>
                <kbd>2</kbd>
              </div>
              <div className="shortcut-row">
                <span>Paper Trail</span>
                <kbd>3</kbd>
              </div>
              <div className="shortcut-row">
                <span>{de ? 'Später antworten' : 'Reply Later'}</span>
                <kbd>4</kbd>
              </div>
              <div className="shortcut-row">
                <span>{de ? 'Zurückgestellt' : 'Set Aside'}</span>
                <kbd>5</kbd>
              </div>
              <div className="shortcut-row">
                <span>{de ? 'Wiedervorlage (Bubble Up)' : 'Bubble Up'}</span>
                <kbd>6</kbd>
              </div>
              <div className="shortcut-row">
                <span>{de ? 'Kalender' : 'Calendar'}</span>
                <span>
                  <kbd>7</kbd> / <kbd>G</kbd> <kbd>C</kbd>
                </span>
              </div>
              <div className="shortcut-row">
                <span>The Screener</span>
                <span>
                  <kbd>G</kbd> <kbd>S</kbd>
                </span>
              </div>
              <div className="shortcut-row">
                <span>{de ? 'Suche & Schnellzugriff' : 'Search & Jump'}</span>
                <span>
                  <kbd>⌘K</kbd> / <kbd>/</kbd>
                </span>
              </div>
            </div>

            <div className="shortcut-group">
              <h3>{de ? 'Liste, Thread & Kalender' : 'List, Thread & Calendar'}</h3>
              <div className="shortcut-row">
                <span>{de ? 'Neue E-Mail' : 'Write email'}</span>
                <kbd>C</kbd>
              </div>
              <div className="shortcut-row">
                <span>{de ? 'Hoch / Runter' : 'Move up / down'}</span>
                <span>
                  <kbd>K</kbd> / <kbd>J</kbd>
                </span>
              </div>
              <div className="shortcut-row">
                <span>{de ? 'Thread öffnen' : 'Open thread'}</span>
                <kbd>Enter</kbd>
              </div>
              <div className="shortcut-row">
                <span>{de ? 'Auswählen (Mehrfach)' : 'Select thread'}</span>
                <kbd>X</kbd>
              </div>
              <div className="shortcut-row">
                <span>{de ? 'Gesehen / Neu' : 'Toggle seen'}</span>
                <kbd>E</kbd>
              </div>
              <div className="shortcut-row">
                <span>{de ? 'Später antworten / Zurückstellen' : 'Reply Later / Set Aside'}</span>
                <span>
                  <kbd>L</kbd> / <kbd>S</kbd>
                </span>
              </div>
              <div className="shortcut-row">
                <span>{de ? 'Goldenes Ticket' : 'Golden Ticket'}</span>
                <kbd>T</kbd>
              </div>
              <div className="shortcut-row">
                <span>{de ? 'Antworten / Notiz (im Thread)' : 'Reply / Note (in thread)'}</span>
                <span>
                  <kbd>R</kbd> / <kbd>N</kbd>
                </span>
              </div>
              <div className="shortcut-row">
                <span>{de ? 'Kalender: Tag / Woche / Jahr' : 'Calendar: Day / Week / Year'}</span>
                <span>
                  <kbd>D</kbd> / <kbd>W</kbd> / <kbd>Y</kbd>
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
