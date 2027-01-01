import React, { useEffect, useState, useRef, useMemo, useCallback } from 'react';
import { api, newId, slugify } from '../../api';
import ActionMenu from './ActionMenu';
import ShareModal from './ShareModal';
import { THEMES, applyTheme } from '../../theme';
import { GearIcon, SwordsIcon, PaletteIcon, SignOutIcon, ShareIcon,
         SkullIcon, BoxIcon, PauseIcon, SunsetIcon, PlayIcon, SearchIcon, DiceIcon, GlobeIcon,
         PencilIcon, PlusIcon, UserIcon, TrashIcon, DownloadIcon, CopyIcon, CheckIcon, XIcon,
         ChevronRightIcon, ChevronDownIcon } from './Icons';
import VersionTag from './VersionTag';
import ExportStage from '../ExportStage';   // adjust if your tree differs — same folder as SheetRenderer.jsx
import { Toast } from './UI';           // wherever UI.jsx actually lives for this file
import { zipSync, strToU8 } from 'fflate';   
 

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000); // let the download actually read it first
}

// One complete export: tab images (skipped tabs already excluded) + portrait +
// character JSON + sessions as Markdown.
async function buildExportZip(base, tabs, char, rolls) {
  const files = {};

  for (let i = 0; i < tabs.length; i++) {
    const t = tabs[i];
    const suffix = t.label ? slugify(t.label) : String(i + 1);
    files[`${base}-${suffix}.png`] = new Uint8Array(await t.blob.arrayBuffer());
  }

  if (char.portrait) {
    try {
      const res = await fetch(char.portrait, { credentials: 'include' });
      if (res.ok) {
        const ext = (char.portrait.split('?')[0].split('.').pop() || 'png').toLowerCase();
        files[`${base}-portrait.${ext}`] = new Uint8Array(await (await res.blob()).arrayBuffer());
      }
    } catch { /* portrait optional */ }
  }

  // JSON = the envelope; sessions go out as the .md (mirrors the on-disk split,
  // and keeps the giant session log from bloating the json too). attachments is a
  // sidecar manifest — its blobs are fetched and bundled separately below, so it
  // comes out of the envelope here too.
  const { sessions, attachments, ...envelope } = char;
  files[`${base}.json`] = strToU8(JSON.stringify(envelope, null, 2));

  const md = buildSessionsMarkdown(sessions);
  if (md.trim()) files[`${base}-sessions.md`] = strToU8(md);

  // Rolls live in their own sidecar (server.js's roll log), not the character
  // envelope, so they're passed in separately rather than destructured off
  // `char` like sessions above.
  const rollsMd = buildRollsMarkdown(rolls);
  if (rollsMd.trim()) files[`${base}-rolls.md`] = strToU8(rollsMd);

  // Portable standalone HTML — baked-in character data + bundle template.
  // Silently skipped if the bundle fetch fails (zip still completes without it).
  try {
    const htmlString = await buildPortableHtml(char, base);
    if (htmlString) files[`${base}-sheet.html`] = strToU8(htmlString);
  } catch { /* non-fatal */ }

  // Attachments. The manifest (char.attachments, a built-in sidecar) lists them;
  // fetch each blob from its authenticated URL and drop it under attachments/ with
  // its real filename. The server-side export does the same — this client export
  // builds the zip in the browser, so without this loop it never sees the blobs.
  const atts = Array.isArray(attachments) ? attachments : [];
  if (atts.length) {
    files['attachments/manifest.json'] = strToU8(JSON.stringify(atts, null, 2));
    const used = new Set();
    const uniqueName = (name) => {
      let candidate = String(name || 'file').replace(/[\/\\\r\n]/g, '_');
      if (used.has(candidate)) {
        const dot  = candidate.lastIndexOf('.');
        const stem = dot > 0 ? candidate.slice(0, dot) : candidate;
        const ext  = dot > 0 ? candidate.slice(dot) : '';
        let i = 2;
        do { candidate = `${stem} (${i++})${ext}`; } while (used.has(candidate));
      }
      used.add(candidate);
      return candidate;
    };
    for (const a of atts) {
      try {
        const res = await fetch(api.attachmentUrl(char.id, a.key), { credentials: 'include' });
        if (res.ok) {
          files[`attachments/${uniqueName(a.name || a.key)}`] =
            new Uint8Array(await (await res.blob()).arrayBuffer());
        }
      } catch { /* skip a single failed attachment, keep the rest of the export */ }
    }
  }

  return new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' });
}

// Render the sessions sidecar to Markdown: one `## date` block per session,
// fixed sub-sections, separated by `---`. Newest first.
function buildSessionsMarkdown(sessions) {
  const list = (Array.isArray(sessions) ? sessions : [])
    .slice()
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

  const block = (s) => [
    `### ${(s.date || 'Undated').trim()}`,
    `#### Session Notes`,
    (s.notes || '').trim(),
    ``,
    `##### To-Do`,
    (s.todos || '').trim(),
    ``,
    `##### Loot`,
    (s.loot || '').trim(),
    ``,
    `##### NPC's`,
    (s.npcs || '').trim(),
    ``,
    `##### Miscellaneous`,
    (s.misc || '').trim(),
  ].join('\n');

  return list.map(block).join('\n\n---\n\n') + '\n';
}

// Render the roll log to Markdown: one bullet per roll, newest first. Mirrors
// buildSessionsMarkdown's "return '' for nothing to show" contract so the
// `if (md.trim())` gate in buildExportZip works the same way for both.
function buildRollsMarkdown(rolls) {
  const list = (Array.isArray(rolls) ? rolls : [])
    .slice()
    .sort((a, b) => String(b.rolledAt || '').localeCompare(String(a.rolledAt || '')));
  if (list.length === 0) return '';

  const formatDice = (dice) =>
    Object.entries(dice || {})
      .sort((a, b) => parseInt(a[0].slice(1), 10) - parseInt(b[0].slice(1), 10))
      .map(([die, vals]) => `${die}: ${vals.join(', ')}`)
      .join(', ');

  const line = (r) => {
    const when = r.rolledAt ? new Date(r.rolledAt).toLocaleString() : 'Unknown time';
    const mod  = r.modifier ? (r.modifier > 0 ? ` +${r.modifier}` : ` ${r.modifier}`) : '';
    const tag  = r.source ? ` — ${r.source}` : '';
    return `- **${r.total}**${tag} (${formatDice(r.dice)}${mod}) — ${when}`;
  };

  return ['## Roll Log', '', ...list.map(line)].join('\n') + '\n';
}

// ─── Portable standalone HTML export ─────────────────────────────────────────
// Builds a single self-contained HTML file with the bundle template + character
// data baked in. A small vanilla-JS runtime fills data-bind / data-list / widget
// attributes on DOMContentLoaded — no server required to view it.
async function buildPortableHtml(char, base) {
  const sheetId = char.sheetId;

  // Fetch the bundle template files
  let sheetHtml = '', themeCss = '';
  try {
    [sheetHtml, themeCss] = await Promise.all([
      fetch(`/api/sheets/${sheetId}/sheet.html`, { credentials: 'include' }).then(r => r.ok ? r.text() : ''),
      fetch(`/api/sheets/${sheetId}/theme.css`,  { credentials: 'include' }).then(r => r.ok ? r.text() : ''),
    ]);
  } catch { return null; }
  if (!sheetHtml) return null;

  // Resolve %ASSETS% → relative server path (logos/icons remain accessible while
  // on the same network; the sheet data itself is fully offline-capable).
  const assetBase = `/api/sheets/${sheetId}/assets`;
  sheetHtml = sheetHtml.split('%ASSETS%').join(assetBase);
  themeCss  = themeCss.split('%ASSETS%').join(assetBase);

  // Extract the <body> inner content so we don't get a nested <html> document.
  const bodyMatch = sheetHtml.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  const sheetBody = bodyMatch ? bodyMatch[1].trim() : sheetHtml;

  // Embed portrait as a base64 data-URL so the file is self-contained for images.
  let portraitDataUrl = '';
  if (char.portrait) {
    try {
      const res = await fetch(char.portrait, { credentials: 'include' });
      if (res.ok) {
        const blob = await res.blob();
        portraitDataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload  = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
      }
    } catch { /* portrait is optional */ }
  }

  // Embed the character data (sessions omitted — they're in the .md sidecar;
  // attachments omitted — they're in the attachments/ folder).
  const { sessions: _s, attachments: _a, ...envelope } = char;
  const charData = { ...envelope, _portraitDataUrl: portraitDataUrl };
  const charJson = JSON.stringify(charData);

  const charName  = char.info?.name || base;
  const sheetName = char.sheetName || 'Character Sheet';

  // ── Widget + page CSS injected before the bundle's own theme.css ────────────
  const pageAndWidgetCss = `
*, *::before, *::after { box-sizing: border-box; }
body { margin: 0; padding: 1rem; }

/* Tracker / toggle / XP bubbles */
.tracker { display: flex; gap: 3px; align-items: center; flex-wrap: wrap; }
.tracker-bubble { width: 12px; height: 12px; border-radius: 50%; border: 1px solid currentColor; display: inline-block; cursor: default; }
.tracker-bubble.filled { background: currentColor; }
.conviction-bubble { width: 14px; height: 14px; border-radius: 50%; border: 1px solid currentColor; display: inline-block; cursor: default; }
.conviction-bubble.filled { background: currentColor; }
.xp-track { display: flex; flex-wrap: wrap; gap: 2px; align-items: center; }
.xp-bubble { width: 10px; height: 10px; border-radius: 50%; border: 1px solid currentColor; display: inline-block; }
.xp-bubble.filled { background: currentColor; }
.die-selector-export .die-static { font-family: var(--font-mono, monospace); font-size: 0.9em; font-weight: 700; }

/* Disabled inputs — blend into the sheet visually */
input[disabled], select[disabled] {
  background: transparent !important; border: none !important;
  color: inherit !important; opacity: 1 !important;
  -webkit-text-fill-color: currentColor; pointer-events: none;
}

/* Markdown / textarea render target */
.cf-export-text { white-space: pre-wrap; word-break: break-word; line-height: 1.5; }
.cf-export-text p  { margin: 0.3em 0; }
.cf-export-text ul, .cf-export-text ol { padding-left: 1.4em; margin: 0.3em 0; }

/* Hide interactive chrome that has no meaning in a static export */
[data-action="add"], [data-action="remove"], .add-btn,
.cf-md-toggle, .portrait-remove, .cf-info-btn,
.cf-collapsible-caret { display: none !important; }

/* Tab bar — base styles; bundle theme.css layers on top */
.cf-tab-bar {
  display: flex; flex-wrap: wrap; gap: 0.25rem;
  border-bottom: 1px solid var(--border, #444);
  margin-bottom: 0.5rem;
}
.cf-tab-btn {
  padding: 0.55rem 0.9rem; cursor: pointer;
  background: transparent; border: none;
  border-bottom: 2px solid transparent;
  color: var(--text-dim, #888);
  font-family: var(--font-mono, monospace);
  font-size: 0.7rem; letter-spacing: 0.12em; text-transform: uppercase;
  transition: color 0.12s;
  margin-bottom: -1px;
}
.cf-tab-btn.active {
  border-bottom-color: var(--accent, #b8924a);
  color: var(--text-accent, #c9a96e);
}

/* Collapsible — always-open static rendering */
.cf-collapsible-header {
  display: flex; align-items: center; pointer-events: none;
  background: none; border: none; color: inherit; font: inherit;
  width: 100%; text-align: left; padding: 0; cursor: default;
}
.cf-collapsible[data-open="true"]  .cf-collapsible-body { display: block; }
.cf-collapsible[data-open="false"] .cf-collapsible-body { display: none; }


/* Horizontal scroll for wide tables */
.cf-table-scroll { overflow-x: auto; }

/* Portrait */
.portrait-area { cursor: default !important; }
`;

  // ── Vanilla-JS runtime ───────────────────────────────────────────────────────
  // Runs on DOMContentLoaded. Walks .sheet-root and fills every data-bind,
  // expands data-list templates, builds collapsibles / tabs in export layout,
  // and converts interactive widgets (toggle, tracker, die…) to static HTML.
  const runtimeJs = `(function(){
var CHAR=${charJson};

function resolve(obj,path){
  return path.split('.').reduce(function(o,k){return o!=null?o[k]:undefined;},obj);
}
function esc(s){
  return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
function mdToHtml(text){
  if(!text||!String(text).trim())return '';
  var lines=String(text).replace(/\\r\\n?/g,'\\n').split('\\n');
  var html='',para=[],list=null,ordered=false;
  function inline(s){
    return esc(s)
      .replace(/\\*\\*(.*?)\\*\\*/g,'<strong>$1</strong>')
      .replace(/__(.*?)__/g,'<strong>$1</strong>')
      .replace(/\\*(.*?)\\*/g,'<em>$1</em>')
      .replace(/_(.*?)_/g,'<em>$1</em>');
  }
  function flushPara(){if(para.length){html+='<p>'+para.map(inline).join('<br>')+'</p>';para=[];}}
  function flushList(){if(list){html+=(ordered?'<ol>':'<ul>')+list.map(function(i){return'<li>'+inline(i)+'</li>';}).join('')+(ordered?'</ol>':'</ul>');list=null;}}
  lines.forEach(function(raw){
    var line=raw.replace(/\\s+$/,'');
    var bullet=/^\\s*[-*+]\\s+(.*)$/.exec(line);
    var num=/^\\s*\\d+\\.\\s+(.*)$/.exec(line);
    if(bullet||num){flushPara();var isOrd=!!num;if(!list||ordered!==isOrd){flushList();list=[];ordered=isOrd;}list.push(bullet?bullet[1]:num[1]);}
    else if(!line.trim()){flushPara();flushList();}
    else{flushList();para.push(line);}
  });
  flushPara();flushList();
  return html;
}

function fillNode(node,data){
  if(!node||node.nodeType!==1)return;
  var tag=node.tagName.toLowerCase();
  if(tag==='script'||tag==='style')return;

  // Hide interactive action buttons
  var action=node.getAttribute('data-action');
  if(action==='add'||action==='remove'||action==='info'){node.style.display='none';return;}
  if(node.hasAttribute('data-md-toggle')){node.style.display='none';return;}

  // data-tabs → interactive tab bar (skipped tabs excluded)
  if(node.hasAttribute('data-tabs')){
    var tabPanels=[].filter.call(node.children,function(n){
      return n.hasAttribute('data-tab')&&!n.hasAttribute('data-export-skip');
    });
    node.classList.add('cf-tabs');
    while(node.firstChild)node.removeChild(node.firstChild);
    var tabBar=document.createElement('div');
    tabBar.className='cf-tab-bar';
    tabBar.setAttribute('role','tablist');
    node.appendChild(tabBar);
    var builtPanels=[];
    tabPanels.forEach(function(panel,i){
      var label=panel.getAttribute('data-tab')||('Tab '+(i+1));
      var panelCls=panel.getAttribute('class')||'';
      // Tab button
      var btn=document.createElement('button');
      btn.type='button';btn.setAttribute('role','tab');
      btn.className='cf-tab-btn'+(i===0?' active':'');
      btn.setAttribute('aria-selected',i===0?'true':'false');
      btn.textContent=label;
      tabBar.appendChild(btn);
      // Panel wrapper
      var wrapper=document.createElement('div');
      wrapper.setAttribute('role','tabpanel');
      wrapper.className=['cf-tab-panel',panelCls].filter(Boolean).join(' ');
      if(i!==0)wrapper.style.display='none';
      while(panel.firstChild)wrapper.appendChild(panel.firstChild);
      node.appendChild(wrapper);
      [].slice.call(wrapper.childNodes).forEach(function(c){fillNode(c,data);});
      builtPanels.push(wrapper);
      btn.addEventListener('click',function(){
        builtPanels.forEach(function(p,j){p.style.display=(j===i)?'':'none';});
        [].forEach.call(tabBar.querySelectorAll('.cf-tab-btn'),function(b,j){
          b.classList.toggle('active',j===i);
          b.setAttribute('aria-selected',j===i?'true':'false');
        });
      });
    });
    return;
  }

  // data-collapsible → build open collapsible structure
  if(node.hasAttribute('data-collapsible')&&!node.classList.contains('cf-collapsible')){
    var colTitle=node.getAttribute('data-collapsible')||'';
    var bindKey=node.getAttribute('data-collapsible-bind');
    if(bindKey){var bv=resolve(data,bindKey)||'';if(bv)colTitle=(colTitle?colTitle+' — '+bv:bv);}
    node.classList.add('cf-collapsible');
    node.setAttribute('data-open','true');
    var hdr=document.createElement('button');
    hdr.className='cf-collapsible-header';hdr.type='button';
    hdr.setAttribute('aria-expanded','true');hdr.disabled=true;
    var ts=document.createElement('span');ts.className='cf-collapsible-title';ts.textContent=colTitle;
    hdr.appendChild(ts);
    var body=document.createElement('div');body.className='cf-collapsible-body';
    while(node.firstChild)body.appendChild(node.firstChild);
    node.appendChild(hdr);node.appendChild(body);
    [].slice.call(body.childNodes).forEach(function(c){fillNode(c,data);});
    return;
  }

  // data-md-group → recurse normally
  if(node.hasAttribute('data-md-group')){
    [].slice.call(node.childNodes).forEach(function(c){fillNode(c,data);});
    return;
  }

  // data-list → clone template for each item
  if(node.hasAttribute('data-list')){
    var listPath=node.getAttribute('data-list');
    var items=resolve(data,listPath);if(!Array.isArray(items))items=[];
    var tmpl=null;
    for(var ci=0;ci<node.children.length;ci++){if(node.children[ci].hasAttribute('data-item')){tmpl=node.children[ci];break;}}
    if(tmpl){
      while(node.firstChild)node.removeChild(node.firstChild);
      items.forEach(function(item){
        var clone=tmpl.cloneNode(true);clone.removeAttribute('data-item');
        fillNode(clone,item);node.appendChild(clone);
      });
    }
    return;
  }

  var dataType=node.getAttribute('data-type');
  var bindPath=node.getAttribute('data-bind');

  // Portrait widget
  if(dataType==='portrait'){
    var imgSrc=CHAR._portraitDataUrl||CHAR.portrait||'';
    node.style.cursor='default';
    if(imgSrc){
      node.innerHTML='';
      var img=document.createElement('img');
      img.src=imgSrc;img.alt='Character portrait';
      img.style.maxWidth='100%';img.style.maxHeight='100%';img.style.objectFit='cover';
      node.appendChild(img);
    }else{node.innerHTML='<span class="portrait-placeholder">No portrait<\\/span>';}
    return;
  }

  if(bindPath){
    var value=resolve(data,bindPath);

    if(dataType==='readonly-name'){node.textContent=String(value!=null?value:'');return;}

    if(dataType==='toggle'){if(value)node.classList.add('filled');return;}

    if(dataType==='tracker'){
      var maxBind=node.getAttribute('data-max-bind');
      var maxV=maxBind?(parseInt(resolve(data,maxBind))||3):(parseInt(node.getAttribute('data-max')||'3'));
      var tv=parseInt(value||0);
      node.innerHTML='';node.classList.add('tracker');
      for(var ti=1;ti<=maxV;ti++){var tb=document.createElement('div');tb.className='tracker-bubble'+(tv>=ti?' filled':'');node.appendChild(tb);}
      return;
    }

    if(dataType==='xp-tracker'){
      var xpMax=parseInt(node.getAttribute('data-max')||'30');var xpV=parseInt(value||0);
      node.innerHTML='';var xpt=document.createElement('div');xpt.className='xp-track';
      for(var xi=1;xi<=xpMax;xi++){var xb=document.createElement('div');xb.className='xp-bubble'+(xpV>=xi?' filled':'');xpt.appendChild(xb);}
      node.appendChild(xpt);return;
    }

    if(dataType==='die'){
      var dieVal=typeof value==='object'?(value&&value.die||'d4'):(value||'d4');
      var dieBonus=typeof value==='object'?(value&&value.bonus||0):0;
      node.innerHTML='';node.classList.add('die-selector-export');
      var ds=document.createElement('span');ds.className='die-static';
      ds.textContent=dieVal+(dieBonus?'+'+dieBonus:'');node.appendChild(ds);return;
    }

    if(dataType==='stepper'){
      node.innerHTML='';var sp=document.createElement('span');sp.textContent=String(value!=null?value:0);node.appendChild(sp);return;
    }

    if(dataType==='markdown'){
      var mdDiv=document.createElement('div');mdDiv.className='cf-export-text';mdDiv.innerHTML=mdToHtml(value);
      if(node.parentNode)node.parentNode.replaceChild(mdDiv,node);return;
    }

    if(dataType==='rank-badge'||dataType==='attr-badge'){node.textContent=String(value!=null?value:'');return;}

    if(dataType==='autofit'){
      if(tag==='input'){node.value=String(value!=null?value:'');node.setAttribute('disabled','disabled');}
      return;
    }

    // Standard input / select
    if(tag==='input'||tag==='select'){
      if(node.type==='checkbox')node.checked=!!value;
      else node.value=String(value!=null?value:'');
      node.setAttribute('disabled','disabled');return;
    }
    // Textarea → static div
    if(tag==='textarea'){
      var taDiv=document.createElement('div');taDiv.className='cf-export-text';taDiv.textContent=String(value!=null?value:'');
      if(node.parentNode)node.parentNode.replaceChild(taDiv,node);return;
    }
    // Generic bound element (div, span, etc.)
    node.textContent=String(value!=null?value:'');return;
  }

  // No binding — recurse into children
  [].slice.call(node.childNodes).forEach(function(c){fillNode(c,data);});
}

document.addEventListener('DOMContentLoaded',function(){
  [].forEach.call(document.querySelectorAll('.sheet-root'),function(root){fillNode(root,CHAR);});
});
})();`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${charName.replace(/</g,'&lt;')} — ${sheetName.replace(/</g,'&lt;')}</title>
<style>
${pageAndWidgetCss}
${themeCss}
</style>
</head>
<body>
<div class="sheet-root" style="container-type:inline-size;container-name:sheet">
${sheetBody}
</div>
<script>${runtimeJs}<\/script>
</body>
</html>`;
}

// const handleExportSessions = async (c) => {
//   const full = await api.getCharacter(c.id);
//   if (!full || full.error) { window.alert('Could not load that character to export.'); return; }
//   const sessions = Array.isArray(full.sessions) ? full.sessions : [];
//   if (sessions.length === 0) { window.alert('This character has no session notes to export.'); return; }
//   const blob = new Blob([buildSessionsMarkdown(sessions)], { type: 'text/markdown' });
//   downloadBlob(blob, `${slugify(c.name || 'character')}-sessions.md`);
// };

// ─── Shared modal shell ───────────────────────────────────────────────────────
function Modal({ title, subtitle, onClose, children, footer, hideCancel }) {
  return (
    <div style={{
      position: 'fixed', inset: 0,
      background: 'rgba(0,0,0,0.75)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      zIndex: 1000,
      padding: '1rem',                      // keep the dialog off the screen edges
    }}>
      <div style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border)',
        borderRadius: '4px',
        width: '100%',
        maxWidth: '500px',
        maxHeight: 'calc(100vh - 2rem)',     // never taller than the viewport
        display: 'flex',
        flexDirection: 'column',             // header / body / footer stack vertically
        boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
      }}>
        {/* Header — fixed, never scrolls away */}
        <div style={{ padding: '2rem 2rem 1rem', flex: '0 0 auto' }}>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.65rem', color: 'var(--text-dim)', letterSpacing: '0.15em', textTransform: 'uppercase', marginBottom: '0.35rem' }}>
            {subtitle}
          </div>
          <h2 style={{ fontSize: '1.3rem', color: 'var(--text-accent)', margin: 0 }}>
            {title}
          </h2>
        </div>

        {/* Body — the ONLY part that scrolls when content overflows */}
        <div style={{ padding: '0 2rem', flex: '1 1 auto', overflowY: 'auto', minHeight: 0 }}>
          {children}
        </div>

        {/* Footer — fixed, so Close/Cancel stay reachable no matter how long the body is */}
        <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', padding: '1rem 2rem 2rem', flex: '0 0 auto' }}>
          {footer}
          {!hideCancel && <button className="btn-ghost" onClick={onClose}>Cancel</button>}
        </div>
      </div>
    </div>
  );
}

// ─── Shared text input style ──────────────────────────────────────────────────
const inputStyle = {
  width: '100%',
  background: 'var(--bg-input)',
  border: '1px solid var(--border)',
  borderRadius: '2px',
  padding: '0.4rem 0.6rem',
  color: 'var(--text-primary)',
  fontFamily: 'var(--font-body)',
  fontSize: '0.95rem',
  outline: 'none',
};

// ─── Character status ─────────────────────────────────────────────────────────
const STATUS = {
  active:   { label: 'Active',   Icon: null },
  inactive: { label: 'Inactive', Icon: PauseIcon },
  archived: { label: 'Inactive', Icon: PauseIcon }, // legacy alias
  deceased: { label: 'Deceased', Icon: SkullIcon },
  retired:  { label: 'Retired',  Icon: SunsetIcon },
  shelved:  { label: 'Shelved',  Icon: BoxIcon },
};
const isActive = (s) => !s || s === 'active';
const statusMeta = (s) => STATUS[s] || STATUS.active;

// ─── New Character Modal ──────────────────────────────────────────────────────
function NewCharacterModal({ onConfirm, onCancel }) {
  const [sheets,   setSheets]   = useState([]);
  const [loading,  setLoading]  = useState(true);
  const [selected, setSelected] = useState(null);
  const [name,     setName]     = useState('');

  useEffect(() => {
    fetch('/api/sheets', { credentials: 'include' })
      .then(r => r.json())
      .then(data => {
        // Server already filters to enabled + present-on-disk; we just sort.
        // Alphabetical by name (locale-aware) — matches the user list ordering
        // in the admin panel for consistency.
        const sorted = (Array.isArray(data) ? data : [])
          .filter(s => s.enabled !== false)
          .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        setSheets(sorted);
        if (sorted.length === 1) setSelected(sorted[0].sheetId);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const sheet   = sheets.find(s => s.sheetId === selected);
  const canCreate = selected && name.trim().length > 0;

  const handleConfirm = () => {
    if (canCreate) onConfirm(sheet, name.trim());
  };

  return (
    <Modal title="New Character" subtitle="Keep" onClose={onCancel} footer={
      <button
        className="btn-primary"
        onClick={handleConfirm}
        disabled={!canCreate}
        style={{ opacity: canCreate ? 1 : 0.4 }}
      >
        Create Character
      </button>
    }>
      {/* Name field */}
      <div style={{ marginBottom: '1rem' }}>
        <label style={{ fontFamily: 'var(--font-mono)', fontSize: '0.65rem', color: 'var(--text-dim)', display: 'block', marginBottom: '0.3rem', letterSpacing: '0.1em', textTransform: 'uppercase' }}>
          Character Name
        </label>
        <input
          type="text"
          value={name}
          onChange={e => setName(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && canCreate && handleConfirm()}
          placeholder="e.g. Hot Pie"
          style={inputStyle}
          autoFocus
        />
      </div>

      {/* System picker */}
      <div style={{ marginBottom: '0.5rem' }}>
        <label style={{ fontFamily: 'var(--font-mono)', fontSize: '0.65rem', color: 'var(--text-dim)', display: 'block', marginBottom: '0.5rem', letterSpacing: '0.1em', textTransform: 'uppercase' }}>
          Game System
        </label>
        {loading && <div style={{ color: 'var(--text-dim)', fontFamily: 'var(--font-mono)', fontSize: '0.8rem' }}>Loading…</div>}
        {!loading && sheets.length === 0 && (
          <div style={{ color: 'var(--text-dim)', fontSize: '0.9rem' }}>
            No sheet bundles available. Drop a bundle into <code>/bundles</code> and refresh in the admin panel.
          </div>
        )}

        {/* Bounded inner scroll. The list is allowed to grow up to ~40% of the
            viewport before it scrolls on its own — keeps the name field and
            Create button reachable no matter how many bundles you have. */}
        <div style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '0.4rem',
          maxHeight: 'clamp(10rem, 40vh, 22rem)',
          overflowY: 'auto',
          // Tiny inner padding so the focus ring / hover border isn't clipped
          // by the scroll container's right edge.
          paddingRight: sheets.length > 4 ? '0.25rem' : 0,
        }}>
          {sheets.map(s => (
            <div
              key={s.sheetId}
              onClick={() => setSelected(s.sheetId)}
              style={{
                padding: '0.6rem 0.8rem',
                border: `1px solid ${selected === s.sheetId ? 'var(--accent)' : 'var(--border)'}`,
                borderRadius: '2px',
                cursor: 'pointer',
                background: selected === s.sheetId ? 'rgba(180,140,60,0.08)' : 'transparent',
                transition: 'border-color 0.15s',
                flex: '0 0 auto',                  // don't let flex shrink rows when scrolling
              }}
            >
              <div style={{ fontFamily: 'var(--font-body)', fontSize: '0.95rem', color: 'var(--text-primary)' }}>{s.name}</div>
              {s.version && <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.65rem', color: 'var(--text-dim)', marginTop: '2px' }}>v{s.version}</div>}
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}

// ─── Rename Modal ─────────────────────────────────────────────────────────────
// Inline rename field, shown in place of the name in a row. Enter or clicking
// away saves; Esc cancels. Uncontrolled on purpose: typing doesn't re-render
// the list.
function RenameInput({ initial, onDone, onCancel }) {
  const ref  = useRef(null);
  const done = useRef(false);   // Enter, then blur from the unmount, must not save twice
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const finish = (save) => {
    if (done.current) return;
    done.current = true;
    save ? onDone(ref.current.value) : onCancel();
  };
  return (
    <input
      ref={ref}
      defaultValue={initial}
      aria-label="Character name"
      onClick={e => e.stopPropagation()}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === 'Enter')  finish(true);
        if (e.key === 'Escape') finish(false);
      }}
      onBlur={() => finish(true)}
    />
  );
}

// Calm dates for rows: "Jun 21" this year, "Jun 21, 2025" otherwise. The full
// date lives in the tooltip.
function shortDate(d) {
  const dt = new Date(d);
  if (isNaN(dt)) return '';
  const opts = dt.getFullYear() === new Date().getFullYear()
    ? { month: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric', year: 'numeric' };
  return dt.toLocaleDateString(undefined, opts);
}
function longDate(d) {
  const dt = new Date(d);
  return isNaN(dt) ? '' : dt.toLocaleDateString(undefined, { dateStyle: 'long' });
}

// ─── Admin Panel ──────────────────────────────────────────────────────────────
function RoleChip({ label, active, onClick, disabled }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={disabled ? "You can't change your own admin role" : undefined}
      style={{
        fontFamily: 'var(--font-mono)',
        fontSize: '0.58rem',
        letterSpacing: '0.1em',
        textTransform: 'uppercase',
        padding: '0.18rem 0.5rem',
        borderRadius: '2px',
        cursor: disabled ? 'default' : 'pointer',
        border: '1px solid ' + (active ? 'var(--accent)' : 'var(--border)'),
        background: active ? 'var(--accent-glow)' : 'transparent',
        color: active ? 'var(--text-accent)' : 'var(--text-dim)',
        opacity: disabled ? 0.45 : 1,
        transition: 'all 0.12s',
      }}
    >
      {label}
    </button>
  );
}

// Reusable swatch row — used for both the personal picker and the admin default.
function ThemeSwatches({ value, onPick }) {
  return (
    <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
      {Object.entries(THEMES).map(([key, t]) => {
        const active = value === key;
        return (
          <button key={key} type="button" onClick={() => onPick(key)}
            style={{
              display: 'flex', alignItems: 'center', gap: '0.4rem',
              padding: '0.3rem 0.6rem', borderRadius: '2px', cursor: 'pointer',
              fontFamily: 'var(--font-body)', fontSize: '0.85rem',
              border: '1px solid ' + (active ? 'var(--accent)' : 'var(--border)'),
              background: active ? 'var(--accent-glow)' : 'var(--bg-raised)',
              color: active ? 'var(--text-accent)' : 'var(--text-secondary)',
            }}>
            <span style={{ width: '0.8rem', height: '0.8rem', borderRadius: '50%', background: t.vars['--accent'], border: '1px solid rgba(0,0,0,0.3)' }} />
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

// Sort option definitions — label is what's shown, value is what's persisted
// and what `sortChars` (below) switches on. Keep this the single source of
// truth so adding a future option (e.g. once createdAt exists) is one line.
const SORT_OPTIONS = [
  { value: 'updatedAt', label: 'Recently Modified' },
  { value: 'name',      label: 'Name (A–Z)' },
];

// Reusable sort-order row — same shape as ThemeSwatches so Appearance reads
// as one consistent picker pattern rather than two different UI idioms.
function SortOptions({ value, onPick }) {
  return (
    <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
      {SORT_OPTIONS.map(({ value: key, label }) => {
        const active = value === key;
        return (
          <button key={key} type="button" onClick={() => onPick(key)}
            style={{
              padding: '0.3rem 0.6rem', borderRadius: '2px', cursor: 'pointer',
              fontFamily: 'var(--font-body)', fontSize: '0.85rem',
              border: '1px solid ' + (active ? 'var(--accent)' : 'var(--border)'),
              background: active ? 'var(--accent-glow)' : 'var(--bg-raised)',
              color: active ? 'var(--text-accent)' : 'var(--text-secondary)',
            }}>
            {label}
          </button>
        );
      })}
    </div>
  );
}

// Sorts a character array in place-safe fashion (returns a new array) per the
// user's chosen order. `updatedAt` is ISO and sorts correctly as a string, so
// no Date parsing is needed; missing values sort last rather than crashing
// localeCompare or throwing off newest-first ordering.
function sortChars(list, sortBy) {
  const sorted = [...list];
  if (sortBy === 'name') {
    sorted.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  } else {
    // 'updatedAt' (default) — newest first; characters missing the field
    // (shouldn't happen post-creation, but defensive) sort to the bottom.
    sorted.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  }
  return sorted;
}

// Dice size picker — same row-of-buttons shape as ThemeSwatches/SortOptions for
// consistency, but the button content is a scaled die glyph so the "bigger"
// meaning is conveyed visually rather than only by the label.
const DICE_SIZE_OPTIONS = [
  { value: 1, label: 'Tiny',   iconSize: 14 },
  { value: 2, label: 'Small',  iconSize: 18 },
  { value: 3, label: 'Normal', iconSize: 22 },
  { value: 4, label: 'Large',  iconSize: 26 },
  { value: 5, label: 'Huge',   iconSize: 30 },
];

function DiceSizeOptions({ value, onPick }) {
  return (
    <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'stretch' }}>
      {DICE_SIZE_OPTIONS.map(({ value: key, label, iconSize }) => {
        const active = value === key;
        return (
          <button key={key} type="button" onClick={() => onPick(key)}
            title={label} aria-label={label}
            style={{
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              minWidth: 44, height: 44, padding: '0.3rem 0.5rem',
              borderRadius: '2px', cursor: 'pointer',
              border: '1px solid ' + (active ? 'var(--accent)' : 'var(--border)'),
              background: active ? 'var(--accent-glow)' : 'var(--bg-raised)',
              color: active ? 'var(--text-accent)' : 'var(--text-secondary)',
            }}>
            <DiceIcon size={iconSize} />
          </button>
        );
      })}
    </div>
  );
}

// Personal theme picker — available to every user from the header menu.
function AppearanceModal({ user, onUser, onClose }) {
  const [theme, setTheme]   = useState(user?.theme  || 'tavern');
  const [sortBy, setSortBy] = useState(user?.sortBy || 'updatedAt');
  const [diceScale, setDiceScale] = useState(user?.diceScale ?? 3);

  const pick = async (key) => {
    setTheme(key);
    applyTheme(key);                                   // instant, for this user only
    onUser?.(u => ({ ...(u || {}), theme: key }));     // keep App's user in sync
    await api.setMyTheme(key);                         // persist to this user's record
  };

  const pickSort = async (key) => {
    setSortBy(key);
    onUser?.(u => ({ ...(u || {}), sortBy: key }));    // keep App's user in sync — CharacterList reads user.sortBy
    await api.setMySortBy(key);                        // persist to this user's record
  };

  const pickDiceScale = async (val) => {
    setDiceScale(val);
    onUser?.(u => ({ ...(u || {}), diceScale: val }));
    await api.setMyDiceScale(val);
  };

  return (
    <Modal title="Appearance" subtitle="Your Theme" onClose={onClose} hideCancel
      footer={<button className="btn-ghost" onClick={onClose}>Close</button>}>
      <div style={{ fontFamily: 'var(--font-body)', fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>
        Choose a theme for yourself — this only changes how the app looks for you.
      </div>
      <ThemeSwatches value={theme} onPick={pick} />

      <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.65rem', color: 'var(--text-dim)', letterSpacing: '0.12em', textTransform: 'uppercase', margin: '1.25rem 0 0.5rem' }}>
        Sort Characters By
      </div>
      <SortOptions value={sortBy} onPick={pickSort} />

      <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.65rem', color: 'var(--text-dim)', letterSpacing: '0.12em', textTransform: 'uppercase', margin: '1.25rem 0 0.5rem' }}>
        Dice Size
      </div>
      <DiceSizeOptions value={diceScale} onPick={pickDiceScale} />
    </Modal>
  );
}

// ──────────────────────────────────────────────────────────────────────────────
// AdminModal — three tabs: Settings, Users, Sheets.
//
// Why tabs rather than collapsible sections: the panel does three unrelated
// jobs (app config, user management, sheet registry) and each grows on its
// own axis. Tabs scope what's on screen to one job, so adding a new user
// doesn't push settings off the top and the user list doesn't grow without
// bound inside one shared scroll.
//
// Each tab manages its own state and its own data load. The shell only owns
// the active-tab selection and the close button.
// ──────────────────────────────────────────────────────────────────────────────
function AdminTabs({ active, onChange }) {
  const tabs = [
    { id: 'settings', label: 'Settings' },
    { id: 'users',    label: 'Users'    },
    { id: 'sheets',   label: 'Sheets'   },
    { id: 'logs',     label: 'Logs'     },
  ];
  return (
    <div role="tablist" style={{
      display: 'flex',
      gap: '0.25rem',
      borderBottom: '1px solid var(--border)',
      marginBottom: '1rem',
      // Sticks the tab bar to the top of the modal body so it stays visible
      // when a tab's own content scrolls.
      position: 'sticky', top: 0,
      background: 'var(--bg-surface)',
      zIndex: 1,
    }}>
      {tabs.map(t => {
        const isActive = t.id === active;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(t.id)}
            style={{
              padding: '0.55rem 0.9rem',
              cursor: 'pointer',
              background: 'transparent',
              border: 'none',
              borderBottom: '2px solid ' + (isActive ? 'var(--accent)' : 'transparent'),
              color: isActive ? 'var(--text-accent)' : 'var(--text-dim)',
              fontFamily: 'var(--font-mono)',
              fontSize: '0.7rem',
              letterSpacing: '0.12em',
              textTransform: 'uppercase',
              transition: 'all 0.12s',
              // Overlap the parent's bottom border so the active underline sits
              // flush rather than floating a pixel above it.
              marginBottom: '-1px',
            }}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

// ── Settings tab ───────────────────────────────────────────────────────────
function AdminSettingsTab({ settings, setSettings, setError }) {
  const toggleLinks = async () => {
    const next = !settings.allowExternalLinks;
    setSettings(s => ({ ...s, allowExternalLinks: next }));   // optimistic
    const res = await api.updateSettings({ allowExternalLinks: next });
    if (res?.error) { setSettings(s => ({ ...s, allowExternalLinks: !next })); setError(res.error); }
  };

  const toggleAttachments = async () => {
    const next = !settings.allowAttachments;
    setSettings(s => ({ ...s, allowAttachments: next }));     // optimistic
    const res = await api.updateSettings({ allowAttachments: next });
    if (res?.error) { setSettings(s => ({ ...s, allowAttachments: !next })); setError(res.error); }
  };

  const toggleUserListForTransfer = async () => {
    const next = !settings.allowUserListForTransfer;
    setSettings(s => ({ ...s, allowUserListForTransfer: next }));
    const res = await api.updateSettings({ allowUserListForTransfer: next });
    if (res?.error) { setSettings(s => ({ ...s, allowUserListForTransfer: !next })); setError(res.error); }
  };

  const pickTheme = async (key) => {
    setSettings(s => ({ ...s, theme: key }));           // default for share pages / new users
    const res = await api.updateSettings({ theme: key });
    if (res?.error) setError(res.error);
  };

  return (
    <div>
      <div style={{ marginBottom: '0.9rem' }}>
        <div style={{ fontFamily: 'var(--font-body)', fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.2rem' }}>Default theme</div>
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.6rem', color: 'var(--text-dim)', marginBottom: '0.4rem' }}>
          Used for share pages and users who haven't picked their own.
        </div>
        <ThemeSwatches value={settings.theme} onPick={pickTheme} />
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem' }}>
        <div>
          <div style={{ fontFamily: 'var(--font-body)', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>Allow external links in sheets</div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.6rem', color: 'var(--text-dim)', marginTop: '0.1rem' }}>
            When off, off-site links in sheet content render as plain text.
          </div>
        </div>
        <button type="button" onClick={toggleLinks} role="switch" aria-checked={settings.allowExternalLinks}
          title={settings.allowExternalLinks ? 'External links allowed' : 'External links blocked'}
          style={{
            flexShrink: 0, width: '2.6rem', height: '1.4rem', borderRadius: '1rem', cursor: 'pointer',
            border: '1px solid ' + (settings.allowExternalLinks ? 'var(--accent)' : 'var(--border)'),
            background: settings.allowExternalLinks ? 'var(--accent-glow)' : 'var(--bg-input)',
            position: 'relative', transition: 'all 0.15s',
          }}>
          <span style={{
            position: 'absolute', top: '50%', transform: 'translateY(-50%)',
            left: settings.allowExternalLinks ? 'calc(100% - 1.15rem)' : '0.15rem',
            width: '1rem', height: '1rem', borderRadius: '50%',
            background: settings.allowExternalLinks ? 'var(--accent)' : 'var(--text-dim)',
            transition: 'all 0.15s',
          }} />
        </button>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', marginTop: '0.9rem' }}>
        <div>
          <div style={{ fontFamily: 'var(--font-body)', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>Allow file attachments</div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.6rem', color: 'var(--text-dim)', marginTop: '0.1rem' }}>
            Lets players keep PDFs, docs, spreadsheets and images with a character.
          </div>
        </div>
        <button type="button" onClick={toggleAttachments} role="switch" aria-checked={settings.allowAttachments}
          title={settings.allowAttachments ? 'Attachments allowed' : 'Attachments disabled'}
          style={{
            flexShrink: 0, width: '2.6rem', height: '1.4rem', borderRadius: '1rem', cursor: 'pointer',
            border: '1px solid ' + (settings.allowAttachments ? 'var(--accent)' : 'var(--border)'),
            background: settings.allowAttachments ? 'var(--accent-glow)' : 'var(--bg-input)',
            position: 'relative', transition: 'all 0.15s',
          }}>
          <span style={{
            position: 'absolute', top: '50%', transform: 'translateY(-50%)',
            left: settings.allowAttachments ? 'calc(100% - 1.15rem)' : '0.15rem',
            width: '1rem', height: '1rem', borderRadius: '50%',
            background: settings.allowAttachments ? 'var(--accent)' : 'var(--text-dim)',
            transition: 'all 0.15s',
          }} />
        </button>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', marginTop: '0.9rem' }}>
        <div>
          <div style={{ fontFamily: 'var(--font-body)', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>Show all users for transfer</div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.6rem', color: 'var(--text-dim)', marginTop: '0.1rem' }}>
            When off, "Assign Ownership" only shows admins. When on, all users appear in the list.
          </div>
        </div>
        <button type="button" onClick={toggleUserListForTransfer} role="switch" aria-checked={settings.allowUserListForTransfer}
          title={settings.allowUserListForTransfer ? 'All users shown for transfer' : 'Only admins shown for transfer'}
          style={{
            flexShrink: 0, width: '2.6rem', height: '1.4rem', borderRadius: '1rem', cursor: 'pointer',
            border: '1px solid ' + (settings.allowUserListForTransfer ? 'var(--accent)' : 'var(--border)'),
            background: settings.allowUserListForTransfer ? 'var(--accent-glow)' : 'var(--bg-input)',
            position: 'relative', transition: 'all 0.15s',
          }}>
          <span style={{
            position: 'absolute', top: '50%', transform: 'translateY(-50%)',
            left: settings.allowUserListForTransfer ? 'calc(100% - 1.15rem)' : '0.15rem',
            width: '1rem', height: '1rem', borderRadius: '50%',
            background: settings.allowUserListForTransfer ? 'var(--accent)' : 'var(--text-dim)',
            transition: 'all 0.15s',
          }} />
        </button>
      </div>
    </div>
  );
}

// ── Users tab ──────────────────────────────────────────────────────────────
function AdminUsersTab({ currentUser, setError }) {
  const [users,    setUsers]    = useState([]);
  const [loading,  setLoading]  = useState(true);
  const [filter,   setFilter]   = useState('');
  const [newName,  setNewName]  = useState('');
  const [newPass,  setNewPass]  = useState('');
  const [newRoles, setNewRoles] = useState({ admin: false, gm: false, player: true });
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    api.getUsers().then(u => {
      setUsers(Array.isArray(u) ? u : []);
      setLoading(false);
    });
  }, []);

  const isSelf = (u) => u.username === currentUser?.username;

  // Filter first (case-insensitive substring), then alphabetize, then pin self
  // to the top. Self pins even when the filter would otherwise have hidden it
  // — no: we pin only if self is still in the filtered set. Filtering self out
  // is a valid user action ("show me everyone except me"), so we respect it.
  const orderedUsers = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const filtered = needle
      ? users.filter(u => u.username.toLowerCase().includes(needle))
      : users.slice();
    filtered.sort((a, b) => a.username.localeCompare(b.username));
    const selfIdx = filtered.findIndex(isSelf);
    if (selfIdx > 0) {
      const [self] = filtered.splice(selfIdx, 1);
      filtered.unshift(self);
    }
    return filtered;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [users, filter, currentUser?.username]);

  const toggleRole = async (u, role) => {
    if (role === 'admin' && isSelf(u)) return; // mirror backend self-lockout guard
    const next = !u[role];
    setUsers(prev => prev.map(x => (x.username === u.username ? { ...x, [role]: next } : x))); // optimistic
    const res = await api.updateUser(u.username, { [role]: next });
    if (res?.error) {
      setUsers(prev => prev.map(x => (x.username === u.username ? { ...x, [role]: !next } : x))); // revert
      setError(res.error);
    }
  };

  const resetPassword = async (u) => {
    const pw = window.prompt(`Set a new password for "${u.username}":`);
    if (!pw) return;
    const res = await api.updateUser(u.username, { password: pw });
    if (res?.error) setError(res.error);
    else window.alert(`Password updated for ${u.username}.`);
  };

  const removeUser = async (u) => {
    if (!window.confirm(`Delete user "${u.username}"? This cannot be undone.`)) return;
    const res = await api.deleteUser(u.username);
    if (res?.ok) setUsers(prev => prev.filter(x => x.username !== u.username));
    else setError(res?.error || 'Could not delete user.');
  };

  const createUser = async () => {
    const username = newName.trim();
    if (!username || !newPass || creating) return;
    setCreating(true);
    setError('');
    const res = await api.createUser({ username, password: newPass, ...newRoles });
    setCreating(false);
    if (res?.username) {
      setUsers(prev => [...prev, res]);
      setNewName('');
      setNewPass('');
      setNewRoles({ admin: false, gm: false, player: true });
    } else {
      setError(res?.error || 'Could not create user.');
    }
  };

  const canCreate = newName.trim() && newPass && !creating;

  return (
    <div>
      {/* Filter row — substring match, case-insensitive. No debounce; even at
          hundreds of users the cost is trivial. */}
      <input
        type="text"
        value={filter}
        onChange={e => setFilter(e.target.value)}
        placeholder={`Filter ${users.length} user${users.length === 1 ? '' : 's'}…`}
        style={{ ...inputStyle, marginBottom: '0.6rem' }}
      />

      {loading ? (
        <div style={{ color: 'var(--text-dim)', fontSize: '0.9rem' }}>Loading users…</div>
      ) : orderedUsers.length === 0 ? (
        <div style={{ color: 'var(--text-dim)', fontSize: '0.85rem', fontFamily: 'var(--font-mono)' }}>
          No matches.
        </div>
      ) : (
        // Bounded inner scroll. The list is the part that grows with N; we cap
        // it so Create User stays visible at the bottom of the modal. clamp()
        // keeps it sensible on both phone and desktop heights.
        <div style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '0.5rem',
          maxHeight: 'clamp(12rem, 45vh, 26rem)',
          overflowY: 'auto',
          paddingRight: orderedUsers.length > 4 ? '0.25rem' : 0,
        }}>
          {orderedUsers.map(u => (
            <div
              key={u.username}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.75rem',
                flexWrap: 'wrap',
                padding: '0.6rem 0.75rem',
                background: 'var(--bg-raised)',
                border: '1px solid ' + (isSelf(u) ? 'var(--accent-glow)' : 'var(--border)'),
                borderRadius: '2px',
                flex: '0 0 auto',
              }}
            >
              <div style={{ minWidth: '5rem' }}>
                <span style={{ fontFamily: 'var(--font-body)', fontSize: '0.95rem', color: 'var(--text-primary)' }}>
                  {u.username}
                </span>
                {isSelf(u) && (
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.58rem', color: 'var(--text-dim)', marginLeft: '0.5rem', letterSpacing: '0.1em' }}>
                    YOU
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginLeft: 'auto' }}>
                <RoleChip label="Admin"  active={!!u.admin}  disabled={isSelf(u)} onClick={() => toggleRole(u, 'admin')} />
                <RoleChip label="GM"     active={!!u.gm}     onClick={() => toggleRole(u, 'gm')} />
                <RoleChip label="Player" active={!!u.player} onClick={() => toggleRole(u, 'player')} />
                <ActionMenu
                  items={[
                    { label: 'Reset Password', onClick: () => resetPassword(u) },
                    !isSelf(u) && { label: 'Delete', danger: true, onClick: () => removeUser(u) },
                  ]}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create user — stays put below the (scrollable) list. */}
      <div style={{ marginTop: '1.25rem', paddingTop: '1rem', borderTop: '1px solid var(--border)' }}>
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.65rem', color: 'var(--text-dim)', letterSpacing: '0.12em', textTransform: 'uppercase', marginBottom: '0.6rem' }}>
          Create User
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.6rem' }}>
          <input
            placeholder="username"
            value={newName}
            onChange={e => setNewName(e.target.value)}
            style={{ ...inputStyle, flex: '1 1 8rem' }}
          />
          <input
            placeholder="password"
            type="password"
            value={newPass}
            onChange={e => setNewPass(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') createUser(); }}
            style={{ ...inputStyle, flex: '1 1 8rem' }}
          />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
          <RoleChip label="Admin"  active={newRoles.admin}  onClick={() => setNewRoles(r => ({ ...r, admin: !r.admin }))} />
          <RoleChip label="GM"     active={newRoles.gm}     onClick={() => setNewRoles(r => ({ ...r, gm: !r.gm }))} />
          <RoleChip label="Player" active={newRoles.player} onClick={() => setNewRoles(r => ({ ...r, player: !r.player }))} />
          <button
            className="btn-primary"
            onClick={createUser}
            disabled={!canCreate}
            style={{ marginLeft: 'auto', opacity: canCreate ? 1 : 0.4 }}
          >
            {creating ? 'Creating…' : '+ Create'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Sheets tab ─────────────────────────────────────────────────────────────
// Loads the full registry via ?all=1 so disabled rows show up too. Each row
// exposes an enable/disable toggle and a delete action (registry-only — the
// bundle folder on disk is preserved). The Refresh button re-runs the bundle
// scan so a freshly dropped-in bundle folder shows up without a restart.
function AdminSheetsTab({ setError }) {
  const [sheets,     setSheets]     = useState([]);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshMsg, setRefreshMsg] = useState('');

  const load = async () => {
    const data = await api.getAllSheets();
    if (data?.error) {
      setError(data.error);
      setSheets([]);
    } else {
      setSheets(Array.isArray(data) ? data : []);
    }
    setLoading(false);
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);

  // Alphabetical by name. No self-pinning concept here — every row is equal.
  const ordered = useMemo(
    () => [...sheets].sort((a, b) => (a.name || '').localeCompare(b.name || '')),
    [sheets]
  );

  const refresh = async () => {
    setRefreshing(true);
    setRefreshMsg('');
    const res = await api.refreshSheets();
    setRefreshing(false);
    if (res?.error) {
      setError(res.error);
      return;
    }
    // Re-pull the registry to pick up any new rows the scan added.
    await load();
    const added = res?.added?.length || 0;
    setRefreshMsg(added ? `Found ${added} new bundle${added === 1 ? '' : 's'}.` : 'No new bundles found.');
    // Fade the toast after a few seconds so it doesn't sit there forever.
    setTimeout(() => setRefreshMsg(''), 3500);
  };

  const toggleEnabled = async (s) => {
    const next = !s.enabled;
    setSheets(prev => prev.map(x => x.sheetId === s.sheetId ? { ...x, enabled: next } : x)); // optimistic
    const res = await api.setSheetEnabled(s.sheetId, next);
    if (res?.error) {
      setSheets(prev => prev.map(x => x.sheetId === s.sheetId ? { ...x, enabled: !next } : x)); // revert
      setError(res.error);
    }
  };

  const remove = async (s) => {
    // Two distinct cases. If the folder is on disk, this is a true destructive
    // delete (bundle + registry row gone, characters using it stop rendering).
    // If the folder was already missing, we're just cleaning up an orphan row.
    const msg = s.present
      ? `Delete "${s.name}"?\n\nThis removes the bundle folder AND its registry entry. Any character built on this sheet will fail to render. This cannot be undone.`
      : `Remove "${s.name}" from the registry?\n\nThe bundle folder is already gone — this just clears the orphan row.`;
    if (!window.confirm(msg)) return;
    const res = await api.deleteSheet(s.sheetId);
    if (res?.ok) setSheets(prev => prev.filter(x => x.sheetId !== s.sheetId));
    else setError(res?.error || 'Could not remove sheet.');
  };

  return (
    <div>
      {/* Refresh action — discovers new bundle folders without a restart. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.7rem' }}>
        <button
          type="button"
          className="btn-ghost"
          onClick={refresh}
          disabled={refreshing}
          style={{ opacity: refreshing ? 0.6 : 1 }}
        >
          {refreshing ? 'Scanning…' : 'Refresh Bundles'}
        </button>
        {refreshMsg && (
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.7rem', color: 'var(--text-dim)' }}>
            {refreshMsg}
          </span>
        )}
      </div>

      {loading ? (
        <div style={{ color: 'var(--text-dim)', fontSize: '0.9rem' }}>Loading sheets…</div>
      ) : ordered.length === 0 ? (
        <div style={{ color: 'var(--text-dim)', fontSize: '0.85rem' }}>
          No bundles registered. Drop a bundle folder into <code>/bundles</code> and Refresh.
        </div>
      ) : (
        <div style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '0.5rem',
          maxHeight: 'clamp(12rem, 45vh, 26rem)',
          overflowY: 'auto',
          paddingRight: ordered.length > 4 ? '0.25rem' : 0,
        }}>
          {ordered.map(s => (
            <div
              key={s.sheetId}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.75rem',
                flexWrap: 'wrap',
                padding: '0.6rem 0.75rem',
                background: 'var(--bg-raised)',
                border: '1px solid var(--border)',
                borderRadius: '2px',
                flex: '0 0 auto',
                // Visually dim disabled rows so the state reads at a glance
                // even when the toggle is off-screen on a narrow modal.
                opacity: s.enabled ? 1 : 0.55,
              }}
            >
              <div style={{ minWidth: '8rem', flex: '1 1 auto' }}>
                <div style={{ fontFamily: 'var(--font-body)', fontSize: '0.95rem', color: 'var(--text-primary)' }}>
                  {s.name}
                  {!s.present && (
                    <span title="Bundle folder not found on disk — only registry row remains"
                      style={{
                        fontFamily: 'var(--font-mono)', fontSize: '0.55rem',
                        color: 'var(--red)', marginLeft: '0.5rem',
                        letterSpacing: '0.1em', textTransform: 'uppercase',
                      }}>
                      MISSING
                    </span>
                  )}
                </div>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.6rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                  v{s.version || '0.0.0'} · {s.folder}/
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginLeft: 'auto' }}>
                {/* Toggle reuses the same switch shape as the settings-tab toggles. */}
                <button type="button" onClick={() => toggleEnabled(s)} role="switch" aria-checked={!!s.enabled}
                  title={s.enabled ? 'Enabled — visible in New Character' : 'Disabled — hidden from New Character'}
                  style={{
                    flexShrink: 0, width: '2.6rem', height: '1.4rem', borderRadius: '1rem', cursor: 'pointer',
                    border: '1px solid ' + (s.enabled ? 'var(--accent)' : 'var(--border)'),
                    background: s.enabled ? 'var(--accent-glow)' : 'var(--bg-input)',
                    position: 'relative', transition: 'all 0.15s',
                  }}>
                  <span style={{
                    position: 'absolute', top: '50%', transform: 'translateY(-50%)',
                    left: s.enabled ? 'calc(100% - 1.15rem)' : '0.15rem',
                    width: '1rem', height: '1rem', borderRadius: '50%',
                    background: s.enabled ? 'var(--accent)' : 'var(--text-dim)',
                    transition: 'all 0.15s',
                  }} />
                </button>
                <ActionMenu items={[{ label: 'Delete', danger: true, onClick: () => remove(s) }]} />
              </div>
            </div>
          ))}
        </div>
      )}

      <div style={{ marginTop: '0.9rem', fontFamily: 'var(--font-mono)', fontSize: '0.6rem', color: 'var(--text-dim)', lineHeight: 1.6 }}>
        Disable hides a bundle from the New Character picker — existing characters
        that use it keep working. Delete removes both the bundle folder and the
        registry row; any character built on a deleted bundle will fail to render.
      </div>
    </div>
  );
}

// ── Logs tab ───────────────────────────────────────────────────────────────
function AdminLogsTab() {
  const [logins,        setLogins]        = useState([]);
  const [shareAccesses, setShareAccesses] = useState([]);
  const [loading,       setLoading]       = useState(true);
  const [subtab,        setSubtab]        = useState('logins');

  useEffect(() => {
    api.getLogs().then(data => {
      if (data && !data.error) {
        setLogins(Array.isArray(data.logins) ? data.logins : []);
        setShareAccesses(Array.isArray(data.shareAccesses) ? data.shareAccesses : []);
      }
      setLoading(false);
    });
  }, []);

  const fmtDate = (iso) => {
    if (!iso) return '—';
    const d = new Date(iso);
    return d.toLocaleDateString() + ' ' + d.toLocaleTimeString();
  };

  const fmtMyDate = (iso) => {
  if (!iso) return "—";

  const d = new Date(iso);

  const yyyy = d.getFullYear();
  const MM = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");

  let hh = d.getHours();
  const tt = hh >= 12 ? "PM" : "AM";
  hh = hh % 12 || 12;

  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");

  return `${yyyy}.${MM}.${dd} ${String(hh).padStart(2, "0")}:${mm}:${ss} ${tt}`;
};

  const thStyle = {
    fontFamily: 'var(--font-mono)', fontSize: '0.6rem', color: 'var(--text-dim)',
    letterSpacing: '0.1em', textTransform: 'uppercase', padding: '0.4rem 0.6rem',
    textAlign: 'left', borderBottom: '1px solid var(--border)', whiteSpace: 'nowrap',
    background: 'var(--bg-surface)', position: 'sticky', top: 0,
  };
  const tdStyle = {
    fontFamily: 'var(--font-mono)', fontSize: '0.78rem', color: 'var(--text-primary)',
    padding: '0.4rem 0.6rem', borderBottom: '1px solid var(--border)',
  };
  const tdDimStyle = { ...tdStyle, color: 'var(--text-dim)', fontSize: '0.72rem' };

  const subtabs = [
    { id: 'logins',        label: `Logins (${logins.length})`               },
    { id: 'shareAccesses', label: `Share Accesses (${shareAccesses.length})` },
  ];

  return (
    <div>
      {/* Sub-tab switcher */}
      <div style={{ display: 'flex', gap: '0.25rem', borderBottom: '1px solid var(--border)', marginBottom: '0.75rem' }}>
        {subtabs.map(s => {
          const active = s.id === subtab;
          return (
            <button key={s.id} type="button" onClick={() => setSubtab(s.id)} style={{
              padding: '0.4rem 0.75rem', cursor: 'pointer', background: 'transparent', border: 'none',
              borderBottom: '2px solid ' + (active ? 'var(--accent)' : 'transparent'),
              color: active ? 'var(--text-accent)' : 'var(--text-dim)',
              fontFamily: 'var(--font-mono)', fontSize: '0.75rem',
              transition: 'color 0.12s',
            }}>
              {s.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div style={{ color: 'var(--text-dim)', fontSize: '0.85rem' }}>Loading…</div>
      ) : (
        <div style={{ border: '1px solid var(--border)', borderRadius: '2px', overflow: 'hidden' }}>
        <div style={{ overflowX: 'auto', overflowY: 'auto', maxHeight: '11.5rem' }}>
          {subtab === 'logins' && (
            logins.length === 0 ? (
              <div style={{ padding: '1rem', color: 'var(--text-dim)', fontFamily: 'var(--font-mono)', fontSize: '0.8rem' }}>No logins recorded yet.</div>
            ) : (
              <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: '15rem' }}>
                <thead>
                  <tr>
                    <th style={thStyle}>Username</th>
                    <th style={thStyle}>Date / Time</th>
                    <th style={thStyle}>IP Address</th>
                  </tr>
                </thead>
                <tbody>
                  {logins.map((e, i) => (
                    <tr key={i} style={{ background: i % 2 === 0 ? 'var(--bg-surface)' : 'var(--bg-raised)' }}>
                      <td style={tdStyle}>{e.username}</td>
                      <td style={tdDimStyle}>{fmtMyDate(e.at)}</td>
                      <td style={tdDimStyle}>{e.ip || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          )}

          {subtab === 'shareAccesses' && (
            shareAccesses.length === 0 ? (
              <div style={{ padding: '1rem', color: 'var(--text-dim)', fontFamily: 'var(--font-mono)', fontSize: '0.8rem' }}>No share-link accesses recorded yet.</div>
            ) : (
              <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: '25rem' }}>
                <thead>
                  <tr>
                    <th style={thStyle}>Shared By</th>
                    <th style={thStyle}>Character</th>
                    <th style={thStyle}>Date / Time</th>
                    <th style={thStyle}>IP Address</th>
                  </tr>
                </thead>
                <tbody>
                  {shareAccesses.map((e, i) => (
                    <tr key={i} style={{ background: i % 2 === 0 ? 'var(--bg-surface)' : 'var(--bg-raised)' }}>
                      <td style={tdStyle}>{e.sharedBy}</td>
                      <td style={tdStyle}>{e.character}</td>
                      <td style={tdDimStyle}>{fmtMyDate(e.at)}</td>
                      <td style={tdDimStyle}>{e.ip || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          )}
        </div>
        </div>
      )}
    </div>
  );
}

// ── Shell ──────────────────────────────────────────────────────────────────
function AdminModal({ currentUser, onClose }) {
  const [tab,      setTab]      = useState('settings');
  const [error,    setError]    = useState('');
  const [settings, setSettings] = useState({ theme: 'tavern', allowExternalLinks: false, allowAttachments: false, allowUserListForTransfer: false });

  // Settings load lives in the shell because both the Settings tab and any
  // future tab might want to read app-level config. Tab components receive
  // settings via props rather than each fetching them independently.
  useEffect(() => {
    api.getSettings().then(s => { if (s && !s.error) setSettings(s); }).catch(() => {});
  }, []);

  return (
    <Modal
      title="Admin Panel"
      subtitle="Settings"
      onClose={onClose}
      hideCancel
      footer={<button className="btn-ghost" onClick={onClose}>Close</button>}
    >
      <AdminTabs active={tab} onChange={setTab} />

      {error && (
        <div style={{ color: 'var(--red)', fontSize: '0.85rem', marginBottom: '0.75rem' }}>{error}</div>
      )}

      {tab === 'settings' && (
        <AdminSettingsTab settings={settings} setSettings={setSettings} setError={setError} />
      )}
      {tab === 'users' && (
        <AdminUsersTab currentUser={currentUser} setError={setError} />
      )}
      {tab === 'sheets' && (
        <AdminSheetsTab setError={setError} />
      )}
      {tab === 'logs' && (
        <AdminLogsTab />
      )}
    </Modal>
  );
}

function CampaignsModal({ onClose, onStatusChange }) {
  const [campaigns, setCampaigns] = useState([]);
  const [sheets,    setSheets]    = useState([]);
  const [worlds,    setWorlds]    = useState([]);   // the GM's own worlds, for the link selector (§4.7)
  const [loading,   setLoading]   = useState(true);
  const [creating,  setCreating]  = useState(false);
  const [newName,   setNewName]   = useState('');
  const [newSheet,  setNewSheet]  = useState('');
  const [newWorld,  setNewWorld]  = useState('');   // '' = None (standalone)
  const [showArchived, setShowArchived] = useState(false);

  useEffect(() => {
    Promise.all([
      fetch('/api/campaigns', { credentials: 'include' }).then(r => r.json()),
      fetch('/api/sheets',    { credentials: 'include' }).then(r => r.json()),
      api.getWorlds().catch(() => []),
    ]).then(([camps, sh, wl]) => {
      setCampaigns(camps);
      const enabled = sh.filter(s => s.enabled !== false);
      setSheets(enabled);
      // Only worlds this GM OWNS can be linked to a campaign (the server validates
      // same-GM ownership). Since §4.8, getWorlds() also returns member worlds
      // (role !== 'owner'), so filter those out of the link selector.
      setWorlds(Array.isArray(wl) ? wl.filter(w => !w.role || w.role === 'owner') : []);
      if (enabled.length === 1) setNewSheet(enabled[0].sheetId);
      setLoading(false);
    }).catch(() => setLoading(false));
  }, []);

  const worldName = (id) => worlds.find(w => w.id === id)?.name || null;

  const handleCreate = async () => {
    if (!newName.trim()) return;
    const sheet = sheets.find(s => s.sheetId === newSheet);
    const campaign = await api.createCampaign({
      name: newName.trim(),
      sheetId: sheet?.sheetId || null,
      sheetName: sheet?.name || null,
      worldId: newWorld || null,
    });
    if (campaign && campaign.id) {
      setCampaigns(prev => [...prev, campaign]);
      setNewName('');
      setNewWorld('');
      setCreating(false);
    }
  };

  // Link/unlink an existing campaign to one of the GM's worlds. Server validates
  // same-GM ownership; the world's access ledger is untouched (access persists).
  const handleSetWorld = async (id, worldId) => {
    const updated = await api.updateCampaign(id, { worldId: worldId || null });
    if (updated && updated.id) {
      setCampaigns(prev => prev.map(c => (c.id === id ? updated : c)));
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this campaign?')) return;
    await fetch(`/api/campaigns/${id}`, { method: 'DELETE', credentials: 'include' });
    setCampaigns(prev => prev.filter(c => c.id !== id));
  };

  const handleArchive = async (id, status) => {
    const res = await api.setCampaignStatus(id, status);
    if (res && res.status) {
      setCampaigns(prev => prev.map(c => (c.id === id ? { ...c, status } : c)));
      onStatusChange?.(id, status);   // keep the roster grouping in sync
    }
  };

  const active   = campaigns.filter(c => c.status !== 'archived');
  const archived = campaigns.filter(c => c.status === 'archived');

  const renderRow = (c) => (
    <div key={c.id} style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '0.6rem 0.75rem',
      border: '1px solid var(--border)',
      borderRadius: '2px',
      background: 'var(--bg-raised)',
    }}>
      <div style={{ opacity: c.status === 'archived' ? 0.55 : 1 }}>
        <div style={{ fontFamily: 'var(--font-body)', fontSize: '0.95rem', color: 'var(--text-primary)' }}>{c.name}</div>
        {(c.sheetName || c.status === 'archived') && (
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.65rem', color: 'var(--text-dim)', marginTop: '0.15rem' }}>
            {c.sheetName}
            {c.status === 'archived' && (
              <span style={{ letterSpacing: '0.1em', textTransform: 'uppercase' }}>{c.sheetName ? ' · ' : ''}Archived</span>
            )}
          </div>
        )}
        {worlds.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginTop: '0.35rem' }}>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.6rem', color: 'var(--text-dim)', letterSpacing: '0.05em', textTransform: 'uppercase' }}>World</span>
            <select value={c.worldId || ''} onChange={e => handleSetWorld(c.id, e.target.value)}
              style={{ ...inputStyle, width: 'auto', padding: '0.2rem 0.4rem', fontSize: '0.75rem' }}
              aria-label={`World for ${c.name}`}>
              <option value="">— None —</option>
              {worlds.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
        )}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
        <div style={{ textAlign: 'right', opacity: c.status === 'archived' ? 0.55 : 1 }}>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.6rem', color: 'var(--text-dim)', letterSpacing: '0.05em' }}>Join Code</div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.9rem', color: 'var(--accent)', letterSpacing: '0.15em', fontWeight: 700 }}>{c.joinCode}</div>
        </div>
        <ActionMenu items={[
          { label: c.status === 'archived' ? 'Restore' : 'Archive',
            onClick: () => handleArchive(c.id, c.status === 'archived' ? 'active' : 'archived') },
          { label: 'Delete', danger: true, onClick: () => handleDelete(c.id) },
        ]} />
      </div>
    </div>
  );

  return (
    <Modal
      title="Campaigns"
      subtitle="GM Panel"
      onClose={onClose}
      hideCancel={creating}
      footer={creating ? null : (
        <button className="btn-primary" onClick={() => setCreating(true)}>+ Create Campaign</button>
      )}
    >
      {loading && <div style={{ color: 'var(--text-dim)', fontFamily: 'var(--font-mono)', fontSize: '0.8rem' }}>Loading…</div>}

      {!loading && campaigns.length === 0 && !creating && (
        <div style={{ color: 'var(--text-dim)', fontSize: '0.9rem', textAlign: 'center', padding: '1rem 0' }}>
          No campaigns yet.
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', marginBottom: creating ? '1rem' : 0 }}>
        {active.map(renderRow)}

        {archived.length > 0 && (
          <div style={{ marginTop: active.length ? '0.5rem' : 0 }}>
            <button type="button" onClick={() => setShowArchived(v => !v)}
              style={{
                display: 'flex', alignItems: 'center', gap: '0.4rem', width: '100%',
                background: 'transparent', border: 'none', cursor: 'pointer', padding: '0.4rem 0',
                fontFamily: 'var(--font-mono)', fontSize: '0.65rem', color: 'var(--text-dim)',
                letterSpacing: '0.1em', textTransform: 'uppercase',
              }}>
              <span style={{ fontSize: '0.8em' }}>{showArchived ? '▾' : '▸'}</span>
              Archived Campaigns ({archived.length})
            </button>
            {showArchived && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', marginTop: '0.4rem' }}>
                {archived.map(renderRow)}
              </div>
            )}
          </div>
        )}
      </div>

      {creating && (
        <div style={{ border: '1px solid var(--border)', borderRadius: '2px', padding: '1rem', background: 'var(--bg-raised)' }}>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.65rem', color: 'var(--text-dim)', letterSpacing: '0.1em', textTransform: 'uppercase', marginBottom: '0.75rem' }}>New Campaign</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <div>
              <label style={{ fontFamily: 'var(--font-mono)', fontSize: '0.65rem', color: 'var(--text-dim)', display: 'block', marginBottom: '0.25rem' }}>Campaign Name</label>
              <input type="text" value={newName} onChange={e => setNewName(e.target.value)}
                placeholder="e.g. The Shattered Throne" style={inputStyle}
                onKeyDown={e => e.key === 'Enter' && handleCreate()} autoFocus />
            </div>
            {sheets.length > 1 && (
              <div>
                <label style={{ fontFamily: 'var(--font-mono)', fontSize: '0.65rem', color: 'var(--text-dim)', display: 'block', marginBottom: '0.25rem' }}>Game System</label>
                <select value={newSheet} onChange={e => setNewSheet(e.target.value)} style={inputStyle}>
                  <option value="">— Any system —</option>
                  {sheets.map(s => <option key={s.sheetId} value={s.sheetId}>{s.name}</option>)}
                </select>
              </div>
            )}
            {worlds.length > 0 && (
              <div>
                <label style={{ fontFamily: 'var(--font-mono)', fontSize: '0.65rem', color: 'var(--text-dim)', display: 'block', marginBottom: '0.25rem' }}>World (optional)</label>
                <select value={newWorld} onChange={e => setNewWorld(e.target.value)} style={inputStyle}>
                  <option value="">— None (standalone) —</option>
                  {worlds.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.6rem', color: 'var(--text-dim)', marginTop: '0.3rem', lineHeight: 1.4 }}>
                  Players who join a world-linked campaign get read access to that world's members list. (Opening the world for players comes later.)
                </div>
              </div>
            )}
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button className="btn-primary" onClick={handleCreate} disabled={!newName.trim()}>Create</button>
              <button className="btn-ghost" onClick={() => { setCreating(false); setNewName(''); }}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

// ─── Add to Campaign Modal ────────────────────────────────────────────────────
function AddCampaignModal({ character, onJoin, onCancel }) {
  const [code,  setCode]  = useState('');
  const [error, setError] = useState('');
  const [busy,  setBusy]  = useState(false);

  const submit = async () => {
    const trimmed = code.trim();
    if (!trimmed || busy) return;
    setBusy(true); setError('');
    const res = await api.joinCampaign(character.id, trimmed);
    setBusy(false);
    if (res && res.campaignId) {
      onJoin(character.id, res.campaignId, res.campaignName);
    } else {
      setError(res?.error || 'Could not join — check the code and try again.');
    }
  };

  return (
    <Modal title="Add to Campaign" subtitle={character.name || 'Character'} onClose={onCancel} footer={
      <button className="btn-primary" onClick={submit} disabled={!code.trim() || busy}
        style={{ opacity: code.trim() && !busy ? 1 : 0.4 }}>
        {busy ? 'Joining…' : 'Join Campaign'}
      </button>
    }>
      <label style={{ fontFamily: 'var(--font-mono)', fontSize: '0.65rem', color: 'var(--text-dim)', display: 'block', marginBottom: '0.3rem', letterSpacing: '0.1em', textTransform: 'uppercase' }}>
        Invite Code
      </label>
      <input type="text" value={code}
        onChange={e => { setCode(e.target.value); setError(''); }}
        onKeyDown={e => e.key === 'Enter' && submit()}
        placeholder="e.g. JQ2YER" style={inputStyle} autoFocus />
      {error && <div style={{ color: 'var(--red)', fontSize: '0.8rem', marginTop: '0.5rem' }}>{error}</div>}
    </Modal>
  );
}

// ─── Status Modal ─────────────────────────────────────────────────────────────
// Single entry point for taking a character off-roster (or re-classifying one
function TransferOwnershipModal({ character, onTransfer, onCancel }) {
  const [users,      setUsers]      = useState([]);
  const [loading,    setLoading]    = useState(true);
  const [selected,   setSelected]   = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error,      setError]      = useState('');

  useEffect(() => {
    api.getAssignableUsers().then(u => {
      setUsers(Array.isArray(u) ? u : []);
      setLoading(false);
    });
  }, []);

  const handleConfirm = async () => {
    if (!selected) return;
    setSubmitting(true);
    setError('');
    const res = await api.transferCharacter(character.id, selected);
    setSubmitting(false);
    if (res?.error) { setError(res.error); return; }
    onTransfer(character.id);
  };

  return (
    <Modal
      title="Assign Ownership"
      subtitle={character.name || 'Character'}
      onClose={onCancel}
      hideCancel
      footer={
        <>
          <button className="btn-ghost" onClick={onCancel} disabled={submitting}>Cancel</button>
          <button className="btn-primary" onClick={handleConfirm} disabled={!selected || submitting || loading}>
            {submitting ? 'Transferring…' : 'Transfer'}
          </button>
        </>
      }
    >
      <div style={{ paddingBottom: '0.5rem' }}>
        <p style={{ fontFamily: 'var(--font-body)', fontSize: '0.9rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>
          Transfer <strong>{character.name || 'this character'}</strong> to another user. You will lose ownership after the transfer.
        </p>
        {error && (
          <div style={{ color: 'var(--red)', fontFamily: 'var(--font-mono)', fontSize: '0.8rem', marginBottom: '0.75rem' }}>{error}</div>
        )}
        {loading ? (
          <div style={{ color: 'var(--text-dim)', fontFamily: 'var(--font-mono)', fontSize: '0.8rem' }}>Loading users…</div>
        ) : users.length === 0 ? (
          <div style={{ color: 'var(--text-dim)', fontFamily: 'var(--font-mono)', fontSize: '0.8rem' }}>No eligible users available. An admin can enable "Show all users for transfer" in Settings.</div>
        ) : (
          <select
            value={selected}
            onChange={e => setSelected(e.target.value)}
            style={{ ...inputStyle, width: '100%' }}
          >
            <option value="">Select a user…</option>
            {users.map(u => (
              <option key={u.username} value={u.username}>
                {u.username}{u.admin ? ' (admin)' : ''}
              </option>
            ))}
          </select>
        )}
      </div>
    </Modal>
  );
}

// that already is). Mirrors the planned Export modal pattern: one menu item
// in the dropdown, one modal here that picks the flavor.
//
// The options deliberately omit "Active" — restoring is handled by the
// dedicated Restore menu item so the common case stays one click. The modal
// is for the off-roster choices only.
function StatusModal({ character, onSelect, onCancel }) {
  const options = [
    { value: 'active',   label: 'Active',   desc: 'On the roster, currently playable', Icon: PlayIcon   },
    { value: 'inactive', label: 'Inactive', desc: 'On hold, no specific ending',       Icon: PauseIcon  },
    { value: 'deceased', label: 'Deceased', desc: 'Died in play',                      Icon: SkullIcon  },
    { value: 'retired',  label: 'Retired',  desc: 'Lived to retire',                   Icon: SunsetIcon },
    { value: 'shelved',  label: 'Shelved',  desc: 'Created but never played',          Icon: BoxIcon    },
  ];

  // Title shifts with intent: from active it's "Archive", from any off-roster
  // status it's "Change Status" — same modal, accurate framing either way.
  const active = !character.status || character.status === 'active';
  const title  = active ? 'Archive Character' : 'Change Status';

  return (
    <Modal title={title} subtitle={character.name || 'Character'} onClose={onCancel}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
        {options.map(opt => {
          const isCurrent =
            character.status === opt.value ||
            (opt.value === 'inactive' && character.status === 'archived');
          const Glyph = opt.Icon;
          return (
            <div
              key={opt.value}
              onClick={() => !isCurrent && onSelect(opt.value)}
              style={{
                padding: '0.75rem 0.9rem',
                border: '1px solid var(--border)',
                borderRadius: '2px',
                background: 'var(--bg-raised)',
                cursor: isCurrent ? 'default' : 'pointer',
                opacity: isCurrent ? 0.45 : 1,
                display: 'flex',
                alignItems: 'center',
                gap: '0.75rem',
              }}
              onMouseEnter={e => { if (!isCurrent) e.currentTarget.style.borderColor = 'var(--border-bright)'; }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; }}
            >
              <span style={{ color: 'var(--text-dim)', display: 'inline-flex' }}>
                <Glyph size={20} />
              </span>
              <div style={{ flex: 1 }}>
                <div style={{
                  fontFamily: 'var(--font-body)',
                  fontSize: '0.95rem',
                  color: 'var(--text-primary)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                }}>
                  {opt.label}
                  {isCurrent && (
                    <span style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: '0.6rem',
                      color: 'var(--text-dim)',
                      letterSpacing: '0.1em',
                      textTransform: 'uppercase',
                    }}>
                      current
                    </span>
                  )}
                </div>
                <div style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: '0.7rem',
                  color: 'var(--text-dim)',
                  marginTop: '0.15rem',
                }}>
                  {opt.desc}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </Modal>
  );
}

// ─── CharacterList ────────────────────────────────────────────────────────────
// Wrap the matched substring in a highlight span. Uses indexOf (not a RegExp)
// so any term — including regex metacharacters — is safe and needs no escaping,
// mirroring the server's substring-only matching. Returns an array of nodes.
function highlightMatch(text, term) {
  if (!text || !term) return text;
  const i = text.toLowerCase().indexOf(term.toLowerCase());
  if (i < 0) return text;
  return [
    text.slice(0, i),
    <mark key="hl" style={{ background: 'var(--accent-glow)', color: 'var(--text-primary)', borderRadius: '2px', padding: '0 0.1rem' }}>
      {text.slice(i, i + term.length)}
    </mark>,
    text.slice(i + term.length),
  ];
}

// ── Roster cache ─────────────────────────────────────────────────────────────
// Lives outside the component so it survives unmount/remount (e.g. navigating
// into a sheet and swiping back). On first load it's null → show spinner.
// On return, the cached data renders instantly while a background refresh runs.
let rosterCache = null;

export default function CharacterList({ onSelect, onNew, user, onUser, onLogout, onWorlds }) {
  const [chars,         setChars]         = useState(rosterCache?.chars     ?? []);
  const [campaigns,     setCampaigns]     = useState(rosterCache?.campaigns ?? []);
  const [loading,       setLoading]       = useState(rosterCache === null);
  const [showNewModal,  setShowNewModal]  = useState(false);
  const [showCampaigns, setShowCampaigns] = useState(false);
  const [showAdmin,     setShowAdmin]     = useState(false);
  const [showAppearance, setShowAppearance] = useState(false);
  const [renamingId,    setRenamingId]    = useState(null); // row showing the inline rename field
  const [copiedCode,    setCopiedCode]    = useState(null); // join code just copied (shows a tick)
  const [scrolled,      setScrolled]      = useState(false);
  const [note,          setNote]          = useState(null); // { key, text, undo? } — the bottom pill
  const [creating,      setCreating]      = useState(false);
  const [showArchived,  setShowArchived]  = useState(
    () => sessionStorage.getItem('ck-showArchived') === 'true'
  );
  const [showArchivedCampaigns, setShowArchivedCampaigns] = useState(false);
  const [joiningChar,   setJoiningChar]   = useState(null); // character being added to a campaign
  const [sharingChar,     setSharingChar]     = useState(null); // character whose share links are being managed
  const [archivingChar,   setArchivingChar]   = useState(null);
  const [transferringChar, setTransferringChar] = useState(null); // character being transferred to another user
  const [imgExport,     setImgExport]     = useState(null);

  // ── Search ──────────────────────────────────────────────────────────────
  const [searchOpen,    setSearchOpen]    = useState(false);             // band expanded?
  const [query,         setQuery]         = useState('');
  const [results,       setResults]       = useState([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchSort,    setSearchSort]    = useState('relevance');       // 'relevance' | 'date'
  const searchInputRef = useRef(null);
  // Blocks visibilitychange-triggered loadRoster while a mutation (leaveCampaign,
  // transfer) is in flight so a stale roster fetch can't overwrite the mutation's
  // optimistic state update and force the user to click twice.
  const mutatingRef = useRef(false);

  const [loadError,     setLoadError]     = useState(null);
  // §4.8: a non-GM player who's a world MEMBER should still see the Worlds nav.
  // GET /api/worlds now returns owned + member worlds, so a non-empty result means
  // "show the nav". GMs always see it regardless.
  const [hasWorlds,     setHasWorlds]     = useState(false);
  useEffect(() => {
    let alive = true;
    api.getWorlds()
      .then(wl => { if (alive) setHasWorlds(Array.isArray(wl) && wl.length > 0); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  // ── Roster loader — stable callback so the Retry button can re-invoke it ──
  // AbortController + 10s timeout converts a forever-stuck fetch (PWA returning
  // from background, transient 502, session loss) into a real rejection, so the
  // UI can never be stranded in "Loading…" indefinitely. The .catch() branch
  // always calls setLoading(false), guaranteeing the spinner clears on failure.
  const loadRoster = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    const ac = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ac.abort();
    }, 10000);

    Promise.all([
      api.getCharacters(),
      fetch('/api/campaigns', { credentials: 'include', signal: ac.signal }).then(r => r.json()).catch(() => []),
    ]).then(([c, camps]) => {
      clearTimeout(timer);
      if (!Array.isArray(c)) {
        setLoadError(c?.status === 401
          ? 'Your session has expired. Force-close and reopen the app to log in again.'
          : 'Could not load characters.');
        setLoading(false);
        return;
      }
      const chars = Array.isArray(c) ? c : [];
      const campaigns = Array.isArray(camps) ? camps : [];
      rosterCache = { chars, campaigns };
      setChars(c);
      setCampaigns(Array.isArray(camps) ? camps : []);
      setLoading(false);
    }).catch((err) => {
      clearTimeout(timer);
      if (err?.name === 'AbortError' && !timedOut) return;
      setLoadError(timedOut
        ? 'The server didn\'t respond. Check your connection and try again.'
        : (err?.message || 'Could not load characters.'));
      setLoading(false);
    });

    return () => { clearTimeout(timer); ac.abort(); };
  }, []);

  useEffect(() => loadRoster(), [loadRoster]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && !mutatingRef.current) loadRoster();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [loadRoster]);

  // Debounced search: each keystroke resets a 200ms timer, so we only hit the
  // server once typing pauses. A term under 2 chars clears results and skips the
  // call entirely (matches the endpoint's own floor). The cleanup cancels the
  // pending timer, so a fast typist never fires a stale request.
  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) { setResults([]); setSearchLoading(false); return; }
    setSearchLoading(true);
    const t = setTimeout(async () => {
      const r = await api.search(term);
      setResults(Array.isArray(r) ? r : []);
      setSearchLoading(false);
    }, 200);
    return () => clearTimeout(t);
  }, [query]);

  const openSearch = () => {
    setSearchOpen(true);
    setTimeout(() => searchInputRef.current?.focus(), 0);  // after the box paints
  };
  // Collapse only when empty — an active query keeps the band open so clicking
  // away doesn't throw away the results.
  const collapseSearch = () => { if (!query.trim()) setSearchOpen(false); };

  const handleModalConfirm = async (sheet, name) => {
    setShowNewModal(false);
    setCreating(true);

    const id     = newId(name);
    const schema = await fetch(`/api/sheets/${sheet.sheetId}/schema`, { credentials: 'include' }).then(r => r.json());
    const blank  = {
      ...schema.emptyCharacter,
      id,
      info: { ...(schema.emptyCharacter.info || {}), name },
      sheetId:   sheet.sheetId,
      sheetName: sheet.name,
    };

    await api.saveCharacter(id, blank);
    setCreating(false);
    onNew(id);
  };

  // Inline rename: show the new name at once, then swap in the server's new id
  // (rename changes it). On failure, put the old name back and say so.
  const commitRename = async (c, value) => {
    setRenamingId(null);
    const name = value.trim();
    if (!name || name === c.name) return;
    const oldName = c.name;
    setChars(prev => prev.map(x => (x.id === c.id ? { ...x, name } : x)));
    const res = await api.renameCharacter(c.id, name).catch(() => null);
    if (res && !res.error && res.id) {
      setChars(prev => prev.map(x => (x.id === c.id ? { ...x, id: res.id, name: res.name } : x)));
    } else {
      setChars(prev => prev.map(x => (x.id === c.id ? { ...x, name: oldName } : x)));
      showNote(`Couldn't rename ${oldName || 'the character'}. Try again.`);
    }
  };

  const [exporting, setExporting] = useState(null); // { char, name }

  const handleExport = async (c) => {
    // Rolls live outside the character envelope (see server.js's roll-log
    // comment), so they need their own fetch alongside the character. A
    // failed rolls fetch shouldn't block the export — worst case the zip
    // just has no roll history.
    const [full, rolls] = await Promise.all([
      api.getCharacter(c.id),
      api.getRolls(c.id).catch(() => []),
    ]);
    if (!full || full.error) { window.alert('Could not load that character to export.'); return; }
    setExporting({ char: full, name: c.name || 'character', rolls: Array.isArray(rolls) ? rolls : [] });
  };
  
  // const handleExport = async (c) => {
  //   const res = await api.exportCharacter(c.id);
  //   if (!res.ok) { window.alert('Export failed. Please try again.'); return; }

  //   const blob = await res.blob();

  //   // The server names the file (it knows whether it sent .json or .zip), so we
  //   // pull the filename from Content-Disposition and only fall back to a slug if
  //   // the header is somehow missing.
  //   const cd = res.headers.get('Content-Disposition') || '';
  //   const m  = /filename="?([^"]+)"?/.exec(cd);
  //   const filename = m ? m[1] : `${slugify(c.name)}.json`;

  //   // Same Blob trick the "View Raw JSON" button uses, but with a real download
  //   // instead of window.open: throwaway <a download>, click, release the URL.
  //   const url = URL.createObjectURL(blob);
  //   const a   = document.createElement('a');
  //   a.href = url;
  //   a.download = filename;
  //   document.body.appendChild(a);
  //   a.click();
  //   a.remove();
  //   URL.revokeObjectURL(url);
  // };

  // const handleExportImage = async (c, mode = 'tabs') => {
  //   const full = await api.getCharacter(c.id);
  //   if (!full || full.error) { window.alert('Could not load that character to export.'); return; }
  //   setImgExport({ char: full, name: c.name || 'character', mode });
  // };

  // Delete with Undo instead of a confirm box: the row goes at once, the note
  // offers Undo for 5 s, and only then is the DELETE sent.
  const handleDelete = (c) => {
    withUndo(`Deleted ${c.name || 'character'}`, {
      apply:  () => setChars(prev => prev.filter(x => x.id !== c.id)),
      revert: () => setChars(prev => (prev.some(x => x.id === c.id) ? prev : [...prev, c])),
      commit: async () => {
        const res = await api.deleteCharacter(c.id);
        return !(res && res.error);
      },
      failText: `Couldn't delete ${c.name || 'the character'}. It's back in the list.`,
    });
  };

  const handleTransferDone = (id) => {
    setChars(prev => prev.filter(c => c.id !== id));
    setTransferringChar(null);
  };

  const isGM = user?.gm || user?.admin;
  const sortBy = user?.sortBy || 'updatedAt';
  
  const ownedCampaigns = campaigns
    .filter(c => c.ownedBy === user?.username)
    .map(camp => ({
      ...camp,
      characters: sortChars(chars.filter(c => c.campaignId === camp.id), sortBy),
    }));

  const gmCampaigns       = ownedCampaigns.filter(c => c.status !== 'archived');
  const archivedCampaigns = ownedCampaigns.filter(c => c.status === 'archived');

  // BOTH active and archived owned campaigns are rendered somewhere, so their
  // characters stay grouped and never leak into Free Agents.
  const shownCampaignIds = new Set(ownedCampaigns.map(c => c.id));

  const ungrouped  = chars.filter(c => !c.campaignId || !shownCampaignIds.has(c.campaignId));
  const myChars    = sortChars(ungrouped.filter(c => c.owner === user?.username), sortBy);
  const otherChars = sortChars(ungrouped.filter(c => c.owner !== user?.username), sortBy);

  const myActive   = myChars.filter(c =>  isActive(c.status));
  const myInactive = myChars.filter(c => !isActive(c.status));


  async function handleStatus(id, status) {
  await api.setCharacterStatus(id, status);
  setChars(prev => prev.map(c => (c.id === id ? { ...c, status } : c)));
  }

  // Same Undo pattern. A GM ejecting someone else's character drops it from
  // their list; an owner's own character just loses its campaign tag.
  const handleLeaveCampaign = (c) => {
    const mine = c.owner === user?.username;
    withUndo(`Removed ${c.name || 'character'} from ${c.campaignName || 'the campaign'}`, {
      apply: () => setChars(prev => (mine
        ? prev.map(x => (x.id === c.id ? { ...x, campaignId: null, campaignName: null } : x))
        : prev.filter(x => x.id !== c.id))),
      revert: () => setChars(prev => (prev.some(x => x.id === c.id)
        ? prev.map(x => (x.id === c.id ? { ...x, campaignId: c.campaignId, campaignName: c.campaignName } : x))
        : [...prev, c])),
      commit: async () => {
        const res = await api.leaveCampaign(c.id);
        return !!(res && 'campaignId' in res);
      },
      failText: `Couldn't remove ${c.name || 'the character'} from the campaign.`,
    });
  };

  // ── Bottom note + Undo plumbing ─────────────────────────────────────────
  // One pending change at a time: starting a new one commits the old one
  // straight away. Leaving the page (opening a sheet, closing the tab) also
  // commits it, so an un-undone delete never silently fails to happen.
  const pendingRef = useRef(null);   // { commit, timer }
  const noteKey    = useRef(0);

  const showNote = useCallback((text, undo) => {
    noteKey.current += 1;
    setNote({ key: noteKey.current, text, undo });
  }, []);

  const flushPending = useCallback(() => {
    const p = pendingRef.current;
    if (!p) return;
    pendingRef.current = null;
    clearTimeout(p.timer);
    p.commit();
  }, []);

  const withUndo = (text, { apply, revert, commit, failText }) => {
    flushPending();
    apply();
    mutatingRef.current = true;   // a background roster reload mustn't bring the row back
    const p = {
      commit: async () => {
        let ok = false;
        try { ok = await commit(); } catch { ok = false; }
        mutatingRef.current = false;
        if (!ok) { revert(); showNote(failText); }
      },
    };
    p.timer = setTimeout(() => {
      if (pendingRef.current === p) { pendingRef.current = null; p.commit(); }
    }, 5000);
    pendingRef.current = p;
    showNote(text, () => {
      if (pendingRef.current !== p) return;
      clearTimeout(p.timer);
      pendingRef.current = null;
      mutatingRef.current = false;
      revert();
      setNote(null);
    });
  };

  useEffect(() => {
    window.addEventListener('pagehide', flushPending);
    return () => { window.removeEventListener('pagehide', flushPending); flushPending(); };
  }, [flushPending]);

  // Notes stay up long enough to read (at least 2 s, ~17 characters a second);
  // an Undo note stays for the full 5 s window.
  useEffect(() => {
    if (!note) return;
    const ms = note.undo ? 5000 : Math.max(2000, (note.text.length / 17) * 1000);
    const t = setTimeout(() => setNote(n => (n && n.key === note.key ? null : n)), ms);
    return () => clearTimeout(t);
  }, [note]);

  // Hairline + blur on the top bar only once the page has scrolled.
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const handleJoinDone = (id, campaignId, campaignName) => {
    setChars(prev => prev.map(c => (c.id === id ? { ...c, campaignId, campaignName } : c)));
    setJoiningChar(null);
  };
  // "My Characters" = anything not already shown inside a campaign group.
  // The second clause is the fix: a player owns no campaign groups, so their
  // campaign-tagged character falls back to here instead of vanishing.
  // !!! const ownChars = chars.filter(c => !c.campaignId || !shownCampaignIds.has(c.campaignId))

  // ── One row. Called as a function (not <CharCard/>) so React keeps the same
  // DOM between renders — a component defined inside this one would be a new
  // type every render, remounting every row and dropping focus (which broke the
  // inline rename input the moment anything else re-rendered).
  const renderCard = (c, { canManage = true, canRemoveCampaign = false, onStatus, inGroup = false } = {}) => {
    // Build the menu per viewer/character. An owner (or admin) gets the full set;
    // a GM/admin viewing a campaign member they don't own gets ONLY the eject
    // action. No items → ActionMenu renders nothing.
    const items = [];
    if (canManage) {
      items.push({ label: 'Rename', icon: PencilIcon, onClick: () => setRenamingId(c.id) });
      items.push({ label: 'Share',  icon: ShareIcon,  onClick: () => setSharingChar(c) });
      items.push(c.campaignId
        ? { label: 'Remove from campaign', icon: SwordsIcon, onClick: () => handleLeaveCampaign(c) }
        : { label: 'Add to campaign',      icon: SwordsIcon, onClick: () => setJoiningChar(c) });
      if (onStatus) {
        // One entry point — the modal handles the four off-roster choices.
        items.push({ label: isActive(c.status) ? 'Archive' : 'Change status', icon: BoxIcon, onClick: () => setArchivingChar(c) });
      }
      items.push({ label: 'Export', icon: DownloadIcon, onClick: () => handleExport(c) });
      items.push({ label: 'Assign ownership', icon: UserIcon, onClick: () => setTransferringChar(c) });
      items.push({ divider: true });
      items.push({ label: 'Delete', icon: TrashIcon, danger: true, onClick: () => handleDelete(c) });
    } else if (canRemoveCampaign && c.campaignId) {
      items.push({ label: 'Remove from campaign', icon: SwordsIcon, onClick: () => handleLeaveCampaign(c) });
    }

    const name   = c.name || 'Unnamed Character';
    const status = statusMeta(c.status);
    // The Inactive section already says "inactive"; only the other off-roster
    // states (deceased / retired / shelved) earn a badge.
    const showStatus = status.Icon && c.status !== 'inactive' && c.status !== 'archived';
    const Glyph = status.Icon;
    const renaming = renamingId === c.id;

    return (
      <div
        key={c.id}
        className="ck-row"
        role="link"
        tabIndex={0}
        aria-label={`Open ${name}`}
        onClick={() => { if (!renaming) onSelect(c.id); }}
        onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) onSelect(c.id); }}
      >
        <div className="ck-pic" aria-hidden="true">
          {c.portrait
            ? <img src={c.portrait} alt="" loading="lazy" />
            : name.trim().charAt(0).toUpperCase()}
        </div>

        <div style={{ minWidth: 0 }}>
          <div className="ck-name">
            {renaming
              ? <RenameInput initial={c.name || ''} onDone={(v) => commitRename(c, v)} onCancel={() => setRenamingId(null)} />
              : name}
          </div>
          <div className="ck-meta">
            <span><span className="t">{c.sheetName || ''}</span></span>
            {c.owner && c.owner !== user?.username && (
              <span className="owner" title="Owner"><UserIcon size={13} /><span className="t">{c.owner}</span></span>
            )}
            {!inGroup && c.campaignName && c.owner === user?.username && (
              <span title="Campaign"><SwordsIcon size={13} /><span className="t">{c.campaignName}</span></span>
            )}
            {showStatus && <span className="ck-badge"><Glyph size={12} />{status.label}</span>}
          </div>
        </div>

        <div className="ck-right">
          {c.hasActiveShare && (
            <span title="Shared by link" aria-label="Shared by link" style={{ display: 'inline-flex', marginRight: '0.35rem' }}>
              <ShareIcon size={15} />
            </span>
          )}
          {c.updatedAt && (
            <span className="ck-date" title={`Updated ${longDate(c.updatedAt)}`}>{shortDate(c.updatedAt)}</span>
          )}
          <ActionMenu items={items} ariaLabel={`Actions for ${name}`} />
          <ChevronRightIcon size={16} />
        </div>
      </div>
    );
  };

  const copyCode = (code) => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(cur => (cur === code ? null : cur)), 1500);
  };

  const renderCampaign = (camp, { dim = false } = {}) => (
    <section key={camp.id} className="ck-group">
      <div className="ck-group-h">
        <SwordsIcon size={16} />
        <h2>{camp.name}</h2>
        {camp.joinCode && (
          <button type="button" className="ck-code" onClick={() => copyCode(camp.joinCode)}
            title="Join code — copy it for your players" aria-label={`Copy join code ${camp.joinCode}`}>
            {camp.joinCode}
            {copiedCode === camp.joinCode ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
          </button>
        )}
      </div>
      <div className={`ck-rows${dim ? ' dim' : ''}`} style={dim ? { opacity: 0.65 } : undefined}>
        {camp.characters.length === 0
          ? <div className="ck-quiet">No characters yet. Players join with the code.</div>
          : camp.characters.map(c => renderCard(c, { canManage: c.owner === user?.username, canRemoveCampaign: true, inGroup: true }))}
      </div>
    </section>
  );

  const toggleArchived = () => setShowArchived(v => {
    const next = !v;
    sessionStorage.setItem('ck-showArchived', next);
    return next;
  });

  const isSearching = query.trim().length >= 2;
  const term = query.trim();
  const sortedHits = searchSort === 'date'
    ? [...results].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
    : results;
  const hitChars = new Set(results.map(r => r.id)).size;
  const nothingYet = myChars.length === 0 && otherChars.length === 0 && gmCampaigns.length === 0;

  return (
    <div className="ck ck-page">

      {/* ── Top bar: title, search, the one filled button, account menu ── */}
      <header className={`ck-bar${scrolled ? ' scrolled' : ''}`}>
        <h1>Characters</h1>

        <div className={`ck-search${searchOpen ? ' open' : ''}`}>
          <button type="button" className="ck-icon-btn" aria-label="Search" title="Search"
            onClick={() => (searchOpen ? searchInputRef.current?.focus() : openSearch())}>
            <SearchIcon size={17} />
          </button>
          <input
            ref={searchInputRef}
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onBlur={collapseSearch}
            onKeyDown={e => { if (e.key === 'Escape') { setQuery(''); setSearchOpen(false); e.currentTarget.blur(); } }}
            placeholder="Search characters and notes"
            aria-label="Search characters and notes"
            autoComplete="off"
            tabIndex={searchOpen ? 0 : -1}
          />
          {searchOpen && query && (
            <button type="button" className="ck-icon-btn" aria-label="Clear search"
              onMouseDown={e => e.preventDefault() /* keep focus in the input */}
              onClick={() => { setQuery(''); searchInputRef.current?.focus(); }}>
              <XIcon size={15} />
            </button>
          )}
        </div>

        <button type="button" className="ck-primary" onClick={() => setShowNewModal(true)} disabled={creating}>
          <PlusIcon size={15} />
          <span>{creating ? 'Creating…' : <>New<span className="long"> character</span></>}</span>
        </button>

        <ActionMenu
          triggerClassName="ck-avatar-btn"
          ariaLabel="Account menu"
          trigger={<>
            <span className="ck-me">{(user?.username || '?').charAt(0).toUpperCase()}</span>
            <span className="ck-chev"><ChevronDownIcon size={14} /></span>
          </>}
          items={[
            user?.admin &&         { label: 'Admin',      icon: GearIcon,    onClick: () => setShowAdmin(true) },
            isGM &&                { label: 'Campaigns',  icon: SwordsIcon,  onClick: () => setShowCampaigns(true) },
            (isGM || hasWorlds) && { label: 'Worlds',     icon: GlobeIcon,   onClick: () => onWorlds?.() },
            {                        label: 'Appearance', icon: PaletteIcon, onClick: () => setShowAppearance(true) },
            { divider: true },
            {                        label: 'Sign out',   icon: SignOutIcon, onClick: onLogout },
          ]}
          footer={<>
            Signed in as {user?.username}<br />
            Keep <VersionTag style={{ fontFamily: 'inherit', fontSize: 'inherit', letterSpacing: 0, color: 'inherit' }} />
          </>}
        />
      </header>

      {/* ── Search results (characters, notes, sessions) ── */}
      {isSearching && (
        <section className="ck-group" style={{ marginTop: '0.25rem' }}>
          <div className="ck-group-h" style={{ flexWrap: 'wrap', rowGap: '0.4rem' }}>
            <span style={{ marginRight: 'auto', fontSize: '0.95rem' }}>
              {searchLoading
                ? 'Searching…'
                : results.length === 0
                  ? null
                  : `${results.length} ${results.length === 1 ? 'match' : 'matches'} in ${hitChars} ${hitChars === 1 ? 'character' : 'characters'}`}
            </span>
            {results.length > 1 && (
              <span className="ck-seg" role="group" aria-label="Sort matches">
                {['relevance', 'date'].map(key => (
                  <button key={key} type="button" aria-pressed={searchSort === key} onClick={() => setSearchSort(key)}>
                    {key === 'relevance' ? 'Best match' : 'Newest'}
                  </button>
                ))}
              </span>
            )}
          </div>

          {!searchLoading && results.length === 0 && (
            <div className="ck-quiet">No character or note matches “{term}”.</div>
          )}

          {sortedHits.map((h, idx) => (
            <div key={`${h.id}-${h.label}-${h.item || ''}-${idx}`} className="ck-hit" role="link" tabIndex={0}
              onClick={() => onSelect(h.id)}
              onKeyDown={e => { if (e.key === 'Enter') onSelect(h.id); }}>
              <div className="ck-hit-top">
                <span className="ck-name" style={{ flex: '0 1 auto' }}>{h.name}</span>
                <span className="ck-badge" style={{ display: 'inline-flex', alignItems: 'center', flex: 'none' }}>{h.label}</span>
                {h.item && <span style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{h.item}</span>}
                {h.date && <span className="ck-date" style={{ marginLeft: 'auto', color: 'var(--text-dim)' }} title={longDate(h.date)}>{shortDate(h.date)}</span>}
              </div>
              <div className="ck-hit-snip">{highlightMatch(h.snippet, term)}</div>
            </div>
          ))}
        </section>
      )}

      {/* ── The list ── */}
      {!isSearching && loadError && (
        <div className="ck-quiet" style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap', paddingTop: '1.5rem' }}>
          <span>{loadError}</span>
          <button type="button" className="ck-primary" onClick={loadRoster}>Try again</button>
        </div>
      )}

      {!isSearching && loading && !loadError && (
        <div aria-busy="true" aria-label="Loading characters" style={{ marginTop: '0.25rem' }}>
          <div className="ck-skel" /><div className="ck-skel" /><div className="ck-skel" />
        </div>
      )}

      {!isSearching && !loading && (
        <div className="ck-list">
          {nothingYet && <div className="ck-quiet" style={{ paddingTop: '1.5rem' }}>No characters yet.</div>}

          {myActive.length > 0 && (
            <section className="ck-group">
              <div className="ck-rows">
                {myActive.map(c => renderCard(c, { canManage: c.owner === user?.username, onStatus: handleStatus }))}
              </div>
            </section>
          )}

          {otherChars.length > 0 && (
            <section className="ck-group">
              <div className="ck-group-h"><UserIcon size={16} /><h2>Free agents</h2></div>
              <div className="ck-rows">
                {otherChars.map(c => renderCard(c, { canManage: c.owner === user?.username }))}
              </div>
            </section>
          )}

          {gmCampaigns.map(camp => renderCampaign(camp))}

          {myInactive.length > 0 && (
            <section className="ck-group">
              <div className="ck-group-h">
                <button type="button" className="ck-disclose" aria-expanded={showArchived} onClick={toggleArchived}>
                  <span className="ck-chev"><ChevronDownIcon size={15} /></span>
                  Inactive <span className="n">{myInactive.length}</span>
                </button>
              </div>
              {showArchived && (
                <div className="ck-rows">
                  {myInactive.map(c => renderCard(c, { canManage: c.owner === user?.username, onStatus: handleStatus }))}
                </div>
              )}
            </section>
          )}

          {archivedCampaigns.length > 0 && (
            <section className="ck-group">
              <div className="ck-group-h">
                <button type="button" className="ck-disclose" aria-expanded={showArchivedCampaigns}
                  onClick={() => setShowArchivedCampaigns(v => !v)}>
                  <span className="ck-chev"><ChevronDownIcon size={15} /></span>
                  Archived campaigns <span className="n">{archivedCampaigns.length}</span>
                </button>
              </div>
              {showArchivedCampaigns && archivedCampaigns.map(camp => renderCampaign(camp, { dim: true }))}
            </section>
          )}
        </div>
      )}

      {note && (
        <div className="ck-note" role="status" key={note.key}>
          <span>{note.text}</span>
          {note.undo && <button type="button" onClick={note.undo}>Undo</button>}
        </div>
      )}

      {showNewModal && <NewCharacterModal onConfirm={handleModalConfirm} onCancel={() => setShowNewModal(false)} />}
      {showCampaigns && <CampaignsModal onClose={() => setShowCampaigns(false)} onStatusChange={(id, status) => setCampaigns(prev => prev.map(c => (c.id === id ? { ...c, status } : c)))} />}
      {showAdmin && <AdminModal currentUser={user} onClose={() => setShowAdmin(false)} />}
      {showAppearance && <AppearanceModal user={user} onUser={onUser} onClose={() => setShowAppearance(false)} />}
      {joiningChar && <AddCampaignModal character={joiningChar} onJoin={handleJoinDone} onCancel={() => setJoiningChar(null)} />}
      {archivingChar && (
        <StatusModal
          character={archivingChar}
          onSelect={async (status) => {
            await handleStatus(archivingChar.id, status);
            setArchivingChar(null);
          }}
          onCancel={() => setArchivingChar(null)}
        />
      )}
      {sharingChar && (
        <ShareModal
          characterId={sharingChar.id}
          onClose={() => setSharingChar(null)}
          onChanged={(hasActive) => setChars(prev => prev.map(x => (x.id === sharingChar.id ? { ...x, hasActiveShare: hasActive } : x)))}
        />
      )}
      {transferringChar && (
        <TransferOwnershipModal
          character={transferringChar}
          onTransfer={handleTransferDone}
          onCancel={() => setTransferringChar(null)}
        />
      )}
      {exporting && (
        <>
          <Toast message="Building export…" />
          <ExportStage
            char={exporting.char}
            mode="tabs"
            onDone={async (result) => {
              try {
                const base = slugify(exporting.name);
                downloadBlob(await buildExportZip(base, result.tabs, exporting.char, exporting.rolls), `${base}.zip`);
              } catch (err) {
                window.alert('Export failed: ' + err.message);
              } finally {
                setExporting(null);
              }
            }}
            onError={(err) => { window.alert('Export failed: ' + err.message); setExporting(null); }}
          />
        </>
      )}
      {/* {imgExport && (
        <>
          <Toast message="Generating image…" />
          <ExportStage
            char={imgExport.char}
            mode={imgExport.mode === 'single' ? 'single' : 'tabs'}
            onDone={async (result) => {
              try {
                const base = slugify(imgExport.name);
                if (imgExport.mode === 'single') {
                  downloadBlob(result.blob, `${base}.png`);
                } else if (imgExport.mode === 'zip') {
                  const zipBlob = await buildImageZip(base, result.tabs, imgExport.char.portrait);
                  downloadBlob(zipBlob, `${base}.zip`);
                } else { // 'tabs' — loose files
                  result.tabs.forEach((t, i) => {
                    const suffix = t.label ? slugify(t.label) : String(i + 1);
                    setTimeout(() => downloadBlob(t.blob, `${base}-${suffix}.png`), i * 400);
                  });
                }
              } catch (err) {
                window.alert('Export failed: ' + err.message);
              } finally {
                setImgExport(null);
              }
            }}
            onError={(err) => { window.alert('Image export failed: ' + err.message); setImgExport(null); }}
          />
        </>
      )} */}

    </div>
  );
}
