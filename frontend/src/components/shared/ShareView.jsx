// ShareView.jsx — the page someone sees when you send them a share link
// (ux-playbook round, step 9). They are not signed in.
//
// Top bar is the character sheet page's bar: a small "Keep", the name with the
// concept under it, and on the right "Read only" or "You can edit". On an edit
// link that label turns into the save state (Saving… / Saved / Couldn't save
// + Try again), so a failed save is never silent. Edit links also show a
// one-time note saying anyone with the link can change the character.
// An expired or wrong link gets the sign-in page's plain column.

import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useParams } from 'react-router-dom';
import SheetRenderer from '../SheetRenderer';
import { CheckIcon, WarnIcon } from './Icons';

const SAVE_DELAY_MS = 800;
const noteKey = (token) => `ck-share-note-${token}`;

export default function ShareView() {
  const { token } = useParams();
  const [char, setChar] = useState(null);
  const [permission, setPermission] = useState('view');
  const [problem, setProblem] = useState(null);      // 'expired' | 'missing' | null
  const [save, setSave] = useState('idle');           // idle | saving | saved | error
  const [note, setNote] = useState(false);
  const [slow, setSlow] = useState(false);            // show "Loading…" only if it takes a moment
  const saveTimer = useRef(null);
  const pending = useRef(null);                       // the latest unsaved copy

  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 300);
    fetch(`/api/share/${token}`)
      .then(async (r) => {
        if (r.ok) return r.json();
        setProblem(r.status === 410 ? 'expired' : 'missing');
        return null;
      })
      .then((data) => {
        if (!data) return;
        setChar(data.char);
        setPermission(data.permission);
        if (data.permission === 'edit') {
          try { setNote(!localStorage.getItem(noteKey(token))); } catch { setNote(true); }
        }
      })
      .catch(() => setProblem('missing'))
      .finally(() => clearTimeout(t));
    return () => clearTimeout(t);
  }, [token]);

  const doSave = useCallback(async () => {
    const current = pending.current;
    if (!current) return;
    setSave('saving');
    try {
      const res = await fetch(`/api/share/${token}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(current),
      });
      if (!res.ok) { setSave('error'); return; }
      // Only clear if nothing newer was typed while this save was in flight.
      if (pending.current === current) { pending.current = null; setSave('saved'); }
    } catch {
      setSave('error');
    }
  }, [token]);

  // SheetRenderer passes the full new char object (not a patch), so update
  // replaces state directly and schedules a save.
  const update = useCallback((newChar) => {
    if (permission !== 'edit') return;
    setChar(newChar);
    pending.current = newChar;
    setSave('saving');
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(doSave, SAVE_DELAY_MS);
  }, [permission, doSave]);

  // Leaving the page sends anything still waiting.
  useEffect(() => () => { clearTimeout(saveTimer.current); if (pending.current) doSave(); }, [doSave]);

  const closeNote = () => {
    setNote(false);
    try { localStorage.setItem(noteKey(token), '1'); } catch { /* private mode: it just shows again */ }
  };

  if (problem) return (
    <main className="ck-auth ck">
      <div className="ck-share-gone">
        <p className="mark">Keep</p>
        <h1>{problem === 'expired' ? 'This link has run out' : "This link doesn't work"}</h1>
        <p>{problem === 'expired'
          ? 'Ask whoever sent it for a new one.'
          : 'It may have been turned off. Ask whoever sent it for a new one.'}</p>
      </div>
    </main>
  );

  if (!char) return <main className="ck-share-wait">{slow ? 'Loading…' : ''}</main>;

  const edit = permission === 'edit';
  let status;
  if (!edit) status = <span className="ck-badge">Read only</span>;
  else if (save === 'saving') status = <span className="save" role="status">Saving…</span>;
  else if (save === 'saved') status = <span className="save ok" role="status"><CheckIcon size={13} />Saved</span>;
  else if (save === 'error') status = (
    <span className="save err" role="alert">
      <WarnIcon size={14} />Couldn't save
      <button type="button" onClick={doSave}>Try again</button>
    </span>
  );
  else status = <span className="ck-badge">You can edit</span>;

  const name = char.info?.name || 'Unnamed character';
  return (
    <div className="ck-share">
      <header className="ck-sb ck">
        <span className="ck-share-mark">Keep</span>
        <div className="who">
          <div className="nm">{name}</div>
          {char.info?.concept && <div className="camp">{char.info.concept}</div>}
        </div>
        {status}
      </header>
      <main className="ck-share-sheet">
        <SheetRenderer char={char} update={update} charId={char.id} readOnly={!edit} />
      </main>
      {note && (
        <div className="ck-note ck" role="status">
          <span>Anyone with this link can change {name}. Changes save as you go.</span>
          <button type="button" onClick={closeNote}>Got it</button>
        </div>
      )}
    </div>
  );
}
