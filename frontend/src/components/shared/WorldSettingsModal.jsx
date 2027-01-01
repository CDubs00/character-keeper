// frontend/src/components/shared/WorldSettingsModal.jsx
//
// The World settings window (§4.7b; ux-playbook round, step 5). Every owner-only
// world setting in one place, opened from the world page's gear and from the
// worlds list.
//
// Layout: the shared Dialog at size "ws" — a section list on the left (grouped
// World / People / To review), the open section on the right, and the section's
// one filled button in the footer. On a phone the section list is its own page
// and a section opens over it with a "‹ Settings" back button, the same way the
// world page itself works.
//
// Server calls are unchanged from the earlier version; only the view moved.
// Props:
//   worldId, initialSection, onClose, onSaved(payload)
//   onNavigateEntry(entry)   optional: Links to fix can jump to an entry
//   onOpenCampaign(id)       optional: a campaign row opens that campaign
//   showNote, withUndo       optional: the parent's bottom note + Undo, so a
//                            note outlives the window. Without them (the worlds
//                            list) the window runs its own.
//
// `onSaved(payload)` carries what changed: { world } after General, { system }
// after a new game system, { categories } after a rename/hide, { calendar } from
// the calendar, { loreChanged } after approving a suggestion.
//
// Esc closes the innermost thing: an open menu, the co-GM question, then (on a
// phone) the open section, then the window — but never while a section has
// unsaved changes; those need Cancel, so one stray key can't lose them.

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import Dialog from './Dialog';
import ActionMenu from './ActionMenu';
import WorldCalendarEditor from './WorldCalendarEditor';
import { api } from '../../api';
import { parseBody, splitLinkNamespace } from '../fog';
import {
  MapPinIcon, UserIcon, FlagIcon, StarIcon, CalendarIcon, BuildingIcon,
  LocationIcon, FactionsIcon, PlanesIcon, DeitiesIcon, FileIcon,
  GearIcon, UsersIcon, ShareIcon, PencilIcon, WarnIcon, LinkIcon, ImageIcon,
  ChevronLeftIcon, ChevronRightIcon, ChevronDownIcon, TrashIcon, CopyIcon, PlusIcon,
} from './Icons';

// Lore category icon names → glyphs (the lore half of WorldDetail's ICONS map).
const CAT_ICONS = {
  'map-pin': MapPinIcon, user: UserIcon, flag: FlagIcon, star: StarIcon,
  calendar: CalendarIcon, building: BuildingIcon,
  location: LocationIcon, faction: FactionsIcon, plane: PlanesIcon, deity: DeitiesIcon,
};
function CatIcon({ name, ...props }) {
  const G = CAT_ICONS[name] || FileIcon;
  return <G {...props} />;
}

// Sections, in groups. A plain list so a future setting is one more entry.
const GROUPS = [
  ['World',     [['general', 'General', GearIcon], ['categories', 'Categories', FileIcon], ['calendar', 'Calendar', CalendarIcon]]],
  ['People',    [['members', 'Members', UsersIcon], ['campaigns', 'Campaigns', FlagIcon], ['share', 'Share links', ShareIcon]]],
  ['To review', [['suggestions', 'Suggestions', PencilIcon], ['links', 'Links to fix', WarnIcon]]],
];
const SECTION_IDS = GROUPS.flatMap(([, list]) => list.map(([id]) => id));
const LABEL = Object.fromEntries(GROUPS.flatMap(([, list]) => list.map(([id, l]) => [id, l])));
// Older section names still open the right place.
const ALIAS = { access: 'members', proposals: 'suggestions' };

// Access levels, lowest first. `coGM` is GM-equivalent for CONTENT (hidden
// entries, GM-only text, direct edits, approving) but carries no structural
// powers — members, system, delete stay with the owner. See loreAccess.js.
const TIERS = [
  { id: 'read',    label: 'Can read',    did: 'can read',           hint: 'Sees shared entries. GM-only text is removed.' },
  { id: 'propose', label: 'Can suggest', did: 'can suggest edits',  hint: 'Can read, and can suggest edits for you to approve.' },
  { id: 'coGM',    label: 'Co-GM',       did: 'is a co-GM',         hint: 'Sees everything, GM-only text included, and can edit.' },
];

const PHONE_MQ = '(max-width: 600px)';
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const shortDate = iso => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); };
const FOG_RE = /\|\|([\s\S]+?)\|\|/g;

// Plain-text view of stored lore: GM-only passages as the reader's tinted chip,
// [[links]] as their display text. React nodes only, never HTML.
function Plain({ text }) {
  const linkText = s => s.replace(/\[\[([^\]]+)\]\]/g, (_, inner) => {
    const [target, shown] = inner.split('|');
    return shown || splitLinkNamespace(target.trim()).target;
  });
  const parts = String(text || '').split(/(\|\|[\s\S]+?\|\|)/);
  return parts.map((p, i) => (p.startsWith('||') && p.endsWith('||') && p.length > 4
    ? <span key={i} className="ck-w-fog"><span className="k">GM only</span>{linkText(p.slice(2, -2))}</span>
    : <React.Fragment key={i}>{linkText(p)}</React.Fragment>));
}

// The bottom note + Undo, for when no parent lends its own (same rules as the
// world page: the real delete waits 5 seconds, one at a time, flushed on close).
function useOwnNote() {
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

export default function WorldSettingsModal({
  worldId, initialSection = 'general', onClose, onSaved, onNavigateEntry, onOpenCampaign,
  showNote: parentShowNote, withUndo: parentWithUndo,
}) {
  const own = useOwnNote();
  const showNote = parentShowNote || own.showNote;
  const withUndo = parentWithUndo || own.withUndo;

  const start = ALIAS[initialSection] || initialSection;
  const [section, setSection] = useState(SECTION_IDS.includes(start) ? start : 'general');
  const [isPhone, setIsPhone] = useState(() => window.matchMedia(PHONE_MQ).matches);
  const [page, setPage] = useState('index');           // phone only: 'index' | 'section'
  const [confirm, setConfirm] = useState(null);        // { title, body, yes, onYes }
  const bodyRef = useRef(null);
  useEffect(() => {
    const mq = window.matchMedia(PHONE_MQ);
    const on = () => setIsPhone(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  // This window is OWNER-ONLY by construction (WorldDetail shows the gear only
  // to the owner, and every route here is owner-gated on the server). Children
  // that take a permission flag read it from here.
  const canManage = true;

  // ── General: name, description, game system, backdrop ──────────────────────
  const [world,     setWorld]     = useState(null);
  const [draftName, setDraftName] = useState('');
  const [draftDesc, setDraftDesc] = useState('');
  const [busy,      setBusy]      = useState(false);
  // Backdrop is staged and sent on Save: `bdFile` a freshly picked file,
  // `bdUrl` the saved one, `bdRemove` "clear it on save", `bdPreview` a local URL.
  const [bdFile,    setBdFile]    = useState(null);
  const [bdPreview, setBdPreview] = useState(null);
  const [bdUrl,     setBdUrl]     = useState(null);
  const [bdRemove,  setBdRemove]  = useState(false);
  const fileRef = useRef(null);
  useEffect(() => () => { if (bdPreview) URL.revokeObjectURL(bdPreview); }, [bdPreview]);

  // Which ruleset the Rules section is written for. getSystems(), not
  // getSheets(): only bundles that declare a system reference can stamp a world.
  const [systems,     setSystems]     = useState([]);
  const [systemId,    setSystemId]    = useState(null);
  const [draftSystem, setDraftSystem] = useState('');
  useEffect(() => {
    let alive = true;
    Promise.all([api.getSystems(), api.getWorldSystem(worldId)])
      .then(([list, sys]) => {
        if (!alive) return;
        setSystems(Array.isArray(list) ? list : []);
        const id = sys && !sys.error ? (sys.systemId || null) : null;
        setSystemId(id);
        setDraftSystem(id || '');
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [worldId]);

  const seedGeneral = (w) => {
    setWorld(w || null);
    setDraftName(w?.name || '');
    setDraftDesc(w?.description || '');
    setBdFile(null);
    setBdPreview(prev => { if (prev) URL.revokeObjectURL(prev); return null; });
    setBdUrl(w?.backdrop || null);
    setBdRemove(false);
    if (fileRef.current) fileRef.current.value = '';
  };
  useEffect(() => {
    let alive = true;
    api.getWorld(worldId)
      .then(w => { if (alive && w && !w.error) seedGeneral(w); })
      .catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worldId]);

  const pickBackdrop = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBdFile(file);
    setBdRemove(false);
    setBdPreview(prev => { if (prev) URL.revokeObjectURL(prev); return URL.createObjectURL(file); });
  };
  const clearBackdrop = () => {
    setBdFile(null);
    setBdPreview(prev => { if (prev) URL.revokeObjectURL(prev); return null; });
    if (fileRef.current) fileRef.current.value = '';
    if (bdUrl) setBdRemove(true);
  };
  const shownBackdrop = bdPreview || (bdRemove ? null : bdUrl);

  const generalDirty = !!world && (
    draftName.trim() !== (world.name || '') || draftDesc.trim() !== (world.description || '')
    || (draftSystem || '') !== (systemId || '') || !!bdFile || bdRemove);
  const cancelGeneral = () => { seedGeneral(world); setDraftSystem(systemId || ''); };

  const saveGeneral = async () => {
    const name = draftName.trim();
    if (!name || busy || !generalDirty) return;
    setBusy(true);
    try {
      const saved = await api.updateWorld(worldId, { name, description: draftDesc.trim() });
      if (!saved || !saved.id) { showNote(saved?.error || "Couldn't save. Try again."); return; }
      let backdrop = saved.backdrop ?? null;
      if (bdFile) {
        const r = await api.uploadWorldBackdrop(saved.id, bdFile);
        if (r && !r.error) backdrop = r.backdrop;
        else showNote(r?.error || "The name saved, but the image didn't.");
      } else if (bdRemove) {
        const r = await api.deleteWorldBackdrop(saved.id);
        if (r && !r.error) backdrop = null;
      }
      const finalWorld = { ...saved, backdrop };
      seedGeneral(finalWorld);
      onSaved && onSaved({ world: finalWorld });
      // A new system goes through its own owner-only route, after the world save
      // so a failure here can't lose the name and description.
      if ((draftSystem || '') !== (systemId || '')) {
        const r = await api.setWorldSystem(worldId, draftSystem || null);
        if (r && !r.error) {
          setSystemId(r.systemId || null);
          onSaved && onSaved({ system: r });
        } else {
          showNote(r?.error || "The game system didn't change.");
          setDraftSystem(systemId || '');
          return;
        }
      }
      showNote('Saved.');
    } finally {
      setBusy(false);
    }
  };

  // ── Members, campaigns and share links load up front (small, and the section
  //    list shows their counts) ──────────────────────────────────────────────
  const [members,   setMembers]   = useState(null);
  const [campaigns, setCampaigns] = useState(null);
  const [shares,    setShares]    = useState(null);
  useEffect(() => {
    let alive = true;
    api.getWorldMembers(worldId).then(l => alive && setMembers(Array.isArray(l) ? l : [])).catch(() => alive && setMembers([]));
    api.getWorldCampaigns(worldId).then(r => alive && setCampaigns(Array.isArray(r?.campaigns) ? r.campaigns : [])).catch(() => alive && setCampaigns([]));
    api.getWorldShares(worldId).then(l => alive && setShares(Array.isArray(l) ? l : [])).catch(() => alive && setShares([]));
    return () => { alive = false; };
  }, [worldId]);

  const setTier = async (m, tier, undoable = true) => {
    const was = m.tier;
    const res = await api.setWorldMemberTier(worldId, m.userId, tier);
    if (!res || !res.tier) { showNote(res?.error || "Couldn't change that."); return; }
    setMembers(prev => prev.map(x => (x.userId === m.userId ? { ...x, tier } : x)));
    const t = TIERS.find(x => x.id === tier);
    showNote(`${m.userId} ${t.did} now.`, undoable ? () => setTier({ ...m, tier }, was, false) : undefined);
  };
  const changeTier = (m, tier) => {
    if (tier === m.tier) return;
    // Co-GM shows every hidden entry and GM-only passage at once, and what's been
    // read can't be un-read — so this one step asks first and has no Undo.
    if (tier === 'coGM') {
      setConfirm({
        title: `Make ${m.userId} a co-GM?`,
        body: "They will see every hidden entry and all GM-only text right away, and can edit and approve suggestions. They can't manage members or delete the world.",
        yes: 'Make co-GM',
        onYes: () => setTier(m, tier, false),
      });
      return;
    }
    setTier(m, tier);
  };
  const removeMember = (m) => {
    const i = members.findIndex(x => x.userId === m.userId);
    withUndo(`${m.userId} removed.${m.characters?.length ? " Their characters left this world's campaigns." : ''}`, {
      apply:  () => setMembers(prev => prev.filter(x => x.userId !== m.userId)),
      revert: () => setMembers(prev => { const n = [...prev]; n.splice(i, 0, m); return n; }),
      commit: async () => { const r = await api.revokeWorldMember(worldId, m.userId); return !!(r && r.ok); },
      failText: `Couldn't remove ${m.userId}. They're back.`,
    });
  };
  const kickCharacter = (m, ch) => {
    const put = (fn) => setMembers(prev => prev.map(x => (x.userId === m.userId ? { ...x, characters: fn(x.characters) } : x)));
    const i = m.characters.findIndex(c => c.id === ch.id);
    withUndo(`${ch.name} left ${ch.campaignName || 'the campaign'}. ${m.userId} can still read this world.`, {
      apply:  () => put(list => list.filter(c => c.id !== ch.id)),
      revert: () => put(list => { const n = [...list]; n.splice(i, 0, ch); return n; }),
      commit: async () => { const r = await api.kickCampaignCharacter(worldId, ch.campaignId, ch.id); return !!(r && r.ok); },
      failText: `Couldn't remove ${ch.name}. They're back.`,
    });
  };

  // Share links: an unguessable token with an end date, read-only by
  // construction (the server takes no permission argument), turned off here.
  const [shareDays, setShareDays] = useState(7);
  const [shareBusy, setShareBusy] = useState(false);
  const [freshToken, setFreshToken] = useState(null);
  const shareUrl = (token) => `${window.location.origin}/world-share/${token}`;
  const copyText = async (text) => { try { await navigator.clipboard.writeText(text); return true; } catch { return false; } };
  const createShare = async () => {
    if (shareBusy) return;
    setShareBusy(true);
    try {
      const share = await api.createWorldShare(worldId, shareDays);
      if (share && share.token) {
        setShares(prev => [share, ...(prev || [])]);
        setFreshToken(share.token);
        const copied = await copyText(shareUrl(share.token));
        showNote(copied ? `New link copied. It works for ${plural(shareDays, 'day')}.` : 'New link made. Use its copy button to copy it.');
      } else showNote(share?.error || "Couldn't make a link.");
    } catch { showNote("Couldn't make a link."); }
    setShareBusy(false);
  };
  const turnOffShare = (s) => {
    const i = shares.findIndex(x => x.token === s.token);
    withUndo('Link turned off. Anyone using it is shut out.', {
      apply:  () => setShares(prev => prev.filter(x => x.token !== s.token)),
      revert: () => setShares(prev => { const n = [...prev]; n.splice(i, 0, s); return n; }),
      commit: async () => { const r = await api.revokeWorldShare(worldId, s.token); return !(r && r.error); },
      failText: "Couldn't turn the link off. It still works.",
    });
  };

  // ── Lore entries: loaded once, for category counts, suggestion labels and
  //    the links scan ─────────────────────────────────────────────────────────
  const [allEntries, setAllEntries] = useState(null);
  const [categories, setCategories] = useState(null);
  const needLore = ['categories', 'suggestions', 'links'].includes(section);
  useEffect(() => {
    if (!needLore || allEntries) return;
    let alive = true;
    api.getLore(worldId).then(all => alive && setAllEntries(Array.isArray(all) ? all : [])).catch(() => alive && setAllEntries([]));
    return () => { alive = false; };
  }, [needLore, allEntries, worldId]);

  // ── Categories (§4j rename + hide) ─────────────────────────────────────────
  const [catDraft, setCatDraft] = useState({});
  const seedCatDraft = (list) => {
    const draft = {};
    for (const c of list) draft[c.id] = { label: c.label !== c.baseLabel ? c.label : '', hidden: !!c.hidden };
    setCatDraft(draft);
  };
  useEffect(() => {
    if (!['categories', 'suggestions'].includes(section) || categories) return;
    let alive = true;
    api.getWorldCategories(worldId).then(cats => {
      if (!alive) return;
      const list = Array.isArray(cats) ? cats : [];
      setCategories(list);
      seedCatDraft(list);
    }).catch(() => {});
    return () => { alive = false; };
  }, [section, categories, worldId]);
  const catDirty = !!categories && categories.some(c => {
    const d = catDraft[c.id] || {};
    return (d.label || '') !== (c.label !== c.baseLabel ? c.label : '') || !!d.hidden !== !!c.hidden;
  });
  const catCounts = useMemo(() => {
    const n = {};
    for (const e of allEntries || []) n[e.categoryId] = (n[e.categoryId] || 0) + 1;
    return n;
  }, [allEntries]);
  const saveCategories = async () => {
    if (busy || !catDirty) return;
    setBusy(true);
    try {
      const merged = await api.setWorldCategoryConfig(worldId, catDraft);
      if (Array.isArray(merged)) {
        setCategories(merged);
        seedCatDraft(merged);
        onSaved && onSaved({ categories: merged });
        showNote('Saved.');
      } else showNote(merged?.error || "Couldn't save. Try again.");
    } finally {
      setBusy(false);
    }
  };

  // ── Calendar: its own component; it reports unsaved changes up and puts its
  //    buttons in this window's footer ────────────────────────────────────────
  const [calDirty, setCalDirty] = useState(false);
  const [calFoot, setCalFoot] = useState(null);

  // ── Suggestions (§4.9): the pending queue, each shown against the CURRENT
  //    raw entry. The proposer's copy had GM-only text removed, so approving is
  //    a sighted act: only changed fields show, editable, with a warning (and a
  //    one-tap fix) when a GM-only passage would be dropped. ──────────────────
  const [proposals, setProposals] = useState(null);
  const [propDraft, setPropDraft] = useState({});
  const [openSug,   setOpenSug]   = useState(null);
  useEffect(() => {
    let alive = true;
    api.getWorldProposals(worldId).then(q => {
      if (!alive) return;
      const list = Array.isArray(q?.proposals) ? q.proposals : [];
      setProposals(list);
      const d = {};
      list.forEach(p => { d[p.id] = { name: p.name || '', fields: { ...(p.fields || {}) } }; });
      setPropDraft(d);
      setOpenSug(list[0]?.id || null);
    }).catch(() => alive && setProposals([]));
    return () => { alive = false; };
  }, [worldId]);
  const entryById = useMemo(() => Object.fromEntries((allEntries || []).map(e => [e.id, e])), [allEntries]);
  const fieldLabel = (entry, key) => {
    const cat = (categories || []).find(c => c.id === entry?.categoryId);
    return cat?.fields?.find(f => f.key === key)?.label || key;
  };
  const setPropField = (pid, key, val) => setPropDraft(d => ({ ...d, [pid]: { ...d[pid], fields: { ...d[pid].fields, [key]: val } } }));
  const lostFog = (now, draft) => [...String(now || '').matchAll(FOG_RE)].map(m => m[0]).filter(x => !String(draft || '').includes(x));
  const nextOpen = (list, gone) => list.find(p => p.id !== gone)?.id || null;

  const approve = async (p) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await api.approveProposal(worldId, p.entryId, p.id, propDraft[p.id]);
      if (res && res.ok) {
        setOpenSug(nextOpen(proposals, p.id));
        setProposals(prev => prev.filter(x => x.id !== p.id));
        setAllEntries(null);   // the entry changed; reload on next look
        onSaved && onSaved({ loreChanged: true });
        showNote(`${p.entryName || entryById[p.entryId]?.name || 'Entry'} updated. The old text is in its version history.`);
      } else showNote(res?.error || "Couldn't approve that.");
    } finally {
      setBusy(false);
    }
  };
  const turnDown = (p) => {
    const i = proposals.findIndex(x => x.id === p.id);
    const name = p.entryName || entryById[p.entryId]?.name || 'this entry';
    withUndo(`Turned down ${p.proposedBy}'s edit to ${name}.`, {
      apply:  () => { setOpenSug(nextOpen(proposals, p.id)); setProposals(prev => prev.filter(x => x.id !== p.id)); },
      revert: () => { setProposals(prev => { const n = [...prev]; n.splice(i, 0, p); return n; }); setOpenSug(p.id); },
      commit: async () => { const r = await api.rejectProposal(worldId, p.entryId, p.id); return !!(r && r.ok); },
      failText: "Couldn't turn that down. It's back.",
    });
  };

  // ── Links to fix (§4h + Wave C) ────────────────────────────────────────────
  const [allSys, setAllSys] = useState(null);
  useEffect(() => {
    if (section !== 'links' || allSys) return;
    let alive = true;
    // ⚠️ RAW TEXT ON PURPOSE. Everywhere else the app reads the SERIALIZED
    // payload. This scan inverts that deliberately: a GM-only `||[[sys:Ankheg]]||`
    // is invisible to players but still needs writing, so leaving it out would
    // hide work. Safe only because this window is owner-only, so the payload
    // the owner gets already IS raw. Shown to anyone else, it must move server-side.
    api.getSysrefEntries(worldId).then(sys => alive && setAllSys(Array.isArray(sys) ? sys : [])).catch(() => alive && setAllSys([]));
    return () => { alive = false; };
  }, [section, allSys, worldId]);

  // Two pools, matching the reader: `[[X]]` is lore, `[[sys:X]]` the Rules tier.
  const resolveLink = useMemo(() => {
    const index = (list) => {
      const map = new Map();
      for (const e of list || []) {
        const k = (e.name || '').trim().toLowerCase();
        if (k && !map.has(k)) map.set(k, e);
      }
      return map;
    };
    const lore = index(allEntries), sys = index(allSys);
    return (ns, target) => (ns === 'sys' ? sys : lore).get((target || '').trim().toLowerCase()) || null;
  }, [allEntries, allSys]);

  // Every link that leads nowhere, split by what it aimed at: a broken LORE
  // link is usually a typo or a rename; a broken SYSTEM link is a rule nobody
  // has written yet — work to do, so it lists first, most-used first.
  const linksReady = !!allEntries && !!allSys;
  const brokenLinks = useMemo(() => {
    if (!linksReady) return [];
    const map = new Map();
    for (const e of [...allEntries, ...allSys]) {
      for (const val of Object.values(e.fields || {})) {
        if (typeof val !== 'string' || !val.includes('[[')) continue;
        for (const tok of parseBody(val)) {
          if (tok.type !== 'link') continue;
          const { ns, target } = splitLinkNamespace((tok.name || '').trim());
          if (!target || resolveLink(ns, target)) continue;
          const k = `${ns || ''}:${target.trim().toLowerCase()}`;
          if (!map.has(k)) map.set(k, { key: k, name: target.trim(), ns: ns || null, refs: [] });
          const rec = map.get(k);
          if (!rec.refs.some(r => r.id === e.id)) rec.refs.push(e);
        }
      }
    }
    return Array.from(map.values());
  }, [linksReady, allEntries, allSys, resolveLink]);
  const unwrittenRules = brokenLinks.filter(b => b.ns === 'sys').sort((a, b) => b.refs.length - a.refs.length || a.name.localeCompare(b.name));
  const brokenLore = brokenLinks.filter(b => b.ns !== 'sys').sort((a, b) => a.name.localeCompare(b.name));

  // ── Navigation, closing, Esc ───────────────────────────────────────────────
  const dirty = (section === 'general' && generalDirty) || (section === 'categories' && catDirty) || (section === 'calendar' && calDirty);
  const dirtyRef = useRef(dirty); dirtyRef.current = dirty;
  const requestClose = () => {
    if (dirtyRef.current) { showNote('You have changes here. Use Cancel to drop them.'); return; }
    onClose();
  };
  const openSection = (id) => {
    if (id === section) { if (isPhone) setPage('section'); return; }
    if (dirty) { showNote('Save or cancel your changes first.'); return; }
    setSection(id);
    setPage('section');
    bodyRef.current?.scrollTo(0, 0);
  };
  const goBack = () => {
    if (dirty) { showNote('Save or cancel your changes first.'); return; }
    setPage('index');
  };
  // Runs before Dialog's own Esc (capture phase on window), so the inner
  // thing closes first. An open ⋯ menu handles its own Esc, so skip then.
  const escState = useRef({}); escState.current = { confirm, isPhone, page, dirty };
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.ck-menu')) return;
      const s = escState.current;
      if (s.confirm) { e.preventDefault(); setConfirm(null); return; }
      if (s.isPhone && s.page === 'section' && !s.dirty) { e.preventDefault(); setPage('index'); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const counts = {
    members: members?.length, campaigns: campaigns?.length, share: shares?.length,
    suggestions: proposals?.length, links: linksReady ? brokenLinks.length : undefined,
  };
  const systemName = systems.find(s => s.sheetId === systemId)?.name;
  const summary = {
    general: systemName || 'No game system',
    categories: categories ? plural(categories.filter(c => !c.hidden).length, 'shown') : 'Rename or hide',
    calendar: 'Months, weeks and eras',
    members: members ? plural(members.length, 'person', 'people') : '',
    campaigns: campaigns ? plural(campaigns.length, 'campaign') : '',
    share: shares ? (shares.length ? `${plural(shares.length, 'link')} open` : 'None open') : '',
    suggestions: proposals ? (proposals.length ? `${proposals.length} waiting` : 'Nothing waiting') : '',
    links: linksReady ? (brokenLinks.length ? plural(brokenLinks.length, 'link') : 'All links work') : 'Links that lead nowhere',
  };

  // ── Section bodies ─────────────────────────────────────────────────────────
  const generalBody = () => {
    const sys = systems.find(s => s.sheetId === draftSystem);
    return (
      <>
        <h3>General</h3>
        <div className="ck-ws-form">
          <label className="ck-lbl" htmlFor="ws-name">Name</label>
          <div className="ck-field"><input id="ws-name" value={draftName} autoComplete="off"
            onChange={e => setDraftName(e.target.value)} onKeyDown={e => e.key === 'Enter' && saveGeneral()} /></div>
          <label className="ck-lbl" htmlFor="ws-desc">Description</label>
          <div className="ck-w-text"><textarea id="ws-desc" rows={3} value={draftDesc}
            placeholder="One line on what this world is" onChange={e => setDraftDesc(e.target.value)} /></div>
          <div className="ck-ws-hint">Shows under the name on your worlds list.</div>

          {/* Changing the system doesn't rewrite entries: each keeps the system
              it was written for, which is what lets a world outlive a ruleset.
              Links to rules the new system lacks land in Links to fix. */}
          <label className="ck-lbl" htmlFor="ws-sys">Game system</label>
          <div className="ck-field"><select id="ws-sys" value={draftSystem} onChange={e => setDraftSystem(e.target.value)}>
            <option value="">None</option>
            {systems.map(s => <option key={s.sheetId} value={s.sheetId}>{s.name}</option>)}
            {/* A stamp whose bundle is gone would otherwise look like "None". */}
            {systemId && !systems.some(s => s.sheetId === systemId) && <option value={systemId}>Current system (not installed)</option>}
          </select></div>
          <div className="ck-ws-hint">
            {sys
              ? <>Adds a Rules section{sys.types ? ` with ${sys.types} kinds of entry` : ''}. Link to one with <code>[[sys:Name]]</code>. Changing this later keeps what you wrote.</>
              : 'Pick one to add a Rules section for creatures, powers and gear.'}
          </div>

          <span className="ck-lbl" style={{ paddingTop: '.9rem' }}>Backdrop</span>
          <div className="ck-ws-back">
            <div className={'pv' + (shownBackdrop ? '' : ' none')}>
              {shownBackdrop && <img src={shownBackdrop} alt="" />}
              <span>{shownBackdrop ? (draftName || world?.name) : 'No image'}</span>
            </div>
            <div className="acts">
              <input ref={fileRef} type="file" accept="image/*" onChange={pickBackdrop} hidden />
              <button type="button" className="ck-ghost" onClick={() => fileRef.current?.click()}>
                <ImageIcon size={16} />{shownBackdrop ? 'Change image' : 'Choose image'}
              </button>
              {shownBackdrop && <button type="button" className="ck-ghost" onClick={clearBackdrop}>Remove</button>}
            </div>
          </div>
          <div className="ck-ws-hint">Shown faintly behind this world's pages and on its card. Any size works.</div>
        </div>
      </>
    );
  };

  const membersBody = () => (
    <>
      <h3>Members</h3>
      <p className="ck-ws-intro">Players get in by joining one of this world's campaigns with its code. They start able to read.</p>
      {!members ? <div className="ck-quiet">Loading…</div>
        : members.length === 0 ? <div className="ck-quiet">No one yet. Share a campaign's code to invite players.</div>
        : (
          <div className="ck-ws-rows">
            {members.map(m => {
              const t = TIERS.find(x => x.id === m.tier) || TIERS[0];
              const chars = m.characters || [];
              return (
                <React.Fragment key={m.userId}>
                  <div className="ck-ws-row">
                    <span className="av" aria-hidden="true">{(m.userId || '?')[0].toUpperCase()}</span>
                    <span className="tx">
                      <span className="nm">{m.userId}</span>
                      <span className="sb">{chars.length ? `${plural(chars.length, 'character')} here` : 'No characters here'}</span>
                    </span>
                    <ActionMenu ariaLabel={`Access for ${m.userId}: ${t.label}`}
                      triggerClassName={'ck-ws-tier' + (m.tier === 'coGM' ? ' co' : '')}
                      trigger={<>{t.label}<ChevronDownIcon size={14} /></>}
                      items={TIERS.map(x => ({
                        label: <span className="ck-ws-two"><span>{x.label}</span><span className="d">{x.hint}</span></span>,
                        checked: x.id === m.tier,
                        onClick: () => changeTier(m, x.id),
                      }))} />
                    <ActionMenu ariaLabel={`More for ${m.userId}`}
                      items={[{ label: 'Remove from world', icon: TrashIcon, danger: true, onClick: () => removeMember(m) }]} />
                  </div>
                  {chars.map(ch => (
                    <div className="ck-ws-sub" key={ch.id}>
                      <span className="tx"><b>{ch.name}</b>{ch.campaignName ? ` in ${ch.campaignName}` : ''}</span>
                      <ActionMenu ariaLabel={`More for ${ch.name}`}
                        items={[{ label: `Remove from ${ch.campaignName || 'campaign'}`, icon: TrashIcon, danger: true, onClick: () => kickCharacter(m, ch) }]} />
                    </div>
                  ))}
                </React.Fragment>
              );
            })}
          </div>
        )}
    </>
  );

  const campaignsBody = () => (
    <>
      <h3>Campaigns</h3>
      <p className="ck-ws-intro">Campaigns set in this world. Players who join one can read here.</p>
      {!campaigns ? <div className="ck-quiet">Loading…</div>
        : campaigns.length === 0 ? <div className="ck-quiet">None yet.</div>
        : (
          <div className="ck-ws-rows">
            {campaigns.map(c => {
              const text = (
                <>
                  <span className="nm">{c.name || 'Untitled campaign'}</span>
                  <span className="sb">{plural(c.memberCount || 0, 'player')}, {plural(c.characterCount || 0, 'character')}{c.status === 'archived' ? ', archived' : ''}</span>
                </>
              );
              return (
                <div className="ck-ws-row" key={c.id}>
                  <span className="av sq" aria-hidden="true"><FlagIcon size={17} /></span>
                  {onOpenCampaign
                    ? <button type="button" className="tx" onClick={() => { onOpenCampaign(c.id); onClose(); }}>{text}</button>
                    : <span className="tx">{text}</span>}
                  {c.joinCode && (
                    <button type="button" className="ck-code" title="Copy join code"
                      onClick={async () => showNote((await copyText(c.joinCode)) ? `Copied ${c.joinCode}.` : `The code is ${c.joinCode}.`)}>
                      {c.joinCode}<CopyIcon size={14} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      <div className="ck-ws-hint" style={{ paddingTop: '.75rem' }}>
        To set another campaign here, pick this world when you make or edit it in Campaigns on your character list.
      </div>
    </>
  );

  const shareBody = () => (
    <>
      <h3>Share links</h3>
      <p className="ck-ws-intro">
        Anyone with a link can read this world without an account. They see what a player who can read sees. Links can't edit.
      </p>
      <div className="ck-ws-make">
        <div className="ck-field">
          <select value={shareDays} onChange={e => setShareDays(Number(e.target.value))} aria-label="How long the link lasts">
            {[1, 3, 7, 30, 90].map(d => <option key={d} value={d}>Lasts {plural(d, 'day')}</option>)}
          </select>
        </div>
        <button type="button" className="ck-primary" onClick={createShare} disabled={shareBusy}><PlusIcon size={16} />New link</button>
      </div>
      {!shares ? <div className="ck-quiet">Loading…</div>
        : shares.length === 0 ? <div className="ck-quiet">No links open. Only members can reach this world.</div>
        : (
          <div className="ck-ws-rows">
            {shares.map(s => (
              <div className={'ck-ws-row' + (s.token === freshToken ? ' ck-fadein' : '')} key={s.token}>
                <span className="av sq" aria-hidden="true"><LinkIcon size={17} /></span>
                <span className="tx">
                  <span className="nm ck-ws-url">…/world-share/{s.token.slice(0, 6)}…</span>
                  <span className="sb">Ends {shortDate(s.expiresAt)}</span>
                </span>
                <button type="button" className="ck-icon-btn" aria-label="Copy link" title="Copy link"
                  onClick={async () => showNote((await copyText(shareUrl(s.token))) ? 'Link copied.' : "Couldn't copy. Your browser blocked it.")}>
                  <CopyIcon size={17} />
                </button>
                <ActionMenu ariaLabel="More for this link"
                  items={[{ label: 'Turn off link', icon: TrashIcon, danger: true, onClick: () => turnOffShare(s) }]} />
              </div>
            ))}
          </div>
        )}
    </>
  );

  const categoriesBody = () => (
    <>
      <h3>Categories</h3>
      <p className="ck-ws-intro">Rename or hide lore categories in this world only. Hiding one keeps its entries.</p>
      {!categories ? <div className="ck-quiet">Loading…</div> : (
        <div className="ck-ws-rows">
          {categories.map(c => {
            const d = catDraft[c.id] || { label: '', hidden: false };
            const n = catCounts[c.id] || 0;
            const set = (patch) => setCatDraft(cd => ({ ...cd, [c.id]: { ...d, ...patch } }));
            return (
              <div className={'ck-ws-row' + (d.hidden ? ' off' : '')} key={c.id}>
                <span className="av sq" aria-hidden="true"><CatIcon name={c.icon} size={17} /></span>
                <input className="ck-ws-inline" value={d.label} placeholder={c.baseLabel} aria-label={`Name for ${c.baseLabel}`}
                  onChange={e => set({ label: e.target.value })} onKeyDown={e => e.key === 'Enter' && saveCategories()} />
                {d.label.trim() && d.label.trim() !== c.baseLabel && <span className="ck-ws-was">was {c.baseLabel}</span>}
                {allEntries && <span className="n hide-ph">{n ? plural(n, 'entry', 'entries') : 'Empty'}</span>}
                <button type="button" className="ck-switch" role="switch" aria-checked={!d.hidden}
                  aria-label={`Show ${d.label || c.baseLabel}`} title={d.hidden ? 'Hidden' : 'Shown'}
                  onClick={() => set({ hidden: !d.hidden })} />
              </div>
            );
          })}
        </div>
      )}
    </>
  );

  const suggestionsBody = () => {
    if (!proposals) return <><h3>Suggestions</h3><div className="ck-quiet">Loading…</div></>;
    if (!proposals.length) {
      return <><h3>Suggestions</h3><p className="ck-ws-intro">Nothing waiting. Players who can suggest edits send them here for you to approve.</p></>;
    }
    return (
      <>
        <h3>Suggestions</h3>
        <p className="ck-ws-intro">Edits players sent for you to approve. You can change the text before approving.</p>
        {proposals.map(p => {
          const open = openSug === p.id;
          const cur = entryById[p.entryId];
          const draft = propDraft[p.id] || { name: p.name, fields: p.fields || {} };
          const name = p.entryName || cur?.name || 'Entry';
          const keys = Object.keys(p.fields || {});
          const curVal = k => (typeof cur?.fields?.[k] === 'string' ? cur.fields[k] : '');
          const changed = keys.filter(k => curVal(k) !== (p.fields[k] ?? ''));
          const same = keys.filter(k => !changed.includes(k));
          const nameChanged = cur && (p.name || '') !== (cur.name || '');
          return (
            <div className="ck-ws-sug" key={p.id}>
              <button type="button" aria-expanded={open} onClick={() => setOpenSug(open ? null : p.id)}>
                <span className="ck-chev"><ChevronDownIcon size={16} /></span>
                <span className="tx">
                  <span className="nm">{name}</span>
                  <span className="sb">From {p.proposedBy}, {shortDate(p.proposedAt)}</span>
                </span>
              </button>
              {open && (
                <div className="bd ck-fadein">
                  {p.note && <p className="ck-ws-quote">“{p.note}”</p>}
                  {!cur && allEntries && <div className="ck-ws-hint" style={{ padding: '0 .25rem .75rem' }}>This entry was deleted. Approving will fail; turn it down instead.</div>}
                  {nameChanged && (
                    <div className="ck-ws-diff">
                      <div className="k">Name</div>
                      <div className="now"><span className="lbl">Now</span>{cur.name}</div>
                      <span className="lbl">Suggested</span>
                      <div className="ck-field"><input value={draft.name} aria-label="Suggested name"
                        onChange={e => setPropDraft(d => ({ ...d, [p.id]: { ...d[p.id], name: e.target.value } }))} /></div>
                    </div>
                  )}
                  {changed.map(k => {
                    const lost = lostFog(curVal(k), draft.fields[k]);
                    return (
                      <div className="ck-ws-diff" key={k}>
                        <div className="k">{fieldLabel(cur, k)}</div>
                        <div className="now"><span className="lbl">Now</span>{curVal(k) ? <Plain text={curVal(k)} /> : <em>Empty</em>}</div>
                        <span className="lbl">Suggested</span>
                        <div className="ck-w-text"><textarea value={draft.fields[k] ?? ''} aria-label={`Suggested ${fieldLabel(cur, k)}`}
                          onChange={e => setPropField(p.id, k, e.target.value)} /></div>
                        {lost.length > 0 && (
                          <div className="ck-ws-warn">
                            <WarnIcon size={16} />
                            <span>This leaves out {plural(lost.length, 'GM-only passage')}. {p.proposedBy} can't see GM-only text, so it wasn't in their copy.</span>
                            <button type="button" className="ck-ghost"
                              onClick={() => setPropField(p.id, k, `${String(draft.fields[k] || '').replace(/\s*$/, '')}\n\n${lost.join('\n\n')}`)}>
                              Keep it
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {!changed.length && !nameChanged && cur && <p className="ck-ws-same">This suggestion matches the entry as it is now.</p>}
                  {same.length > 0 && changed.length > 0 && (
                    <p className="ck-ws-same">{joinWords(same.map(k => fieldLabel(cur, k)))} {same.length === 1 ? 'is' : 'are'} the same.</p>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </>
    );
  };

  const linksBody = () => {
    const row = (bl) => (
      <div className="ck-ws-row" key={bl.key}>
        <span className="av sq" aria-hidden="true"><LinkIcon size={17} /></span>
        <span className="tx">
          <span className="nm">{bl.name}</span>
          <span className="sb">From {bl.refs.map((r, i) => (
            <React.Fragment key={r.id}>
              {i > 0 && (i === bl.refs.length - 1 ? ' and ' : ', ')}
              {onNavigateEntry
                ? <button type="button" className="ck-ws-ref" onClick={() => { onNavigateEntry(r); onClose(); }}>{r.name}</button>
                : <span className="ck-ws-ref">{r.name}</span>}
            </React.Fragment>
          ))}</span>
        </span>
        <span className="n">{plural(bl.refs.length, 'link')}</span>
      </div>
    );
    return (
      <>
        <h3>Links to fix</h3>
        {!linksReady ? <div className="ck-quiet">Checking links…</div>
          : brokenLinks.length === 0 ? <p className="ck-ws-intro">Every link leads somewhere.</p>
          : (
            <>
              <p className="ck-ws-intro">Links that don't lead anywhere yet. Players see them as plain text until they do.</p>
              {unwrittenRules.length > 0 && (
                <>
                  <div className="ck-ws-h4">Rules not written yet<span className="n">most used first</span></div>
                  <div className="ck-ws-hint" style={{ padding: '0 .25rem .4rem' }}>Add each one under Rules and every link to it starts working.</div>
                  <div className="ck-ws-rows">{unwrittenRules.map(row)}</div>
                </>
              )}
              {brokenLore.length > 0 && (
                <>
                  <div className="ck-ws-h4">No entry with this name</div>
                  <div className="ck-ws-hint" style={{ padding: '0 .25rem .4rem' }}>Usually a typo, or an entry that was renamed.</div>
                  <div className="ck-ws-rows">{brokenLore.map(row)}</div>
                </>
              )}
            </>
          )}
      </>
    );
  };

  const calendarBody = () => (
    <WorldCalendarEditor worldId={worldId} canManage={canManage} onSaved={onSaved}
      showNote={showNote} onDirtyChange={setCalDirty} footerSlot={calFoot} />
  );

  const BODY = {
    general: generalBody, members: membersBody, campaigns: campaignsBody, share: shareBody,
    categories: categoriesBody, calendar: calendarBody, suggestions: suggestionsBody, links: linksBody,
  };

  // ── Footer: the open section's one filled button ───────────────────────────
  const saveFooter = (isDirty, onSave, onCancel, disabled) => (
    <>
      {isDirty && <span className="hint">Not saved yet</span>}
      {isDirty && <button type="button" className="ck-ghost" onClick={onCancel} disabled={busy}>Cancel</button>}
      <button type="button" className="ck-primary" onClick={onSave} disabled={!isDirty || busy || disabled}>{busy ? 'Saving…' : 'Save'}</button>
    </>
  );
  const openProposal = proposals?.find(p => p.id === openSug);
  let footer = null;
  const showSection = !isPhone || page === 'section';
  if (showSection) {
    if (section === 'general') footer = saveFooter(generalDirty, saveGeneral, cancelGeneral, !draftName.trim());
    else if (section === 'categories' && categories) footer = saveFooter(catDirty, saveCategories, () => seedCatDraft(categories));
    else if (section === 'calendar') footer = <div ref={setCalFoot} style={{ display: 'contents' }} />;
    else if (section === 'suggestions' && openProposal) {
      footer = (
        <>
          <button type="button" className="ck-ghost" onClick={() => turnDown(openProposal)} disabled={busy}>Turn down</button>
          <button type="button" className="ck-primary" onClick={() => approve(openProposal)} disabled={busy || !entryById[openProposal.entryId]}>
            {busy ? 'Approving…' : 'Approve'}
          </button>
        </>
      );
    }
  }

  const nav = (
    <nav className="ck-ws-nav" aria-label="Settings sections">
      {GROUPS.map(([group, list]) => (
        <React.Fragment key={group}>
          <div className="ck-w-sec">{group}</div>
          {list.map(([id, label, Icon]) => {
            const n = counts[id];
            return (
              <button type="button" key={id} className="ck-w-item" onClick={() => openSection(id)}
                aria-current={!isPhone && section === id ? 'true' : undefined}>
                <Icon size={17} />
                <span className="txt"><span className="lb">{label}</span><span className="sm">{summary[id]}</span></span>
                {n ? <span className={'n' + (id === 'suggestions' ? ' todo' : '')}>{n}</span> : null}
                {isPhone && <span className="go"><ChevronRightIcon size={16} /></span>}
              </button>
            );
          })}
        </React.Fragment>
      ))}
    </nav>
  );

  const onSectionPage = isPhone && page === 'section';
  return (
    <>
      <Dialog size="ws" onClose={requestClose}
        title={onSectionPage ? LABEL[section] : 'World settings'}
        sub={onSectionPage ? undefined : world?.name}
        titleHidden={onSectionPage}
        lead={onSectionPage && (
          <button type="button" className="ck-w-back" onClick={goBack}><ChevronLeftIcon size={18} />Settings</button>
        )}
        footer={footer}>
        {(!isPhone || page === 'index') && nav}
        {showSection && (
          <div className="ck-ws-body ck-fadein" ref={bodyRef} key={section}>{BODY[section]()}</div>
        )}
      </Dialog>
      {confirm && (
        <Dialog size="sm" title={confirm.title} onClose={() => setConfirm(null)}
          footer={(
            <>
              <button type="button" className="ck-ghost" onClick={() => setConfirm(null)}>Cancel</button>
              <button type="button" className="ck-primary" autoFocus onClick={() => { const y = confirm.onYes; setConfirm(null); y(); }}>{confirm.yes}</button>
            </>
          )}>
          <p className="ck-ws-intro" style={{ padding: '0 .5rem', margin: 0 }}>{confirm.body}</p>
        </Dialog>
      )}
      {!parentShowNote && own.el}
    </>
  );
}

function joinWords(list) {
  return list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}
