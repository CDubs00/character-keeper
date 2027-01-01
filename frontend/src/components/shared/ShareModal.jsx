import React, { useState, useEffect } from 'react';
import { api } from '../../api';
import Dialog from './Dialog';
import { CopyIcon, TrashIcon, GlobeIcon, PencilIcon } from './Icons';

// How long a new link lasts.
const DAYS = [1, 3, 7, 30, 90];

/**
 * ShareModal — make, copy and turn off share links for one character.
 *
 * "Create link" makes the link and copies it straight away. Turning a link
 * off uses Undo (the DELETE waits 5 seconds) instead of a red button.
 * showNote / withUndo come from the character list so there's one note on
 * screen. onChanged(hasActive) keeps the list's link badge in step.
 */
export default function ShareModal({ characterId, characterName, onClose, onChanged, showNote, withUndo }) {
  const [permission, setPermission] = useState('view');
  const [days,       setDays]       = useState(3);
  const [link,       setLink]       = useState('');
  const [busy,       setBusy]       = useState(false);
  const [shares,     setShares]     = useState([]);

  const urlFor = (token) => `${window.location.origin}/share/${token}`;

  useEffect(() => {
    api.getCharacterShares(characterId).then(data => setShares(Array.isArray(data) ? data : []));
  }, [characterId]);

  const copy = (url, text = 'Link copied') => {
    navigator.clipboard?.writeText(url).then(() => showNote(text), () => showNote("Couldn't copy. Select the link and copy it yourself."));
  };

  const create = async () => {
    if (busy) return;
    setBusy(true);
    const res = await api.createCharacterShare(characterId, permission, days);
    setBusy(false);
    if (!res?.token) { showNote(res?.error || "Couldn't create a link. Try again."); return; }
    const url = urlFor(res.token);
    setLink(url);
    setShares(prev => [res, ...prev]);
    onChanged?.(true);
    copy(url, 'Link created and copied');
  };

  const revoke = (s) => {
    const idx = shares.indexOf(s);
    const remaining = shares.length - 1;
    withUndo('Link turned off', {
      apply: () => {
        setShares(prev => prev.filter(x => x !== s));
        if (link === urlFor(s.token)) setLink('');
        onChanged?.(remaining > 0);
      },
      revert: () => {
        setShares(prev => (prev.includes(s) ? prev : [...prev.slice(0, Math.max(idx, 0)), s, ...prev.slice(Math.max(idx, 0))]));
        onChanged?.(true);
      },
      commit: async () => !!(await api.revokeCharacterShare(characterId, s.token))?.ok,
      failText: "Couldn't turn the link off. Try again.",
    });
  };

  const ends = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  return (
    <Dialog title="Share" sub={characterName} onClose={onClose}
      footer={<>
        <span className="hint">Anyone with the link can {permission === 'edit' ? 'edit' : 'see'} this character.</span>
        <button type="button" className="ck-primary" onClick={create} disabled={busy}>{busy ? 'Creating…' : 'Create link'}</button>
      </>}>
      <div className="ck-segs">
        <span className="ck-seg" role="group" aria-label="What they can do">
          <button type="button" aria-pressed={permission === 'view'} onClick={() => setPermission('view')}>Can view</button>
          <button type="button" aria-pressed={permission === 'edit'} onClick={() => setPermission('edit')}>Can edit</button>
        </span>
        <span className="ck-seg wrap" role="group" aria-label="Link lasts">
          {DAYS.map(d => (
            <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>{d} {d === 1 ? 'day' : 'days'}</button>
          ))}
        </span>
      </div>

      {link && (
        <div className="ck-link">
          <code>{link}</code>
          <button type="button" className="ck-ghost" style={{ height: 32 }} onClick={() => copy(link)}><CopyIcon size={14} />Copy</button>
        </div>
      )}

      {shares.length > 0 && (
        <>
          <div className="ck-sec" style={{ paddingTop: '.5rem' }}>Links that work now</div>
          <div className="ck-rows">
            {shares.map(s => (
              <div key={s.token} className="ck-row plain">
                <div className="ck-pic" style={{ color: 'var(--text-secondary)' }}>
                  {s.permission === 'edit' ? <PencilIcon size={18} /> : <GlobeIcon size={18} />}
                </div>
                <div style={{ minWidth: 0 }}>
                  <div className="ck-name body">{s.permission === 'edit' ? 'Can edit' : 'Can view'}</div>
                  <div className="ck-meta"><span><span className="t">Ends {ends(s.expiresAt)}</span></span></div>
                </div>
                <div className="ck-right">
                  <button type="button" className="ck-icon-btn" onClick={() => copy(urlFor(s.token))} aria-label="Copy link" title="Copy link"><CopyIcon size={16} /></button>
                  <button type="button" className="ck-icon-btn" onClick={() => revoke(s)} aria-label="Turn off link" title="Turn off link"><TrashIcon size={16} /></button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </Dialog>
  );
}
