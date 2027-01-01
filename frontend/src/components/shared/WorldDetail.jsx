// frontend/src/components/shared/WorldDetail.jsx
//
// The three-panel lore wiki for a single world ("Keep", step 3-4). Reached at
// /worlds/:id, GM-gated and owner-only (the server refuses a world you don't own).
//
// Three panels, progressively collapsed rather than a separate mobile layout:
//   1. Category rail  — the world name + its pack's lore categories.
//   2. Entry list     — the selected category's entries, a search box, a + to add.
//   3. Reader/editor  — read view (fog rendered as GM chips) or an Option-A
//                       labeled field form.
//
// On a phone it's one panel at a time (categories → list → entry) with a back
// chevron and a hamburger drawer — the owner runs games from a phone, so the
// drill-down is first-class, not an afterthought.
//
// Everything is theme-variable styled (no hardcoded colors) and everything talks
// to the server through the api.js wrappers. Lore bodies are user-authored, so
// they are ALWAYS rendered as React nodes (react-markdown + remarkKeep), NEVER
// dangerouslySetInnerHTML and never rehype-raw — literal HTML shows as text.

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { api, worldApi } from '../../api';
import { remarkKeep, splitLinkNamespace } from '../fog';
import { formatDate, diffDays, compareDates, calMonths, calEras, calWeekdays, weekdayOf } from '../calendarMath';
import WorldSettingsModal from './WorldSettingsModal';
import ActionMenu from './ActionMenu';
import Dialog from './Dialog';
import {
  MapPinIcon, UserIcon, FlagIcon, StarIcon, CalendarIcon, BuildingIcon,
  FileIcon, EyeOffIcon, ClockIcon, ChevronLeftIcon, PlusIcon, HomeIcon,
  ChevronRightIcon, ChevronDownIcon, XIcon, CopyIcon, InfoIcon, TrashIcon, PencilIcon,
  EyeIcon, BoldIcon, ItalicIcon, HeadingIcon, ListIcon, LinkIcon, ImageIcon, WikiLinkIcon,
  ArrowUpIcon, ArrowDownIcon,
  SearchIcon, GearIcon, SkullIcon, SwordsIcon, BoxIcon, DiceIcon, LogIcon,
  BestiaryIcon, SkillIcon, HindrancesIcon, PowersIcon, ArmorIcon,
  FactionsIcon, LocationIcon, DeitiesIcon, PlanesIcon, LightningIcon, FlameIcon,
  ClassIcon, SubclassIcon, SpeciesIcon, FeatIcon, BackgroundIcon, AdventuringGearIcon,
  EdgeIcon, PowerIcon, AbilityIcon,
  MagicItemIcon, MonsterIcon, GlossaryIcon, SpellIcon, VehicleIcon,
  DomainIcon, HouseRulesIcon,
} from './Icons';

// Styling lives in index.css under "World page" (the .ck-w-* classes), so the
// page follows the active theme and the ux-playbook rules in one place.

const humanSize = (n) =>
  n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`;

// For a global-search hit (§4l), the secondary line under the entry name: the
// entry's subtitle when it has one, else a short snippet of the field text around
// the match so the searcher sees WHY it matched.
//
// The text is used as received, which is safe BY CONSTRUCTION: search runs over
// `allEntries`, i.e. the payload the server already ran through
// serializeEntryForRole. A read/propose viewer's fog was stripped before it left
// the server, so there is no fogged text here to leak; owner/coGM hold raw fog and
// are MEANT to match it — a GM searching their own notes should find hidden text.
//
// This only holds while search is client-side over the serialized payload. Any
// future server-side lore search MUST search the serialized entry, not the file.
// Shared by every search-result kind (lore entry, campaign, session): find `q`
// inside one string and return a trimmed, ellipsis-bounded snippet around the
// hit, with [[wiki|links]] collapsed to their display text (display only — not
// a security control, fog is already gone by the time any of this text is in
// hand). Returns '' when `q` isn't in `v`.
function snippetAround(v, q) {
  if (typeof v !== 'string') return '';
  const idx = v.toLowerCase().indexOf(q);
  if (idx < 0) return '';
  const start = Math.max(0, idx - 24);
  const end   = Math.min(v.length, idx + q.length + 48);
  const mid = v.slice(start, end).replace(/\s+/g, ' ').trim()
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1');
  return (start > 0 ? '…' : '') + mid + (end < v.length ? '…' : '');
}

function matchSnippet(entry, q) {
  const sub = entry.fields?.subtitle;
  if (typeof sub === 'string' && sub.trim()) return sub.trim();
  const fields = entry.fields || {};
  for (const k of Object.keys(fields)) {
    if (k === 'subtitle') continue;                 // already handled above
    const hit = snippetAround(fields[k], q);
    if (hit) return hit;
  }
  return '';
}

// True if href points to a different origin than the app itself. Relative /
// same-origin links are never external. Mirrors SheetRenderer's helper so lore
// obeys the SAME admin "Allow external links" policy as character sheets.
function isExternalHref(href) {
  if (!href) return false;
  try {
    return new URL(href, window.location.origin).origin !== window.location.origin;
  } catch {
    return false;
  }
}

// Pack icon name → glyph. Unknown names fall back to a generic file icon, so a
// pack can't break the rail by declaring an icon we don't ship.
// Glyph names a PACK (lore categories) or a BUNDLE (system-reference types) may
// declare. An unknown name falls back to FileIcon, so a drop-in naming a glyph
// this app doesn't have degrades to a generic row rather than a blank one.
//
// The purpose-drawn set below replaced generic stand-ins: `location` was a map
// pin, `faction` a flag, `deity` a star, `bestiary` a skull, and armor / skill /
// hindrance / power had no glyph at all. Note the skull MOVED — it now reads as
// `hindrance` (a setback), while `bestiary` is the dragon head. A monster type
// still pointing at `skull` would show the wrong thing, which is why every
// shipped bundle and the default pack were repointed in the same change.
const ICONS = {
  // purpose-drawn
  bestiary: BestiaryIcon, skill: SkillIcon, hindrance: HindrancesIcon,
  armor: ArmorIcon, faction: FactionsIcon, edge: EdgeIcon, ability: AbilityIcon,
  // `ancestry` and `species` are the same glyph under two names — the two
  // rulebooks' words for one idea, so either bundle reads naturally.
  ancestry: SpeciesIcon,
  location: LocationIcon, deity: DeitiesIcon, plane: PlanesIcon,
  // system-reference glyphs (5e 2024 set; addressable by any bundle)
  class: ClassIcon, subclass: SubclassIcon, species: SpeciesIcon,
  feat: FeatIcon, background: BackgroundIcon,
  gear: AdventuringGearIcon, 'magic-item': MagicItemIcon,
  monster: MonsterIcon, glossary: GlossaryIcon, spell: SpellIcon,
  vehicle: VehicleIcon, domain: DomainIcon, houserule: HouseRulesIcon,
  // Four glyphs for the same idea. `power` is the generic name bundles declare;
  // swapping which one it points at re-skins every bundle at once, with no bundle
  // edit. The others are ALSO addressable by name, so a bundle can pick per type
  // (a fire-flavoured system might want `flame` on its spell list while `power`
  // stays the clawed burst elsewhere).
  //   power — the clawed arcane burst; the default
  //   bolt  — simplest silhouette; best at the rail's 17px, and doesn't imply a
  //           damage type the way a flame implies fire
  //   flame — reads as magic, but the inner curl softens at small sizes
  //   comet — the original; its detached spark streaks vanish at 17px
  power: PowerIcon,
  bolt:  LightningIcon,
  flame: FlameIcon,
  comet: PowersIcon,
  // general-purpose
  'map-pin': MapPinIcon, user: UserIcon, flag: FlagIcon, star: StarIcon,
  calendar: CalendarIcon, building: BuildingIcon,
  skull: SkullIcon, swords: SwordsIcon, box: BoxIcon, dice: DiceIcon, log: LogIcon,
};
function CatIcon({ name, ...props }) {
  const G = ICONS[name] || FileIcon;
  return <G {...props} />;
}

// The two-state visibility model. Secrecy is BINARY and lives on the ENTRY;
// capability (read / propose / coGM) lives on the MEMBER. They are independent
// axes and must never be encoded as ranks on one scale — see backend/loreAccess.js.
// There is deliberately no per-entry tiering: fog provides intra-entry secrecy, so
// a GM can share an entry freely and still hide the parts that matter.
const VIS = {
  hidden: { label: 'GMs only' },
  shared: { label: 'Players too' },
};
const VIS_ORDER = ['hidden', 'shared'];

// Prep is a list of SCENES — "The Script" template (GM Note / Cinematic /
// Location / Who's There / Move It Forward / Dialog / Skill Checks / Big Clue),
// one card per scene, in run order. [key, label, hint] — the hint is the
// template's own prompt text, shown as a placeholder so the form teaches the
// method on first use. Rendered identically in the form and the read view.
const SESSION_SCENE_FIELDS_UI = [
  ['gmNote',        'GM note',                 'Big, juicy fact for the GM only — motives, or world events influencing the scene.'],
  ['cinematic',      'Scene cinematic',        'What does the establishing shot look, sound, smell, feel like?'],
  ['location',       'Location',               'Where is it? A few short facts — use the senses.'],
  ['whoThere',       "Who's there",            'NPCs? Monsters? A few facts each, and what motivates them. Essential for improv.'],
  ['moveItForward',  'Move it forward',        'Hazards, the pressure/threat, a doom clock — how it raises the stakes into the next scene.'],
  ['dialog',         'Dialog',                 "Essential lines only — don't overcook it. A couple of short one-liners."],
  ['skillChecks',    'Possible checks',        'Environmental hazards? Charm/persuade? Perception/notice?'],
  ['bigClue',        'Big clue to reveal',     'Knowledge to move the plot along — without revealing everything. No roll required.'],
];
const emptyScene = () => ({
  name: '', gmNote: '', cinematic: '', location: '', whoThere: '',
  moveItForward: '', dialog: '', skillChecks: '', bigClue: '',
});
const emptySessionDraft = () => ({
  _id: null, number: null, title: '', date: '', inWorldDate: null, visibility: 'hidden',
  scenes: [], record: { recap: '', happened: '', clues: '', loot: '' },
  nextTime: '', encounters: [],
});

// Shown under the picker. "Shared" alone doesn't tell a GM that fog still protects
// them, which is the thing that makes sharing safe to do freely.
const VIS_HINT = {
  hidden: "Players can't see this, or that it exists.",
  shared: 'Every member can read it. Text inside || || stays GM only.',
};

// Who can read it, in words: "GMs only" or "Players can read".
function VisibilityPill({ value }) {
  const hidden = value !== 'shared';
  return (
    <span className="ck-badge" title={VIS_HINT[hidden ? 'hidden' : 'shared']}>
      {hidden ? <EyeOffIcon size={13} /> : <EyeIcon size={13} />}
      {hidden ? 'GMs only' : 'Players can read'}
    </span>
  );
}

// "GMs only / Players too" switch, used by the entry and session forms.
function VisibilitySwitch({ value, onChange }) {
  return (
    <div><span className="ck-seg" role="group" aria-label="Who can read it">
      {VIS_ORDER.map(v => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>{VIS[v].label}</button>
      ))}
    </span></div>
  );
}

// One attached file: thumbnail or file glyph, name (opens it), size, and an
// optional remove button. `extra` slots a control before remove (session
// files carry their own "who can see it" switch).
function FileRow({ a, onRemove, extra }) {
  return (
    <div className="ck-w-file">
      {a.isImage ? <img src={a.url} alt="" /> : <span className="ic"><FileIcon size={17} /></span>}
      <div className="tx">
        <a href={a.url} target="_blank" rel="noopener noreferrer">{a.name}</a>
        <div className="sz">{humanSize(a.size || 0)}</div>
      </div>
      {extra}
      {onRemove && (
        <button type="button" className="ck-icon-btn" aria-label={`Remove ${a.name}`} title="Remove" onClick={onRemove}>
          <TrashIcon size={15} />
        </button>
      )}
    </div>
  );
}

// A fogged span: a "GM only" chip WITH the hidden text beside it (the GM must
// read their own hidden lore at the table) — never a solid redaction bar. The
// server-side stripFog() hook (fog.js) removes these entirely before a body ever
// reaches a read-tier player; that enforcement is a later step.
function FogChip({ children }) {
  return <span className="ck-w-fog"><span className="k">GM only</span>{children}</span>;
}

// Inline-image layout is encoded in the markdown TITLE slot — `![alt](url "medium
// left")` — which is standard markdown (react-markdown parses it natively) and
// round-trips through JSON as literal, visible text, same ethos as fog/wiki. The
// title carries at most a size token and an align token; anything else is ignored.
const IMG_SIZES  = ['small', 'medium', 'large', 'full'];
const IMG_ALIGNS = ['left', 'center', 'right'];
const IMG_WIDTH  = { small: '25%', medium: '45%', large: '70%', full: '100%' };

function parseImgDirective(title) {
  const t = String(title || '').toLowerCase().split(/\s+/);
  return {
    size:  IMG_SIZES.find(s => t.includes(s)) || 'full',
    align: IMG_ALIGNS.find(a => t.includes(a)) || 'center',
  };
}
// Normalize back to a title string, dropping the defaults (full / center) so the
// stored body stays clean when the image is at its default look.
function buildImgDirective(size, align) {
  const parts = [];
  if (size && size !== 'full')   parts.push(size);
  if (align && align !== 'center') parts.push(align);
  return parts.join(' ');
}

// One inline image. APP-ORIGIN ONLY (relative `/…` src): an off-origin
// `![x](https://tracker/…)` a GM hand-types is NOT loaded — it degrades to its
// alt text so no third party gets a request. When `onEdit` is supplied (the
// active entry's editable reader), a hover/tap control strip lets the GM set the
// size and left/center/right alignment; each change rewrites this exact image's
// markdown (located by its source offsets) and saves. In read-only contexts
// (history preview) there are no controls, but the size/align still apply.
function InlineImage({ src, alt, title, node, onEdit }) {
  const [show, setShow] = useState(false);
  const appOrigin = typeof src === 'string' && src.startsWith('/') && !src.startsWith('//');
  if (!appOrigin) {
    return (
      <span title="Only images uploaded to this world are shown"
        style={{ color: 'var(--text-dim)', textDecoration: 'underline dotted' }}>
        {alt || 'image'}
      </span>
    );
  }

  const { size, align } = parseImgDirective(title);
  const editable = !!onEdit && node?.position;

  // The wrapper carries the width + float so text flows around a left/right image.
  const wrapStyle = {
    position: 'relative', display: 'inline-block', width: IMG_WIDTH[size], maxWidth: '100%',
    ...(align === 'left'  ? { float: 'left',  margin: '0.2rem 1rem 0.5rem 0' }
      : align === 'right' ? { float: 'right', margin: '0.2rem 0 0.5rem 1rem' }
      : { display: 'block', margin: '0.6rem auto' }),
  };

  const set = (nextSize, nextAlign) =>
    onEdit(node.position, alt || '', src, buildImgDirective(nextSize, nextAlign));

  const pill = (activeOn) => ({
    cursor: 'pointer', fontSize: '0.75rem', lineHeight: 1, minWidth: 26, height: 24,
    padding: '0 0.4rem', borderRadius: '6px',
    background: activeOn ? 'var(--bg-raised)' : 'transparent',
    color: activeOn ? 'var(--text-primary)' : 'var(--text-secondary)',
  });

  return (
    <span style={wrapStyle}
      onMouseEnter={() => editable && setShow(true)}
      onMouseLeave={() => editable && setShow(false)}
      onClick={() => editable && setShow(s => !s)}>
      <img src={src} alt={alt || ''} loading="lazy"
        style={{ display: 'block', width: '100%', height: 'auto', borderRadius: '2px' }} />
      {editable && show && (
        <span onClick={e => e.stopPropagation()} style={{
          position: 'absolute', top: '0.3rem', left: '0.3rem', right: '0.3rem',
          display: 'flex', flexWrap: 'wrap', gap: '0.25rem', alignItems: 'center',
          padding: '0.2rem', borderRadius: '8px',
          background: 'color-mix(in srgb, var(--bg-deep) 88%, transparent)',
        }}>
          {IMG_SIZES.map(s => (
            <button key={s} type="button" title={`Size: ${s}`} style={pill(s === size)}
              onMouseDown={e => e.preventDefault()} onClick={() => set(s, align)}>
              {s === 'full' ? 'Full' : s[0].toUpperCase()}
            </button>
          ))}
          <span style={{ width: '1px', alignSelf: 'stretch', background: 'var(--border)' }} />
          {IMG_ALIGNS.map(a => (
            <button key={a} type="button" title={`Align: ${a}`} style={pill(a === align)}
              onMouseDown={e => e.preventDefault()} onClick={() => set(size, a)}>
              {a === 'left' ? '◧' : a === 'right' ? '◨' : '▬'}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

// Render a lore body. ONE react-markdown pass handles all three families:
//   • clean markdown (bold/italic/headings/lists/tables) via remark-gfm,
//   • ||fog|| and [[wiki links]] via our remarkKeep plugin (fog.js).
// Everything is emitted as React nodes — NEVER dangerouslySetInnerHTML, and no
// rehype-raw, so any literal HTML an author types is shown as text, not run.
// This is the stored-XSS guard for when collaborators/players can author lore.
//
// `resolve` maps a trimmed/lower-cased name to an entry (or null); `onLink`
// navigates to a resolved entry. Both are optional — history previews pass
// neither, so links there render inert (still visibly styled, just not tappable).
// Markdown block styling lives in the `.lore-md` CSS class (index.css) so it
// stays theme-variable driven and headings can't dwarf the entry title.
// Plain CommonMark collapses a single newline inside a paragraph (you need a
// blank line for a new paragraph, or two trailing spaces for a hard break) —
// surprising for GM prose typed like a normal note, where every line break was
// meant to show. Turn every bare `\n` into a markdown hard break ("  \n") before
// handing text to react-markdown, so what the author typed is what renders. A
// blank line (`\n\n`) still reads as a paragraph break — the extra trailing
// spaces on an otherwise-blank line don't change that, CommonMark still treats
// it as blank. No new dep (the remark-breaks plugin does the same thing, but
// this is a one-line string transform, matching the app's "hand-rolled, no new
// dep" ethos for fog.js/diceParser.js).
function softBreaks(text) {
  return typeof text === 'string' ? text.replace(/\n/g, '  \n') : text;
}

// `srcMap` rewrites an inline image's src before it is rendered. Only the share
// view passes one: a body stores its images as app-origin URLs on the
// authenticated route (/api/worlds/<id>/…), which an anonymous reader can't
// fetch, so they're re-pointed at the share prefix at RENDER time. Rewriting the
// author's stored text instead would be a destructive edit of their markdown.
function LoreMarkdown({ text, resolve, onLink, onEditImage, allowExternal, srcMap }) {
  const components = useMemo(() => ({
    fog: ({ children }) => <FogChip>{children}</FogChip>,
    wikilink: ({ node, children }) => {
      const name = node?.properties?.linkname || '';
      const target = resolve ? resolve(name) : null;
      if (target && onLink) {
        return (
          <span role="link" tabIndex={0} className="ck-w-link" onClick={() => onLink(target)}
            onKeyDown={e => { if (e.key === 'Enter') onLink(target); }}>{children}</span>
        );
      }
      // broken / unresolvable link — visible so a dangling reference is obvious.
      return <span className="ck-w-link broken" title={`No entry called "${name}" yet`}>{children}</span>;
    },
    // Ordinary markdown links. OFF-ORIGIN links obey the admin "Allow external
    // links" policy (same as sheets): when it's off, an external link is
    // neutralized to plain text — no navigable href at all. Same-origin/relative
    // links are always fine. External links open in a new tab and can't
    // script-navigate (urlTransform already strips javascript:).
    a: ({ href, children }) => {
      const external = isExternalHref(href);
      if (external && !allowExternal) {
        return <span style={{ color: 'var(--text-primary)' }}>{children}</span>;
      }
      return (
        <a href={href} className="ck-w-link" {...(external ? { target: '_blank', rel: 'noopener noreferrer nofollow' } : {})}>{children}</a>
      );
    },
    // Inline images: app-origin only, with size + left/center/right controls when
    // editable. See InlineImage. (react-markdown's urlTransform already strips
    // javascript: URLs; InlineImage narrows further to same-origin for privacy.)
    img: ({ src, alt, title, node }) => (
      <InlineImage src={srcMap ? srcMap(src) : src} alt={alt} title={title} node={node} onEdit={onEditImage} />
    ),
  }), [resolve, onLink, onEditImage, allowExternal, srcMap]);

  return (
    <div className="lore-md">
      <Markdown remarkPlugins={[remarkGfm, remarkKeep]} components={components}>
        {softBreaks(text) || ''}
      </Markdown>
    </div>
  );
}

// How many suggestions the `[[` menu shows at once. The list scrolls, so this is
// about keeping the popover from swallowing the editor, not about the match count —
// the footer reports how many more there are so a long list doesn't look truncated
// by accident.
const MENU_LIMIT = 8;

// If the caret sits inside an open, still-unclosed `[[` on the current line,
// return { open, query } where `open` is the index of the `[[` and `query` is
// what's been typed after it. Returns null once the token is closed (`]]`), the
// display-text pipe is reached, or a newline intervenes — those aren't a name to
// autosuggest. Pure string math, no dep (diceParser.js ethos).
function activeWikiToken(text, caret) {
  const before = text.slice(0, caret);
  const open = before.lastIndexOf('[[');
  if (open === -1) return null;
  const inner = before.slice(open + 2);
  if (inner.includes(']]') || inner.includes('\n') || inner.includes('|')) return null;
  return { open, query: inner };
}

// A textarea that autosuggests existing entry names as you type a `[[wiki` link.
// The dropdown appears once the first character after `[[` is entered; picking a
// name inserts it and the closing `]]`, then drops the caret past the link.
// Keyboard: ↑/↓ move, Enter/Tab accept, Esc dismiss. Suggestions come from the
// world's entry names (resolution is by name, so that's exactly the valid set).
function WikiTextarea({ value, onChange, names, rows, onUploadImage, allowExternalLink, allowFog = true, placeholder, id }) {
  const ref = useRef(null);
  const imgRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [menu, setMenu] = useState(null); // { open, items, index } | null

  // Suggestions fire the moment `[[` is opened — with NO characters typed yet.
  // Requiring a character first meant the feature was invisible: you had to
  // already know a name existed to discover that names could be completed, which
  // defeats the point of an autocomplete over a set the author can't be expected
  // to remember. An empty query lists everything (capped), and typing filters it.
  const recompute = (val, caret) => {
    const tok = activeWikiToken(val, caret);
    if (!tok) { setMenu(null); return; }
    const q = tok.query.toLowerCase();
    const items = names
      .filter(n => !q || n.toLowerCase().includes(q))
      .sort((a, b) => {
        // Prefix matches first, then alphabetical. With an empty query every
        // entry ties on the first test, so it degrades to plain alphabetical.
        const sa = a.toLowerCase().startsWith(q) ? 0 : 1;
        const sb = b.toLowerCase().startsWith(q) ? 0 : 1;
        return sa - sb || a.localeCompare(b);
      });
    setMenu(items.length
      ? { open: tok.open, items: items.slice(0, MENU_LIMIT), index: 0, total: items.length }
      : null);
  };

  const accept = (name) => {
    const el = ref.current;
    if (!el || !menu) return;
    const caret = el.selectionStart;
    const next = value.slice(0, menu.open + 2) + name + ']]' + value.slice(caret);
    onChange(next);
    setMenu(null);
    const pos = menu.open + 2 + name.length + 2;
    requestAnimationFrame(() => {
      if (ref.current) { ref.current.focus(); ref.current.setSelectionRange(pos, pos); }
    });
  };

  const onKeyDown = (e) => {
    if (!menu) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setMenu(m => ({ ...m, index: (m.index + 1) % m.items.length })); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setMenu(m => ({ ...m, index: (m.index - 1 + m.items.length) % m.items.length })); }
    else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); accept(menu.items[menu.index]); }
    else if (e.key === 'Escape') { e.preventDefault(); setMenu(null); }
  };

  const NAV = ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'];

  // ---- formatting bar --------------------------------------------------------
  // Buttons that INSERT markdown/fog/wiki syntax into the textarea — never a
  // WYSIWYG/contenteditable surface. The author still sees (and can hand-edit)
  // the literal `**bold**`, `||fog||`, `[[Link]]` text, matching the app's
  // "clear to a non-technical GM" ethos. Each button wraps the current selection
  // (or drops a placeholder) and restores focus with the wrapped text selected.
  const surround = (before, after, placeholder) => {
    const el = ref.current;
    if (!el) return;
    const s = el.selectionStart, e = el.selectionEnd;
    const sel = value.slice(s, e) || placeholder;
    const next = value.slice(0, s) + before + sel + after + value.slice(e);
    onChange(next);
    const a = s + before.length;
    requestAnimationFrame(() => {
      if (ref.current) { ref.current.focus(); ref.current.setSelectionRange(a, a + sel.length); }
    });
  };

  // Prefix the line(s) the selection touches — for headings and list items.
  const prefixLine = (prefix) => {
    const el = ref.current;
    if (!el) return;
    const s = el.selectionStart;
    const lineStart = value.lastIndexOf('\n', s - 1) + 1;
    const next = value.slice(0, lineStart) + prefix + value.slice(lineStart);
    onChange(next);
    const pos = s + prefix.length;
    requestAnimationFrame(() => {
      if (ref.current) { ref.current.focus(); ref.current.setSelectionRange(pos, pos); }
    });
  };

  // Insert text at the caret (or replace the selection), leaving the caret after
  // the inserted text. Used by the image button once an upload resolves.
  const insertAtCaret = (text) => {
    const el = ref.current;
    if (!el) return;
    const s = el.selectionStart, e = el.selectionEnd;
    const next = value.slice(0, s) + text + value.slice(e);
    onChange(next);
    const pos = s + text.length;
    requestAnimationFrame(() => {
      if (ref.current) { ref.current.focus(); ref.current.setSelectionRange(pos, pos); }
    });
  };

  // Upload a picked image, then drop its markdown reference at the caret. The
  // author can then wrap it in ||…|| to fog it (the parser handles fog around an
  // image). onUploadImage returns the stored { name, url } asset (or null).
  const pickImage = async (ev) => {
    const file = ev.target.files?.[0];
    if (imgRef.current) imgRef.current.value = '';   // allow re-picking the same file
    if (!file || !onUploadImage) return;
    setUploading(true);
    try {
      const asset = await onUploadImage(file);
      if (asset && asset.url) {
        const alt = (asset.name || 'image').replace(/[[\]]/g, '');   // keep alt markdown-safe
        insertAtCaret(`![${alt}](${asset.url})`);
      }
    } finally {
      setUploading(false);
    }
  };

  // Icon buttons; onMouseDown keeps focus (and the selection) in the text box.
  const Btn = ({ onClick, title, children, disabled }) => (
    <button type="button" title={title} aria-label={title} disabled={disabled}
      onMouseDown={e => e.preventDefault()} onClick={onClick}>{children}</button>
  );

  return (
    <div className="ck-w-text">
      <div className="ck-w-tools" role="toolbar" aria-label="Formatting">
        <Btn title="Bold"      onClick={() => surround('**', '**', 'bold')}><BoldIcon size={16} /></Btn>
        <Btn title="Italic"    onClick={() => surround('*', '*', 'italic')}><ItalicIcon size={16} /></Btn>
        <Btn title="Heading"   onClick={() => prefixLine('## ')}><HeadingIcon size={16} /></Btn>
        <Btn title="List"      onClick={() => prefixLine('- ')}><ListIcon size={16} /></Btn>
        <span className="sep" />
        <Btn title="Link to an entry" onClick={() => surround('[[', ']]', '')}><WikiLinkIcon size={16} /></Btn>
        {allowFog && <Btn title="GM only text" onClick={() => surround('||', '||', 'hidden text')}><EyeOffIcon size={16} /></Btn>}
        {allowExternalLink && (
          <Btn title="Web link" onClick={() => surround('[', '](https://)', 'text')}><LinkIcon size={16} /></Btn>
        )}
        {onUploadImage && (
          <>
            <input ref={imgRef} type="file" accept="image/*" onChange={pickImage} style={{ display: 'none' }} />
            <Btn title={uploading ? 'Uploading…' : 'Add image'} disabled={uploading}
              onClick={() => imgRef.current && imgRef.current.click()}><ImageIcon size={16} /></Btn>
          </>
        )}
      </div>
      <textarea ref={ref} id={id} rows={rows} value={value} placeholder={placeholder}
        onChange={e => { onChange(e.target.value); recompute(e.target.value, e.target.selectionStart); }}
        onKeyDown={onKeyDown}
        onClick={e => recompute(value, e.target.selectionStart)}
        onKeyUp={e => { if (!NAV.includes(e.key)) recompute(value, e.target.selectionStart); }}
        onBlur={() => setTimeout(() => setMenu(null), 120)} />
      {menu && (
        <div className="ck-w-suggest" role="listbox" aria-label="Link to an entry">
          <div className="hd">Link to an entry. Arrow keys and Enter to pick, Esc to close.</div>
          {menu.items.map((n, i) => {
            // A `sys:` prefix means the stamped system tier. Labelling it keeps
            // the two namespaces distinguishable in one list, and shows the
            // prefix is part of the link rather than part of the name.
            const isSys = n.toLowerCase().startsWith('sys:');
            return (
              <button key={n} type="button" role="option" aria-selected={i === menu.index}
                onMouseDown={e => { e.preventDefault(); accept(n); }}
                onMouseEnter={() => setMenu(m => ({ ...m, index: i }))}>
                <span>{isSys ? n.slice(4) : n}</span>
                <span className="ck-w-chip">{isSys ? 'Rules' : 'Lore'}</span>
              </button>
            );
          })}
          {menu.total > menu.items.length && (
            <div className="ft">{menu.total - menu.items.length} more. Keep typing to narrow it down.</div>
          )}
        </div>
      )}
    </div>
  );
}

// §4.11 compact in-world date editor: year + month-select + day, with an era
// selector only when the calendar declares more than one era. NOT a real-world
// datepicker — this is fiction, so there's no month grid or locale logic. Degrades
// to a read-only note when the world's pack has no calendar. The value it emits is
// the structured { era, year, month, day } (1-based) the server validates, or null.
function CalendarDateField({ calendar, value, onChange, off }) {
  if (!calendar) {
    return <div className="ck-w-hint">This world has no calendar, so a date can't be set.</div>;
  }
  // The GM turned dates off for this world (World settings → Calendar). Existing
  // values stay READABLE — turning the calendar off is a display choice, not a
  // delete — but there's nothing to set a new one against, so the editor goes.
  if (off) {
    return (
      <div className="ck-w-hint">
        {value ? `${formatDate(calendar, value)}. ` : ''}Dates are turned off for this world.
      </div>
    );
  }
  const months = calMonths(calendar);
  const eras   = calEras(calendar);
  const has    = !!value;
  const month  = value?.month || 1;
  const maxDay = months[month - 1]?.days || 1;

  // Compose the next value from a partial edit. A blank year clears the whole
  // date (the field is optional); month/day are clamped into the calendar's range.
  const emit = (patch) => {
    const base = value || {
      era:  eras.length ? (calendar.epoch?.era ?? eras[0].id) : null,
      year: calendar.epoch?.year ?? 1, month: 1, day: 1,
    };
    const next = { ...base, ...patch };
    if (next.year === '' || next.year == null || Number.isNaN(Number(next.year))) { onChange(null); return; }
    const mo = Math.min(Math.max(1, parseInt(next.month, 10) || 1), months.length);
    const mx = months[mo - 1]?.days || 1;
    const dy = Math.min(Math.max(1, parseInt(next.day, 10) || 1), mx);
    onChange({ era: eras.length ? next.era : null, year: Math.trunc(Number(next.year)), month: mo, day: dy });
  };

  return (
    <div className="ck-w-date">
      <input type="number" placeholder="Year" value={has ? value.year : ''} className="ck-w-input"
        onChange={e => emit({ year: e.target.value })} style={{ width: 96 }} aria-label="Year" />
      <select value={month} onChange={e => emit({ month: e.target.value })} className="ck-w-input" aria-label="Month">
        {months.map((m, i) => <option key={i} value={i + 1}>{m.name}</option>)}
      </select>
      <input type="number" min="1" max={maxDay} placeholder="Day" value={has ? value.day : ''} className="ck-w-input"
        onChange={e => emit({ day: e.target.value })} style={{ width: 76 }} aria-label="Day" />
      {eras.length > 1 && (
        <select value={value?.era ?? eras[0].id} onChange={e => emit({ era: e.target.value })} className="ck-w-input" aria-label="Era">
          {eras.map(er => <option key={er.id} value={er.id}>{er.abbr || er.label || er.id}</option>)}
        </select>
      )}
      {has && <button type="button" className="ck-ghost" onClick={() => onChange(null)}>Clear</button>}
    </div>
  );
}

export default function WorldDetail({ user, worldId, onBack, shareToken }) {
  // `A` is the READ data source: the normal api when a logged-in user opened the
  // world, or the share-link api when an anonymous reader did. Same method names
  // either way, so every fetch below reads identically in both modes. It is
  // memoized per token in api.js, so it is reference-stable and safe in deps.
  //
  // MUTATIONS deliberately keep calling `api` directly: a share reader's role is
  // 'read', so every editing affordance is already hidden and every mutation
  // route already refuses them server-side. Routing writes through `A` would only
  // hide that fact behind a missing-method TypeError.
  const A       = worldApi(shareToken);
  const isShare = !!shareToken;

  const [world,      setWorld]      = useState(null);
  const [categories, setCategories] = useState([]);
  const [activeCat,  setActiveCat]  = useState(null);
  const [entries,    setEntries]    = useState([]);
  const [allEntries, setAllEntries] = useState([]);    // every entry, for [[wiki]] resolution
  // Wave C — the stamped system-reference tier. `sysTypes` are the reference
  // types the world's bundle declares (Edges, Powers, Bestiary…); `allSys` is
  // every system entry, the second pool [[sys:…]] links resolve against. `tier`
  // says which content tree the middle/right panels are showing. The tier is a
  // VIEW switch, not a permission: the server gates both trees identically.
  // (No `systemId` state: nothing in this view needs the stamp itself — the
  // presence of types is what drives the System rail section, and the picker
  // that changes it lives in the settings modal.)
  const [sysTypes,  setSysTypes]  = useState([]);
  const [allSys,    setAllSys]    = useState([]);
  const [tier,      setTier]      = useState('lore');   // 'lore' | 'system'
  const [calendar,   setCalendar]   = useState(null);   // §4.11: pack calendar, or null
  // The GM's "Show dates in this world" switch (World settings → Calendar). The
  // SERVER deliberately still resolves a calendar when this is on — hiding must
  // not make a save null out stored dates — so honouring it is the CLIENT's job:
  // no World Calendar rail item, no Timeline/Calendar view toggle, and date
  // fields become read-only. Dates already written stay READABLE, which is why
  // `calendar` itself is kept: formatDate still needs the month names.
  const [calHidden,  setCalHidden]  = useState(false);
  // List / Timeline / Calendar for the active category (Timeline: §4.11; Calendar
  // is the month-grid view). `calCursor` is the grid's currently-shown
  // { era, year, month } — null means "not navigated yet, use the default"
  // (the earliest dated entry, or the calendar's epoch if there are none); reset
  // to null on a category switch so a new category doesn't inherit a stale month.
  const [viewMode,   setViewMode]   = useState('list'); // 'list' | 'timeline'
  // World Calendar (rail item, world-level — NOT scoped to one category, and NOT
  // a per-entry thing). Opens a full-width month grid over EVERY dated entry in
  // the world, across every lore category, the same way Home sits above the
  // category list rather than inside it. `calCursor` is the grid's currently
  // shown { era, year, month } — null means "use the default" (the latest dated
  // entry anywhere in the world, or the calendar's epoch if there are none).
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calCursor,    setCalCursor]    = useState(null);
  const [active,     setActive]     = useState(null);   // selected entry object
  const [mode,       setMode]       = useState('read'); // 'read' | 'edit' | 'create'
  const [search,     setSearch]     = useState('');
  const [loading,    setLoading]    = useState(true);
  const [busy,       setBusy]       = useState(false);

  // ── Bottom note + Undo (same plumbing as the character list) ─────────────
  // Deletes happen 5 seconds late so Undo can simply not send them. One pending
  // change at a time: starting another, leaving the page, or closing the tab
  // sends the waiting one straight away, so a delete never silently fails.
  const [note, setNote] = useState(null);   // { key, text, undo? }
  const noteKey    = useRef(0);
  const pendingRef = useRef(null);          // { commit, timer }
  const showNote = useCallback((text, undo) => {
    noteKey.current += 1;
    setNote({ key: noteKey.current, text, undo });
  }, []);
  useEffect(() => {
    if (!note) return undefined;
    const t = setTimeout(() => setNote(n => (n && n.key === note.key ? null : n)),
      note.undo ? 5000 : Math.max(2500, note.text.length * 60));
    return () => clearTimeout(t);
  }, [note]);
  const flushPending = useCallback(() => {
    const p = pendingRef.current;
    if (!p) return;
    pendingRef.current = null;
    clearTimeout(p.timer);
    p.commit();
  }, []);
  // apply() changes the screen now, revert() puts it back, commit() does the real
  // delete and resolves true when the server agreed.
  const withUndo = (text, { apply, revert, commit, failText = "Couldn't delete that. It's back." }) => {
    flushPending();
    apply();
    const p = {
      commit: async () => {
        let ok = false;
        try { ok = await commit(); } catch { ok = false; }
        if (!ok) { revert(); showNote(failText); }
      },
    };
    p.timer = setTimeout(() => { if (pendingRef.current === p) { pendingRef.current = null; p.commit(); } }, 5000);
    pendingRef.current = p;
    showNote(text, () => {
      if (pendingRef.current !== p) return;
      clearTimeout(p.timer);
      pendingRef.current = null;
      revert();
    });
  };
  useEffect(() => {
    window.addEventListener('pagehide', flushPending);
    return () => { window.removeEventListener('pagehide', flushPending); flushPending(); };
  }, [flushPending]);

  // The top bar gets a hairline once the page scrolls under it.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // The Rules section of the side menu folds (a system can declare a dozen
  // types); it opens by itself whenever a rules entry is showing.
  const [rulesOpen, setRulesOpen] = useState(false);

  // Collapse-to-glyph search band (§4m) — same idiom as CharacterList's search:
  // a bare glyph until clicked, then the frame grows to full width and the input
  // fades in. `searchOpen` is the expanded/collapsed flag; the ref lets us focus
  // the input right after it paints.
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef(null);
  const openSearch = () => {
    setSearchOpen(true);
    setTimeout(() => searchInputRef.current?.focus(), 0);  // after the box paints
  };
  const clearSearch = () => { setSearch(''); setSearchOpen(false); };
  // Collapse only when empty — an active query keeps the band open so clicking
  // away doesn't hide the results the GM is looking at (mirrors CharacterList).
  const collapseSearch = () => { if (!search.trim()) setSearchOpen(false); };

  // Draft for the edit/create form.
  const [draft, setDraft] = useState({ name: '', fields: {}, visibility: 'hidden' });

  // History timeline modal.
  const [historyFor, setHistoryFor] = useState(null); // entry object or null
  const [versions,   setVersions]   = useState([]);
  const [preview,    setPreview]    = useState(null);  // {index, body}

  // Consolidated World Settings modal (§4.7b). One modal now houses General
  // (name/description/backdrop), Access & members (§4.7), Categories (§4j
  // rename/hide), and the Broken-links report (§4h) — each was a separate rail
  // item/modal before. `settingsSection` is which section it opens on; null
  // `settingsFor`-style flag is `settingsOpen`.
  const [settingsOpen,    setSettingsOpen]    = useState(false);
  const [settingsSection, setSettingsSection] = useState('general');
  const openSettings = (sec = 'general') => {
    setSettingsSection(sec);
    setSettingsOpen(true);
    setDrawerOpen(false);
  };

  // World landing page (§4k): a GM-authored "home" (Markdown + images) shown on
  // open, before any lore category. `showHome` means the reader shows the landing
  // rather than an entry; `landingMode` is its own read/edit switch (the landing
  // isn't a lore entry, so it doesn't share the entry `mode`/history machinery).
  // `worldAssets` is the world-level asset store (images the IMG button uploads).
  // --- Campaigns (Wave A) ----------------------------------------------------
  // The rail's campaign list, and the selected campaign's overview. `campaigns`
  // comes from GET /api/worlds/:id/campaigns, which a world MEMBER may now call —
  // a non-owner sees only the campaigns they hold a character in, with the join
  // code stripped server-side. Selecting one is a THIRD top-level rail mode
  // alongside Home and a lore category, so selectHome/selectCategory clear it.
  const [campaigns,       setCampaigns]       = useState([]);
  const [activeCampaign,  setActiveCampaign]  = useState(null);   // campaign id
  const [campaignData,    setCampaignData]    = useState(null);   // the overview payload
  const [campaignBusy,    setCampaignBusy]    = useState(false);
  const [showArchivedCamps, setShowArchivedCamps] = useState(false);
  // Prefetched, per-campaign overview + session log, keyed by campaign id — for
  // world-global search ONLY (so a query can also match campaign prose and
  // session content, not just lore). Both endpoints already role-serialize their
  // payload for whoever's asking (fog stripped, prep/joinCode absent for a
  // player), so search sees exactly what that viewer is allowed to see — no
  // separate permission check needed here. Loaded once campaigns load; small
  // worlds have few campaigns, so this is a handful of extra requests, not a scan.
  const [campaignOverviews, setCampaignOverviews] = useState({});
  const [campaignSessionsAll, setCampaignSessionsAll] = useState({});
  // The overview's edit form. `campDraft` is null in read mode; an object holding
  // the three prose fields while editing. Only the GM ever gets here — the button
  // is gated on the role the SERVER echoed back, not a client guess.
  const [campDraft,       setCampDraft]       = useState(null);
  const [campSaving,      setCampSaving]      = useState(false);

  // --- Sessions (Wave B) ------------------------------------------------------
  // The campaign's play log. `sessions` is already role-serialized by the server
  // (GET .../sessions): a player's copy has no prep, no nextTime, no encounters —
  // this component never re-derives that, only hides GM-only CHROME off
  // `campaignData.role`. `activeSession` is the selected session (or null, meaning
  // the overview shows); `sessionDraft` is non-null only while creating/editing
  // (owner-only — the server 403s a player's write regardless).
  const [sessions,        setSessions]        = useState([]);
  const [sessionsLoading, setSessionsLoading]  = useState(false);
  const [activeSession,   setActiveSession]   = useState(null);
  const [sessionDraft,    setSessionDraft]    = useState(null);
  const [sessionSaving,   setSessionSaving]   = useState(false);
  // Which scene cards are collapsed (by index) — everything starts expanded (a
  // GM reading at the table wants scenes visible; collapsing is for tidying up a
  // long prep list), separate sets for the read view and the edit form since
  // they're different sessions/views. Resets whenever the underlying session
  // changes so a new session doesn't inherit another one's fold state.
  const [viewScenesCollapsed, setViewScenesCollapsed] = useState(new Set());
  const [formScenesCollapsed, setFormScenesCollapsed] = useState(new Set());
  useEffect(() => { setViewScenesCollapsed(new Set()); }, [activeSession?.id]);
  const sessionDraftOpen = !!sessionDraft;
  useEffect(() => { setFormScenesCollapsed(new Set()); }, [sessionDraft?._id, sessionDraftOpen]);
  const toggleSceneCollapse = (setFn, i) => setFn(prev => {
    const next = new Set(prev);
    if (next.has(i)) next.delete(i); else next.add(i);
    return next;
  });

  const [showHome,     setShowHome]     = useState(true);
  const [landingMode,  setLandingMode]  = useState('read'); // 'read' | 'edit'
  const [landingDraft, setLandingDraft] = useState('');
  const [worldAssets,  setWorldAssets]  = useState([]);
  const worldFileRef = useRef(null);

  // Per-entry assets (inline images + downloadable attachments share one store).
  const [assets, setAssets] = useState([]);
  const attachInputRef = useRef(null);

  // Session attachments (Wave B follow-up). The server already role-filters the
  // list — owner gets hidden+shared, a player gets only shared — so this state is
  // just whatever GET returns, no client-side filtering.
  const [sessionAssets, setSessionAssets] = useState([]);
  const sessionAttachInputRef = useRef(null);

  // §4.9 propose tier: a member's OWN suggestions for the active entry (the server
  // returns only their own unless they're the owner). Loaded when a propose member
  // opens an entry, and refreshed after they submit.
  const [myProposals, setMyProposals] = useState([]);

  // Admin "Allow external links" policy (public setting) — governs lore exactly
  // as it governs sheets: when off, off-origin links are neutralized and the
  // format bar's Link button is hidden.
  const [allowExternal, setAllowExternal] = useState(false);
  useEffect(() => {
    api.getSettings().then(s => setAllowExternal(!!s?.allowExternalLinks)).catch(() => {});
  }, []);

  // World-level assets (landing-page images + attachments). Loaded once per world.
  useEffect(() => {
    if (isShare) return;   // owner-only route; a share reader never manages files
    api.getWorldAssets(worldId).then(r => setWorldAssets(Array.isArray(r?.assets) ? r.assets : [])).catch(() => {});
  }, [worldId, isShare]);

  // Phone drill-down: which single pane is showing. Lands on 'categories' (the
  // TOP of the stack) so the user always starts where the rail is, then drills in
  // categories → list → entry — never dropped mid-stack.
  const [isPhone, setIsPhone] = useState(() => window.matchMedia('(max-width: 640px)').matches);
  // The phone opens on the world's index ('categories': everything in the world
  // as rows, the welcome page first) and drills in from there. This replaced
  // the old drawer behind a menu button (ux-playbook round, owner-approved).
  const [pane, setPane]       = useState('categories'); // 'categories' | 'home' | 'list' | 'entry'
  const [drawerOpen, setDrawerOpen] = useState(false);
  const touch = useRef(null); // {x, y} of a touchstart, for swipe-back detection

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 640px)');
    const onChange = (e) => setIsPhone(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Initial load: the world record + the viewer's ROLE (§4.8) + categories +
  // lore. GET /api/worlds/:id returns `{ ...world, role }` — 'owner' or a member
  // tier. All the read-only chrome below is driven off that role; the SERVER is
  // the gate (it already filtered categories/entries and stripped fog), so the
  // client only decides which management controls to show, never what's visible.
  useEffect(() => {
    let alive = true;
    (async () => {
      const [w, cats, all, cal, sys, sysAll] = await Promise.all([
        A.getWorld(worldId), A.getWorldCategories(worldId), A.getLore(worldId),
        A.getWorldCalendar(worldId),   // §4.11: resolved pack calendar, or null
        A.getWorldSystem(worldId),     // Wave C: the stamp + its reference types
        A.getSysrefEntries(worldId),   // …and every system entry, for [[sys:…]]
      ]);
      if (!alive) return;
      setSysTypes(sys && Array.isArray(sys.types) ? sys.types : []);
      setAllSys(Array.isArray(sysAll) ? sysAll : []);
      setWorld(w && !w.error ? w : null);
      const list = Array.isArray(cats) ? cats : [];
      setCategories(list);
      setAllEntries(Array.isArray(all) ? all : []);
      setCalendar(cal && !cal.error ? (cal.calendar || null) : null);
      setCalHidden(!!(cal && cal.hidden));
      const firstVisible = list.find(c => !c.hidden);
      if (firstVisible) setActiveCat(firstVisible.id);
      setLoading(false);
    })();
    return () => { alive = false; };
  }, [worldId, A]);

  // Load the active category's entries (the middle-panel list).
  // The middle-panel list. `t` is the TIER, passed explicitly rather than read
  // from state: this is a useCallback, and closing over `tier` would make every
  // caller re-created on a tier switch and race a stale value mid-navigation.
  const loadEntries = useCallback(async (catId, t) => {
    if (!catId) return;
    const list = t === 'system'
      ? await A.getSysrefEntries(worldId, catId)
      : await A.getLore(worldId, catId);
    setEntries(Array.isArray(list) ? list : []);
  }, [worldId, A]);

  // Load EVERY entry in the world — the pool [[wiki]] links resolve against,
  // regardless of category. No stored link table; resolution is by name at
  // render time, so this just needs to stay fresh after any mutation.
  const loadAll = useCallback(async () => {
    const list = await A.getLore(worldId);
    setAllEntries(Array.isArray(list) ? list : []);
  }, [worldId, A]);

  // The system-reference pool, refreshed after any sysref mutation. Same
  // contract as loadAll: resolution is by NAME at render time, so this only has
  // to stay fresh — there is no stored link table on either tier.
  const loadAllSys = useCallback(async () => {
    const list = await A.getSysrefEntries(worldId);
    setAllSys(Array.isArray(list) ? list : []);
  }, [worldId, A]);

  // Load the selected entry's assets (images + attachments). One store per
  // entry, so this refreshes whenever the selected entry changes.
  const loadAssets = useCallback(async (entryId) => {
    // Owner-only route (asset management chrome). A share reader still SEES
    // inline images — those come through the member-readable download route
    // embedded in the body — they just have nothing to manage.
    if (!entryId || isShare) { setAssets([]); return; }
    const res = await api.getLoreAssets(worldId, entryId);
    setAssets(Array.isArray(res?.assets) ? res.assets : []);
  }, [worldId, isShare]);

  // §4.9: a propose member's own suggestions for an entry (server returns only theirs).
  const loadMyProposals = useCallback(async (entryId) => {
    if (!entryId) { setMyProposals([]); return; }
    const res = await api.getEntryProposals(worldId, entryId);
    setMyProposals(Array.isArray(res?.proposals) ? res.proposals : []);
  }, [worldId]);

  // Effect only LOADS the list for the active category. It deliberately does NOT
  // clear the selected entry — programmatic navigation (a wiki-link jump into
  // another category) sets activeCat AND active together, and must not race with
  // an effect that nulls active. Manual category picks clear it in selectCategory.
  useEffect(() => { if (activeCat) loadEntries(activeCat, tier); }, [activeCat, tier, loadEntries]);

  // Refresh the asset store whenever the selected entry changes (id, not object).
  // Rules (system) entries have no file store, so don't ask for one.
  useEffect(() => { loadAssets(active?.systemId ? null : active?.id); }, [active?.id, active?.systemId, loadAssets]);

  // Refresh a propose member's own suggestions when they open an entry. (Reads
  // world?.role directly rather than the derived canPropose, which is defined
  // below — keeps this effect above the capability block without a TDZ.)
  useEffect(() => {
    if (world?.role === 'propose' && active?.id) loadMyProposals(active.id);
    else setMyProposals([]);
  }, [active?.id, world?.role, loadMyProposals]);

  // The active type definition — from the pack on the lore tier, from the
  // bundle on the system tier. They are the SAME SHAPE by construction
  // (systemRef.js emits category-shaped types), which is what lets one list, one
  // reader and one form serve both trees instead of a parallel set.
  useEffect(() => { if (tier === 'system') setRulesOpen(true); }, [tier]);

  const catDef = (tier === 'system'
    ? sysTypes.find(c => c.id === activeCat)
    : categories.find(c => c.id === activeCat)) || null;

  // §4.11: calendar-date fields on the active category. The FIRST is the timeline
  // sort key ("start"); a second (e.g. "end") drives range display. A Timeline
  // view is offered only when there's a start date field AND the pack has a calendar.
  const dateFields = (catDef?.fields || []).filter(f => f.type === 'calendar-date');
  const startKey   = dateFields[0]?.key || null;
  const endKey     = dateFields.find(f => f.key !== startKey)?.key || null;
  const canTimeline = !!(startKey && calendar && !calHidden);

  // Turning the calendar off while its pane is open would leave the reader on a
  // view the rail no longer offers a way back to. Send it home instead.
  useEffect(() => {
    if (calHidden && calendarOpen) {
      setCalendarOpen(false);
      setShowHome(true);
      if (isPhone) setPane('home');
    }
  }, [calHidden, calendarOpen, isPhone]);

  // Tier-derived capabilities. The SERVER is the gate — these only decide which
  // affordances to show; every action is re-checked server-side off req.worldRole.
  //  • canEdit   (owner|coGM)   — all lore CONTENT: create, edit, delete, set
  //                               visibility, upload images, edit the landing page.
  //  • isOwner   (owner)        — STRUCTURAL only: world settings, members, pack,
  //                               world files, delete/transfer. Not canEdit, so a
  //                               coGM can never lock the owner out of their world.
  //  • canPropose(propose)      — "Suggest an edit" (submits a proposal that
  //                               never mutates the entry) + a view of their own.
  // Default to the most restrictive until the role loads, so nothing flashes.
  const role      = world?.role || null;
  // Content powers — mirrors backend isGM(): read hidden entries, create/edit/delete,
  // set visibility, see and write ||fog||, approve proposals.
  const canEdit   = role === 'owner' || role === 'coGM';
  // Structural powers — OWNER ONLY, and deliberately not canEdit. Members, pack,
  // world delete and transfer stay with one person so a coGM can never lock the
  // owner out. Matches requireWorldOwner server-side.
  const isOwner   = role === 'owner';
  const canPropose = role === 'propose';

  // Share mode only: re-point an inline image's stored app-origin URL at the
  // share prefix (see LoreMarkdown's srcMap). Anything else — an off-origin URL,
  // another world's — is returned untouched and handled by InlineImage's own
  // same-origin guard.
  // Matched by SHAPE rather than against a known world id: a share reader is
  // handed a token, not an id, and every app-origin image inside this world's
  // bodies belongs to this world by definition.
  const mapSrc = useCallback((src) => {
    if (!isShare || typeof src !== 'string') return src;
    const m = /^(?:.*)?\/api\/worlds\/[a-z0-9-]+\/(.+)$/i.exec(src);
    return m ? `${A.shareBase}/${m[1]}` : src;
  }, [isShare, A]);

  // Name → entry index for wiki-link resolution (case-insensitive, trimmed).
  // First entry wins on a name collision (disambiguate later via [[Name|display]]).
  //
  // TWO pools (Wave C): `[[Durnan]]` addresses lore, `[[sys:Ankheg]]` addresses
  // the stamped system tier. The namespace is parsed by the SAME closed-set
  // splitter the server uses (fog.js splitLinkNamespace), so client and server
  // can't disagree about what is a namespace and what is just a title with a
  // colon in it. Resolution stays late and by NAME — never a stored entry id —
  // because that is exactly what makes a system swap re-point every link
  // automatically instead of leaving a field of dead pointers.
  const resolveLink = useMemo(() => {
    const index = (list) => {
      const map = new Map();
      for (const e of list) {
        const k = (e.name || '').trim().toLowerCase();
        if (k && !map.has(k)) map.set(k, e);
      }
      return map;
    };
    const lore = index(allEntries);
    const sys  = index(allSys);
    return (raw) => {
      const { ns, target } = splitLinkNamespace((raw || '').trim());
      const pool = ns === 'sys' ? sys : lore;
      return pool.get((target || '').trim().toLowerCase()) || null;
    };
  }, [allEntries, allSys]);

  // Names offered by the [[wiki]] autosuggest — exactly the resolvable set, with
  // system entries offered in their namespaced form so accepting a suggestion
  // produces a link that actually resolves.
  const entryNames = useMemo(
    () => Array.from(new Set([
      ...allEntries.map(e => (e.name || '').trim()),
      ...allSys.map(e => `sys:${(e.name || '').trim()}`),
    ].filter(n => n && n !== 'sys:'))),
    [allEntries, allSys],
  );

  // Merged category lookup (id → { label, baseLabel, hidden, icon, … }). Includes
  // HIDDEN categories (§4j) so a search hit inside one still resolves its renamed
  // label and its hidden flag — the GM can still reach anything they authored.
  const catById = useMemo(() => {
    const m = new Map();
    for (const c of categories) m.set(c.id, c);
    return m;
  }, [categories]);

  // The same lookup for system-reference TYPES. Kept as a SEPARATE map rather
  // than merged into catById: the two id spaces are independent (a pack is free
  // to call a category `skill` while a bundle calls a type `skill`), and merging
  // them would silently label one tier's entries with the other's chip.
  const sysTypeById = useMemo(() => {
    const m = new Map();
    for (const t of sysTypes) m.set(t.id, t);
    return m;
  }, [sysTypes]);

  // The type/category definition an entry belongs to, whichever tier it's on.
  // The `systemId` stamp is the discriminator — only system entries carry one.
  const defForEntry = useCallback(
    (e) => (e && e.systemId ? sysTypeById.get(e.categoryId) : catById.get(e.categoryId)) || null,
    [catById, sysTypeById],
  );

  // World-global search (§4l, extended): scans EVERY lore entry, EVERY campaign's
  // prose, and EVERY session in the world — not just the active category or the
  // currently open campaign. Each source is already role-serialized by its own
  // endpoint (fog stripped, prep/joinCode absent for a non-owner), so a query
  // sees exactly what this viewer is allowed to see with no extra filtering here.
  // Rows are a discriminated union (`kind: 'entry' | 'campaign' | 'session'`),
  // sorted lore-first (by category label, then name) and campaigns/sessions after
  // (by campaign name, then session number); capped at 50 total, with
  // `truncated` driving a "refine your search" note.
  const searchResults = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return { rows: [], truncated: false };

    const entryHits = [];
    // Both tiers. Each list is ALREADY role-serialized by its own endpoint
    // (canSee-filtered, fog-stripped), so searching them client-side can only
    // ever match what this viewer was allowed to receive.
    for (const e of [...allEntries, ...allSys]) {
      const values = [e.name];
      const fields = e.fields || {};
      for (const k of Object.keys(fields)) {
        if (typeof fields[k] === 'string') values.push(fields[k]);
      }
      if (values.some(v => typeof v === 'string' && v.toLowerCase().includes(q))) entryHits.push(e);
    }
    entryHits.sort((a, b) => {
      const la = (defForEntry(a)?.label || a.categoryId || '').toLowerCase();
      const lb = (defForEntry(b)?.label || b.categoryId || '').toLowerCase();
      return la.localeCompare(lb) || (a.name || '').localeCompare(b.name || '');
    });
    const entryRows = entryHits.map(e => ({ kind: 'entry', key: `e:${e.id}`, entry: e, snippet: matchSnippet(e, q) }));

    const campaignRows = [];
    for (const c of campaigns) {
      const ov = campaignOverviews[c.id];
      const values = [c.name, ov?.premise, ov?.situation, ov?.threads].filter(v => typeof v === 'string');
      if (!values.some(v => v.toLowerCase().includes(q))) continue;
      const snippet = [ov?.premise, ov?.situation, ov?.threads].map(v => snippetAround(v, q)).find(Boolean) || '';
      campaignRows.push({ kind: 'campaign', key: `c:${c.id}`, campaignId: c.id, name: c.name, snippet });
    }

    const sessionRows = [];
    for (const c of campaigns) {
      for (const s of campaignSessionsAll[c.id] || []) {
        const proseFields = [
          s.title, s.record?.recap, s.record?.happened, s.record?.clues, s.record?.loot, s.nextTime,
          ...(Array.isArray(s.scenes) ? s.scenes.flatMap(sc => Object.values(sc)) : []),
        ].filter(v => typeof v === 'string');
        if (!proseFields.some(v => v.toLowerCase().includes(q))) continue;
        const snippet = proseFields.map(v => snippetAround(v, q)).find(Boolean) || '';
        sessionRows.push({
          kind: 'session', key: `s:${c.id}:${s.id}`, campaignId: c.id, campaignName: c.name, session: s, snippet,
        });
      }
    }
    campaignRows.sort((a, b) => a.name.localeCompare(b.name));
    sessionRows.sort((a, b) => a.campaignName.localeCompare(b.campaignName) || a.session.number - b.session.number);

    const all = [...entryRows, ...campaignRows, ...sessionRows];
    const CAP = 50;
    return { rows: all.slice(0, CAP), truncated: all.length > CAP };
  }, [search, allEntries, allSys, defForEntry, campaigns, campaignOverviews, campaignSessionsAll]);

  const goToCampaignResult = (campaignId) => { selectCampaign(campaignId); };
  const goToSessionResult = (campaignId, session) => {
    selectCampaign(campaignId);
    setActiveSession(session);
    setSessionDraft(null);
    if (isPhone) setPane('entry');
  };

  // (The world-level broken-links report moved into the World Settings modal
  // (§4.7b), which self-derives it the same way — no stored link table.)

  // Show the world's landing "home" in the reader (desktop) / a top-of-stack pane
  // (phone). Home sits above the lore categories, so selecting it clears the
  // active entry but leaves the category list intact behind it.
  const selectHome = () => {
    setActiveCampaign(null);
    setCampDraft(null);
    setCalendarOpen(false);
    setShowHome(true);
    setLandingMode('read');
    setActive(null);
    setMode('read');
    setDrawerOpen(false);
    if (isPhone) setPane('home');
  };

  // The World Calendar — a rail item that's a peer of Home, not a lore category
  // (it has no entries of its own; it aggregates dates OFF every category).
  const selectCalendar = () => {
    setActiveCampaign(null);
    setCampDraft(null);
    setShowHome(false);
    setActiveCat(null);
    setActive(null);
    setMode('read');
    setCalendarOpen(true);
    setSearch('');
    setDrawerOpen(false);
    if (isPhone) setPane('entry');
  };

  const selectCategory = (id, whichTier = 'lore') => {
    setActiveCampaign(null);
    setCampDraft(null);
    setCalendarOpen(false);
    setShowHome(false);
    setTier(whichTier);
    setActiveCat(id);
    setActive(null);
    setMode('read');
    setSearch('');
    setViewMode('list');   // a fresh category starts in list view
    setDrawerOpen(false);
    if (isPhone) setPane('list');
  };

  // Navigate to a specific entry, switching category if it lives elsewhere (a
  // wiki-link may point across categories). On phone this pushes to the entry pane.
  // Load the world's campaign list once. Failure is silent and leaves the section
  // empty rather than breaking the rail — a world with no campaigns is normal.
  useEffect(() => {
    let alive = true;
    if (isShare) return undefined;   // campaigns carry join codes — never on a share link
    api.getWorldCampaigns(worldId)
      .then(res => { if (alive) setCampaigns(Array.isArray(res?.campaigns) ? res.campaigns : []); })
      .catch(() => {});
    return () => { alive = false; };
  }, [worldId, isShare]);

  // Once the campaign list is in, prefetch each one's overview + session log so
  // search can reach into them. Each pair of calls is independent per campaign
  // (one failing doesn't drop the others); results land keyed by campaign id.
  useEffect(() => {
    let alive = true;
    if (!campaigns.length) { setCampaignOverviews({}); setCampaignSessionsAll({}); return; }
    Promise.all(campaigns.map(c => Promise.all([
      api.getCampaignOverview(c.id).catch(() => null),
      api.getCampaignSessions(c.id).catch(() => null),
    ]).then(([overview, sessRes]) => ({
      id: c.id,
      overview: overview && !overview.error ? overview : null,
      sessions: Array.isArray(sessRes?.sessions) ? sessRes.sessions : [],
    })))).then(results => {
      if (!alive) return;
      const ov = {}, ss = {};
      for (const r of results) { ov[r.id] = r.overview; ss[r.id] = r.sessions; }
      setCampaignOverviews(ov);
      setCampaignSessionsAll(ss);
    });
    return () => { alive = false; };
  }, [campaigns]);

  // Fetch the overview whenever a campaign is selected. A 404 here is the normal
  // "not yours" answer (the server never 403s on this route), so it clears the
  // panel rather than surfacing an error.
  useEffect(() => {
    if (!activeCampaign) { setCampaignData(null); return; }
    let alive = true;
    setCampaignBusy(true);
    api.getCampaignOverview(activeCampaign)
      .then(res => { if (alive) setCampaignData(res && !res.error ? res : null); })
      .catch(() => { if (alive) setCampaignData(null); })
      .finally(() => { if (alive) setCampaignBusy(false); });
    return () => { alive = false; };
  }, [activeCampaign]);

  // Load the play log whenever a campaign is selected. `sessions` is dropped (not
  // errored) on an empty/absent campaign — a fresh campaign with no sessions yet
  // is normal. `campaignData` (fetched in parallel above) carries the role every
  // render below reads off, so this effect doesn't need to store its own copy.
  useEffect(() => {
    if (!activeCampaign) {
      setSessions([]); setActiveSession(null); setSessionDraft(null);
      return;
    }
    let alive = true;
    setSessionsLoading(true);
    api.getCampaignSessions(activeCampaign)
      .then(res => { if (alive) setSessions(Array.isArray(res?.sessions) ? res.sessions : []); })
      .catch(() => { if (alive) setSessions([]); })
      .finally(() => { if (alive) setSessionsLoading(false); });
    return () => { alive = false; };
  }, [activeCampaign]);

  const startCampaignEdit = () => {
    if (!campaignData) return;
    setCampDraft({
      premise:   campaignData.premise   || '',
      situation: campaignData.situation || '',
      threads:   campaignData.threads   || '',
    });
  };

  // Save the three prose fields. PUT /api/campaigns/:id picks each key explicitly
  // server-side, so this body cannot touch ownedBy/joinCode/worldId even though
  // they live on the same record. On success we re-fetch the OVERVIEW rather than
  // trusting the PUT's echo: the overview is the role-serialized shape (fog, join
  // code, roster) and the raw record is not.
  const saveCampaign = async () => {
    if (!campDraft || !activeCampaign) return;
    setCampSaving(true);
    try {
      const res = await api.updateCampaign(activeCampaign, campDraft);
      if (res && !res.error) {
        const fresh = await api.getCampaignOverview(activeCampaign);
        if (fresh && !fresh.error) setCampaignData(fresh);
        setCampDraft(null);
        // The rail shows campaign NAMES, which this form does not touch — no
        // reason to refetch the list.
      }
    } catch { /* leave the draft open so the GM does not lose their text */ }
    finally { setCampSaving(false); }
  };

  const selectCampaign = (id) => {
    setCampDraft(null);          // switching campaigns discards an unsaved draft
    setActiveSession(null);
    setSessionDraft(null);
    setCalendarOpen(false);
    setShowHome(false);
    setActiveCampaign(id);
    setActiveCat(null);
    setActive(null);
    setMode('read');
    setSearch('');
    setViewMode('list');
    setDrawerOpen(false);
    // Desktop shows the campaign's sessions in the middle column and the overview
    // on the right; a phone shows that list first and drills in.
    if (isPhone) setPane('list');
  };

  // Select a session from the list (or `null` to fall back to the overview).
  const selectSession = (s) => {
    setSessionDraft(null);
    setActiveSession(s);
    if (isPhone) setPane('entry');
  };
  const selectOverview = () => {
    setSessionDraft(null);
    setActiveSession(null);
    if (isPhone) setPane('entry');
  };

  const startNewSession = () => {
    setActiveSession(null);
    // Default the in-world date to the LATEST existing session's — a new session
    // usually picks up right after the last one, and re-typing the same year/era
    // every time is exactly the kind of friction this should remove. `number` is
    // the spine of "latest" here, not the in-world date itself (a flashback
    // session could carry an earlier date than the one before it).
    const latest = sessions.reduce((best, s) => (!best || s.number > best.number) ? s : best, null);
    setSessionDraft({ ...emptySessionDraft(), inWorldDate: latest?.inWorldDate || null });
    if (isPhone) setPane('entry');
  };

  const startEditSession = (s) => {
    setSessionDraft({
      _id: s.id, number: s.number,
      title: s.title || '', date: s.date || '', inWorldDate: s.inWorldDate || null,
      visibility: s.visibility || 'hidden',
      scenes: Array.isArray(s.scenes) ? s.scenes.map(sc => ({ ...emptyScene(), ...sc })) : [],
      record: { recap: '', happened: '', clues: '', loot: '', ...(s.record || {}) },
      nextTime: s.nextTime || '',
      encounters: Array.isArray(s.encounters) ? s.encounters.map(e => ({ ...e })) : [],
    });
    if (isPhone) setPane('entry');
  };

  // Save (create or update) via the ALLOWLIST server route — the body only ever
  // carries the fields sessionFromBody accepts; the envelope (id/number/createdAt)
  // is never sent, matching the campaign-save discipline above. On success we
  // re-fetch the whole log rather than trusting the echo, so ordering-by-number
  // and any server-side clamping (e.g. a rejected bad date) show correctly.
  const saveSession = async () => {
    if (!sessionDraft || !activeCampaign) return;
    setSessionSaving(true);
    try {
      const body = {
        title: sessionDraft.title, date: sessionDraft.date || null,
        inWorldDate: sessionDraft.inWorldDate, visibility: sessionDraft.visibility,
        scenes: sessionDraft.scenes, record: sessionDraft.record,
        nextTime: sessionDraft.nextTime, encounters: sessionDraft.encounters,
      };
      const res = sessionDraft._id
        ? await api.updateSession(activeCampaign, sessionDraft._id, body)
        : await api.createSession(activeCampaign, body);
      if (res && !res.error) {
        const fresh = await api.getCampaignSessions(activeCampaign);
        const list  = Array.isArray(fresh?.sessions) ? fresh.sessions : [];
        setSessions(list);
        setActiveSession(list.find(x => x.id === res.id) || res);
        setSessionDraft(null);
      } else if (res?.error) {
        showNote(res.error);
      }
    } catch { /* leave the draft open so the GM does not lose their text */ }
    finally { setSessionSaving(false); }
  };

  // Numbers are NOT re-packed after a delete (server comment) — a gap in the log
  // is honest about what happened, so the list simply drops the removed row.
  const deleteSessionRow = (s) => {
    if (!activeCampaign || !s) return;
    const camp = activeCampaign;
    const wasOpen = activeSession?.id === s.id;
    withUndo(`Deleted session ${s.number}`, {
      apply: () => {
        setSessions(list => list.filter(x => x.id !== s.id));
        if (wasOpen) { setActiveSession(null); if (isPhone) setPane('list'); }
      },
      revert: () => {
        setSessions(list => [...list, s].sort((a, b) => a.number - b.number));
        if (wasOpen) { setActiveSession(s); if (isPhone) setPane('entry'); }
      },
      commit: async () => { const res = await api.deleteSession(camp, s.id); return !!(res && res.ok); },
    });
  };

  // Load the selected session's attachments. Runs for every role — the server
  // decides what's in the list (owner: hidden+shared, player: shared only), so
  // there's nothing to filter here.
  const loadSessionAssets = useCallback(async (sessionId) => {
    if (!activeCampaign || !sessionId) { setSessionAssets([]); return; }
    const res = await api.getSessionAssets(activeCampaign, sessionId);
    setSessionAssets(Array.isArray(res?.assets) ? res.assets : []);
  }, [activeCampaign]);
  useEffect(() => { loadSessionAssets(activeSession?.id); }, [activeSession?.id, loadSessionAssets]);

  const uploadSessionAssetFile = async (file, visibility) => {
    if (!activeCampaign || !activeSession) return;
    const res = await api.uploadSessionAsset(activeCampaign, activeSession.id, file, visibility);
    if (res && res.asset) setSessionAssets(res.assets);
    else if (res && res.error) showNote(res.error);
  };

  const toggleSessionAssetVisibility = async (a) => {
    if (!activeCampaign || !activeSession) return;
    const next = a.visibility === 'shared' ? 'hidden' : 'shared';
    const res = await api.setSessionAssetVisibility(activeCampaign, activeSession.id, a.key, next);
    if (res && res.assets) setSessionAssets(res.assets);
  };

  const removeSessionAsset = (a) => {
    if (!activeCampaign || !activeSession) return;
    const camp = activeCampaign, sid = activeSession.id, before = sessionAssets;
    withUndo(`Removed ${a.name}`, {
      apply:  () => setSessionAssets(list => list.filter(x => x.key !== a.key)),
      revert: () => setSessionAssets(before),
      commit: async () => { const res = await api.deleteSessionAsset(camp, sid, a.key); return !!(res && Array.isArray(res.assets)); },
    });
  };

  // Navigate to a lore entry from ANYWHERE a [[wiki link]] can appear — the lore
  // reader, a session's prep/record, a campaign's premise/situation/threads, the
  // landing page. `renderReader` picks its view by checking activeCampaign /
  // calendarOpen / showHome BEFORE it ever looks at `active`, so a click from
  // inside one of those modes has to explicitly back out of it, or `active`
  // gets set correctly but nothing ever renders it — the entry never appears.
  const goToEntry = (entry) => {
    if (!entry) return;
    setActiveCampaign(null);
    setCampDraft(null);
    setActiveSession(null);
    setSessionDraft(null);
    setCalendarOpen(false);
    setShowHome(false);
    // Which tree does this entry live in? A system entry carries a `systemId`
    // stamp; a lore entry never does. Switching the tier here is what makes a
    // [[sys:…]] link from a lore body land on a compendium entry with the right
    // rail highlighted and the right type definition driving the reader.
    const entryTier = entry.systemId ? 'system' : 'lore';
    if (entryTier !== tier) setTier(entryTier);
    if (entry.categoryId !== activeCat) setActiveCat(entry.categoryId);
    setActive(entry);
    setMode('read');
    if (isPhone) setPane('entry');
    // Land at the TOP of the entry you just opened. Following a [[wiki]] link
    // from deep inside a long body used to swap the reader's content while
    // leaving the window scrolled where it was, so the new entry appeared to
    // open somewhere in its middle — with its title off-screen above. This is
    // the single funnel for every navigation (list rows, wiki links, pin
    // clicks, search results all route through goToEntry), so one reset here
    // covers them all. Instant, not smooth: a long animated scroll on every
    // link is its own annoyance, and it would ignore prefers-reduced-motion.
    if (typeof window !== 'undefined') window.scrollTo(0, 0);
  };

  // Opening from the list is just navigation within the current category.
  const openEntry = goToEntry;

  // Walk one step UP the phone drill-down stack (entry → list → categories). A
  // campaign's session picker + content, and the World Calendar, are each ONE
  // merged pane (no list step), so 'entry' pops straight to 'categories' for
  // either.
  const popStack = () => {
    if (pane === 'entry') {
      if (calendarOpen) { setPane('categories'); return; }
      if (activeCampaign) { setSessionDraft(null); setCampDraft(null); setPane('list'); return; }
      if (mode === 'create') setMode('read');
      else if (mode !== 'read') { setMode('read'); return; }   // leave a form, stay on the entry
      setPane('list');
    }
    else if (pane === 'list' || pane === 'home') { setLandingMode('read'); setPane('categories'); }
    else if (onBack) onBack();
  };

  // Swipe-back polish: a rightward horizontal swipe pops the stack, matching the
  // native iOS/Android back gesture. Guarded — mostly-horizontal, past a
  // threshold — so it doesn't fire on scrolls. Back-chevron + hamburger remain
  // the reliable path if a swipe misfires (CLAUDE.md 4d: swipe is polish).
  const onTouchStart = (e) => {
    const t = e.touches[0];
    touch.current = { x: t.clientX, y: t.clientY };
  };
  const onTouchEnd = (e) => {
    if (!touch.current) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touch.current.x;
    const dy = t.clientY - touch.current.y;
    touch.current = null;
    if (dx > 70 && Math.abs(dx) > Math.abs(dy) * 1.8 && pane !== 'categories') popStack();
  };

  const startCreate = () => {
    setShowHome(false);
    setActive(null);
    // Entries start GM-only. Sharing is a deliberate act, and fog means a shared
    // entry can still hold secrets — so defaulting to hidden costs nothing.
    setDraft({ name: '', fields: {}, visibility: 'hidden', note: '' });
    setMode('create');
    if (isPhone) setPane('entry');
  };

  const startEdit = (entry) => {
    setDraft({ name: entry.name || '', fields: { ...(entry.fields || {}) }, visibility: entry.visibility || 'hidden', note: '' });
    setMode('edit');
  };

  // §4.9 propose: a `propose` member suggests an edit. Same form, but Save submits
  // a PROPOSAL (never mutates the entry) that the GM later reviews. Seeds from the
  // entry as the member currently sees it (fog already stripped server-side).
  const startPropose = (entry) => {
    if (!entry) return;
    // No `visibility` here: secrecy is a GM decision and createProposal submits
    // only name/fields/note. Carrying a value would imply the proposer has a say.
    setDraft({ name: entry.name || '', fields: { ...(entry.fields || {}) }, note: '' });
    setMode('propose');
  };

  // Refresh the CURRENT tier's list plus its resolution pool after a mutation.
  // One helper rather than the old inline pair, so a new call site can't refresh
  // the lore pool after a system edit and leave [[sys:…]] links resolving stale.
  const refreshTier = () => Promise.all(
    tier === 'system'
      ? [loadEntries(activeCat, 'system'), loadAllSys()]
      : [loadEntries(activeCat, 'lore'),   loadAll()],
  );

  const save = async () => {
    const name = draft.name.trim();
    if (!name || busy || !catDef) return;
    setBusy(true);
    try {
      if (mode === 'propose') {
        if (!active) return;
        const res = await api.createProposal(worldId, active.id, {
          name, fields: draft.fields, note: (draft.note || '').trim(),
        });
        if (res && res.id) {
          setMode('read');
          await loadMyProposals(active.id);
        }
      } else if (mode === 'create') {
        // Same body either way — the tiers share a record shape, so only the
        // endpoint differs. The server owns the `systemId` stamp; we never send it.
        const res = tier === 'system'
          ? await api.createSysrefEntry(worldId, {
              categoryId: catDef.id, name, fields: draft.fields, visibility: draft.visibility,
            })
          : await api.createLore(worldId, {
              categoryId: catDef.id, name, fields: draft.fields, visibility: draft.visibility,
            });
        if (res && res.id) {
          await refreshTier();
          setActive(res);
          setMode('read');
        } else if (res && res.error) {
          showNote(res.error);
        }
      } else if (active) {
        const body = { name, fields: draft.fields, visibility: draft.visibility };
        const res = tier === 'system'
          ? await api.updateSysrefEntry(worldId, active.id, body)
          : await api.updateLore(worldId, active.id, body);
        if (res && res.id) {
          await refreshTier();
          setActive(res);
          setMode('read');
        } else if (res && res.error) {
          showNote(res.error);
        }
      }
    } finally {
      setBusy(false);
    }
  };

  // Deleting takes the entry off the screen at once and sends the delete 5
  // seconds later, so Undo just puts it back (ux-playbook: Undo over confirm).
  const remove = (entry) => {
    const isSys = tier === 'system';
    const setPool = isSys ? setAllSys : setAllEntries;
    const listBefore = entries;
    withUndo(`Deleted ${entry.name}`, {
      apply: () => {
        setEntries(es => es.filter(e => e.id !== entry.id));
        setPool(es => es.filter(e => e.id !== entry.id));
        setActive(null); setMode('read');
        if (isPhone) setPane('list');
      },
      revert: () => {
        setEntries(listBefore);
        setPool(es => (es.some(e => e.id === entry.id) ? es : [...es, entry]));
        setActive(entry);
        if (isPhone) setPane('entry');
      },
      commit: async () => {
        const res = isSys ? await api.deleteSysrefEntry(worldId, entry.id) : await api.deleteLore(worldId, entry.id);
        return !!(res && res.ok);
      },
    });
  };

  // Upload an image via the editor's IMG button. Returns the stored asset so the
  // textarea can drop `![name](url)` at the caret. Requires an existing entry
  // (the server keys assets to the entry id), so the button only appears in edit
  // mode — a brand-new entry has no id to attach to until it's first saved.
  const uploadImage = async (file) => {
    if (!active) return null;
    const res = await api.uploadLoreAsset(worldId, active.id, file);
    if (res && res.asset) { setAssets(a => [...a, res.asset]); return res.asset; }
    if (res && res.error) showNote(res.error);
    return null;
  };

  // Upload any allowlisted file from the attachments panel.
  const uploadAsset = async (file) => {
    if (!active) return;
    const res = await api.uploadLoreAsset(worldId, active.id, file);
    if (res && res.asset) setAssets(a => [...a, res.asset]);
    else if (res && res.error) showNote(res.error);
  };

  const removeAsset = (a) => {
    if (!active) return;
    const id = active.id, before = assets;
    withUndo(`Removed ${a.name}`, {
      apply:  () => setAssets(list => list.filter(x => x.key !== a.key)),
      revert: () => setAssets(before),
      commit: async () => { const res = await api.deleteLoreAsset(worldId, id, a.key); return !!(res && Array.isArray(res.assets)); },
    });
  };

  // Apply a size/align change to ONE inline image, located by its source offsets
  // in the given field's text. Optimistic: splice the body and update local state
  // immediately (so the control feels instant), then persist with a normal PUT
  // (which snapshots history like any edit, so a resize is itself undoable).
  const applyImageDirective = async (fieldKey, position, alt, src, dir) => {
    if (!active || !position) return;
    const isSys = tier === 'system';
    const text  = active.fields?.[fieldKey] || '';
    const start = position.start.offset, end = position.end.offset;
    if (typeof start !== 'number' || typeof end !== 'number') return;
    const token = `![${alt}](${src}${dir ? ` "${dir}"` : ''})`;
    const nextText   = text.slice(0, start) + token + text.slice(end);
    const nextFields = { ...(active.fields || {}), [fieldKey]: nextText };
    const optimistic = { ...active, fields: nextFields };
    setActive(optimistic);
    setEntries(es => es.map(e => (e.id === active.id ? optimistic : e)));
    // Update the pool for the tier the entry actually lives in, or a [[sys:…]]
    // link would keep resolving to the pre-resize copy.
    const patchPool = es => es.map(e => (e.id === active.id ? optimistic : e));
    if (isSys) setAllSys(patchPool); else setAllEntries(patchPool);

    const body = { name: active.name, fields: nextFields, visibility: active.visibility };
    const res = isSys
      ? await api.updateSysrefEntry(worldId, active.id, body)
      : await api.updateLore(worldId, active.id, body);
    if (res && res.id) setActive(res);   // reconcile timestamps
  };

  const openHistory = async (entry) => {
    setHistoryFor(entry);
    setPreview(null);
    const res = await api.getLoreHistory(worldId, entry.id);
    setVersions(Array.isArray(res?.versions) ? res.versions : []);
  };

  // No confirm: restoring saves the current text to history first, so the
  // version you just replaced is one more Restore away.
  const restore = async (index) => {
    if (!historyFor) return;
    const res = await api.restoreLore(worldId, historyFor.id, index);
    if (res && res.id) {
      await refreshTier();
      setActive(res);
      setHistoryFor(null);
      setMode('read');
      showNote('Restored. The text it replaced is in Version history.');
    } else if (res?.error) showNote(res.error);
  };

  // Apply a category rename/hide saved from the World Settings modal (§4.7b). The
  // modal owns the edit UI + the PUT; here we adopt the merged list it returns and
  // keep the active category valid — if it was just hidden (or vanished), fall
  // back to the first still-visible one so the reader/list don't point at a dead
  // rail. (This was `saveCustomize`'s tail; the edit form moved into the modal.)
  const applyCategoryConfig = (merged) => {
    if (!Array.isArray(merged)) return;
    setCategories(merged);
    const stillVisible = merged.find(c => c.id === activeCat && !c.hidden);
    if (!stillVisible) {
      const firstVisible = merged.find(c => !c.hidden);
      selectCategory(firstVisible ? firstVisible.id : null);
    }
  };

  // ---- landing page handlers -------------------------------------------------
  const startEditLanding = () => { setLandingDraft(world?.landing || ''); setLandingMode('edit'); };

  const saveLanding = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await api.setWorldLanding(worldId, landingDraft);
      if (res && res.id) { setWorld(res); setLandingMode('read'); }
    } finally {
      setBusy(false);
    }
  };

  // Upload an image via the landing editor's IMG button. Unlike a lore entry, the
  // landing has no entry id — assets go to the WORLD store, so this is the
  // world-scoped uploader threaded into the SAME `WikiTextarea` onUploadImage
  // prop the lore form uses. Returns the stored asset so `![name](url)` drops in.
  const uploadWorldImage = async (file) => {
    const res = await api.uploadWorldAsset(worldId, file);
    if (res && res.asset) { setWorldAssets(a => [...a, res.asset]); return res.asset; }
    if (res && res.error) showNote(res.error);
    return null;
  };

  const uploadWorldFile = async (file) => {
    const res = await api.uploadWorldAsset(worldId, file);
    if (res && res.asset) setWorldAssets(a => [...a, res.asset]);
    else if (res && res.error) showNote(res.error);
  };

  const removeWorldAsset = (a) => {
    const before = worldAssets;
    withUndo(`Removed ${a.name}`, {
      apply:  () => setWorldAssets(list => list.filter(x => x.key !== a.key)),
      revert: () => setWorldAssets(before),
      commit: async () => { const res = await api.deleteWorldAsset(worldId, a.key); return !!(res && Array.isArray(res.assets)); },
    });
  };

  const filtered = entries.filter(e =>
    !search.trim() || (e.name || '').toLowerCase().includes(search.trim().toLowerCase())
  );

  // A non-empty query flips the entry-list panel (and, on phone, the rail itself)
  // from the active category's entries into world-global results.
  const searching = !!search.trim();

  // ---- panel renderers -------------------------------------------------------
  // Layout and look follow the ux-playbook round (mocks/world): plain rows, one
  // quiet reader surface, sentence-case headings, Edit + a ⋯ menu per page, and
  // Undo rather than confirm boxes. Classes live in index.css under "World page".

  // How many entries each category / rules type holds, for the side menu.
  const loreCounts = useMemo(() => {
    const m = new Map();
    for (const e of allEntries) m.set(e.categoryId, (m.get(e.categoryId) || 0) + 1);
    return m;
  }, [allEntries]);
  const sysCounts = useMemo(() => {
    const m = new Map();
    for (const e of allSys) m.set(e.categoryId, (m.get(e.categoryId) || 0) + 1);
    return m;
  }, [allSys]);

  // Desktop: opening a category shows its first entry rather than an empty
  // reader. (Phone shows the list first, so it's left alone there.)
  useEffect(() => {
    if (isPhone || active || mode !== 'read' || showHome || calendarOpen || activeCampaign || !activeCat) return;
    const first = entries.find(e => e.categoryId === activeCat);
    if (first) setActive(first);
  }, [isPhone, active, mode, showHome, calendarOpen, activeCampaign, activeCat, entries]);

  // ── Esc closes a form, but only when nothing in it changed. A half-written
  // session prep is too much to lose to a stray key; Cancel is there for that.
  const formBase = useRef({});
  useEffect(() => { formBase.current.entry = mode === 'read' ? null : JSON.stringify(draft); }, [mode, active?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { formBase.current.camp = campDraft ? JSON.stringify(campDraft) : null; }, [!!campDraft]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { formBase.current.sess = sessionDraft ? JSON.stringify(sessionDraft) : null; }, [!!sessionDraft, sessionDraft?._id]); // eslint-disable-line react-hooks/exhaustive-deps
  const cancelEntryForm = () => { setMode('read'); if (!active && isPhone) setPane('list'); };
  const escRef = useRef(null);
  escRef.current = (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || settingsOpen || historyFor) return;
    const same = (base, now) => base === JSON.stringify(now);
    const keep = () => showNote('You have changes here. Use Cancel to drop them.');
    if (activeCampaign && sessionDraft) return same(formBase.current.sess, sessionDraft) ? setSessionDraft(null) : keep();
    if (activeCampaign && campDraft) return same(formBase.current.camp, campDraft) ? setCampDraft(null) : keep();
    if (showHome && landingMode === 'edit') return landingDraft === (world?.landing || '') ? setLandingMode('read') : keep();
    if (mode !== 'read') return same(formBase.current.entry, draft) ? cancelEntryForm() : keep();
    if (search || searchOpen) clearSearch();
  };
  useEffect(() => {
    const onKey = (e) => escRef.current?.(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const realDate = (iso) => {
    if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso || '';
    return new Date(`${iso.slice(0, 10)}T12:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  };
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const sessionWhen = (s) => [s.date ? realDate(s.date) : null,
    s.inWorldDate && calendar ? formatDate(calendar, s.inWorldDate) : null].filter(Boolean).join(', ');
  const fogHint = (
    <div className="ck-w-hint">Wrap text in <code>||…||</code> to keep it GM only. Type <code>[[</code> to link an entry.</div>
  );
  const pageHead = (title, sub, actions) => (
    <div className="ck-w-head">
      <div className="tt"><h2>{title}</h2>{sub && <div className="sub">{sub}</div>}</div>
      {actions && <div className="ck-w-acts">{actions}</div>}
    </div>
  );
  const editBtn = (onClick, label = 'Edit') => (
    <button type="button" className="ck-ghost" onClick={onClick}><PencilIcon size={15} />{label}</button>
  );
  const formFoot = (onCancel, onSave, { saving, disabled, label = 'Save', savingLabel = 'Saving…' } = {}) => (
    <div className="ck-w-foot">
      <button type="button" className="ck-ghost" onClick={onCancel} disabled={saving}>Cancel</button>
      <button type="button" className="ck-primary" onClick={onSave} disabled={saving || disabled}>{saving ? savingLabel : label}</button>
    </div>
  );
  const eyeMark = (title = 'GMs only') => <span className="ey" title={title}><EyeOffIcon size={16} /></span>;
  // After picking a search result on a phone, the results give way to the page.
  const afterPick = () => { if (isPhone) clearSearch(); };

  // Global search results — lore and rules entries, campaigns, sessions.
  const renderResultRows = () => (
    <div className="ck-w-rows">
      {searchResults.rows.length === 0 && <div className="ck-quiet">Nothing matches “{search.trim()}”.</div>}
      {searchResults.rows.map(row => {
        if (row.kind === 'entry') {
          const e = row.entry, cat = defForEntry(e);
          const hidden = e.visibility === 'hidden' || !!cat?.hidden;
          return (
            <button key={row.key} type="button" className="ck-w-row" aria-current={active?.id === e.id ? 'true' : undefined}
              onClick={() => { goToEntry(e); afterPick(); }}>
              <span className="tx">
                <span className="nm"><span>{e.name}</span><span className="ck-w-chip">{cat?.label || e.categoryId}</span></span>
                {row.snippet && <span className="sb">{row.snippet}</span>}
              </span>
              {hidden && eyeMark(cat?.hidden ? 'In a hidden category' : 'GMs only')}
            </button>
          );
        }
        if (row.kind === 'campaign') {
          return (
            <button key={row.key} type="button" className="ck-w-row"
              aria-current={activeCampaign === row.campaignId && !activeSession ? 'true' : undefined}
              onClick={() => { goToCampaignResult(row.campaignId); afterPick(); }}>
              <span className="tx">
                <span className="nm"><span>{row.name}</span><span className="ck-w-chip">Campaign</span></span>
                {row.snippet && <span className="sb">{row.snippet}</span>}
              </span>
            </button>
          );
        }
        const s = row.session;
        return (
          <button key={row.key} type="button" className="ck-w-row"
            aria-current={activeCampaign === row.campaignId && activeSession?.id === s.id ? 'true' : undefined}
            onClick={() => { goToSessionResult(row.campaignId, s); afterPick(); }}>
            <span className="tx">
              <span className="nm"><span>{s.title || `Session ${s.number}`}</span><span className="ck-w-chip">Session {s.number}</span></span>
              <span className="sb">{row.snippet || row.campaignName}</span>
            </span>
          </button>
        );
      })}
      {searchResults.truncated && <div className="ck-quiet">Showing the first 50. Add a word to narrow it down.</div>}
    </div>
  );

  // The side menu: Home and Calendar, then Lore, Campaigns and Rules. On a
  // phone the same rows are the world's index page, each with a › to say it opens.
  const railItem = ({ key, label, icon, on, n, onClick, dim }) => (
    <button key={key} type="button" className={`ck-w-item${dim ? ' dim' : ''}`}
      aria-current={on && !isPhone ? 'true' : undefined} onClick={onClick}>
      {icon}<span className="lb">{label}</span>
      {n ? <span className="n">{n}</span> : null}
      {isPhone && <span className="go"><ChevronRightIcon size={16} /></span>}
    </button>
  );
  const inLore = !showHome && !calendarOpen && !activeCampaign;
  const renderRail = () => {
    const visibleCamps = campaigns.filter(c => showArchivedCamps || c.status !== 'archived');
    const archivedN = campaigns.filter(c => c.status === 'archived').length;
    return (
      <nav className="ck-w-rail" aria-label="World">
        {railItem({ key: 'home', label: isPhone ? 'Welcome page' : 'Home', icon: <HomeIcon size={17} />,
          on: showHome && !activeCampaign && !calendarOpen, onClick: selectHome })}
        {calendar && !calHidden && railItem({ key: 'cal', label: 'Calendar', icon: <CalendarIcon size={17} />,
          on: calendarOpen, onClick: selectCalendar })}

        <div className="ck-w-sec">Lore</div>
        {categories.filter(c => !c.hidden).map(c => railItem({
          key: c.id, label: c.label, icon: <CatIcon name={c.icon} size={17} />, n: loreCounts.get(c.id),
          on: inLore && tier === 'lore' && c.id === activeCat, onClick: () => selectCategory(c.id),
        }))}

        {/* Campaigns — a PEER of the whole lore tree, not a lore category.
            Campaigns have children (sessions), live in campaigns.json rather
            than the pack, and are cross-user relational. */}
        {campaigns.length > 0 && (
          <>
            <div className="ck-w-sec">Campaigns</div>
            {visibleCamps.map(c => railItem({
              key: `camp-${c.id}`, label: c.name, icon: <CatIcon name="flag" size={17} />, dim: c.status === 'archived',
              on: c.id === activeCampaign, onClick: () => selectCampaign(c.id),
            }))}
            {archivedN > 0 && (
              <button type="button" className="ck-w-more" onClick={() => setShowArchivedCamps(v => !v)}>
                {showArchivedCamps ? 'Hide archived' : `Show archived (${archivedN})`}
              </button>
            )}
          </>
        )}

        {/* Rules (Wave C's system reference). Only when the world is stamped
            with a system whose bundle declares types; folds, since a system can
            declare a dozen. */}
        {sysTypes.length > 0 && (
          <>
            <button type="button" className="ck-w-sec" aria-expanded={rulesOpen} onClick={() => setRulesOpen(v => !v)}>
              <span className="ck-chev"><ChevronDownIcon size={15} /></span>Rules
            </button>
            {rulesOpen && sysTypes.map(t => railItem({
              key: `sys-${t.id}`, label: t.label, icon: <CatIcon name={t.icon} size={17} />, n: sysCounts.get(t.id),
              on: inLore && tier === 'system' && t.id === activeCat, onClick: () => selectCategory(t.id, 'system'),
            }))}
          </>
        )}
      </nav>
    );
  };

  const entryRow = (e, when) => (
    <button key={e.id} type="button" className="ck-w-row" onClick={() => openEntry(e)}
      aria-current={active?.id === e.id && mode !== 'create' ? 'true' : undefined}>
      <span className="tx">
        {when && <span className="when">{when}</span>}
        <span className="nm"><span>{e.name}</span></span>
        {e.fields?.subtitle && <span className="sb">{e.fields.subtitle}</span>}
      </span>
      {e.visibility === 'hidden' && eyeMark()}
    </button>
  );

  // §4.11 Timeline — a VIEW of the active category's entries (NOT a new fetch:
  // `entries` is already the canSee-filtered, fog-stripped §4.8 payload). Dated
  // entries sort by compareDates(start); undated ones bucket at the end.
  const renderTimeline = () => {
    const dated = [], undated = [];
    for (const e of entries) {
      const s = e.fields?.[startKey];
      if (s && Number.isInteger(s.year)) dated.push(e); else undated.push(e);
    }
    dated.sort((a, b) => compareDates(calendar, a.fields[startKey], b.fields[startKey]));
    return (
      <div className="ck-w-rows">
        {!dated.length && !undated.length && <div className="ck-quiet">Nothing here yet.</div>}
        {dated.map((e, i) => {
          const s = e.fields[startKey];
          const end = endKey ? e.fields?.[endKey] : null;
          const gap = i > 0 ? diffDays(calendar, s, dated[i - 1].fields[startKey]) : null;
          const when = `${formatDate(calendar, s)}${end && Number.isInteger(end.year) ? ` to ${formatDate(calendar, end)}` : ''}`
            + (gap != null && gap > 0 ? `, ${plural(gap, 'day')} later` : '');
          return entryRow(e, when);
        })}
        {undated.length > 0 && (
          <>
            <div className="ck-w-sub-h">No date<span className="n">{undated.length}</span></div>
            {undated.map(e => entryRow(e))}
          </>
        )}
      </div>
    );
  };

  // The World Calendar — a rail-level pane (like Home), NOT scoped to one
  // category. Aggregates every dated entry in the whole world from `allEntries`
  // (already canSee-filtered) — no extra fetch. Each category can declare its
  // own date field, so it's looked up per entry.
  const globalDatedEntries = useMemo(() => {
    const out = [];
    for (const e of allEntries) {
      const cat = catById.get(e.categoryId);
      const dateField = (cat?.fields || []).find(f => f.type === 'calendar-date');
      if (!dateField) continue;
      const d = e.fields?.[dateField.key];
      if (d && Number.isInteger(d.year)) out.push({ entry: e, catLabel: cat.label, date: d });
    }
    return out;
  }, [allEntries, catById]);

  // Opens on the LATEST dated entry's month anywhere in the world, then
  // `calCursor` takes over once the GM moves with ‹ ›.
  const defaultCalCursor = () => {
    if (!calendar) return null;
    if (globalDatedEntries.length) {
      const latest = globalDatedEntries.slice().sort((a, b) => compareDates(calendar, b.date, a.date))[0];
      return { era: latest.date.era, year: latest.date.year, month: latest.date.month };
    }
    const eras = calEras(calendar);
    return { era: calendar.epoch?.era ?? (eras[0]?.id ?? null), year: calendar.epoch?.year || 1, month: 1 };
  };

  const renderWorldCalendarPane = () => {
    if (!calendar) return null;
    const cursor = calCursor || defaultCalCursor();
    if (!cursor) return null;
    const months   = calMonths(calendar);
    const weekdays = calWeekdays(calendar);
    const eras     = calEras(calendar);
    const monthDef = months[cursor.month - 1];
    const monthDays = monthDef?.days || 0;
    const eraObj = eras.find(er => er.id === cursor.era);
    const gotoMonth = (delta) => {
      let month = cursor.month + delta, year = cursor.year;
      if (month < 1) { month = months.length; year -= 1; }
      else if (month > months.length) { month = 1; year += 1; }
      setCalCursor({ era: cursor.era, year, month });
    };
    // Multi-day entries show on their START day only.
    const byDay = new Map();
    for (const { entry, catLabel, date: d } of globalDatedEntries) {
      if (d.year !== cursor.year || d.month !== cursor.month) continue;
      if (eras.length && d.era !== cursor.era) continue;
      if (!byDay.has(d.day)) byDay.set(d.day, []);
      byDay.get(d.day).push({ entry, catLabel });
    }
    let leadBlanks = 0;
    if (weekdays.length) {
      const idx = weekdays.indexOf(weekdayOf(calendar, { era: cursor.era, year: cursor.year, month: cursor.month, day: 1 }));
      leadBlanks = idx >= 0 ? idx : 0;
    }
    const cols = weekdays.length || 7;
    const cells = [];
    for (let i = 0; i < leadBlanks; i++) cells.push(null);
    for (let day = 1; day <= monthDays; day++) cells.push(day);
    return (
      <>
        {pageHead(`${monthDef?.name || `Month ${cursor.month}`} ${cursor.year}${eraObj ? ` ${eraObj.abbr || eraObj.label || eraObj.id}` : ''}`, 'Calendar', (
          <>
            <button type="button" className="ck-icon-btn" onClick={() => gotoMonth(-1)} aria-label="Previous month" title="Previous month"><ChevronLeftIcon size={18} /></button>
            <button type="button" className="ck-icon-btn" onClick={() => gotoMonth(1)} aria-label="Next month" title="Next month"><ChevronRightIcon size={18} /></button>
          </>
        ))}
        <div className="ck-w-cal" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, marginTop: '1.1rem' }}>
          {weekdays.map(w => <div key={`w-${w}`} className="wd">{w}</div>)}
          {cells.map((day, i) => day == null ? <div key={`b${i}`} /> : (
            <div key={day} className="day">
              <span>{day}</span>
              {(byDay.get(day) || []).slice(0, 3).map(({ entry, catLabel }) => (
                <button key={entry.id} type="button" onClick={() => goToEntry(entry)} title={`${entry.name} (${catLabel})`}>{entry.name}</button>
              ))}
              {(byDay.get(day) || []).length > 3 && <span>{byDay.get(day).length - 3} more</span>}
            </div>
          ))}
        </div>
        {globalDatedEntries.length === 0 && (
          <p className="ck-w-quiet" style={{ marginTop: '1rem' }}>
            No entries have a date yet. A category needs a date field, and an entry needs it filled in.
          </p>
        )}
      </>
    );
  };

  // A campaign's middle column: Overview, then its sessions, newest first.
  const renderCampaignList = () => {
    const isCampGM = campaignData?.role === 'owner';
    const list = [...sessions].sort((a, b) => b.number - a.number);
    const camp = campaigns.find(c => c.id === activeCampaign);
    return (
      <section>
        <div className="ck-w-col-h">
          <h2>{camp?.name || campaignData?.name || 'Campaign'}</h2>
          {isCampGM && (
            <button type="button" className="ck-icon-btn" onClick={startNewSession} aria-label="New session" title="New session"><PlusIcon size={18} /></button>
          )}
        </div>
        <div className="ck-w-rows">
          <button type="button" className="ck-w-row" onClick={selectOverview}
            aria-current={!activeSession && !sessionDraft ? 'true' : undefined}>
            <span className="tx">
              <span className="nm"><span>Overview</span></span>
              <span className="sb">{isCampGM ? 'Premise, party, join code' : 'Premise and party'}</span>
            </span>
          </button>
        </div>
        <div className="ck-w-sub-h">Sessions<span className="n">{sessions.length}</span></div>
        <div className="ck-w-rows">
          {sessionsLoading && !sessions.length && <div className="ck-quiet">Loading…</div>}
          {!sessionsLoading && !sessions.length && (
            <div className="ck-quiet">{isCampGM ? 'No sessions yet. Use + to start one.' : 'No sessions shared yet.'}</div>
          )}
          {list.map(s => (
            <button key={s.id} type="button" className="ck-w-row" onClick={() => selectSession(s)}
              aria-current={activeSession?.id === s.id && !sessionDraft ? 'true' : undefined}>
              <span className="tx">
                <span className="nm"><span>{s.number}. {s.title || 'Untitled session'}</span></span>
                {sessionWhen(s) && <span className="sb">{sessionWhen(s)}</span>}
              </span>
              {isCampGM && s.visibility === 'hidden' && eyeMark()}
            </button>
          ))}
        </div>
      </section>
    );
  };

  // The read view of one session. The payload is already role-serialized by the
  // server: a player's `s` has no scenes/nextTime/encounters at all, so this
  // branches on `campaignData.role` only to hide GM chrome.
  const renderSessionDetail = () => {
    const s = activeSession;
    if (!s) return null;
    const isCampGM = campaignData?.role === 'owner';
    const prose = (label, text) => !text ? null : (
      <>
        <h3 className="ck-w-h3">{label}</h3>
        <LoreMarkdown text={text} resolve={resolveLink} onLink={goToEntry} allowExternal={allowExternal} srcMap={mapSrc} />
      </>
    );
    const scenes = Array.isArray(s.scenes) ? s.scenes : [];
    const hasRecord = s.record?.recap || s.record?.happened || s.record?.clues || s.record?.loot;
    const sub = [`Session ${s.number}`, sessionWhen(s)].filter(Boolean).join(', ');
    return (
      <>
        {pageHead(s.title || `Session ${s.number}`, sub, isCampGM && (
          <>
            {editBtn(() => startEditSession(s))}
            <ActionMenu ariaLabel="More actions" items={[
              { label: 'Add file', icon: FileIcon, onClick: () => sessionAttachInputRef.current?.click() },
              { divider: true },
              { label: 'Delete session', icon: TrashIcon, danger: true, onClick: () => deleteSessionRow(s) },
            ]} />
          </>
        ))}
        {isCampGM && (
          <>
            <input ref={sessionAttachInputRef} type="file" style={{ display: 'none' }}
              onChange={e => {
                const f = e.target.files?.[0];
                if (sessionAttachInputRef.current) sessionAttachInputRef.current.value = '';
                if (f) uploadSessionAssetFile(f, 'hidden');
              }} />
            <div className="ck-w-meta"><VisibilityPill value={s.visibility} /></div>
            <h3 className="ck-w-h3">
              Prep <span className="ck-info" title="Prep is never shown to players"><InfoIcon size={14} /></span>
            </h3>
            {scenes.length === 0 ? <div className="ck-w-quiet">No scenes planned.</div> : scenes.map((sc, i) => {
              const open = !viewScenesCollapsed.has(i);
              return (
                <div key={i} className="ck-w-scene" data-open={open}>
                  <button type="button" className="hd" aria-expanded={open}
                    onClick={() => toggleSceneCollapse(setViewScenesCollapsed, i)}>
                    <span className="ck-chev"><ChevronDownIcon size={15} /></span>
                    <span className="num">{i + 1}</span>
                    <span>{sc.name || 'Untitled scene'}</span>
                  </button>
                  {open && (
                    <div className="bd">
                      {SESSION_SCENE_FIELDS_UI.map(([k, label]) => sc[k] ? (
                        <div key={k}>
                          <div className="lb">{label}</div>
                          <LoreMarkdown text={sc[k]} resolve={resolveLink} onLink={goToEntry} allowExternal={allowExternal} srcMap={mapSrc} />
                        </div>
                      ) : null)}
                      {!SESSION_SCENE_FIELDS_UI.some(([k]) => sc[k]) && <div className="ck-w-quiet">Nothing written for this scene.</div>}
                    </div>
                  )}
                </div>
              );
            })}
          </>
        )}

        {hasRecord ? (
          <>
            {prose('Recap', s.record?.recap)}
            {prose('What happened', s.record?.happened)}
            {prose('Clues handed out', s.record?.clues)}
            {prose('Loot', s.record?.loot)}
          </>
        ) : (
          <>
            <h3 className="ck-w-h3">What happened</h3>
            <div className="ck-w-quiet">{isCampGM ? 'Not written yet.' : "The GM hasn't shared this yet."}</div>
          </>
        )}

        {isCampGM && (s.nextTime ? prose('Next time', s.nextTime) : (
          <><h3 className="ck-w-h3">Next time</h3><div className="ck-w-quiet">Not written yet.</div></>
        ))}

        {isCampGM && Array.isArray(s.encounters) && s.encounters.length > 0 && (
          <>
            <h3 className="ck-w-h3">Encounters</h3>
            {s.encounters.map((e, i) => (
              <div key={i} className="ck-w-file">
                <div className="tx">{e.name || `Encounter ${i + 1}`}</div>
                <span className="ck-badge">{e.status === 'run' ? 'Played' : 'Ready'}</span>
              </div>
            ))}
          </>
        )}

        {/* Files. The server already filtered `sessionAssets` for this role. The
            GM can change who sees each file and remove it; players just open. */}
        {sessionAssets.length > 0 && (
          <>
            <h3 className="ck-w-h3">Files<span className="n">{sessionAssets.length}</span></h3>
            {sessionAssets.map(a => (
              <FileRow key={a.key} a={a} onRemove={isCampGM ? () => removeSessionAsset(a) : undefined}
                extra={isCampGM && (
                  <button type="button" className="ck-badge" onClick={() => toggleSessionAssetVisibility(a)}
                    title="Change who can see this file">
                    {a.visibility === 'shared' ? <><EyeIcon size={13} />Players can see</> : <><EyeOffIcon size={13} />GMs only</>}
                  </button>
                )} />
            ))}
          </>
        )}
      </>
    );
  };

  // The create/edit form — owner-only (the server 403s a player's write anyway).
  // Prep is a list of scenes (add/remove/reorder), each with the "Script"
  // template's prompts. No fog on Prep fields: Prep is never sent to players at
  // all, so ||fog|| inside it would hide nothing further. Fog stays on Record.
  const renderSessionForm = () => {
    const d = sessionDraft;
    if (!d) return null;
    const isNew = !d._id;
    const setRecord = (k, v) => setSessionDraft(dr => ({ ...dr, record: { ...dr.record, [k]: v } }));
    const field = (label, value, onChange, { rows = 3, hint, fog = true } = {}) => (
      <>
        <div className="ck-lbl">{label}</div>
        <WikiTextarea rows={rows} value={value} names={entryNames} onChange={onChange} placeholder={hint}
          allowExternalLink={allowExternal} allowFog={fog} />
      </>
    );
    const addScene    = () => setSessionDraft(dr => ({ ...dr, scenes: [...dr.scenes, emptyScene()] }));
    const updateScene = (i, patch) => setSessionDraft(dr => ({ ...dr, scenes: dr.scenes.map((sc, idx) => idx === i ? { ...sc, ...patch } : sc) }));
    const removeScene = (i) => setSessionDraft(dr => ({ ...dr, scenes: dr.scenes.filter((_, idx) => idx !== i) }));
    const moveScene   = (i, dir) => setSessionDraft(dr => {
      const j = i + dir;
      if (j < 0 || j >= dr.scenes.length) return dr;
      const next = dr.scenes.slice();
      [next[i], next[j]] = [next[j], next[i]];
      return { ...dr, scenes: next };
    });
    const addEncounter    = () => setSessionDraft(dr => ({ ...dr, encounters: [...dr.encounters, { name: '', notes: '', status: 'ready' }] }));
    const updateEncounter = (i, patch) => setSessionDraft(dr => ({ ...dr, encounters: dr.encounters.map((e, idx) => idx === i ? { ...e, ...patch } : e) }));
    const removeEncounter = (i) => setSessionDraft(dr => ({ ...dr, encounters: dr.encounters.filter((_, idx) => idx !== i) }));

    return (
      <div className="ck-w-form">
        {pageHead(isNew ? 'New session' : `Edit session ${d.number}`)}
        <div className="ck-w-two" style={{ marginTop: '.75rem' }}>
          <div>
            <label className="ck-lbl" htmlFor="ss-title">Title</label>
            <label className="ck-field"><input id="ss-title" value={d.title} autoFocus placeholder="The counting house"
              onChange={e => setSessionDraft(dr => ({ ...dr, title: e.target.value }))} /></label>
          </div>
          <div>
            <label className="ck-lbl" htmlFor="ss-date">Played on</label>
            <label className="ck-field"><input id="ss-date" type="date" value={d.date || ''}
              onChange={e => setSessionDraft(dr => ({ ...dr, date: e.target.value }))} /></label>
          </div>
        </div>
        {calendar && (
          <>
            <div className="ck-lbl">Date in the world</div>
            <CalendarDateField calendar={calendar} off={calHidden} value={d.inWorldDate}
              onChange={v => setSessionDraft(dr => ({ ...dr, inWorldDate: v }))} />
          </>
        )}
        <div className="ck-lbl">Who can read it</div>
        <VisibilitySwitch value={d.visibility} onChange={v => setSessionDraft(dr => ({ ...dr, visibility: v }))} />
        <div className="ck-w-hint">
          {d.visibility === 'shared' ? 'Players can read what happened. Prep is never shown to them.' : "Players can't see this session, or that it exists."}
        </div>

        <h3 className="ck-w-h3" style={{ marginTop: '1.6rem' }}>
          Prep <span className="ck-info" title="Prep is never shown to players"><InfoIcon size={14} /></span>
          <button type="button" className="ck-ghost" onClick={addScene}><PlusIcon size={15} />Add scene</button>
        </h3>
        {d.scenes.length === 0 && <div className="ck-w-quiet">No scenes yet.</div>}
        {d.scenes.map((sc, i) => {
          const open = !formScenesCollapsed.has(i);
          return (
            <div key={i} className="ck-w-scene" data-open={open}>
              <div className="hd">
                <button type="button" className="ck-icon-btn" aria-expanded={open}
                  aria-label={open ? 'Fold scene' : 'Open scene'} title={open ? 'Fold' : 'Open'}
                  onClick={() => toggleSceneCollapse(setFormScenesCollapsed, i)}>
                  <span className="ck-chev"><ChevronDownIcon size={15} /></span>
                </button>
                <span className="num">{i + 1}</span>
                <label className="ck-field" style={{ flex: 1, minWidth: 0 }}>
                  <input value={sc.name} placeholder="Scene name" aria-label={`Scene ${i + 1} name`}
                    onChange={e => updateScene(i, { name: e.target.value })} />
                </label>
                <button type="button" className="ck-icon-btn" disabled={i === 0} onClick={() => moveScene(i, -1)} aria-label="Move scene up" title="Move up"><ArrowUpIcon size={15} /></button>
                <button type="button" className="ck-icon-btn" disabled={i === d.scenes.length - 1} onClick={() => moveScene(i, 1)} aria-label="Move scene down" title="Move down"><ArrowDownIcon size={15} /></button>
                <button type="button" className="ck-icon-btn" onClick={() => removeScene(i)} aria-label="Remove scene" title="Remove scene"><TrashIcon size={15} /></button>
              </div>
              {open && (
                <div className="bd">
                  {SESSION_SCENE_FIELDS_UI.map(([k, label, hint]) => (
                    <React.Fragment key={k}>{field(label, sc[k], v => updateScene(i, { [k]: v }),
                      { rows: k === 'dialog' || k === 'skillChecks' ? 2 : 3, hint, fog: false })}</React.Fragment>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        <h3 className="ck-w-h3" style={{ marginTop: '1.6rem' }}>What happened</h3>
        {field('Recap to read aloud', d.record.recap, v => setRecord('recap', v), { hint: 'Two or three sentences.' })}
        {field('What happened', d.record.happened, v => setRecord('happened', v), { rows: 5 })}
        {field('Clues handed out', d.record.clues, v => setRecord('clues', v), { rows: 4 })}
        {field('Loot', d.record.loot, v => setRecord('loot', v))}
        {fogHint}

        <h3 className="ck-w-h3" style={{ marginTop: '1.6rem' }}>Next time</h3>
        <WikiTextarea rows={5} value={d.nextTime} names={entryNames} allowExternalLink={allowExternal} allowFog={false}
          placeholder="What this session sets up for the next one."
          onChange={v => setSessionDraft(dr => ({ ...dr, nextTime: v }))} />

        <h3 className="ck-w-h3" style={{ marginTop: '1.6rem' }}>
          Encounters
          <button type="button" className="ck-ghost" onClick={addEncounter}><PlusIcon size={15} />Add encounter</button>
        </h3>
        {d.encounters.length === 0 && <div className="ck-w-quiet">No encounters yet.</div>}
        {d.encounters.map((e, i) => (
          <div key={i} className="ck-w-scene" data-open="true">
            <div className="hd">
              <label className="ck-field" style={{ flex: 1, minWidth: 0 }}>
                <input value={e.name} placeholder="Encounter name" aria-label={`Encounter ${i + 1} name`}
                  onChange={ev => updateEncounter(i, { name: ev.target.value })} />
              </label>
              <span className="ck-seg" role="group" aria-label="Status">
                <button type="button" aria-pressed={e.status !== 'run'} onClick={() => updateEncounter(i, { status: 'ready' })}>Ready</button>
                <button type="button" aria-pressed={e.status === 'run'} onClick={() => updateEncounter(i, { status: 'run' })}>Played</button>
              </span>
              <button type="button" className="ck-icon-btn" onClick={() => removeEncounter(i)} aria-label="Remove encounter" title="Remove encounter"><TrashIcon size={15} /></button>
            </div>
            <div className="bd" style={{ paddingLeft: '.6rem' }}>
              <textarea className="ck-w-input" rows={2} value={e.notes} placeholder="Notes" aria-label="Notes"
                onChange={ev => updateEncounter(i, { notes: ev.target.value })} />
            </div>
          </div>
        ))}

        {formFoot(() => setSessionDraft(null), saveSession, { saving: sessionSaving })}
      </div>
    );
  };

  // The middle column: search results, a campaign's sessions, or the active
  // category's entries (as a list or, with a calendar, a timeline).
  const renderList = () => {
    if (searching) {
      return (
        <section>
          <div className="ck-w-col-h">
            <h2>Results<span className="n">{searchResults.rows.length}{searchResults.truncated ? '+' : ''}</span></h2>
          </div>
          {renderResultRows()}
        </section>
      );
    }
    if (activeCampaign) return renderCampaignList();
    const label = catDef?.label || '';
    return (
      <section>
        <div className="ck-w-col-h">
          <h2>{label}<span className="n">{filtered.length}</span></h2>
          {canTimeline && (
            <span className="ck-seg" role="group" aria-label="Show as">
              {[['list', 'List'], ['timeline', 'Timeline']].map(([v, l]) => (
                <button key={v} type="button" aria-pressed={viewMode === v} onClick={() => setViewMode(v)}>{l}</button>
              ))}
            </span>
          )}
          {canEdit && (
            <button type="button" className="ck-icon-btn" onClick={startCreate}
              aria-label={`New entry in ${label}`} title="New entry"><PlusIcon size={18} /></button>
          )}
        </div>
        {/* keep-fade replays on the list⇄timeline switch (reduced-motion safe). */}
        <div className="keep-fade" key={viewMode}>
          {viewMode === 'timeline' && canTimeline ? renderTimeline() : (
            <div className="ck-w-rows">
              {filtered.length === 0 && (
                <div className="ck-quiet">{canEdit ? 'Nothing here yet. Use + to add the first one.' : 'Nothing here yet.'}</div>
              )}
              {filtered.map(e => entryRow(e))}
            </div>
          )}
        </div>
      </section>
    );
  };

  const renderForm = () => {
    const proposing = mode === 'propose';
    const fields = catDef?.fields || [];
    const setField = (k, v) => setDraft(d => ({ ...d, fields: { ...d.fields, [k]: v } }));
    return (
      <div className="ck-w-form">
        {mode === 'create' && pageHead(`New entry in ${catDef?.label || 'this category'}`)}
        {proposing && pageHead('Suggest an edit', active?.name)}
        {proposing && (
          <div className="ck-w-hint" style={{ paddingTop: '.5rem' }}>
            Your changes go to the GM to approve. The entry stays as it is until then.
          </div>
        )}
        <label className="ck-lbl" htmlFor="wd-name" style={mode === 'edit' ? undefined : { paddingTop: '1rem' }}>Name</label>
        <label className="ck-field big">
          <input id="wd-name" value={draft.name} autoFocus autoComplete="off" placeholder="Name"
            onChange={e => setDraft(d => ({ ...d, name: e.target.value }))}
            onKeyDown={e => { if (e.key === 'Enter') save(); }} />
        </label>
        {fields.map(f => {
          const id = `wd-f-${f.key}`;
          return (
            <React.Fragment key={f.key}>
              <label className="ck-lbl" htmlFor={id}>{f.label}</label>
              {f.type === 'textarea'
                ? <WikiTextarea id={id} rows={8} value={draft.fields[f.key] || ''} names={entryNames}
                    onChange={val => setField(f.key, val)} allowFog={!!f.fog}
                    onUploadImage={
                      // System entries have no per-entry asset store, so their images
                      // go to the WORLD store — the same one the landing page uses.
                      // Uploading there is owner-only (requireWorldOwner), so a coGM
                      // gets no button rather than one that fails. Lore entries need
                      // an id first, so the button appears once the entry exists.
                      tier === 'system'
                        ? (isOwner ? uploadWorldImage : undefined)
                        : (active && canEdit && mode !== 'create' ? uploadImage : undefined)
                    }
                    allowExternalLink={allowExternal} />
                : f.type === 'calendar-date'
                ? <CalendarDateField calendar={calendar} off={calHidden} value={draft.fields[f.key] || null}
                    onChange={val => setField(f.key, val)} />
                : <label className="ck-field"><input id={id} value={draft.fields[f.key] || ''}
                    onChange={e => setField(f.key, e.target.value)} /></label>}
            </React.Fragment>
          );
        })}
        {fields.some(f => f.type === 'textarea' && f.fog) && fogHint}
        {proposing ? (
          <>
            <label className="ck-lbl" htmlFor="wd-note">Note to the GM</label>
            <textarea id="wd-note" className="ck-w-input" rows={2} value={draft.note || ''} placeholder="Why this change? (optional)"
              onChange={e => setDraft(d => ({ ...d, note: e.target.value }))} />
          </>
        ) : (
          <>
            <div className="ck-lbl">Who can read it</div>
            <VisibilitySwitch value={draft.visibility} onChange={v => setDraft(d => ({ ...d, visibility: v }))} />
            <div className="ck-w-hint">{VIS_HINT[draft.visibility] || ''}</div>
          </>
        )}
        {formFoot(cancelEntryForm, save, {
          saving: busy, disabled: !draft.name.trim(),
          label: proposing ? 'Send suggestion' : 'Save', savingLabel: proposing ? 'Sending…' : 'Saving…',
        })}
      </div>
    );
  };

  // The world's welcome page (§4k): GM-authored markdown with fog, [[links]] and
  // world-store images, all through the same LoreMarkdown as entries. No history
  // (it isn't a lore entry). World files are listed here for the owner.
  const renderLanding = () => {
    if (landingMode === 'edit' && canEdit) {
      return (
        <div className="ck-w-form">
          {pageHead('Welcome page')}
          <label className="ck-lbl" htmlFor="wd-landing" style={{ paddingTop: '1rem' }}>Text</label>
          <WikiTextarea id="wd-landing" rows={16} value={landingDraft} names={entryNames}
            onChange={setLandingDraft} onUploadImage={uploadWorldImage} allowExternalLink={allowExternal} />
          {fogHint}
          {formFoot(() => setLandingMode('read'), saveLanding, { saving: busy })}
        </div>
      );
    }
    const body = world?.landing || '';
    return (
      <>
        {pageHead(world ? world.name : '', null, (canEdit || isOwner) && (
          <>
            {canEdit && editBtn(startEditLanding)}
            {isOwner && (
              <ActionMenu ariaLabel="More actions" items={[
                { label: 'Add file', icon: FileIcon, onClick: () => worldFileRef.current?.click() },
              ]} />
            )}
          </>
        ))}
        {isOwner && (
          <input ref={worldFileRef} type="file" style={{ display: 'none' }}
            onChange={e => { const f = e.target.files?.[0]; if (worldFileRef.current) worldFileRef.current.value = ''; if (f) uploadWorldFile(f); }} />
        )}
        <div style={{ height: '1rem' }} />
        {body
          ? <LoreMarkdown text={body} resolve={resolveLink} onLink={goToEntry} allowExternal={allowExternal} srcMap={mapSrc} />
          : <div className="ck-w-quiet">
              {canEdit ? 'Nothing here yet. Use Edit to write a welcome page for this world.' : 'Nothing here yet.'}
            </div>}
        {isOwner && worldAssets.length > 0 && (
          <>
            <h3 className="ck-w-h3">World files<span className="n">{worldAssets.length}</span></h3>
            {worldAssets.map(a => <FileRow key={a.key} a={a} onRemove={() => removeWorldAsset(a)} />)}
          </>
        )}
      </>
    );
  };

  // The campaign overview. Everything here is either config the GM set or
  // DERIVED at read (roster, counts). The payload is already role-filtered by
  // the server (no joinCode or fog for a player), so this only hides GM CHROME,
  // decided from `campaignData.role`, never a client guess.
  const renderCampaign = () => {
    if (campaignBusy && !campaignData) return <div className="ck-w-quiet">Loading…</div>;
    if (!campaignData) return <div className="ck-w-quiet">This campaign isn't available to you.</div>;
    const c = campaignData;
    const isCampGM = c.role === 'owner';
    const d = c.derived || {};
    const HINTS = {
      premise:   'What this campaign is about, in two or three sentences.',
      situation: 'Where the party is and what is about to happen.',
      threads:   'Open hooks, unanswered questions, promises you made.',
    };

    if (campDraft && isCampGM) {
      const field = (label, key, rows) => (
        <>
          <label className="ck-lbl" htmlFor={`cp-${key}`}>{label}</label>
          <WikiTextarea id={`cp-${key}`} rows={rows} value={campDraft[key]} names={entryNames} placeholder={HINTS[key]}
            onChange={v => setCampDraft(dr => ({ ...dr, [key]: v }))} allowExternalLink={allowExternal} />
        </>
      );
      return (
        <div className="ck-w-form">
          {pageHead(c.name)}
          <div style={{ height: '.5rem' }} />
          {field('Premise', 'premise', 4)}
          {field('Situation', 'situation', 6)}
          {field('Threads', 'threads', 10)}
          {fogHint}
          {formFoot(() => setCampDraft(null), saveCampaign, { saving: campSaving })}
        </div>
      );
    }

    const prose = (label, key) => {
      const text = c[key];
      if (!text && !isCampGM) return null;   // a player shouldn't see empty headings
      return (
        <>
          <h3 className="ck-w-h3">{label}</h3>
          {text
            ? <LoreMarkdown text={text} resolve={resolveLink} onLink={goToEntry} allowExternal={allowExternal} srcMap={mapSrc} />
            : <button type="button" className="ck-w-quiet" onClick={startCampaignEdit}>{HINTS[key]}</button>}
        </>
      );
    };
    const copyCode = () => {
      try { navigator.clipboard?.writeText(c.joinCode); showNote(`Copied ${c.joinCode}`); } catch { /* no clipboard */ }
    };
    const sub = [c.sheetName, c.status === 'archived' ? 'Archived' : null].filter(Boolean).join(', ');
    return (
      <>
        {pageHead(c.name, sub || null, isCampGM && editBtn(startCampaignEdit))}
        <div className="ck-w-meta">
          <span>{plural(d.sessionCount || 0, 'session')}</span>
          {d.lastPlayed && <span>Last played {realDate(d.lastPlayed)}</span>}
          <span>{plural(d.characterCount || 0, 'character')}</span>
          {/* The join code is a bearer credential; the server never sends it to a player. */}
          {isCampGM && c.joinCode && (
            <button type="button" className="ck-code" onClick={copyCode} title="Copy join code">
              {c.joinCode}<CopyIcon size={14} />
            </button>
          )}
        </div>
        {prose('Premise', 'premise')}
        {prose('Situation', 'situation')}
        {prose('Threads', 'threads')}
        {Array.isArray(d.roster) && d.roster.length > 0 && (
          <>
            <h3 className="ck-w-h3">Party</h3>
            <div className="ck-rows">
              {d.roster.map((ch, i) => (
                <div key={ch.id || `${ch.name}-${i}`} className="ck-row plain">
                  <div className="ck-pic">{(ch.name || '?').slice(0, 1).toUpperCase()}</div>
                  <div style={{ minWidth: 0 }}>
                    <div className="ck-name body">{ch.name}</div>
                    {/* owner usernames only exist in a GM payload */}
                    {ch.owner && <div className="ck-meta"><span><span className="t">{ch.owner}</span></span></div>}
                  </div>
                  <div />
                </div>
              ))}
            </div>
          </>
        )}
      </>
    );
  };

  // One lore or rules entry.
  const renderEntry = () => {
    const def = catDef;
    // Short one-line fields (a statblock's Pace / Parry …) sit side by side;
    // prose fields get a block each. Runs of short fields group together so the
    // declaration order (the rulebook's order) is kept.
    const shown = (def?.fields || []).filter(f => f.key !== 'subtitle' && active.fields?.[f.key]);
    const groups = [];
    shown.forEach(f => {
      const compact = f.type !== 'textarea';
      const last = groups[groups.length - 1];
      if (compact && last?.compact) last.fields.push(f);
      else groups.push({ compact, fields: [f] });
    });
    const canDelete = tier === 'lore' ? canEdit : isOwner;   // sysref DELETE is owner-only server-side
    const menu = [];
    if (canEdit && tier === 'lore') {
      menu.push({ label: 'Version history', icon: ClockIcon, onClick: () => openHistory(active) });
      menu.push({ label: 'Add file', icon: FileIcon, onClick: () => attachInputRef.current?.click() });
    }
    if (canDelete) {
      if (menu.length) menu.push({ divider: true });
      menu.push({ label: 'Delete entry', icon: TrashIcon, danger: true, onClick: () => remove(active) });
    }

    // Files not already shown inline in the text (derived live, so removing the
    // inline image makes its file show here again).
    const bodyText = Object.values(active.fields || {}).filter(v => typeof v === 'string').join('\n');
    const usedInline = (a) => (a.url && bodyText.includes(a.url)) || (a.key && bodyText.includes(a.key));
    const shownAssets = canEdit && tier === 'lore' ? assets.filter(a => !usedInline(a)) : [];
    const STATUS = { pending: 'Waiting for the GM', approved: 'Approved', rejected: 'Not used' };

    return (
      <>
        {pageHead(active.name, active.fields?.subtitle || null, (canEdit || (canPropose && tier === 'lore') || menu.length > 0) && (
          <>
            {canEdit && editBtn(() => startEdit(active))}
            {canPropose && tier === 'lore' && editBtn(() => startPropose(active), 'Suggest an edit')}
            {menu.length > 0 && <ActionMenu ariaLabel="More actions" items={menu} />}
          </>
        ))}
        {canEdit && tier === 'lore' && (
          <input ref={attachInputRef} type="file" style={{ display: 'none' }}
            onChange={e => { const f = e.target.files?.[0]; if (attachInputRef.current) attachInputRef.current.value = ''; if (f) uploadAsset(f); }} />
        )}
        {(canEdit || tier === 'system') ? (
          <div className="ck-w-meta">
            {canEdit && <VisibilityPill value={active.visibility} />}
            {tier === 'system' && <span>{def?.label}</span>}
          </div>
        ) : <div style={{ height: '1rem' }} />}
        {groups.map((g, gi) => {
          if (!g.compact) {
            const f = g.fields[0];
            return (
              <React.Fragment key={f.key}>
                {!['body', 'description'].includes(f.key) && <h3 className="ck-w-h3">{f.label}</h3>}
                <LoreMarkdown text={active.fields[f.key]} resolve={resolveLink} onLink={goToEntry} srcMap={mapSrc}
                  allowExternal={allowExternal}
                  onEditImage={canEdit ? ((pos, alt, src, dir) => applyImageDirective(f.key, pos, alt, src, dir)) : undefined} />
              </React.Fragment>
            );
          }
          return (
            <dl key={`strip-${gi}`} className="ck-w-stats">
              {g.fields.map(f => (
                <div key={f.key}>
                  <dt>{f.label}</dt>
                  <dd>{f.type === 'calendar-date' ? formatDate(calendar, active.fields[f.key]) : active.fields[f.key]}</dd>
                </div>
              ))}
            </dl>
          );
        })}
        {shown.length === 0 && <div className="ck-w-quiet">Nothing written yet.</div>}

        {shownAssets.length > 0 && (
          <>
            <h3 className="ck-w-h3">Files<span className="n">{shownAssets.length}</span></h3>
            {shownAssets.map(a => <FileRow key={a.key} a={a} onRemove={() => removeAsset(a)} />)}
          </>
        )}

        {/* A propose member's own suggestions for this entry, with status. */}
        {canPropose && tier === 'lore' && myProposals.length > 0 && (
          <>
            <h3 className="ck-w-h3">Your suggestions<span className="n">{myProposals.length}</span></h3>
            {myProposals.slice().reverse().map(p => (
              <div key={p.id} className="ck-w-file">
                <div className="tx">
                  <div>{p.note || 'No note'}</div>
                  <div className="sz">{realDate(new Date(p.proposedAt).toISOString())}</div>
                </div>
                <span className="ck-badge">{STATUS[p.status] || p.status}</span>
              </div>
            ))}
          </>
        )}
      </>
    );
  };

  const renderReader = () => {
    if (activeCampaign) return sessionDraft ? renderSessionForm() : activeSession ? renderSessionDetail() : renderCampaign();
    if (calendarOpen) return renderWorldCalendarPane();
    if (showHome) return renderLanding();
    if (mode === 'edit' || mode === 'create' || mode === 'propose') return renderForm();
    if (!active) {
      return (
        <div className="ck-w-quiet">
          {filtered.length ? 'Pick an entry on the left.' : canEdit ? 'Nothing here yet. Use + to add the first one.' : 'Nothing here yet.'}
        </div>
      );
    }
    return renderEntry();
  };

  // ---- version history -------------------------------------------------------
  const historyModal = historyFor && (
    <Dialog title="Version history" sub={historyFor.name} size="md" onClose={() => setHistoryFor(null)}>
      {versions.length === 0 && (
        <div className="ck-quiet">No earlier versions yet. One is kept each time the entry is saved.</div>
      )}
      <div className="ck-w-rows">
        {versions.map((v, i) => {
          const open = preview?.index === i;
          return (
            <div key={i} style={{ padding: '.35rem .5rem', borderRadius: 12, background: open ? 'var(--plate)' : undefined }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '.5rem' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ color: 'var(--text-primary)' }}>{v.body?.name || 'Untitled'}</div>
                  <div style={{ color: 'var(--text-dim)', fontSize: '.85rem' }}>
                    {new Date(v.savedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}
                    {v.savedBy ? `, ${v.savedBy}` : ''}
                  </div>
                </div>
                <button type="button" className="ck-ghost" aria-expanded={open}
                  onClick={() => setPreview(open ? null : { index: i, body: v.body })}>{open ? 'Hide' : 'Look'}</button>
                <button type="button" className="ck-ghost" onClick={() => restore(i)}>Restore</button>
              </div>
              {open && (
                <div style={{ padding: '.6rem 0 .4rem' }}>
                  {v.body?.fields?.subtitle && <div style={{ color: 'var(--text-secondary)', marginBottom: '.3rem' }}>{v.body.fields.subtitle}</div>}
                  {/* Preview is inert: links render styled but not tappable. */}
                  {v.body?.fields?.body && <LoreMarkdown text={v.body.fields.body} allowExternal={allowExternal} />}
                  <div style={{ marginTop: '.5rem' }}><VisibilityPill value={v.body?.visibility} /></div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Dialog>
  );

  // ---- world settings modal (§4.7b) ------------------------------------------
  // Re-fetch the world's resolved calendar (own override → pack template → null).
  const refreshCalendar = () => {
    api.getWorldCalendar(worldId)
      .then(cal => {
        setCalendar(cal && !cal.error ? (cal.calendar || null) : null);
        setCalHidden(!!(cal && cal.hidden));
      })
      .catch(() => {});
  };

  const settingsModal = settingsOpen && (
    <WorldSettingsModal
      worldId={worldId}
      initialSection={settingsSection}
      onClose={() => {
        setSettingsOpen(false);
        // Catch anything that changed the resolved calendar without onSaved
        // (e.g. a pack swap in General) so the open view is never stale.
        refreshCalendar();
      }}
      onNavigateEntry={goToEntry}
      onOpenCampaign={selectCampaign}
      showNote={showNote}
      withUndo={withUndo}
      onSaved={(payload) => {
        if (payload?.world) setWorld(w => ({ ...payload.world, role: payload.world.role || w?.role }));
        if (payload?.categories) applyCategoryConfig(payload.categories);
        if (payload?.calendar !== undefined) setCalendar(payload.calendar);
        // Wave C: General can re-stamp the world's system, which changes the
        // whole Rules section and the [[sys:…]] pool.
        if (payload?.system) {
          setSysTypes(Array.isArray(payload.system.types) ? payload.system.types : []);
          loadAllSys();
          if (tier === 'system'
              && !(payload.system.types || []).some(t => t.id === activeCat)) selectHome();
        }
        // §4.9: approving a proposal edited an entry — refresh the lists (and the
        // open entry) so the applied change shows.
        if (payload?.loreChanged) {
          loadAll();
          if (activeCat && tier === 'lore') loadEntries(activeCat, 'lore');
          if (active?.id) api.getLoreEntry(worldId, active.id).then(e => { if (e && e.id) setActive(e); }).catch(() => {});
        }
      }}
    />
  );

  // ---- layout ----------------------------------------------------------------
  // A world backdrop sits behind everything under .keep-backdrop's themed scrim;
  // the reader adds a blur on top, so text never sits on the raw image.
  const hasBackdrop = !!world?.backdrop;
  const backdropLayer = hasBackdrop
    ? <div className="keep-backdrop" style={{ backgroundImage: `url("${world.backdrop}")` }} aria-hidden="true" />
    : null;

  // View-switch fade (§4m): a key that changes when the reader or the list
  // shows something new, so the gentle fade replays only on a real switch.
  const readerKey = activeCampaign
    ? (sessionDraft ? (sessionDraft._id ? `sess-edit:${sessionDraft._id}` : 'sess:new')
        : activeSession ? `sess:${activeSession.id}` : `camp:${activeCampaign}`)
    : calendarOpen ? 'calendar'
    : showHome ? 'home'
    : mode === 'create' ? 'create'
    : active ? `e:${active.id}`
    : `c:${activeCat || 'none'}`;
  const listKey = searching ? 'search' : activeCampaign ? `camp:${activeCampaign}` : `c:${tier}:${activeCat || 'none'}`;

  // The middle column shows for a category and for a campaign's sessions, and
  // steps aside on Home, the Calendar, and while writing a campaign or session
  // (those forms want the width). A search always brings it back.
  const showMiddle = searching
    || (activeCampaign ? !(campDraft || sessionDraft) : (!showHome && !calendarOpen));

  const noteEl = note && (
    <div className="ck-note" role="status" key={note.key}>
      <span>{note.text}</span>
      {note.undo && <button type="button" onClick={() => { setNote(null); note.undo(); }}>Undo</button>}
    </div>
  );

  // Phone back button: names the place it goes back to.
  let backLabel = null;
  if (isPhone) {
    if (pane === 'categories') backLabel = onBack ? 'Worlds' : null;
    else if (pane === 'home' || pane === 'list') backLabel = world?.name || 'Back';
    else if (calendarOpen) backLabel = world?.name || 'Back';
    else if (activeCampaign) backLabel = campaigns.find(c => c.id === activeCampaign)?.name || 'Campaign';
    else if (mode === 'edit' || mode === 'propose') backLabel = active?.name || 'Back';
    else backLabel = catDef?.label || 'Back';
  }
  const shortLabel = (t) => (t && t.length > 18 ? `${t.slice(0, 17)}…` : t);

  const bar = (
    <header className={`ck-w-bar${scrolled ? ' scrolled' : ''}`}>
      {isPhone
        ? (backLabel && (
            <button type="button" className="ck-w-back" onClick={popStack}>
              <ChevronLeftIcon size={18} />{shortLabel(backLabel)}
            </button>
          ))
        : (onBack && (
            <button type="button" className="ck-w-back" onClick={onBack}><ChevronLeftIcon size={18} />Worlds</button>
          ))}
      {isPhone ? <span style={{ flex: 1 }} /> : <h1>{world ? world.name : ''}</h1>}
      {isShare && <span className="ck-badge">View only</span>}
      <div className={`ck-search${searchOpen ? ' open' : ''}`}>
        <button type="button" className="ck-icon-btn" aria-label="Search this world" title="Search"
          onClick={() => (searchOpen ? searchInputRef.current?.focus() : openSearch())}>
          <SearchIcon size={17} />
        </button>
        <input ref={searchInputRef} type="text" value={search}
          onChange={e => setSearch(e.target.value)} onBlur={collapseSearch}
          onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); clearSearch(); e.currentTarget.blur(); } }}
          placeholder="Search this world" aria-label="Search this world" autoComplete="off"
          tabIndex={searchOpen ? 0 : -1} />
        {searchOpen && search && (
          <button type="button" className="ck-icon-btn" aria-label="Clear search" title="Clear"
            onMouseDown={e => e.preventDefault()}
            onClick={() => { setSearch(''); searchInputRef.current?.focus(); }}>
            <XIcon size={15} />
          </button>
        )}
      </div>
      {isOwner && (
        <button type="button" className="ck-icon-btn" aria-label="World settings" title="World settings"
          onClick={() => openSettings('general')}>
          <GearIcon size={17} />
        </button>
      )}
    </header>
  );

  if (loading) {
    return (
      <div className="ck ck-w">
        <header className="ck-w-bar">
          {onBack && <button type="button" className="ck-w-back" onClick={onBack}><ChevronLeftIcon size={18} />Worlds</button>}
        </header>
        <div className="ck-quiet">Loading…</div>
      </div>
    );
  }

  const page = (content) => <article className={`ck-w-page${hasBackdrop ? ' glass' : ''}`}>{content}</article>;

  if (isPhone) {
    // One pane at a time: the world index (every part of the world as rows) →
    // a list → a page. The back button names where it goes; a right swipe does
    // the same. A search shows its results in place of the pane.
    let body;
    if (searching) body = <div className="keep-fade" key="search">{renderList()}</div>;
    else if (pane === 'categories') {
      body = (
        <div className="keep-fade" key="index">
          <h2 className="ck-w-title">{world ? world.name : ''}</h2>
          {renderRail()}
        </div>
      );
    }
    else if (pane === 'home') body = <div className="keep-fade" key="home">{page(renderLanding())}</div>;
    else if (pane === 'list') body = <div className="keep-fade" key={listKey}>{renderList()}</div>;
    else body = <div className="keep-fade" key={readerKey}>{page(renderReader())}</div>;
    return (
      <div className="ck ck-w" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        {backdropLayer}
        {bar}
        {body}
        {historyModal}
        {settingsModal}
        {noteEl}
      </div>
    );
  }

  return (
    <div className="ck ck-w">
      {backdropLayer}
      {bar}
      <div className={`ck-w-grid${showMiddle ? '' : ' two'}`}>
        {renderRail()}
        {showMiddle && <div className="keep-fade" key={listKey} style={{ minWidth: 0 }}>{renderList()}</div>}
        {page(<div className="keep-fade" key={readerKey}>{renderReader()}</div>)}
      </div>
      {historyModal}
      {settingsModal}
      {noteEl}
    </div>
  );
}
