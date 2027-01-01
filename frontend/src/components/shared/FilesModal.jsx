/**
 * FilesModal.jsx
 *
 * The character's Files window (ux-playbook round, step 7): a plain list with a
 * ⋯ menu per file (Open / Download / Delete), Delete with a 5-second Undo
 * instead of a confirm, the duplicate check as a one-line banner, and "Add
 * file" as the one filled button. Files can also be dropped anywhere on the
 * window. Opening a file shows the full-screen viewer; text files can be
 * edited there, and Esc never drops unsaved edits.
 */
import React, { useState, useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { api } from '../../api';
import { FileIcon, DotsIcon, DownloadIcon, TrashIcon, EyeIcon, PencilIcon, PlusIcon, ChevronLeftIcon, XIcon } from './Icons';
import Dialog from './Dialog';
import ActionMenu from './ActionMenu';

// Mirrors the server allowlist. The server is authoritative — these just give a
// friendlier early error and populate the file picker's accept filter.
const ACCEPT = '.png,.jpg,.jpeg,.webp,.gif,.pdf,.txt,.md,.csv,.doc,.docx,.xls,.xlsx';
const MAX_BYTES = 25 * 1024 * 1024;

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);
const TEXT_EXTS  = new Set(['txt', 'md', 'csv']);
const KIND = { jpg: 'Image', jpeg: 'Image', png: 'Image', webp: 'Image', gif: 'Image', pdf: 'PDF', md: 'Markdown',
  txt: 'Text', csv: 'CSV', doc: 'Word', docx: 'Word', xls: 'Excel', xlsx: 'Excel' };

const extOf  = (name) => { const m = /\.([^.]+)$/.exec(name || ''); return m ? m[1].toLowerCase() : ''; };
const fmtSize = (n) => {
  if (n == null) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
};

// Hash in the browser so the duplicate check happens before we upload bytes.
async function sha256Hex(file) {
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}

export default function FilesModal({ characterId, characterName, onClose, showNote, withUndo }) {
  const [items, setItems]   = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError]   = useState('');
  const [busy, setBusy]     = useState(false);
  const [dupe, setDupe]     = useState(null);     // { file, match } awaiting a decision
  const [viewer, setViewer] = useState(null);     // { kind, entry, text? }
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef(null);
  const dragDepth = useRef(0);

  useEffect(() => {
    let alive = true;
    api.listAttachments(characterId).then(res => {
      if (!alive) return;
      if (res?.error) setError(res.error);
      else setItems(res.attachments || []);
      setLoading(false);
    });
    return () => { alive = false; };
  }, [characterId]);

  // Dropping a file anywhere while the window is open adds it. The listeners
  // sit on the window so the drop target is the whole screen, not a box.
  useEffect(() => {
    const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
    const enter = (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth.current += 1; setDragOver(true); };
    const over  = (e) => { if (hasFiles(e)) e.preventDefault(); };
    const leave = (e) => { if (!hasFiles(e)) return; dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragOver(false); };
    const drop  = (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current = 0;
      setDragOver(false);
      if (e.dataTransfer.files?.[0]) handleFile(e.dataTransfer.files[0]);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }); // re-bound each render so handleFile sees current state

  async function handleFile(file) {
    if (!file) return;
    setError('');
    const ext = extOf(file.name);
    if (!ACCEPT.split(',').includes(`.${ext}`)) { setError(`${ext ? `.${ext}` : 'That kind of'} files can't be added here.`); return; }
    if (file.size > MAX_BYTES) { setError('That file is over 25 MB.'); return; }

    // Duplicate check before any bytes are sent.
    try {
      const sha = await sha256Hex(file);
      const res = await api.checkAttachmentDuplicate(characterId, sha);
      if (res?.duplicate) { setDupe({ file, match: res.duplicate }); return; }
    } catch { /* hashing unavailable (e.g. insecure context) — just upload */ }

    commitUpload(file);
  }

  async function commitUpload(file) {
    setDupe(null);
    setBusy(true);
    const res = await api.uploadAttachment(characterId, file);
    setBusy(false);
    if (res?.error) { setError(res.error); return; }
    setItems(res.attachments || []);
  }

  // Delete goes away at once with an Undo; the server call waits 5 seconds.
  function remove(entry) {
    if (!withUndo) return;
    let at = -1;
    withUndo(`Deleted ${entry.name}`, {
      apply:  () => setItems(prev => { at = prev.findIndex(x => x.key === entry.key); return prev.filter(x => x.key !== entry.key); }),
      revert: () => setItems(prev => {
        if (prev.some(x => x.key === entry.key)) return prev;
        const next = [...prev]; next.splice(at < 0 ? next.length : at, 0, entry); return next;
      }),
      commit: async () => { const r = await api.deleteAttachment(characterId, entry.key); return !!(r && !r.error); },
      failText: `Couldn't delete ${entry.name}. It's back.`,
    });
  }

  function openViewer(entry) {
    const ext = entry.ext || extOf(entry.name);
    if (IMAGE_EXTS.has(ext)) { setViewer({ kind: 'image', entry }); return; }
    if (ext === 'pdf')       { setViewer({ kind: 'pdf',   entry }); return; }
    if (TEXT_EXTS.has(ext)) {
      fetch(api.attachmentUrl(characterId, entry.key))
        .then(r => r.text())
        .then(text => setViewer({ kind: 'text', entry, text }))
        .catch(() => setError("Couldn't open that file."));
      return;
    }
    download(entry); // Word and Excel files download
  }

  function handleViewerSaved(updatedEntry, savedText) {
    setItems(prev => prev.map(it => it.key === updatedEntry.key ? updatedEntry : it));
    setViewer(prev => prev ? { ...prev, entry: updatedEntry, text: savedText } : null);
    showNote?.('Saved');
  }

  function download(entry) {
    const a = document.createElement('a');
    a.href = api.attachmentUrl(characterId, entry.key);
    a.download = entry.name || 'file';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  const footer = (
    <>
      <span className="hint">Drop files here. PDF, Word, Excel, text or images, up to 25 MB.</span>
      <button type="button" className="ck-primary" onClick={() => inputRef.current?.click()} disabled={busy}>
        <PlusIcon size={15} />{busy ? 'Adding…' : 'Add file'}
      </button>
      <input ref={inputRef} type="file" accept={ACCEPT} hidden
        onChange={e => { handleFile(e.target.files[0]); e.target.value = ''; }} />
    </>
  );

  return (
    <>
      {/* While the viewer is open the list window is hidden, not closed, so
          going back lands where you were. */}
      {!viewer && (
        <Dialog title="Files" sub={characterName} size="md" onClose={onClose} footer={footer}>
          <div className="ck-fl">
            {dupe && (
              <div className="ck-fl-dupe" role="alert">
                <span>You already have {dupe.match.name}.</span>
                <button type="button" className="ck-ghost" onClick={() => setDupe(null)}>Skip</button>
                <button type="button" className="ck-ghost" onClick={() => commitUpload(dupe.file)}>Add it again</button>
              </div>
            )}
            {error && <div className="ck-err" role="alert">{error}</div>}
            {loading ? (
              <p className="ck-fl-empty">Loading…</p>
            ) : items.length === 0 ? (
              <p className="ck-fl-empty">No files yet. Add handouts, maps, backstory or session notes.</p>
            ) : (
              <div className="ck-rows">
                {items.map(entry => {
                  const ext = entry.ext || extOf(entry.name);
                  const open = () => openViewer(entry);
                  return (
                    <div key={entry.key} className="ck-fl-row" role="button" tabIndex={0}
                      aria-label={`Open ${entry.name}`}
                      onClick={(e) => { if (!e.target.closest('.ck-right')) open(); }}
                      onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); } }}>
                      <div className="ck-fl-pic" aria-hidden="true">
                        {IMAGE_EXTS.has(ext)
                          ? <img src={api.attachmentUrl(characterId, entry.key)} alt="" />
                          : <FileIcon size={20} />}
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div className="ck-name">{entry.name}</div>
                        <div className="ck-meta"><span>{KIND[ext] || 'File'}</span><span>{fmtSize(entry.size)}</span></div>
                      </div>
                      <div className="ck-right">
                        <ActionMenu
                          ariaLabel={`Actions for ${entry.name}`}
                          trigger={<DotsIcon size={16} />}
                          triggerClassName="ck-icon-btn"
                          items={[
                            { label: 'Open', icon: EyeIcon, onClick: open },
                            { label: 'Download', icon: DownloadIcon, onClick: () => download(entry) },
                            { divider: true },
                            { label: 'Delete', icon: TrashIcon, danger: true, onClick: () => remove(entry) },
                          ]}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {dragOver && <div className="ck-fl-drop">Drop to add</div>}
          </div>
        </Dialog>
      )}

      {viewer && (
        <Viewer
          viewer={viewer}
          url={api.attachmentUrl(characterId, viewer.entry.key)}
          onDownload={() => download(viewer.entry)}
          onBack={() => setViewer(null)}
          onClose={onClose}
          onSaved={handleViewerSaved}
          characterId={characterId}
        />
      )}
    </>
  );
}

const EDITABLE_EXTS = new Set(['txt', 'md', 'csv']);

// Full-screen file view. ‹ Files goes back to the list, × closes both. While
// editing, Esc or Cancel with no changes leaves edit mode; with changes, Esc
// only says so (the edits are never dropped by a stray key).
function Viewer({ viewer, url, onDownload, onBack, onClose, onSaved, characterId }) {
  const { kind, entry, text } = viewer;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft]     = useState('');
  const [saving, setSaving]   = useState(false);
  const [saveErr, setSaveErr] = useState('');
  const [warn, setWarn]       = useState(false);
  const backRef = useRef(null);
  const editRef = useRef(null);
  const ext = entry.ext || extOf(entry.name);
  const canEdit = kind === 'text' && EDITABLE_EXTS.has(ext);
  const dirty = editing && draft !== (text || '');

  const state = useRef({});
  state.current = { editing, dirty, onBack };

  // Capture phase, so the viewer hears Esc before anything underneath it.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      const s = state.current;
      if (s.editing) {
        if (s.dirty) { setWarn(true); return; }
        setEditing(false);
        return;
      }
      s.onBack();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  useEffect(() => {
    if (editing) {
      const t = editRef.current;
      if (t) { t.focus({ preventScroll: true }); t.setSelectionRange(t.value.length, t.value.length); }
    } else backRef.current?.focus({ preventScroll: true });
  }, [editing]);

  function startEdit() { setDraft(text || ''); setSaveErr(''); setWarn(false); setEditing(true); }
  function cancelEdit() { setEditing(false); setSaveErr(''); setWarn(false); }

  async function save() {
    setSaving(true);
    setSaveErr('');
    const res = await api.updateAttachment(characterId, entry.key, draft);
    setSaving(false);
    if (res?.error) { setSaveErr(res.error); return; }
    setEditing(false);
    setWarn(false);
    onSaved(res.attachment, draft);
  }

  let body;
  if (editing) {
    body = (
      <div className="ck-fv-doc">
        <textarea ref={editRef} className={'ck-fv-edit' + (ext === 'csv' ? ' mono' : '')} value={draft}
          onChange={e => { setDraft(e.target.value); if (warn) setWarn(false); }}
          aria-label={`Edit ${entry.name}`} spellCheck={false} />
      </div>
    );
  } else if (kind === 'image') {
    body = <div className="ck-fv-img"><img src={url} alt={entry.name} /></div>;
  } else if (kind === 'pdf') {
    body = <div className="ck-fv-img"><iframe src={url} title={entry.name} className="ck-fv-pdf" /></div>;
  } else if (ext === 'md') {
    body = <div className="ck-fv-doc"><ReactMarkdown remarkPlugins={[remarkGfm]}>{text || ''}</ReactMarkdown></div>;
  } else {
    body = <div className="ck-fv-doc"><pre>{text}</pre></div>;
  }

  return (
    <div className="ck-fv ck" role="dialog" aria-modal="true" aria-label={entry.name}>
      <div className="ck-fv-bar">
        <button ref={backRef} type="button" className="ck-ghost" style={{ paddingLeft: '.5rem' }} onClick={() => {
          if (dirty) { setWarn(true); return; }
          onBack();
        }}>
          <ChevronLeftIcon size={16} />Files
        </button>
        <div className="nm">{entry.name}</div>
        {canEdit && !editing && (
          <button type="button" className="ck-ghost" onClick={startEdit}><PencilIcon size={14} />Edit</button>
        )}
        {!editing && (
          <button type="button" className="ck-icon-btn" onClick={onDownload} aria-label="Download" title="Download">
            <DownloadIcon size={17} />
          </button>
        )}
        <button type="button" className="ck-icon-btn" aria-label="Close" title="Close" onClick={() => {
          if (dirty) { setWarn(true); return; }
          onClose();
        }}>
          <XIcon size={18} />
        </button>
      </div>
      <div className="ck-fv-body">{body}</div>
      {editing && (
        <div className="ck-fv-foot">
          {saveErr ? <span className="hint err" role="alert">{saveErr}</span>
            : warn ? <span className="hint" role="status">You have changes here. Use Cancel to drop them.</span> : null}
          <button type="button" className="ck-ghost" onClick={cancelEdit} disabled={saving}>Cancel</button>
          <button type="button" className="ck-primary" onClick={save} disabled={saving || !dirty}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      )}
    </div>
  );
}
