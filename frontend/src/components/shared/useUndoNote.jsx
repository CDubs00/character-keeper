// frontend/src/components/shared/useUndoNote.jsx
//
// The bottom note + Undo (ux-playbook round). Used by the Worlds page and by
// the World settings window when no parent lends its own note.
//
// withUndo(text, { apply, revert, commit }) changes the screen at once, shows
// the note, and only runs `commit` (the real server call) after 5 seconds.
// Undo in that time puts things back and nothing is sent. One change waits at
// a time: starting another sends the first straight away, and so does leaving
// the page, so an un-undone delete never silently fails to happen. `commit`
// returns true when the server agreed; false puts the screen back.

import React, { useState, useEffect, useRef, useCallback } from 'react';

export default function useUndoNote() {
  const [note, setNote] = useState(null);
  const key = useRef(0);
  const pending = useRef(null);
  const showNote = useCallback((text, undo) => { key.current += 1; setNote({ key: key.current, text, undo }); }, []);
  useEffect(() => {
    if (!note) return undefined;
    const t = setTimeout(() => setNote(n => (n && n.key === note.key ? null : n)), note.undo ? 5000 : Math.max(2500, note.text.length * 60));
    return () => clearTimeout(t);
  }, [note]);
  const flush = useCallback(() => {
    const p = pending.current;
    if (!p) return;
    pending.current = null; clearTimeout(p.timer); p.commit();
  }, []);
  const withUndo = useCallback((text, { apply, revert, commit, failText = "Couldn't do that. It's back." }) => {
    flush();
    apply();
    const p = { commit: async () => { let ok = false; try { ok = await commit(); } catch { ok = false; } if (!ok) { revert(); showNote(failText); } } };
    p.timer = setTimeout(() => { if (pending.current === p) { pending.current = null; p.commit(); } }, 5000);
    pending.current = p;
    showNote(text, () => { if (pending.current !== p) return; clearTimeout(p.timer); pending.current = null; revert(); });
  }, [flush, showNote]);
  useEffect(() => {
    window.addEventListener('pagehide', flush);
    return () => { window.removeEventListener('pagehide', flush); flush(); };
  }, [flush]);
  const el = note && (
    <div className="ck-note" role="status" key={note.key}>
      <span>{note.text}</span>
      {note.undo && <button type="button" onClick={() => { setNote(null); note.undo(); }}>Undo</button>}
    </div>
  );
  return { showNote, withUndo, el };
}
