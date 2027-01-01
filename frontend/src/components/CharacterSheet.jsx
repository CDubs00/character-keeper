/**
 * CharacterSheet.jsx
 *
 * Shell that owns:
 *   - Character load + bundle verification
 *   - Autosave (debounced, uses stable ID always)
 *
 * Rename now lives on the Character page — the name field inside the sheet
 * is read-only (rendered via data-type="readonly-name" in the bundle).
 */

import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import SheetRenderer from './SheetRenderer';
import DiceTray from './DiceTray';
import RollLog from './shared/RollLog';
import FilesModal from './shared/FilesModal';
import { api } from '../api';
import { SwordsIcon, DiceIcon, FileIcon, LogIcon, ChevronLeftIcon, CheckIcon, WarnIcon } from './shared/Icons';
import useUndoNote from './shared/useUndoNote';

const AUTOSAVE_DELAY_MS = 800;

export default function CharacterSheet({ user }) {
  const { id }   = useParams();
  const navigate = useNavigate();

  const [char,      setChar]      = useState(null);
  const [bundle,    setBundle]    = useState(null);
  const [loading,   setLoading]   = useState(true);
  const { showNote, withUndo, el: noteEl } = useUndoNote();
  const [error,     setError]     = useState(null);   // { message, status } | null
  const [saveState, setSaveState] = useState('saved');

  const autosaveTimer = useRef(null);
  const pendingChar   = useRef(null);
  const diceRef       = useRef(null);   // exposes rollFromNotation to RollLog command bar

  const [diceOpen,      setDiceOpen]      = useState(false);
  const [diceAvailable, setDiceAvailable] = useState(true);  // hidden if a bundle opts out
  const [logOpen,       setLogOpen]       = useState(false);
  const [rolls,         setRolls]         = useState([]);    // this character's roll log
  const [filesOpen,           setFilesOpen]           = useState(false);
  const [attachmentsAllowed,  setAttachmentsAllowed]  = useState(false); // admin gate for the Files button

  // Whether the admin has enabled file attachments — gates the Files button so a
  // disabled instance doesn't show an entry point that 403s on use.
  useEffect(() => {
    api.getSettings().then(s => { if (s && !s.error) setAttachmentsAllowed(!!s.allowAttachments); }).catch(() => {});
  }, []);

  // ── Load character + verify bundle ────────────────────────────────────────
  useEffect(() => {
    setLoading(true);
    setError(null);
    Promise.all([
      api.getCharacter(id),
      // Roll log is non-critical to the sheet rendering — a flaky/failed fetch
      // here shouldn't block the character from loading, so it gets its own
      // catch instead of falling into the shared .catch below.
      api.getRolls(id).catch(() => []),
    ])
      .then(async ([charData, rollsData]) => {
        // api.getCharacter resolves to an { error, status } envelope when the
        // request failed (e.g. 403 Forbidden because this isn't our character,
        // or 404 because it's gone). We must NOT treat that as a character —
        // doing so is what produced the misleading "Sheet Not Found / Unknown
        // Sheet" screen, since the error object has no sheetId.
        if (charData?.error) {
          setError({ message: charData.error, status: charData.status });
          setLoading(false);
          return;
        }
        setChar(charData);
        setRolls(Array.isArray(rollsData) ? rollsData : []);

        // Verify the bundle is present — by sheetId, ignoring the admin-set
        // `enabled` flag. A disabled sheet still renders for existing
        // characters; only a truly missing registry entry should trip the
        // "Sheet Not Found" screen. The /info endpoint exists for exactly
        // this lookup so we don't have to consult the picker-friendly list.
        const info = await api.getSheetInfo(charData.sheetId);
        setBundle(info?.error ? null : info);
        setLoading(false);
      })
      .catch(e => { setError({ message: e.message, status: e.status }); setLoading(false); });
  }, [id]);

  // ── Autosave ───────────────────────────────────────────────────────────────
  const flush = useCallback(() => {
    if (!pendingChar.current) return;
    const toSave = pendingChar.current;
    pendingChar.current = null;
    setSaveState('saving');
    api.saveCharacter(id, toSave)
      .then((saved) => {
        // A save can now legitimately fail (e.g. a stale tab whose ownership
        // changed underneath it) — surface that instead of falsely showing
        // "Saved".
        if (saved?.error) { setSaveState('error'); return; }
        setSaveState('saved');
        if (saved && typeof saved === 'object') {
          setChar(c => c ? { ...c, campaignId: saved.campaignId ?? null, campaignName: saved.campaignName ?? null } : c);
        }
      })
      .catch(() => setSaveState('error'));
  }, [id]);

  const update = useCallback((newChar) => {
    setChar(newChar);
    pendingChar.current = newChar;
    setSaveState('saving');
    clearTimeout(autosaveTimer.current);
    autosaveTimer.current = setTimeout(flush, AUTOSAVE_DELAY_MS);
  }, [flush]);

  useEffect(() => {
    return () => { clearTimeout(autosaveTimer.current); flush(); };
  }, [flush]);

  // ── Render states ──────────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="sheet-loading-screen">
        <p>Loading character…</p>
      </div>
    );
  }

  if (error) {
    // Tailor the message to the failure. A 401/403 means the character exists
    // but isn't visible to us (not the owner, not an admin, not a GM of its
    // campaign) — that's a permission story, not a "missing bundle" one.
    const status = error.status;
    let heading = 'Error loading character';
    let detail  = error.message || 'Something went wrong loading this character.';
    if (status === 401 || status === 403) {
      heading = 'No access';
      detail  = "You don't have permission to view this character — it may belong to another player.";
    } else if (status === 404) {
      heading = 'Character not found';
      detail  = 'This character no longer exists.';
    }
    return (
      <div className="sheet-error-screen">
        <h2>{heading}</h2>
        <p>{detail}</p>
        <button onClick={() => navigate('/characters')}>← Back to Characters</button>
      </div>
    );
  }

  // Reached only when we successfully loaded a character WE can see, but its
  // sheet bundle isn't installed/enabled on this server. This is the genuine
  // "drop the bundle into /bundles" case — no longer reachable by a 403.
  if (!bundle && char) {
    return (
      <div className="sheet-not-found-screen">
        <div className="not-found-box">
          <h2>SHEET NOT FOUND</h2>
          <p>This character requires:</p>
          <p className="not-found-name">"{char.sheetName ?? 'Unknown Sheet'}"</p>
          <p className="not-found-id">ID: {char.sheetId ?? 'unknown'}</p>
          <p className="not-found-instructions">
            Drop the sheet bundle into <code>/bundles/</code> and refresh sheets in the admin panel.
          </p>
          <p className="not-found-assurance">The character data is intact and unaffected.</p>
          <div className="not-found-actions">
            <button onClick={() => {
              const blob = new Blob([JSON.stringify(char, null, 2)], { type: 'application/json' });
              window.open(URL.createObjectURL(blob));
            }}>View Raw JSON</button>
            <button onClick={() => navigate('/characters')}>← Back to Characters</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="character-sheet-wrapper">

      {/* Top bar (ux-playbook step 7): back, name + campaign, save state, then
          the three tools as plain icon buttons. Dice and Roll log show as
          pressed while open. Files only when the admin allows attachments. */}
      <header className="ck-sb ck">
        <button type="button" className="ck-icon-btn" onClick={() => navigate('/characters')}
          aria-label="Back to characters" title="Back to characters">
          <ChevronLeftIcon size={18} />
        </button>
        <div className="who">
          <div className="nm">{char.info?.name || 'Unnamed character'}</div>
          {char.campaignName?.trim() && (
            <div className="camp"><SwordsIcon size={13} />{char.campaignName}</div>
          )}
        </div>
        {saveState === 'saving' && <span className="save" role="status">Saving…</span>}
        {saveState === 'saved' && <span className="save ok" role="status"><CheckIcon size={13} />Saved</span>}
        {saveState === 'error' && (
          <span className="save err" role="alert">
            <WarnIcon size={14} />Couldn't save
            <button type="button" onClick={() => { pendingChar.current = pendingChar.current || char; flush(); }}>Try again</button>
          </span>
        )}
        {diceAvailable && (
          <button type="button" className="ck-icon-btn" onClick={() => setDiceOpen((o) => !o)}
            aria-pressed={diceOpen} aria-label="Dice" title="Dice">
            <DiceIcon size={18} />
          </button>
        )}
        <button type="button" className="ck-icon-btn" onClick={() => setLogOpen((o) => !o)}
          aria-pressed={logOpen} aria-label="Roll log" title="Roll log">
          <LogIcon size={18} />
        </button>
        {attachmentsAllowed && (
          <button type="button" className="ck-icon-btn" onClick={() => setFilesOpen(true)}
            aria-label="Files" title="Files">
            <FileIcon size={18} />
          </button>
        )}
      </header>

      <SheetRenderer char={char} update={update} charId={id} />

      {/* Dice overlay + drawer. Click-through canvas sits above the sheet; the
          rail shows when open. Reports availability so the 🎲 can hide for
          diceless bundles. Every completed roll is logged server-side and
          reported back up via onRollLogged, which keeps `rolls` (and the log
          panel) current without RollLog needing to fetch on its own.

          ref={diceRef} wires forwardRef so the command bar in RollLog can call
          diceRef.current.rollFromNotation(notationStr). showNote/withUndo
          come from the page's one note, so a macro delete can be undone. */}
      <DiceTray
        ref={diceRef}
        open={diceOpen}
        onClose={() => setDiceOpen(false)}
        sheetId={char.sheetId}
        characterId={id}
        diceScale={user?.diceScale ?? 3}
        onAvailabilityChange={setDiceAvailable}
        onRollLogged={setRolls}
        showNote={showNote}
        withUndo={withUndo}
      />

      <RollLog
        open={logOpen}
        onClose={() => setLogOpen(false)}
        rolls={rolls}
        onRollCommand={
          diceAvailable
            ? (notation) => diceRef.current?.rollFromNotation(notation)
            : undefined
        }
      />

      {filesOpen && (
        <FilesModal
          characterId={id}
          characterName={char.info?.name}
          onClose={() => setFilesOpen(false)}
          showNote={showNote}
          withUndo={withUndo}
        />
      )}
      {noteEl}
    </div>
  );
}