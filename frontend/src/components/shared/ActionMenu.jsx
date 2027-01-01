import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { DotsIcon, CheckIcon } from './Icons';

/**
 * ActionMenu — the one menu style used everywhere (⋯ row menus, the account
 * menu, menus inside modals).
 *
 * items: array of { label, onClick, danger?, icon?, hidden?, checked?, disabled?, title? }
 *   or { divider: true }.
 *   Falsy entries are skipped, so conditionals can sit inline in the array. If
 *   no clickable items remain the menu renders nothing — that's what makes
 *   per-viewer filtering work: a viewer with no permitted actions gets no menu.
 *   `icon` is an Icons.jsx component; it's drawn at 15px before the label.
 *   `danger` items stay neutral at rest and turn red only on hover/focus.
 *   `checked` (true/false) makes the item a tick-box row (menuitemcheckbox) —
 *   used for on/off choices like a user's roles. `disabled` greys an item out
 *   and `title` explains why on hover.
 *
 * Trigger, one of:
 *   - default: a borderless ⋯ icon button (aria-label from `ariaLabel`);
 *   - `label`: a text button with a ▾ (older call sites);
 *   - `trigger`: any node, rendered inside the button; `triggerClassName`
 *     styles that button (the account avatar uses this).
 * footer: optional node shown small and grey under the items.
 *
 * The dropdown is portalled to <body> with fixed positioning, so a scrolling
 * modal body can't clip it. It opens from the button's corner, flips up when
 * there's no room below, and closes on outside press, Esc (focus returns to
 * the button), scroll or resize. Arrow keys move between items.
 */
export default function ActionMenu({ items, label, trigger, triggerClassName, ariaLabel = 'Actions', footer }) {
  const [open, setOpen] = useState(false);
  const [pos,  setPos]  = useState(null);   // { top, left, origin }
  const btnRef  = useRef(null);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (btnRef.current?.contains(e.target) || menuRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); setOpen(false); btnRef.current?.focus(); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const list = [...(menuRef.current?.querySelectorAll('button:not([aria-disabled="true"])') || [])];
        if (!list.length) return;
        e.preventDefault();
        const i = list.indexOf(document.activeElement);
        list[(i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length].focus();
      }
    };
    const onScroll = (e) => {
      // Scrolling INSIDE the menu (long menus on small screens) must not close it.
      if (menuRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [open]);

  // Place the menu once it has painted and can be measured: right-aligned to
  // the button, flipped above it if it would run off the bottom, kept on screen.
  useLayoutEffect(() => {
    if (!open || !btnRef.current || !menuRef.current) return;
    const r = btnRef.current.getBoundingClientRect();
    const m = menuRef.current.getBoundingClientRect();
    const below = r.bottom + 6 + m.height <= window.innerHeight || r.top < m.height + 6;
    setPos({
      top:  below ? r.bottom + 6 : r.top - 6 - m.height,
      left: Math.max(8, Math.min(r.right - m.width, window.innerWidth - m.width - 8)),
      origin: below ? 'top right' : 'bottom right',
    });
    menuRef.current.querySelector('button:not([aria-disabled="true"])')?.focus({ preventScroll: true });
  }, [open]);

  const visible = items.filter(it => it && !it.hidden);
  if (!visible.some(it => !it.divider)) return null;

  const toggle = (e) => {
    e.stopPropagation();
    setPos(null);
    setOpen(o => !o);
  };

  let btn;
  if (trigger) {
    btn = (
      <button ref={btnRef} type="button" className={triggerClassName} onClick={toggle}
        aria-haspopup="menu" aria-expanded={open} aria-label={ariaLabel}>
        {trigger}
      </button>
    );
  } else if (label) {
    btn = (
      <button ref={btnRef} type="button" className="btn-ghost" onClick={toggle}
        aria-haspopup="menu" aria-expanded={open}
        style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
        {label}<span style={{ fontSize: '0.7em', opacity: 0.8 }}>▾</span>
      </button>
    );
  } else {
    btn = (
      <button ref={btnRef} type="button" className="ck-icon-btn ck-dots" onClick={toggle}
        aria-haspopup="menu" aria-expanded={open} aria-label={ariaLabel} title={ariaLabel}
        style={{ width: 32, height: 32, padding: 0, background: open ? 'var(--bg-raised)' : undefined }}>
        <DotsIcon size={16} />
      </button>
    );
  }

  return (
    <span className="ck" style={{ position: 'relative', display: 'inline-flex' }} onClick={e => e.stopPropagation()}>
      {btn}
      {open && createPortal(
        <div ref={menuRef} role="menu" className="ck-menu" onClick={e => e.stopPropagation()}
          style={pos
            ? { top: pos.top, left: pos.left, transformOrigin: pos.origin }
            : { top: 0, left: 0, visibility: 'hidden' }}>
          {visible.map((it, i) => it.divider ? <hr key={i} /> : (
            <button key={i} type="button"
              role={it.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
              aria-checked={it.checked === undefined ? undefined : !!it.checked}
              aria-disabled={it.disabled || undefined} title={it.title || undefined}
              className={it.danger ? 'danger' : undefined}
              onClick={(e) => { e.stopPropagation(); if (it.disabled) return; setOpen(false); it.onClick(e); }}>
              {it.checked !== undefined
                ? <span className="tick">{it.checked && <CheckIcon size={15} />}</span>
                : it.icon && <it.icon size={15} />}
              {it.label}
            </button>
          ))}
          {footer && <div className="foot">{footer}</div>}
        </div>,
        document.body,
      )}
    </span>
  );
}
