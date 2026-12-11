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
                <span>{de ? 'Warten auf Antwort' : 'Awaiting Reply'}</span>
                <span>
                  <kbd>8</kbd> / <kbd>G</kbd> <kbd>W</kbd>
                </span>
              </div>
              <div className="shortcut-row">
                <span>The Screener</span>
                <span>
                  <kbd>G</kbd> <kbd>S</kbd>
                </span>
              </div>
              <div className="shortcut-row">
                <span>{de ? 'Omarchy Which-Key HUD' : 'Which-Key chord HUD'}</span>
                <kbd>G</kbd>
              </div>
              <div className="shortcut-row">
                <span>{de ? 'Split / Reading Desk' : 'Split / Reading Desk'}</span>
                <kbd>V</kbd>
              </div>
              <div className="shortcut-row">
                <span>{de ? 'Suche & Schnellzugriff' : 'Search & Jump'}</span>
                <span>
                  <kbd>⌘K</kbd> / <kbd>/</kbd>
                </span>
              </div>
            </div>

            <div className="shortcut-group">
              <h3>{de ? 'Liste, Thread & Screener' : 'List, Thread & Screener'}</h3>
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
                <span>{de ? 'Thread öffnen / Auswählen' : 'Open / Select'}</span>
                <span>
                  <kbd>Enter</kbd> / <kbd>X</kbd>
                </span>
              </div>
              <div className="shortcut-row">
                <span>{de ? 'Gesehen / Golden Ticket' : 'Toggle seen / Golden'}</span>
                <span>
                  <kbd>E</kbd> / <kbd>T</kbd>
                </span>
              </div>
              <div className="shortcut-row">
                <span>{de ? 'Später / Zurückstellen / Warten' : 'Later / Aside / Waiting'}</span>
                <span>
                  <kbd>L</kbd> / <kbd>S</kbd> / <kbd>W</kbd>
                </span>
              </div>
              <div className="shortcut-row">
                <span>{de ? 'Absender-Dossier' : 'Sender dossier'}</span>
                <kbd>I</kbd>
              </div>
              <div className="shortcut-row">
                <span>{de ? 'Antworten / Notiz (im Thread)' : 'Reply / Note (in thread)'}</span>
                <span>
                  <kbd>R</kbd> / <kbd>N</kbd>
                </span>
              </div>
              <div className="shortcut-row">
                <span>{de ? 'Screener: Imbox / Feed / Paper / Block' : 'Screener decision'}</span>
                <span>
                  <kbd>1</kbd>–<kbd>4</kbd>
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
