// frontend/src/components/shared/Worlds.jsx
//
// The Worlds page: every world you own, the worlds other people shared with
// you, and your archived ones. Reached from the account menu, route /worlds.
//
// ux-playbook round (step 6): the page now uses the same pieces as the
// Character List — the .ck-bar top bar, plain .ck-row rows, .ck-group headings
// and the .ck-disclose fold — instead of its own inline-styled cards.
//   • One filled button on the page: "New world". It opens a small window
//     (Dialog) rather than pushing the list down with an inline panel.
//   • Archive, Restore and Delete act at once and show a note with Undo for 5
//     seconds; the server call is only made when the note goes (useUndoNote).
//     No more window.confirm.
//   • Someone else's world shows who owns it and your access in plain words.
//
// All server calls go through api.js: getWorlds / createWorld / setWorldStatus /
// deleteWorld / uploadWorldBackdrop. Settings opens the shared World settings
// window at General.

import React, { useState, useEffect, useRef } from 'react';
import ActionMenu from './ActionMenu';
import Dialog from './Dialog';
import WorldSettingsModal from './WorldSettingsModal';
import useUndoNote from './useUndoNote';
import {
  BoxIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, GearIcon, ImageIcon,
  PlusIcon, RefreshIcon, TrashIcon, UserIcon, UsersIcon,
} from './Icons';
import { api } from '../../api';

// Your access in someone else's world, in plain words. Matches the tier names
// in World settings → Members. (The server's tiers are read / propose / coGM.)
const ROLE_LABEL = { read: 'Can read', propose: 'Can suggest', coGM: 'Co-GM' };

export default function Worlds({ user, onBack, onOpenWorld }) {
  const [worlds, setWorlds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const [settingsFor, setSettingsFor] = useState(null);
  const [scrolled, setScrolled] = useState(false);
  const { showNote, withUndo, el: noteEl } = useUndoNote();

  useEffect(() => {
    let alive = true;
    api.getWorlds()
      .then(list => { if (alive) setWorlds(Array.isArray(list) ? list : []); })
      .catch(() => { if (alive) setWorlds([]); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  // Hairline + blur on the top bar only once the page has scrolled.
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const isGM = !!(user?.gm || user?.admin);
  // A world carries the viewer's role: 'owner' for yours, else your tier.
  const isOwner = (w) => (w.role ? w.role === 'owner' : true);

  const setStatus = (w, next) => withUndo(
    next === 'archived' ? `Archived ${w.name}` : `Restored ${w.name}`,
    {
      apply:  () => setWorlds(prev => prev.map(x => (x.id === w.id ? { ...x, status: next } : x))),
      revert: () => setWorlds(prev => prev.map(x => (x.id === w.id ? { ...x, status: w.status } : x))),
      commit: async () => { const r = await api.setWorldStatus(w.id, next); return !!(r && !r.error && r.status); },
      failText: next === 'archived' ? "Couldn't archive that world. It's back." : "Couldn't restore that world.",
    },
  );

  const remove = (w) => {
    let at = -1;
    withUndo(`Deleted ${w.name}`, {
      apply:  () => setWorlds(prev => { at = prev.findIndex(x => x.id === w.id); return prev.filter(x => x.id !== w.id); }),
      revert: () => setWorlds(prev => {
        if (prev.some(x => x.id === w.id)) return prev;
        const next = [...prev]; next.splice(at < 0 ? next.length : at, 0, w); return next;
      }),
      commit: async () => { const r = await api.deleteWorld(w.id); return !!(r && !r.error && r.ok); },
      failText: "Couldn't delete that world. It's back.",
    });
  };

  const renderRow = (w) => {
    const mine = isOwner(w);
    const off = w.status === 'archived';
    const open = () => onOpenWorld && onOpenWorld(w.id);
    const desc = <span><span className="t">{w.description || ''}</span></span>;
    return (
      <div
        key={w.id}
        className={'ck-row wl' + (off ? ' off' : '')}
        role="link"
        tabIndex={0}
        aria-label={`Open ${w.name}`}
        onClick={open}
        onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) open(); }}
      >
        <div className="wl-pic" aria-hidden="true">
          {w.backdrop
            ? <img src={w.backdrop} alt="" loading="lazy" />
            : (w.name || '?').trim().charAt(0).toUpperCase()}
        </div>

        <div style={{ minWidth: 0 }}>
          <div className="ck-name">{w.name}</div>
          <div className="ck-meta">
            {mine ? desc : (
              // Someone else's world: access + owner first (they never
              // shorten), then the description takes what room is left.
              <>
                <span className="ck-badge" title="Your access">{ROLE_LABEL[w.role] || 'Can read'}</span>
                {w.ownedBy && (
                  <span className="owner" title="Owner"><UserIcon size={13} /><span className="t">{w.ownedBy}</span></span>
                )}
                {desc}
              </>
            )}
          </div>
        </div>

        <div className="ck-right">
          {mine && (
            <ActionMenu
              ariaLabel={`Actions for ${w.name}`}
              items={[
                { label: 'Settings', icon: GearIcon, onClick: () => setSettingsFor(w.id) },
                off
                  ? { label: 'Restore', icon: RefreshIcon, onClick: () => setStatus(w, 'active') }
                  : { label: 'Archive', icon: BoxIcon, onClick: () => setStatus(w, 'archived') },
                { divider: true },
                { label: 'Delete', icon: TrashIcon, danger: true, onClick: () => remove(w) },
              ]}
            />
          )}
          <ChevronRightIcon size={16} />
        </div>
      </div>
    );
  };

  const yours    = worlds.filter(w => isOwner(w) && w.status !== 'archived');
  const shared   = worlds.filter(w => !isOwner(w));
  const archived = worlds.filter(w => isOwner(w) && w.status === 'archived');

  return (
    <div className="ck ck-page">
      <header className={`ck-bar${scrolled ? ' scrolled' : ''}`}>
        <button type="button" className="ck-icon-btn" onClick={onBack} aria-label="Back to characters" title="Back to characters">
          <ChevronLeftIcon size={18} />
        </button>
        <h1>Worlds</h1>
        {isGM && (
          <button type="button" className="ck-primary" onClick={() => setCreating(true)}>
            <PlusIcon size={15} />
            <span>New<span className="long"> world</span></span>
          </button>
        )}
      </header>

      <div className="ck-list">
        {loading && (
          <section className="ck-group"><div className="ck-rows">{[0, 1, 2].map(i => <div key={i} className="ck-skel" />)}</div></section>
        )}

        {!loading && worlds.length === 0 && (
          <p className="wl-empty">
            <b>No worlds yet</b>
            {isGM
              ? 'A world holds your setting: places, people, history and the campaigns played in it.'
              : 'When a GM shares a world with you, it shows up here.'}
          </p>
        )}

        {yours.length > 0 && (
          <section className="ck-group"><div className="ck-rows">{yours.map(renderRow)}</div></section>
        )}

        {shared.length > 0 && (
          <section className="ck-group">
            <div className="ck-group-h"><UsersIcon size={16} /><h2>Shared with you</h2></div>
            <div className="ck-rows">{shared.map(renderRow)}</div>
          </section>
        )}

        {archived.length > 0 && (
          <section className="ck-group">
            <div className="ck-group-h">
              <button type="button" className="ck-disclose" aria-expanded={showArchived} onClick={() => setShowArchived(v => !v)}>
                <span className="ck-chev"><ChevronDownIcon size={14} /></span>
                Archived <span className="n">{archived.length}</span>
              </button>
            </div>
            {showArchived && <div className="ck-rows ck-fadein">{archived.map(renderRow)}</div>}
          </section>
        )}
      </div>

      {creating && (
        <NewWorldDialog
          onClose={() => setCreating(false)}
          onCreated={(w) => {
            setWorlds(prev => [w, ...prev]);
            setCreating(false);
            showNote(`Created ${w.name}`);
          }}
          showNote={showNote}
        />
      )}

      {settingsFor && (
        <WorldSettingsModal
          worldId={settingsFor}
          initialSection="general"
          onClose={() => setSettingsFor(null)}
          onSaved={(payload) => {
            if (payload?.world) {
              setWorlds(prev => prev.map(w => (w.id === payload.world.id ? { ...w, ...payload.world } : w)));
            }
          }}
          showNote={showNote}
          withUndo={withUndo}
        />
      )}

      {noteEl}
    </div>
  );
}

// The New world window: name, description, and an optional backdrop. The
// backdrop is only picked here; it is uploaded once createWorld has returned
// the new world's id. Esc (or ×, or a click outside) never throws away what
// was typed: it says to use Cancel instead.
function NewWorldDialog({ onClose, onCreated, showNote }) {
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [warn, setWarn] = useState(false);
  const fileRef = useRef(null);

  // Let go of the local preview image when it's replaced or the window closes.
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const dirty = !!(name.trim() || desc.trim() || file);
  const tryClose = () => { if (busy) return; if (dirty) setWarn(true); else onClose(); };

  const pick = (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setFile(f); setWarn(false);
    setPreview(URL.createObjectURL(f));
  };
  const clearPick = () => { setFile(null); setPreview(null); };

  const create = async () => {
    const n = name.trim();
    if (!n || busy) return;
    setBusy(true);
    try {
      const saved = await api.createWorld({ name: n, description: desc.trim() });
      if (!saved || saved.error || !saved.id) { showNote("Couldn't create the world. Try again."); return; }
      let backdrop = saved.backdrop ?? null;
      if (file) {
        const r = await api.uploadWorldBackdrop(saved.id, file);
        if (r && !r.error) backdrop = r.backdrop;
        else showNote('The world was made, but the backdrop didn\u2019t upload. Add it in Settings.');
      }
      onCreated({ ...saved, backdrop });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="New world"
      size="md"
      onClose={tryClose}
      footer={<>
        {warn && <span className="hint">You have changes here. Use Cancel to drop them.</span>}
        <button type="button" className="ck-ghost" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="ck-primary" onClick={create} disabled={!name.trim() || busy}>
          {busy ? 'Creating…' : 'Create'}
        </button>
      </>}
    >
      <div className="wl-form">
        <label className="ck-lbl" htmlFor="nw-name">Name</label>
        <div className="ck-field">
          <input id="nw-name" autoFocus autoComplete="off" value={name} placeholder="Name your world"
            onChange={e => { setName(e.target.value); setWarn(false); }}
            onKeyDown={e => { if (e.key === 'Enter') create(); }} />
        </div>

        <label className="ck-lbl" htmlFor="nw-desc">Description</label>
        <div className="ck-w-text">
          <textarea id="nw-desc" value={desc} placeholder="A line or two on what this world is"
            onChange={e => { setDesc(e.target.value); setWarn(false); }} />
        </div>

        <span className="ck-lbl">Backdrop</span>
        <div className="ck-ws-back">
          <div className={'pv' + (preview ? '' : ' none')}>
            {preview && <img src={preview} alt="" />}
            <span>{preview ? (name.trim() || 'Your world') : 'No image'}</span>
          </div>
          <div className="acts">
            <input ref={fileRef} type="file" accept="image/*" onChange={pick} hidden />
            <button type="button" className="ck-ghost" onClick={() => fileRef.current?.click()} disabled={busy}>
              <ImageIcon size={15} />{preview ? 'Change image' : 'Choose image'}
            </button>
            {preview && <button type="button" className="ck-ghost" onClick={clearPick} disabled={busy}>Remove</button>}
          </div>
        </div>
        <p className="wl-hint">Optional. It sits dimmed behind the world page, so any picture works.</p>
      </div>
    </Dialog>
  );
}
