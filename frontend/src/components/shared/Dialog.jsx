import React, { useEffect, useId, useRef } from 'react';
import { XIcon } from './Icons';

/**
 * Dialog — the one pop-up window frame (ux-playbook round).
 *
 * A title (plus an optional `sub` line, usually the character's name), a ×
 * button, a scrolling body, and an optional `footer` that holds the window's
 * one filled button. `header` slots something between the title and the body
 * (the Admin tabs). `lead` goes before the title (a phone back button), and
 * `titleHidden` keeps the title for screen readers only.
 *
 * size: 'sm' (460 wide) or 'md' (560 wide) size to their content and rise
 * from the bottom on a phone; 'lg' is the fixed-height Admin window.
 *
 * Esc closes. It listens on window rather than document, so an open ⋯ menu
 * (which listens on document and marks the key as used) closes first, and an
 * inline form that stops the key keeps the window open. Focus starts on the
 * first autoFocus field, else on ×, and goes back where it was on close.
 */
export default function Dialog({ title, sub, size = 'sm', onClose, footer, header, lead, titleHidden, children }) {
  const id = useId();
  const boxRef = useRef(null);
  const closeRef = useRef(null);
  const onCloseRef = useRef(onClose);   // callers pass a new function each render
  onCloseRef.current = onClose;

  useEffect(() => {
    const prev = document.activeElement;
    if (!boxRef.current?.contains(document.activeElement)) closeRef.current?.focus({ preventScroll: true });
    const onKey = (e) => { if (e.key === 'Escape' && !e.defaultPrevented) onCloseRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (prev && prev !== document.body && document.contains(prev)) prev.focus?.({ preventScroll: true });
    };
  }, []);

  return (
    <>
      <div className="ck-scrim" onClick={() => onCloseRef.current()} />
      <div ref={boxRef} className={'ck-dlg ck' + (size === 'lg' ? '' : ' ' + size)} role="dialog" aria-modal="true" aria-labelledby={id}>
        <div className="ck-dlg-h">
          {lead}
          <h2 id={id} className={titleHidden ? 'ck-sr' : undefined}>{title}{sub && <span className="sub">{sub}</span>}</h2>
          {titleHidden && <span style={{ flex: 1 }} />}
          <button ref={closeRef} type="button" className="ck-icon-btn" onClick={() => onCloseRef.current()} aria-label="Close" title="Close">
            <XIcon size={18} />
          </button>
        </div>
        {header}
        <div className="ck-dlg-b">{children}</div>
        {footer && <div className="ck-dlg-f">{footer}</div>}
      </div>
    </>
  );
}
