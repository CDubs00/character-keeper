/**
 * RollLog.jsx
 *
 * Side panel showing this character's dice roll history (newest first), with
 * a box to type any roll. ux-playbook round (step 7): plain panel, the help is
 * a list of tap-to-use examples under the box, and Esc closes from the inside
 * out (help first, then the panel).
 *
 * Purely presentational — CharacterSheet owns the `rolls` array
 * (fetched once on load, then kept current as DiceTray reports each new
 * roll via onRollLogged), so this component never fetches on its own.
 *
 * `source` is rendered when present but is empty for every roll today; it's
 * reserved for a future "roll from this field" trigger (e.g. a Sword Attack
 * button on the sheet) to label an entry without any storage change.
 */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DIE_ICONS } from './DiceFaces';
import { XIcon, InfoIcon } from './Icons';

function formatTime(iso) {
  try {
    const date = new Date(iso);
    const now = new Date();

    const isToday =
      date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth() &&
      date.getDate() === now.getDate();

    if (isToday) {
      return date.toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
      });
    }

    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');

    const time = date.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });

    return `${yyyy}.${mm}.${dd} ${time}`;
  } catch {
    return '';
  }
}

// ── Notation help content ──────────────────────────────────────────────────────
// One source of truth for what the popup teaches.  Each row is { syntax, label,
// example } so the popup can render a tight three-column layout AND let the
// user click an example to populate the command input.
const NOTATION_HELP_SECTIONS = [
  {
    heading: 'Keep or drop',
    rows: [
      { syntax: 'khN', label: 'Keep highest',  example: '2d20kh1+5' },
      { syntax: 'klN', label: 'Keep lowest',   example: '2d20kl1' },
      { syntax: 'dhN', label: 'Drop highest',  example: '4d6dh1' },
      { syntax: 'dlN', label: 'Drop lowest',   example: '4d6dl1' },
    ],
  },
  {
    heading: 'Reroll',
    rows: [
      { syntax: 'rN',  label: 'Reroll 1s once',           example: '4d6r1' },
      { syntax: 'rrN', label: 'Reroll 1s until none left', example: '4d6rr1' },
    ],
  },
  {
    heading: 'Explode',
    rows: [
      { syntax: 'x',  label: 'Explode on max',           example: '1d6x' },
      { syntax: 'xo', label: 'Explode on max once',      example: '5d10xo' },
      { syntax: 'xN', label: 'Explode up to 3 times',    example: '3d6x3' },
    ],
  },
  {
    heading: 'Successes',
    rows: [
      { syntax: 'cs>=N', label: 'Count successes',        example: '5d10cs>=8' },
      { syntax: 'cf<=N', label: 'Count failures',         example: '5d10cf1' },
      { syntax: 'df<=N', label: 'Subtract failures',      example: '5d10cs>=7df1' },
    ],
  },
  {
    heading: 'Bounds',
    rows: [
      { syntax: 'minN', label: 'Each die at least 2',     example: '3d6min2' },
      { syntax: 'maxN', label: 'Each die at most 5',       example: '3d6max5' },
    ],
  },
  {
    heading: 'Special',
    rows: [
      { syntax: 'dF',  label: 'Fate dice (−1, 0, +1)', example: '4dF' },
      { syntax: '/',   label: 'Roll separately',       example: '1d6x/1d6x' },
    ],
  },
];

// A roll's dice, each with its die face, then the modifier.
function DiceLine({ dice, modifier }) {
  return (
    <div className="ck-dice">
      {Object.entries(dice || {})
        .sort((a, b) => parseInt(a[0].slice(1), 10) - parseInt(b[0].slice(1), 10))
        .map(([die, vals]) => {
          const Glyph = DIE_ICONS[die];
          return <span key={die} title={die}>{Glyph ? <Glyph size={15} /> : die}{vals.join(', ')}</span>;
        })}
      {modifier ? <span>{modifier > 0 ? '+' : '−'}{Math.abs(modifier)}</span> : null}
    </div>
  );
}

// `source` is '' for the dice tray, a macro's name, or the notation typed in
// the box. Typed notation is shown as code; a name as plain text.
const looksLikeNotation = (s) => /^[\d\sdDfF+\-*/<>=khlrxocsmina!]+$/.test(s) && /\dd[\dF]/i.test(s);

export default function RollLog({ open, onClose, rolls, onRollCommand }) {
  const [cmd,      setCmd]      = useState('');
  const [cmdErr,   setCmdErr]   = useState('');
  const [cmdBusy,  setCmdBusy]  = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const inputRef = useRef(null);

  // Esc: the help closes first, then the panel. A window on top (Files, the
  // macro editor) handles its own Esc, so the log ignores it then.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('.ck-dlg, .ck-fv, .ck-menu')) return;
      e.preventDefault();
      if (helpOpen) { setHelpOpen(false); inputRef.current?.focus(); }
      else onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, helpOpen]);

  // Focus the box whenever the panel opens; close the help when it closes.
  useEffect(() => {
    if (!open) { setHelpOpen(false); return undefined; }
    if (!onRollCommand) return undefined;
    const t = setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 80);
    return () => clearTimeout(t);
  }, [open, onRollCommand]);

  const handleRollCommand = async () => {
    const notation = cmd.trim();
    if (!notation || cmdBusy || !onRollCommand) return;
    setCmdErr('');
    setCmdBusy(true);
    try {
      const result = await onRollCommand(notation);
      if (result?.error) setCmdErr(result.error);
      else setCmd('');
    } catch (e) {
      setCmdErr(e.message || "Couldn't roll that.");
    } finally {
      setCmdBusy(false);
      inputRef.current?.focus();
    }
  };

  // Tapping an example drops it into the box and closes the help, so you can
  // see what you're about to roll.
  const insertExample = (notation) => {
    setCmd(notation);
    setCmdErr('');
    setHelpOpen(false);
    inputRef.current?.focus();
  };

  return createPortal(
    <aside className={'ck-rl ck' + (open ? ' open' : '')} aria-label="Roll log" aria-hidden={!open}
      inert={open ? undefined : ''}>
      <div className="ck-dlg-h">
        <h2>Roll log</h2>
        <button type="button" className="ck-icon-btn" onClick={onClose} aria-label="Close roll log" title="Close">
          <XIcon size={18} />
        </button>
      </div>

      {onRollCommand && (
        <>
          <div className="ck-rl-cmd">
            <div className="ck-field">
              <input
                ref={inputRef}
                type="text"
                value={cmd}
                placeholder="Roll anything, like 4d6kh3"
                onChange={(e) => { setCmd(e.target.value); if (cmdErr) setCmdErr(''); }}
                onKeyDown={(e) => { if (e.key === 'Enter') handleRollCommand(); }}
                aria-label="Dice to roll"
                spellCheck={false}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
              />
              <button type="button" className="ck-icon-btn" onClick={() => setHelpOpen((o) => !o)}
                aria-expanded={helpOpen} aria-label="How to write dice" title="How to write dice">
                <InfoIcon size={15} />
              </button>
            </div>
            <button type="button" className="ck-primary" onClick={handleRollCommand} disabled={cmdBusy || !cmd.trim()}>
              {cmdBusy ? 'Rolling…' : 'Roll'}
            </button>
          </div>
          {cmdErr && <div className="ck-err">{cmdErr}</div>}
          {helpOpen && (
            <div className="ck-rl-help" role="region" aria-label="How to write dice">
              <div className="top">
                Type dice like <b>2d6+3</b>. Join with + for one total, or / for separate rolls. Tap an example to use it.
              </div>
              {NOTATION_HELP_SECTIONS.map((section) => (
                <React.Fragment key={section.heading}>
                  <h3>{section.heading}</h3>
                  {section.rows.map((row) => (
                    <button key={row.syntax + row.example} type="button" onClick={() => insertExample(row.example)}>
                      {row.label}<code>{row.example}</code>
                    </button>
                  ))}
                </React.Fragment>
              ))}
            </div>
          )}
        </>
      )}

      <div className="ck-rl-list">
        {rolls.length === 0 && <p className="ck-rl-empty">No rolls yet.</p>}
        {rolls.map((entry) => {
          const isMulti = Array.isArray(entry.segments) && entry.segments.length > 1;
          const src = entry.source && entry.source !== 'tray' ? entry.source : '';
          return (
            <div key={entry.id} className={'ck-rl-row' + (isMulti ? ' multi' : '')}>
              <div className="l">
                {isMulti ? (
                  entry.segments.map((seg, i) => (
                    <div key={i} className="seg">
                      <code>{seg.notation}</code>
                      <DiceLine dice={seg.dice} modifier={seg.modifier} />
                      <span className="st">{seg.total}</span>
                    </div>
                  ))
                ) : (
                  <DiceLine dice={entry.dice} modifier={entry.modifier} />
                )}
                <div className="meta">
                  {src && (looksLikeNotation(src) ? <code>{src}</code> : <span className="src">{src}</span>)}
                  <span>{formatTime(entry.rolledAt)}</span>
                </div>
              </div>
              {/* Multi-rolls show a total per part; one grand total would blur them. */}
              {!isMulti && <div className="tot">{entry.total}</div>}
            </div>
          );
        })}
      </div>
    </aside>,
    document.body
  );
}
