/**
 * DiceTray.jsx
 *
 * The dice tray + physics overlay.
 *
 * ux-playbook round (step 7): the tray is a floating panel you can drag by its
 * grip or header (it remembers where you left it, per device), with Dice and
 * Macros tabs. Macros show as one list; they are still STORED as pages (the
 * server format is unchanged) but the pages are no longer shown. The macro
 * editor is a small window, and deleting a macro has Undo.
 *
 *   - The Dice button in the sheet's top bar toggles `open`.
 *   - Tapping a die adds it to a POOL (tap d6 ×3 → 3d6). A modifier stepper and
 *     a Roll button finish the throw; Clear resets.
 *   - Dice tumble on a fixed, click-through canvas; a floating card shows the
 *     per-die breakdown + total, then auto-dismisses.
 *   - The die set comes from the bundle's schema.dice.available, defaulting to
 *     the standard polyhedral set. A bundle may opt out entirely with
 *     schema.dice.enabled === false (the host hides the 🎲 in that case).
 *
 * Not here yet (Phase 3): the per-character roll log + its sidecar endpoints.
 */

import React, { useEffect, useRef, useState, useCallback, useImperativeHandle, forwardRef } from 'react';
import { createPortal } from 'react-dom';
import DiceBox from '@3d-dice/dice-box';
import { DIE_ICONS } from './shared/DiceFaces';
import { PencilIcon, PlusIcon, XIcon, TrashIcon } from './shared/Icons';
import Dialog from './shared/Dialog';
import { parseNotation, evaluateGroup, parseMultiRoll } from './diceParser';

const ASSET_PATH   = '/assets/dice-box/';
const DEFAULT_DICE = ['d4', 'd6', 'd8', 'd10', 'd12', 'd20', 'd100'];

// Responsive die size. dice-box's apparent die size depends on canvas size and
// `scale` together — a bigger canvas spreads the same scale smaller — so we grow
// scale with the screen's short side.
//
// Size also controls EDGE CLEARANCE: dice collide with invisible walls at the
// canvas edges, and a large die resting against a wall pokes past the camera's
// view and clips. Smaller dice settle in-frame even at the edges. So the floor
// is deliberately low (phones get smaller dice with room to spare) while large
// screens still get big, readable dice. SCALE_DIVISOR is the knob to tune
// (smaller = bigger dice); a future per-user preference will multiply on top.
const SCALE_DIVISOR = 120;
const SCALE_MIN = 5;
const SCALE_MAX = 14;
const USER_SCALE_MULT = { 1: 0.55, 2: 0.75, 3: 1.0, 4: 1.35, 5: 1.7 };
function computeScale(userPref = 3) {
  const short = Math.min(window.innerWidth, window.innerHeight);
  const base  = Math.max(SCALE_MIN, Math.min(SCALE_MAX, Math.round(short / SCALE_DIVISOR)));
  const mult  = USER_SCALE_MULT[userPref] ?? 1.0;
  return Math.max(SCALE_MIN, Math.min(SCALE_MAX, Math.round(base * mult)));
}

// How long settled dice stay on screen before they fade away on their own.
// Tune to taste (set to 0 to disable auto-removal). A future per-user/admin
// preference can override this.
const DICE_AUTOREMOVE_MS = 30000;
// Fade-out duration when dice are removed (close / Clear / auto-timeout).
const FADE_MS = 600;
// Fallback dice tint if the theme accent can't be read.
const DEFAULT_DICE_COLOR = '#b1402f';

// ── Macro pages ────────────────────────────────────────────────────────────
// Macros are stored as pages ({ macros: [...] }[]) — that's the server format.
// The tray shows them as ONE list; a new macro goes on the last page with room,
// or a new page. These ceilings mirror the server's (MACROS_PER_PAGE_MAX /
// MACRO_PAGES_MAX / MACRO_NAME_MAX in server.js) — keep the pairs in step.
const MACROS_PER_PAGE_MAX = 12;
const MACRO_PAGES_MAX     = 10;
const MACRO_NAME_MAX      = 40;

// Where the tray sits. Kept in this browser only: a phone and a laptop want
// different spots. null = the default corner (CSS decides).
const POS_KEY = 'ck-dice-pos';
const BAR_H = 56;          // the sheet's top bar; the tray stays below it
function readPos() {
  try { const p = JSON.parse(localStorage.getItem(POS_KEY)); return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null; }
  catch { return null; }
}
function clampPos(x, y, el) {
  const m = 8, w = el.offsetWidth, h = el.offsetHeight;
  return {
    x: Math.round(Math.min(Math.max(m, x), window.innerWidth - w - m)),
    y: Math.round(Math.min(Math.max(BAR_H + 4, y), window.innerHeight - h - m)),
  };
}

// Client-side id for React keys only — the server re-mints anything that isn't
// a plain token, so this is never security-bearing.
function macroId() {
  return Math.random().toString(36).slice(2, 10);
}

// Dice follow the USER's selected app theme, not the bundle. applyTheme() writes
// the chosen preset's accent onto :root as --accent (Tavern gold, Arcane purple,
// Ember orange, …); read that live so the dice match the chrome the user picked.
function getThemeColor() {
  if (typeof document === 'undefined') return DEFAULT_DICE_COLOR;
  const v = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  return v || DEFAULT_DICE_COLOR;
}

const DiceTray = forwardRef(function DiceTray(
  { open, onClose, sheetId, characterId, diceScale = 3, onAvailabilityChange, onRollLogged, showNote, withUndo },
  ref
) {
  const boxRef    = useRef(null);              // live DiceBox instance
  const scaleRef  = useRef(computeScale(diceScale));    // current scale (avoids re-render churn)
  const colorRef  = useRef(getThemeColor()); // current dice tint (user theme --accent)
  const removeRef = useRef(null);              // auto-remove timer handle

  const [availableDice, setAvailableDice] = useState(DEFAULT_DICE);
  const [pool,          setPool]          = useState({});   // { d6: 3, d20: 1 }
  const [modifier,      setModifier]      = useState(0);
  const [rolling,       setRolling]       = useState(false);
  const [result,        setResult]        = useState(null); // { groups, modifier, total }

  // ── Macro state ────────────────────────────────────────────────────────────
  const [macroPages, setMacroPages] = useState([{ macros: [] }]);
  const macroPagesRef = useRef(macroPages);
  macroPagesRef.current = macroPages;
  const [tab,        setTab]        = useState('dice');   // 'dice' | 'macros'
  // The macro window: { pageIdx, macroIdx (null = new), name, notation, orig, error, warn }
  const [editor,     setEditor]     = useState(null);

  // Tray position (see readPos). Applied straight to the element while dragging
  // so a drag doesn't re-render the whole tray on every pointer move.
  const trayRef = useRef(null);
  const posRef  = useRef(readPos());
  const dragRef = useRef(null);
  const [moving, setMoving] = useState(false);

  // ── Init the physics box ───────────────────────────────────────────────────
  const initBox = useCallback((scale) => {
    const mount = document.getElementById('dice-box');
    if (!mount) return;
    mount.innerHTML = '';                     // clean any prior canvas
    colorRef.current = getThemeColor();       // match the user's current theme
    const box = new DiceBox('#dice-box', {
      assetPath: ASSET_PATH,
      theme: 'default',
      themeColor: colorRef.current,   // dice tint = user theme accent (--accent)
      scale,
    });

    // dice-box builds its physics world from the CANVAS's clientWidth/clientHeight
    // (verified in the 1.1.4 source), and the canvas it creates has no CSS size —
    // so it sits at the <canvas> default of 300×150 and pens the dice into a
    // corner. The canvas is created synchronously in the constructor and exposed
    // as box.canvas, so size it to fill the (full-screen) container BEFORE init()
    // reads it.
    if (box.canvas) {
      box.canvas.style.width   = '100%';
      box.canvas.style.height  = '100%';
      box.canvas.style.display = 'block';
    }

    box.init()
      .then(() => {
        boxRef.current = box;
        // init() registers a window-resize listener (resizeWorld) that re-reads
        // the canvas size. Nudge it once layout has settled, as insurance.
        requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
        setTimeout(() => window.dispatchEvent(new Event('resize')), 300);
      })
      .catch((e) => console.error('[dice] init failed:', e));
  }, []);

  // ── Init the physics box on mount and whenever the user's dice-size
  // preference changes. Previously this was two separate effects (one
  // mount-only, one for diceScale) which both fired on mount and raced —
  // the loser's canvas would get yanked from the DOM mid-init but its
  // box.init() promise would still resolve and clobber boxRef.current,
  // leaving us holding an orphan DiceBox whose canvas no longer exists.
  // One effect, one init.
  useEffect(() => {
    const next = computeScale(diceScale);
    scaleRef.current = next;
    boxRef.current = null;
    initBox(next);
    return () => {
      boxRef.current = null;
      if (removeRef.current) { clearTimeout(removeRef.current); removeRef.current = null; }
      const mount = document.getElementById('dice-box');
      if (mount) mount.innerHTML = '';
    };
  }, [diceScale, initBox]);

  // ── Re-scale (and re-init) on resize / rotation, debounced ─────────────────
  useEffect(() => {
    let t;
    const onResize = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        // If a roll is currently animating, skip this re-init. iOS keyboard
        // pop-ups fire `resize` and a mid-roll re-init nukes boxRef, causing
        // the in-flight box.roll() to resolve with no values (total = 0). The
        // next resize after the roll finishes will pick up the new scale.
        if (rolling) return;
        const next = computeScale(diceScale);
        if (next === scaleRef.current) return;
        scaleRef.current = next;
        boxRef.current = null;
        initBox(next);
      }, 250);
    };
    window.addEventListener('resize', onResize);
    return () => { window.removeEventListener('resize', onResize); clearTimeout(t); };
  }, [initBox, diceScale, rolling]);

  // ── Read the bundle's dice config (default to the standard set) ────────────
  useEffect(() => {
    if (!sheetId) return undefined;
    let cancelled = false;
    fetch(`/api/sheets/${sheetId}/schema`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((schema) => {
        if (cancelled || !schema) return;
        const cfg = schema.dice;
        if (cfg?.enabled === false) {
          onAvailabilityChange?.(false);      // host hides the 🎲
          return;
        }
        onAvailabilityChange?.(true);
        setAvailableDice(cfg?.available?.length ? cfg.available : DEFAULT_DICE);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [sheetId, onAvailabilityChange]);

  // ── Load this character's macro pages ──────────────────────────────────────
  // Raw fetch with credentials, matching this file's existing convention (the
  // schema fetch above and logRoll below) rather than introducing an api.js
  // import for one more call. The global fetch interceptor in index.js attaches
  // the CSRF token, so the PUT in saveMacros is covered too.
  useEffect(() => {
    if (!characterId) return undefined;
    let cancelled = false;
    fetch(`/api/characters/${characterId}/macros`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((pages) => {
        if (cancelled || !Array.isArray(pages)) return;
        // Never drop below one page — an empty array from a character that has
        // never saved macros would otherwise leave the pager with nothing to
        // show and no way to add the first page.
        setMacroPages(pages.length ? pages : [{ macros: [] }]);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [characterId]);

  // Whole-tree save. Optimistic: state is already updated by the caller, so a
  // failed write only costs the last edit (and logs) rather than reverting the
  // UI under the user's hands mid-edit.
  const saveCount = useRef(0);   // lets a macro Undo tell whether a save went out meanwhile
  const saveMacros = useCallback((pages) => {
    if (!characterId) return Promise.resolve(false);
    saveCount.current += 1;
    return fetch(`/api/characters/${characterId}/macros`, {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pages }),
    })
      .then((r) => r.ok)
      .catch((e) => { console.error('[dice] macro save failed:', e); return false; });
  }, [characterId]);

  // Single mutation path for the macro tree: apply, then persist. Every caller
  // (add / edit / delete / page add / page remove) goes through this so no code
  // path can change macros in state and forget to write them.
  // Pages are invisible now, so an emptied page is dropped rather than kept as
  // a gap (always at least one page, so there's somewhere to add to).
  const commitMacros = useCallback((next) => {
    const kept = next.filter((pg) => pg.macros.length);
    const pages = kept.length ? kept : [{ macros: [] }];
    setMacroPages(pages);
    saveMacros(pages);
  }, [saveMacros]);

  // ── Escape: from the inside out ────────────────────────────────────────────
  // A window (the macro editor, Files), a menu or the roll log handles its own
  // Esc first; only when none is open does Esc reach the tray. Then it clears
  // the result card first, and closes the tray on the next press.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || editor) return;
      if (document.querySelector('.ck-dlg, .ck-fv, .ck-menu, .ck-rl.open')) return;
      if (result) setResult(null);
      else onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, editor, result]);

  // ── Remove dice with a fade (used by close, Clear, and auto-timeout) ───────
  // dice-box's clear() is instant; to fade, we transition the canvas opacity to
  // 0, then clear and reset opacity so the next throw shows immediately.
  const fadeAndClear = useCallback(() => {
    if (removeRef.current) { clearTimeout(removeRef.current); removeRef.current = null; }
    const mount = document.getElementById('dice-box');
    if (!mount) { boxRef.current?.clear(); return; }
    mount.style.transition = `opacity ${FADE_MS}ms ease`;
    mount.style.opacity = '0';
    window.setTimeout(() => {
      boxRef.current?.clear();
      mount.style.transition = 'none';
      mount.style.opacity = '1';
    }, FADE_MS);
  }, []);

  // ── Clear the table when the drawer closes ─────────────────────────────────
  useEffect(() => {
    if (open) return;
    fadeAndClear();
    setResult(null);
  }, [open, fadeAndClear]);

  // ── Auto-dismiss the floating result ───────────────────────────────────────
  useEffect(() => {
    if (!result) return undefined;
    const t = setTimeout(() => setResult(null), 5000);
    return () => clearTimeout(t);
  }, [result]);

  // ── Pool helpers ───────────────────────────────────────────────────────────
  const addDie    = (d) => setPool((p) => ({ ...p, [d]: (p[d] || 0) + 1 }));
  const clearPool = () => { setPool({}); setModifier(0); setResult(null); fadeAndClear(); };
  const poolCount = Object.values(pool).reduce((a, b) => a + b, 0);

  // Human-readable assembly, e.g. "3d6 + 1d20 + 2"
  const notationLabel = [
    ...Object.entries(pool).map(([d, n]) => `${n}${d}`),
    modifier ? (modifier > 0 ? `+${modifier}` : `${modifier}`) : null,
  ].filter(Boolean).join(' + ');

  // ── Persist the roll to the per-character log (fire-and-forget) ───────────
  // A direct fetch with credentials, not the api.js wrapper — DiceTray has no
  // api.js import today and this keeps the file's own existing convention
  // (see the schema fetch above) rather than introducing a second one.
  //
  // `segments` is included only for multi-roll command-bar rolls so RollLog can
  // render per-segment totals; single rolls omit it for a leaner sidecar file.
  const logRoll = useCallback((groups, mod, total, label, segments) => {
    if (!characterId) return;
    const body = { dice: groups, modifier: mod, total, source: label || '' };
    if (segments && segments.length > 1) body.segments = segments;
    fetch(`/api/characters/${characterId}/rolls`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((rolls) => { if (rolls) onRollLogged?.(rolls); })
      .catch((e) => console.error('[dice] roll log failed:', e));
  }, [characterId, onRollLogged]);

  // ── Roll ───────────────────────────────────────────────────────────────────
  const roll = useCallback(async () => {
    const box = boxRef.current;
    if (!box || poolCount === 0 || rolling) return;
    setRolling(true);
    setResult(null);
    try {
      // Cancel any pending auto-remove and make the table fully visible (in case
      // a previous fade was mid-flight) before the new throw.
      if (removeRef.current) { clearTimeout(removeRef.current); removeRef.current = null; }
      const mount = document.getElementById('dice-box');
      if (mount) { mount.style.transition = 'none'; mount.style.opacity = '1'; }

      // Keep dice matching the user's current theme — if they switched themes
      // since the last roll, recolor before throwing (updateConfig is live).
      const themeColor = getThemeColor();
      if (themeColor !== colorRef.current) {
        colorRef.current = themeColor;
        try { await box.updateConfig?.({ themeColor }); } catch { /* non-fatal */ }
      }

      box.clear();
      // Pass an array of per-die-type notations — avoids parser edge cases with
      // a single combined "+" string and still returns one flat results array.
      const groupsNotation = Object.entries(pool).map(([d, n]) => `${n}${d}`);
      const rolled = await box.roll(groupsNotation);

      // rolled: array of die results. Group values by die type for display and
      // sum everything; the modifier is applied here in JS (not in the dice-box
      // notation) so we keep full control of the breakdown and total.
      const groups = {};
      let sum = 0;
      for (const r of rolled) {
        const sides = r.sides ?? parseInt(String(r.dieType || '').replace(/\D/g, ''), 10);
        const key   = `d${sides}`;
        (groups[key] = groups[key] || []).push(r.value);
        sum += r.value;
      }
      const total = sum + modifier;
      setResult({ groups, modifier, total });
      logRoll(groups, modifier, total);

      // Auto-remove the dice after the timeout (fades them out).
      if (DICE_AUTOREMOVE_MS > 0) {
        removeRef.current = setTimeout(fadeAndClear, DICE_AUTOREMOVE_MS);
      }
    } catch (e) {
      console.error('[dice] roll failed:', e);
    } finally {
      setRolling(false);
    }
  }, [pool, poolCount, modifier, rolling, fadeAndClear, logRoll]);

  // ── Command-bar roll (notation string) ────────────────────────────────────
  // Called from RollLog via the ref. Parses the notation, sends the base dice
  // pool to the physics engine for visuals, then applies result modifiers
  // (keep/drop, successes, explode, …) in JS via diceParser.evaluateGroup().
  //
  // Supports "/" to roll multiple independent pools: "1d6x/1d8+2" rolls each
  // segment separately and shows both totals in the result card.
  //
  // Falls back to pure-JS values (no animation) when the box isn't ready yet —
  // math and logging still work either way.
  // `sourceLabel` is optional and used only by macro buttons: the roll log then
  // reads "Sword Attack" instead of "2d6+3", which is the whole point of naming
  // a macro. The notation is still shown on the result card beside the name, so
  // nothing is hidden — you can always see what a macro actually rolled.
  const rollFromNotation = useCallback(async (notationStr, sourceLabel) => {
    if (rolling) return { error: 'A roll is already in progress' };

    // Parse — detect single vs multi-roll (/ separator)
    let segments;
    try {
      segments = parseMultiRoll(notationStr);
    } catch (e) {
      return { error: e.message };
    }

    setRolling(true);
    setResult(null);

    try {
      const box = boxRef.current;

      // ── Phase 1: collect all dice across every segment for the engine ────
      // We send one combined roll to the physics engine (all base dice from all
      // segments together) so they all tumble at once visually, then split the
      // results back out by segment.
      //
      // Each segment's groups are flattened into a sequential physics list;
      // we remember the slice sizes so we can reconstruct per-segment raw values.
      const allGroups = segments.flatMap(s => s.parsed.groups);
      let rawByGroupFlat; // [{ sides, values[] }] parallel to allGroups

      if (box) {
        if (removeRef.current) { clearTimeout(removeRef.current); removeRef.current = null; }
        const mount = document.getElementById('dice-box');
        if (mount) { mount.style.transition = 'none'; mount.style.opacity = '1'; }

        const themeColor = getThemeColor();
        if (themeColor !== colorRef.current) {
          colorRef.current = themeColor;
          try { await box.updateConfig?.({ themeColor }); } catch { /* non-fatal */ }
        }

        box.clear();
        const physicsNotation = allGroups.map(g =>
          g.isFudge ? `${g.count}d6` : `${g.count}d${g.sides}`
        );
        const rolled = await box.roll(physicsNotation);

        const remaining = [...rolled];
        rawByGroupFlat = allGroups.map((g) => {
          const slice = remaining.splice(0, g.count);
          if (g.isFudge) {
            return { sides: 'F', values: slice.map(r => Math.floor((r.value - 1) / 2) - 1) };
          }
          return { sides: g.sides, values: slice.map(r => r.value) };
        });

        if (DICE_AUTOREMOVE_MS > 0) {
          removeRef.current = setTimeout(fadeAndClear, DICE_AUTOREMOVE_MS);
        }
      } else {
        // No physics box — generate in JS.
        rawByGroupFlat = allGroups.map(g => ({
          sides:  g.sides,
          values: Array.from({ length: g.count }, () =>
            g.isFudge
              ? Math.floor(Math.random() * 3) - 1
              : Math.floor(Math.random() * g.sides) + 1
          ),
        }));
      }

      // ── Phase 2: apply modifiers per segment ─────────────────────────────
      // Walk rawByGroupFlat in order, consuming entries for each segment.
      // After evaluating, if explode added extra dice we call box.add() so
      // those extra rolls appear on the physics table too.
      let flatIdx = 0;
      const segmentResults = segments.map((seg) => {
        const diceForSeg = {};
        let segTotal = seg.parsed.modifier;

        seg.parsed.groups.forEach((g) => {
          const raw = rawByGroupFlat[flatIdx++];
          const { values, total } = evaluateGroup(raw.values, raw.sides, g.modStr);
          const key = g.isFudge ? 'dF' : `d${g.sides}`;
          if (!diceForSeg[key]) diceForSeg[key] = [];
          diceForSeg[key].push(...values);
          segTotal += total;

          // If evaluateGroup produced more values than we gave it (explode
          // added dice), throw those extra ones on the physics table visually.
          const extraCount = values.length - raw.values.length;
          if (extraCount > 0 && box) {
            const extraNotation = g.isFudge ? `${extraCount}d6` : `${extraCount}d${g.sides}`;
            box.add(extraNotation).catch(() => {/* non-fatal */});
          }
        });

        return { notation: seg.notation, dice: diceForSeg, modifier: seg.parsed.modifier, total: segTotal };
      });

      // For logging: combine all dice into one entry (multi-roll logged as one
      // row with the full notation as source, totals shown in the label).
      const combinedDice = {};
      for (const seg of segmentResults) {
        for (const [k, v] of Object.entries(seg.dice)) {
          if (!combinedDice[k]) combinedDice[k] = [];
          combinedDice[k].push(...v);
        }
      }
      const grandTotal = segmentResults.reduce((a, s) => a + s.total, 0);

      setResult({
        segments:  segmentResults,           // array when multi-roll
        groups:    combinedDice,             // flat dict for single-roll compat
        modifier:  segments.length === 1 ? segments[0].parsed.modifier : 0,
        total:     grandTotal,
        label:     sourceLabel || '',        // macro name, if any
        notation:  notationStr,               // what was rolled, always shown
        isMulti:   segments.length > 1,
      });
      logRoll(
        combinedDice,
        segments.length === 1 ? segments[0].parsed.modifier : 0,
        grandTotal,
        sourceLabel || notationStr,
        // Pass segment data for multi-rolls so the log can show per-segment
        // totals; logRoll itself drops this when segments.length <= 1.
        segmentResults,
      );

      return { total: grandTotal };
    } catch (e) {
      console.error('[dice] command roll failed:', e);
      return { error: e.message };
    } finally {
      setRolling(false);
    }
  }, [rolling, fadeAndClear, logRoll]);

  // ── Macro actions ──────────────────────────────────────────────────────────
  // One flat list for the tray; each item remembers where it lives in the pages.
  const macroList = macroPages.flatMap((pg, pageIdx) => pg.macros.map((m, macroIdx) => ({ ...m, pageIdx, macroIdx })));
  const roomPage = macroPages.findIndex((pg) => pg.macros.length < MACROS_PER_PAGE_MAX);
  const canAddMacro = roomPage >= 0 || macroPages.length < MACRO_PAGES_MAX;

  const openEditor = (m) => setEditor(m
    ? { pageIdx: m.pageIdx, macroIdx: m.macroIdx, name: m.name, notation: m.notation, orig: `${m.name}|${m.notation}`, error: '' }
    : { pageIdx: null, macroIdx: null, name: '', notation: '', orig: '|', error: '' });

  // Close the macro window. Esc, × and a click outside never drop typed changes.
  const closeEditor = (force) => {
    if (!editor) return;
    if (!force && `${editor.name}|${editor.notation}` !== editor.orig) { setEditor({ ...editor, warn: true }); return; }
    setEditor(null);
  };

  const saveEditor = () => {
    if (!editor) return;
    const name     = editor.name.trim().slice(0, MACRO_NAME_MAX);
    const notation = editor.notation.trim();
    if (!notation) { setEditor({ ...editor, error: 'Type the dice to roll, like 1d8+1d6.' }); return; }
    // Validate through the SAME parser the roll uses, so a macro that saves is a
    // macro that rolls.
    try {
      parseMultiRoll(notation);
    } catch (e) {
      setEditor({ ...editor, error: e.message });
      return;
    }
    let next;
    if (editor.macroIdx === null) {
      const item = { id: macroId(), name: name || notation, notation };
      next = roomPage >= 0
        ? macroPages.map((pg, i) => (i === roomPage ? { ...pg, macros: [...pg.macros, item] } : pg))
        : [...macroPages, { macros: [item] }];
    } else {
      next = macroPages.map((pg, i) => {
        if (i !== editor.pageIdx) return pg;
        const macros = [...pg.macros];
        macros[editor.macroIdx] = { ...macros[editor.macroIdx], name: name || notation, notation };
        return { ...pg, macros };
      });
    }
    commitMacros(next);
    setEditor(null);
  };

  // Delete with Undo: the macro leaves the list now, the save waits for the
  // note to go. Both steps work on the CURRENT list (not a snapshot), so an
  // edit made in those 5 seconds isn't lost.
  const deleteMacro = () => {
    if (!editor || editor.macroIdx === null) return;
    const { pageIdx, macroIdx } = editor;
    const item = macroPages[pageIdx]?.macros[macroIdx];
    if (!item) return;
    setEditor(null);
    const without = (pages) => pages.map((pg) => ({ ...pg, macros: pg.macros.filter((m) => m !== item && m.id !== item.id) }));
    let savesAtDelete = 0;
    const apply = () => { savesAtDelete = saveCount.current; setMacroPages((pages) => without(pages)); };
    // Undo puts the macro back. Nothing needs sending unless another macro
    // change was saved in the meantime (that save left this one out).
    const revert = () => {
      const pages = macroPagesRef.current.map((pg) => ({ ...pg, macros: [...pg.macros] }));
      const pg = pages[Math.min(pageIdx, pages.length - 1)] || (pages[0] = { macros: [] });
      if (!pg.macros.some((m) => m.id === item.id)) pg.macros.splice(Math.min(macroIdx, pg.macros.length), 0, item);
      if (saveCount.current !== savesAtDelete) commitMacros(pages);
      else setMacroPages(pages);
    };
    if (withUndo) {
      withUndo(`Deleted ${item.name}`, {
        apply, revert,
        commit: () => {
          const kept = macroPagesRef.current.filter((pg) => pg.macros.length);
          return saveMacros(kept.length ? kept : [{ macros: [] }]);
        },
        failText: "Couldn't delete that macro. It's back.",
      });
    } else {
      commitMacros(without(macroPages));
    }
  };

  // Expose rollFromNotation to CharacterSheet via the forwarded ref.
  // CharacterSheet passes it down to RollLog as onRollCommand.
  useImperativeHandle(ref, () => ({ rollFromNotation }), [rollFromNotation]);

  // ── Moving the tray ────────────────────────────────────────────────────────
  // Drag the grip or the header (not its buttons). preventDefault on
  // pointerdown matters: without it the browser starts a text selection or its
  // own drag under the pointer and cancels ours after a few pixels.
  const place = useCallback(() => {
    const el = trayRef.current, p = posRef.current;
    if (!el || !p) return;
    const c = clampPos(p.x, p.y, el);
    Object.assign(el.style, { left: `${c.x}px`, top: `${c.y}px`, right: 'auto', bottom: 'auto' });
  }, []);
  useEffect(() => { if (open) place(); }, [open, tab, place]);
  useEffect(() => {
    const onResize = () => place();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [place]);

  const onGrabDown = (e) => {
    if (e.button > 0 || e.target.closest('button:not([data-grab])')) return;
    const el = trayRef.current; if (!el) return;
    e.preventDefault();
    const r = el.getBoundingClientRect();
    dragRef.current = { dx: e.clientX - r.left, dy: e.clientY - r.top, sx: e.clientX, sy: e.clientY, id: e.pointerId, moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onGrabMove = (e) => {
    const d = dragRef.current, el = trayRef.current;
    if (!d || !el || e.pointerId !== d.id) return;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return;   // a tap is not a drag
    if (!d.moved) { d.moved = true; setMoving(true); }
    posRef.current = clampPos(e.clientX - d.dx, e.clientY - d.dy, el);
    place();
  };
  const onGrabEnd = (e) => {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.id) return;
    dragRef.current = null;
    if (d.moved) {
      setMoving(false);
      try { localStorage.setItem(POS_KEY, JSON.stringify(posRef.current)); } catch { /* private mode */ }
    }
  };
  // Arrow keys on the grip move the tray (Shift = bigger steps).
  const onGripKey = (e) => {
    const step = e.shiftKey ? 48 : 16;
    const k = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    const el = trayRef.current;
    if (!k || !el) return;
    e.preventDefault();
    const r = el.getBoundingClientRect();
    posRef.current = clampPos(r.left + k[0], r.top + k[1], el);
    place();
    try { localStorage.setItem(POS_KEY, JSON.stringify(posRef.current)); } catch { /* private mode */ }
  };
  const grab = { onPointerDown: onGrabDown, onPointerMove: onGrabMove, onPointerUp: onGrabEnd, onPointerCancel: onGrabEnd };

  const diceLine = (dice, mod, size = 16) => (
    <div className="ck-dice">
      {Object.entries(dice || {})
        .sort((a, b) => parseInt(a[0].slice(1), 10) - parseInt(b[0].slice(1), 10))
        .map(([d, vals]) => {
          const Glyph = DIE_ICONS[d];
          return <span key={d} title={d}>{Glyph ? <Glyph size={size} /> : d}{vals.join(', ')}</span>;
        })}
      {mod ? <span>{mod > 0 ? '+' : '−'}{Math.abs(mod)}</span> : null}
    </div>
  );

  const poolLabel = [
    ...availableDice.filter((d) => pool[d]).map((d) => `${pool[d]}${d}`),
    ...Object.keys(pool).filter((d) => pool[d] && !availableDice.includes(d)).map((d) => `${pool[d]}${d}`),
  ].join(' + ') + (poolCount && modifier ? (modifier > 0 ? ` + ${modifier}` : ` − ${-modifier}`) : '');

  // Portal the entire overlay to document.body. .sheet-root sets
  // container-type: inline-size, which makes it a containing block for fixed
  // descendants and (on iOS Safari) lets a fixed WebGL canvas in the same
  // subtree disrupt the sheet's container-query layout. Rendering to body keeps
  // the dice fully outside that context — the same fix InfoButton uses.
  return createPortal(
    <>
      {/* Physics overlay — always mounted, full-screen, click-through. */}
      <div id="dice-box" aria-hidden="true"
        style={{ position: 'fixed', inset: 0, zIndex: 2000, pointerEvents: 'none' }} />

      {open && (
        <div ref={trayRef} className={'ck-dt ck' + (moving ? ' moving' : '')} role="dialog" aria-label="Dice">
          <div className="ck-dt-grip" data-grab tabIndex={0} role="button" title="Drag to move"
            aria-label="Move the dice tray. Arrow keys move it." onKeyDown={onGripKey} {...grab} />
          <div className="ck-dt-h" data-grab {...grab}>
            <span className="ck-seg" role="tablist">
              <button type="button" role="tab" aria-selected={tab === 'dice'} aria-pressed={tab === 'dice'} onClick={() => setTab('dice')}>Dice</button>
              <button type="button" role="tab" aria-selected={tab === 'macros'} aria-pressed={tab === 'macros'} onClick={() => setTab('macros')}>Macros</button>
            </span>
            <button type="button" className="ck-icon-btn" onClick={onClose} aria-label="Close dice" title="Close">
              <XIcon size={16} />
            </button>
          </div>

          {tab === 'dice' ? (
            <>
              <div className="ck-dt-dice">
                {availableDice.map((d) => {
                  const count = pool[d] || 0;
                  const Glyph = DIE_ICONS[d];
                  return (
                    <button key={d} type="button" className={'ck-die' + (count ? ' on' : '')} onClick={() => addDie(d)}
                      title={d} aria-label={`Add a ${d}`}>
                      {Glyph ? <Glyph size={30} /> : <span className="num">{d}</span>}
                      {count > 0 && <span className="n">{count}</span>}
                    </button>
                  );
                })}
              </div>
              <div className="ck-dt-mod">
                <span className="l">Modifier</span>
                <button type="button" className="ck-icon-btn" onClick={() => setModifier((m) => m - 1)} aria-label="Lower the modifier">−</button>
                <span className="v">{modifier > 0 ? `+${modifier}` : modifier}</span>
                <button type="button" className="ck-icon-btn" onClick={() => setModifier((m) => m + 1)} aria-label="Raise the modifier">+</button>
              </div>
              <div className="ck-dt-pool">{poolCount ? <code>{poolLabel}</code> : 'Tap dice to add them'}</div>
              <div className="ck-dt-act">
                {(poolCount > 0 || modifier !== 0) && <button type="button" className="ck-ghost" onClick={clearPool}>Clear</button>}
                <button type="button" className="ck-primary" onClick={roll} disabled={poolCount === 0 || rolling}>
                  {rolling ? 'Rolling…' : 'Roll'}
                </button>
              </div>
            </>
          ) : (
            <>
              {macroList.length ? (
                <div className="ck-dt-ms">
                  {macroList.map((m) => (
                    <div key={m.id || `${m.pageIdx}-${m.macroIdx}`} className="ck-dt-m">
                      <button type="button" className="go" onClick={() => rollFromNotation(m.notation, m.name)} disabled={rolling}
                        title={`Roll ${m.name}`}>
                        <span className="t">{m.name}</span>
                        <code>{m.notation}</code>
                      </button>
                      <button type="button" className="ck-icon-btn" onClick={() => openEditor(m)} aria-label={`Edit ${m.name}`} title="Edit">
                        <PencilIcon size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="ck-dt-empty">No macros yet. A macro is a roll you use often, like a weapon attack.</p>
              )}
              <button type="button" className="ck-ghost new" onClick={() => openEditor(null)} disabled={!canAddMacro}
                title={canAddMacro ? undefined : 'That is the most macros a character can have.'}>
                <PlusIcon size={14} />New macro
              </button>
            </>
          )}
        </div>
      )}

      {/* The macro window. */}
      {editor && (
        <Dialog title={editor.macroIdx === null ? 'New macro' : 'Edit macro'} size="sm" onClose={() => closeEditor()}
          footer={<>
            {editor.warn && <span className="hint">You have changes here. Use Cancel to drop them.</span>}
            {editor.macroIdx !== null && !editor.warn && (
              <button type="button" className="ck-ghost quiet-danger" style={{ marginRight: 'auto' }} onClick={deleteMacro}>
                <TrashIcon size={14} />Delete
              </button>
            )}
            <button type="button" className="ck-ghost" onClick={() => closeEditor(true)}>Cancel</button>
            <button type="button" className="ck-primary" onClick={saveEditor} disabled={!editor.notation.trim()}>Save</button>
          </>}>
          <div className="ck-dt-form">
            <label className="ck-lbl" htmlFor="mc-name">Name</label>
            <div className="ck-field">
              <input id="mc-name" autoFocus autoComplete="off" maxLength={MACRO_NAME_MAX} placeholder="Like Sword attack"
                value={editor.name}
                onChange={(e) => setEditor({ ...editor, name: e.target.value, warn: false })}
                onKeyDown={(e) => { if (e.key === 'Enter') saveEditor(); }} />
            </div>
            <label className="ck-lbl" htmlFor="mc-not">Dice to roll</label>
            <div className="ck-field mono">
              <input id="mc-not" autoComplete="off" spellCheck={false} autoCapitalize="off" placeholder="1d8+1d6"
                value={editor.notation}
                onChange={(e) => setEditor({ ...editor, notation: e.target.value, error: '', warn: false })}
                onKeyDown={(e) => { if (e.key === 'Enter') saveEditor(); }} />
            </div>
            {editor.error
              ? <p className="ck-err">{editor.error}</p>
              : <p className="ck-hint">Any roll the roll log understands, like 2d6+3.</p>}
          </div>
        </Dialog>
      )}

      {/* The result card, near where the dice land. */}
      {result && (
        <div className="ck-roll ck" role="status" onClick={() => setResult(null)} title="Click to dismiss">
          {result.label && <div className="lbl">{result.label}</div>}
          {result.isMulti ? (
            <div className="segs">
              {result.segments.map((seg, i) => (
                <div key={i} className="seg">
                  <code>{seg.notation}</code>
                  <div className="tot">{seg.total}</div>
                  {diceLine(seg.dice, seg.modifier, 14)}
                </div>
              ))}
            </div>
          ) : (
            <>
              <div className="tot">{result.total}</div>
              {diceLine(result.groups, result.modifier)}
            </>
          )}
          {result.notation && !result.isMulti && <code className="not">{result.notation}</code>}
        </div>
      )}
    </>,
    document.body
  );
});

export default DiceTray;
