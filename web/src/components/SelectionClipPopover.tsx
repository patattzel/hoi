import React, { useEffect, useState } from 'react';
import { Scissors } from 'lucide-react';
import { api } from '../api';

interface SelectionState {
  text: string;
  x: number;
  y: number;
  threadId?: string;
  messageId?: string;
  senderName?: string;
  senderEmail?: string;
  threadSubject?: string;
}

interface SelectionClipPopoverProps {
  onClipped: (msg: string) => void;
}

export const SelectionClipPopover: React.FC<SelectionClipPopoverProps> = ({ onClipped }) => {
  const [sel, setSel] = useState<SelectionState | null>(null);

  useEffect(() => {
    const checkSelection = () => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) {
        setSel(null);
        return;
      }

      const text = selection.toString().trim();
      if (text.length < 5 || text.length > 800) {
        setSel(null);
        return;
      }

      const anchorNode = selection.anchorNode;
      const el =
        anchorNode instanceof HTMLElement
          ? anchorNode.closest<HTMLElement>('[data-clip-scope]')
          : anchorNode?.parentElement?.closest<HTMLElement>('[data-clip-scope]');

      if (!el) {
        setSel(null);
        return;
      }

      const range = selection.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        setSel(null);
        return;
      }

      setSel({
        text,
        x: Math.min(window.innerWidth - 90, Math.max(90, rect.left + rect.width / 2)),
        y: Math.max(54, rect.top - 8),
        threadId: el.dataset.threadId,
        messageId: el.dataset.messageId,
        senderName: el.dataset.senderName,
        senderEmail: el.dataset.senderEmail,
        threadSubject: el.dataset.threadSubject,
      });
    };

    const onMouseUp = () => window.setTimeout(checkSelection, 10);
    const onScroll = () => setSel(null);

    document.addEventListener('mouseup', onMouseUp);
    document.addEventListener('keyup', onMouseUp);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('keyup', onMouseUp);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, []);

  if (!sel) return null;

  const handleSave = async () => {
    await api.addClip({
      threadId: sel.threadId,
      messageId: sel.messageId,
      senderEmail: sel.senderEmail,
      senderName: sel.senderName,
      threadSubject: sel.threadSubject,
      quoteText: sel.text,
    });
    window.getSelection()?.removeAllRanges();
    setSel(null);
    onClipped('Textstelle in Clips gespeichert');
  };

  return (
    <button
      id="btn-selection-clip"
      type="button"
      className="selection-clip-popover"
      style={{ left: sel.x, top: sel.y }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={handleSave}
    >
      <Scissors size={13} /> Clip speichern
    </button>
  );
};
