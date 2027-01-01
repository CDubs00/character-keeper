// frontend/src/components/shared/WorldCalendarEditor.jsx
//
// The Calendar section of the World settings window (§4.11, revised;
// ux-playbook round, step 5). A calendar is
// LORE, not rules — Harptos is Forgotten Realms and works under any system — so
// the WORLD owns it and a pack merely offers a template.
//
// Kept as its own component rather than another `const xBody` inside
// WorldSettingsModal.jsx: this is several hundred lines of form and that file is
// already long. The modal only gains an import, a SECTIONS entry and a bodyFor key.
//
// TWO THINGS THAT LOOK LIKE BUGS BUT ARE NOT:
//
// 1. The hide toggle saves IMMEDIATELY and separately from the calendar draft.
//    Hiding is a display switch, not an edit — a GM toggling visibility should not
//    have to also commit half-finished month edits, and vice versa.
//
// 2. Warnings never block Save; only errors do. A week that doesn't divide the
//    year evenly is the NORMAL case (Earth: 365 % 7 = 1), so blocking it would
//    make most real calendars unsavable. The rules live in calendarMath.
//    calendarIssues so this component and the server agree exactly.

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../api';
import ActionMenu from './ActionMenu';
import { PlusIcon, XIcon, TrashIcon, StarIcon, ArrowUpIcon, ArrowDownIcon, WarnIcon } from './Icons';
import {
  formatDate, validateDate, calendarIssues, weekdayOf, yearNameOf,
  yearLength, cycleYearLength, calMonths, calEras, calWeekdays,
  calYearCycle, calEpochYear,
} from '../calendarMath';

const clone = v => JSON.parse(JSON.stringify(v));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// A date-shaped value: any object carrying whole-number year/month/day. Detected
// structurally rather than by looking up each category's field types, so an entry
// keeps being counted even if its category was renamed or hidden.
function isDateValue(v) {
  return v && typeof v === 'object' && !Array.isArray(v)
    && Number.isInteger(v.year) && Number.isInteger(v.month) && Number.isInteger(v.day);
}

// Props beyond the obvious: `showNote` (the window's bottom note), `onDirtyChange`
// (so the window won't close over unsaved months), and `footerSlot` (a node in
// the window's footer where Save and Cancel are drawn).
export default function WorldCalendarEditor({ worldId, canManage, onSaved, showNote, onDirtyChange, footerSlot }) {
  const [loading, setLoading]   = useState(true);
  const [err, setErr]           = useState('');
  const [resolved, setResolved] = useState(null);   // { calendar, hidden, source }
  const [draft, setDraft]       = useState(null);
  const [dirty, setDirty]       = useState(false);
  const [busy, setBusy]         = useState(false);
  const [entries, setEntries]   = useState(null);   // lazy, for the affected count

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getWorldCalendar(worldId);
      setResolved(res);
      setDraft(clone(res.calendar));
      setDirty(false);
      setErr('');
    } catch {
      setErr('Could not load this world’s calendar. Close the panel and try again.');
    } finally {
      setLoading(false);
    }
  }, [worldId]);

  useEffect(() => { load(); }, [load]);

  // Entries are fetched once, only to count dates that would fall out of range.
  // Same source the broken-links scanner uses.
  useEffect(() => {
    if (entries !== null) return;
    let alive = true;
    api.getLore(worldId)
      .then(all => { if (alive) setEntries(Array.isArray(all) ? all : []); })
      .catch(() => { if (alive) setEntries([]); });
    return () => { alive = false; };
  }, [worldId, entries]);

  useEffect(() => { onDirtyChange && onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => { onDirtyChange && onDirtyChange(false); }, [onDirtyChange]);

  const edit = useCallback(mut => {
    setDraft(d => { const next = clone(d); mut(next); return next; });
    setDirty(true);
  }, []);

  const issues = useMemo(() => draft ? calendarIssues(draft) : { errors: [], warnings: [] }, [draft]);

  // Dates that the DRAFT would no longer accept. Non-destructive: nothing is
  // rewritten, the values simply stop validating until the shape covers them again.
  const affected = useMemo(() => {
    if (!draft || !entries || issues.errors.length) return 0;
    let n = 0;
    for (const e of entries) {
      for (const v of Object.values((e && e.fields) || {})) {
        if (isDateValue(v) && !validateDate(draft, v).ok) n++;
      }
    }
    return n;
  }, [draft, entries, issues.errors.length]);

  const preview = useMemo(() => {
    if (!draft || issues.errors.length) return null;
    const ms = calMonths(draft);
    if (!ms.length) return null;
    const mid = Math.min(2, ms.length - 1);
    const v = {
      era: (calEras(draft)[0] || {}).id || null,
      year: calEpochYear(draft) + 491,
      month: mid + 1,
      day: Math.min(15, ms[mid].days),
    };
    return {
      main: formatDate(draft, v),
      weekday: weekdayOf(draft, v),
      yearName: yearNameOf(draft, v.year),
    };
  }, [draft, issues.errors.length]);

  const save = async () => {
    if (busy || issues.errors.length) return;
    setBusy(true);
    try {
      const res = await api.setWorldCalendar(worldId, { calendar: draft });
      setResolved(res);
      setDraft(clone(res.calendar));
      setDirty(false);
      setErr('');
      onSaved && onSaved({ calendar: res.calendar });
      showNote && showNote('Calendar saved.');
    } catch (e) {
      setErr((e && e.message) || 'Could not save the calendar.');
    } finally {
      setBusy(false);
    }
  };

  const patch = async (body, done) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await api.setWorldCalendar(worldId, body);
      setResolved(res);
      setDraft(clone(res.calendar));
      setDirty(false);
      setErr('');
      onSaved && onSaved({ calendar: res.calendar });
      if (done && showNote) showNote(done);
    } catch (e) {
      setErr((e && e.message) || 'Could not update the calendar.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <div className="ck-quiet">Loading calendar…</div>;
  if (!draft)  return <div className="ck-quiet">{err || 'No calendar.'}</div>;

  const months   = calMonths(draft);
  const weekdays = calWeekdays(draft);
  const eras     = calEras(draft);
  const cycle    = calYearCycle(draft);
  const weekLen  = weekdays.length;
  const counted  = cycleYearLength(draft);
  const hidden   = !!(resolved && resolved.hidden);
  const source   = (resolved && resolved.source) || 'builtin';
  const weeks = m => (m.intercalary || !weekLen || !Number.isInteger(m.days) ? ''
    : `${plural(Math.floor(m.days / weekLen), 'week')}${m.days % weekLen ? ` + ${m.days % weekLen}` : ''}`);
  const cancel = () => { setDraft(clone(resolved.calendar)); setDirty(false); setErr(''); };

  const SOURCE_LINE = {
    own: 'This world has its own calendar.',
    pack: "Using the pack's calendar. Change anything below to make it this world's own.",
    builtin: "Using the built-in calendar. Change anything below to make it this world's own.",
  };

  const footer = canManage && (
    <>
      {source === 'own' && (
        <button type="button" className="ck-ghost" disabled={busy} style={{ marginRight: 'auto' }}
          title="Go back to the pack's or the built-in calendar"
          onClick={() => patch({ calendar: null }, 'Back to the template calendar. Dates already set stay as they are.')}>
          Reset to template
        </button>
      )}
      {dirty && <span className="hint">Not saved yet</span>}
      {dirty && <button type="button" className="ck-ghost" disabled={busy} onClick={cancel}>Cancel</button>}
      <button type="button" className="ck-primary" disabled={busy || !dirty || issues.errors.length > 0} onClick={save}>
        {busy ? 'Saving…' : 'Save calendar'}
      </button>
    </>
  );

  return (
    <div>
      <h3>Calendar</h3>
      {/* On/off saves straight away, apart from the draft: it's a display
          switch, not an edit (see the note at the top of this file). */}
      <div className="ck-ws-toggle">
        <span className="tx">
          <span className="nm">Use dates in this world</span>
          <span className="sb">{hidden
            ? 'Off. Dates already set still show, but the timeline is hidden and dates can’t be edited.'
            : 'Events get dates, and the Calendar page shows them.'}</span>
        </span>
        {canManage && (
          <button type="button" className="ck-switch" role="switch" aria-checked={!hidden} disabled={busy}
            aria-label="Use dates in this world"
            onClick={() => patch({ hidden: !hidden }, hidden ? 'Dates are on.' : 'Dates are off in this world.')} />
        )}
      </div>

      <div className="ck-ws-line">
        {SOURCE_LINE[source]}
        {canManage && source !== 'pack' && (
          <button type="button" className="ck-ghost" disabled={busy}
            onClick={() => patch({ calendar: null, source: 'pack' }, "Using the pack's calendar.")}>Use the pack’s calendar</button>
        )}
        {canManage && source !== 'builtin' && (
          <button type="button" className="ck-ghost" disabled={busy}
            onClick={() => patch({ calendar: null, source: 'builtin' }, 'Using the built-in calendar.')}>Use the built-in calendar</button>
        )}
      </div>

      {preview && (
        <div className="ck-ws-example">
          <div className="w">A date looks like</div>
          <div className="d">{preview.main}</div>
          {(preview.weekday || preview.yearName) && (
            <div className="w">{[preview.weekday, preview.yearName].filter(Boolean).join(', ')}</div>
          )}
        </div>
      )}

      <div className="ck-ws-form">
        <label className="ck-lbl" htmlFor="cal-name">Name</label>
        <div className="ck-field" style={{ maxWidth: 360 }}>
          <input id="cal-name" value={draft.name || ''} disabled={!canManage}
            onChange={e => edit(d => { d.name = e.target.value; })} />
        </div>
      </div>

      {/* Months: the spine. Every total here is worked out, never typed. */}
      <div className="ck-ws-h4">Months<span className="n">{plural(months.length, 'month')}, {yearLength(draft)} days a year</span></div>
      <div className="ck-ws-rows">
        {months.map((m, i) => (
          <div className="ck-ws-row ck-ws-month" key={i}>
            <span className="i">{i + 1}</span>
            <input className="ck-ws-inline" value={m.name || ''} disabled={!canManage} aria-label={`Month ${i + 1} name`}
              onChange={e => edit(d => { d.months[i].name = e.target.value; })} />
            {m.intercalary && <span className="ck-badge" title="Festival days sit outside the week">Festival</span>}
            <input className="ck-ws-inline num" type="number" min="1" value={m.days} disabled={!canManage}
              aria-label={`Days in ${m.name || `month ${i + 1}`}`}
              onChange={e => edit(d => { const n = parseInt(e.target.value, 10); d.months[i].days = Number.isNaN(n) ? '' : n; })} />
            <span className="wk">{weeks(m)}</span>
            {canManage && (
              <ActionMenu ariaLabel={`More for ${m.name || `month ${i + 1}`}`} items={[
                { label: m.intercalary ? 'Make it a normal month' : 'Make it a festival', icon: StarIcon,
                  title: 'Festival days sit outside the week',
                  onClick: () => edit(d => { if (d.months[i].intercalary) delete d.months[i].intercalary; else d.months[i].intercalary = true; }) },
                i > 0 && { label: 'Move up', icon: ArrowUpIcon,
                  onClick: () => edit(d => { const [x] = d.months.splice(i, 1); d.months.splice(i - 1, 0, x); }) },
                i < months.length - 1 && { label: 'Move down', icon: ArrowDownIcon,
                  onClick: () => edit(d => { const [x] = d.months.splice(i, 1); d.months.splice(i + 1, 0, x); }) },
                { divider: true },
                { label: 'Remove month', icon: TrashIcon, danger: true, onClick: () => edit(d => { d.months.splice(i, 1); }) },
              ]} />
            )}
          </div>
        ))}
      </div>
      {canManage && (
        <div style={{ display: 'flex', gap: '.25rem', flexWrap: 'wrap', margin: '.25rem 0 0 .25rem' }}>
          <button type="button" className="ck-ghost" onClick={() => edit(d => { d.months.push({ name: 'New month', days: weekLen || 30 }); })}>
            <PlusIcon size={16} />Add month
          </button>
          {weekLen > 0 && (
            <button type="button" className="ck-ghost" onClick={() => edit(d => { d.months.push({ name: 'New month', days: weekLen * 4 }); })}>
              <PlusIcon size={16} />Add a 4-week month
            </button>
          )}
        </div>
      )}
      <div className="ck-ws-hint">Festival days sit outside the week, so they can soak up leftover days and keep every year starting on the same weekday.</div>

      {/* Weekdays: the list's length IS the week's length. */}
      <div className="ck-ws-h4">Days of the week<span className="n">{weekLen ? `${plural(weekLen, 'day')} a week, ${counted} days follow the week` : 'No weekdays'}</span></div>
      <div className="ck-ws-chips">
        {weekdays.map((w, i) => (
          <span className="ck-ws-chip" key={i}>
            <input value={w} size={Math.max(5, (w || '').length)} disabled={!canManage} aria-label={`Weekday ${i + 1}`}
              onChange={e => edit(x => { x.weekdays[i] = e.target.value; })} />
            {canManage && (
              <button type="button" aria-label={`Remove ${w}`} title="Remove" onClick={() => edit(x => { x.weekdays.splice(i, 1); })}>
                <XIcon size={13} />
              </button>
            )}
          </span>
        ))}
        {canManage && (
          <button type="button" className="ck-ghost" style={{ height: 32 }}
            onClick={() => edit(d => { if (!Array.isArray(d.weekdays)) d.weekdays = []; d.weekdays.push(`Day ${d.weekdays.length + 1}`); })}>
            <PlusIcon size={15} />Add day
          </button>
        )}
      </div>
      <div className="ck-ws-hint">Remove them all for a calendar with no weekdays.</div>

      {/* Eras and the starting point. */}
      <div className="ck-ws-h4">Eras</div>
      <div className="ck-ws-rows">
        {eras.map((era, i) => (
          <div className="ck-ws-row ck-ws-month" key={i}>
            <input className="ck-ws-inline" value={era.label || ''} disabled={!canManage} placeholder="Name" aria-label="Era name"
              onChange={e => edit(d => { d.eras[i].label = e.target.value; })} />
            <input className="ck-ws-inline num" style={{ width: 76, textAlign: 'left' }} value={era.abbr || ''} disabled={!canManage}
              placeholder="Short" aria-label="Short name" onChange={e => edit(d => { d.eras[i].abbr = e.target.value; })} />
            {canManage && (
              <button type="button" className="ck-icon-btn" aria-label={`Remove ${era.label || 'era'}`} title="Remove"
                onClick={() => edit(d => { d.eras.splice(i, 1); })}><XIcon size={15} /></button>
            )}
          </div>
        ))}
      </div>
      {canManage && (
        <button type="button" className="ck-ghost" style={{ margin: '.25rem 0 0 .25rem' }}
          onClick={() => edit(d => { if (!Array.isArray(d.eras)) d.eras = []; const n = d.eras.length + 1; d.eras.push({ id: `era-${n}`, label: `Era ${n}`, abbr: `E${n}` }); })}>
          <PlusIcon size={16} />Add era
        </button>
      )}
      <div className="ck-ws-line">
        Day one is in year
        <div className="ck-field">
          <input type="number" aria-label="First year" disabled={!canManage}
            value={(draft.epoch && draft.epoch.year) != null ? draft.epoch.year : 1}
            onChange={e => edit(d => { const n = parseInt(e.target.value, 10); d.epoch = d.epoch || {}; d.epoch.year = Number.isNaN(n) ? 1 : n; })} />
        </div>
        {eras.length === 1 && (eras[0].label || eras[0].id)}
        {eras.length > 1 && (
          <div className="ck-field wide">
            <select aria-label="First era" disabled={!canManage} value={(draft.epoch && draft.epoch.era) || eras[0].id}
              onChange={e => edit(d => { d.epoch = d.epoch || {}; d.epoch.era = e.target.value; })}>
              {eras.map((era, i) => <option key={i} value={era.id}>{era.label || era.id}</option>)}
            </select>
          </div>
        )}
      </div>

      {/* Year names: a repeating cycle, zodiac style. */}
      <div className="ck-ws-h4">Year names{cycle.length > 0 && <span className="n">repeat every {plural(cycle.length, 'year')}</span>}</div>
      {cycle.length === 0 ? (
        <div className="ck-ws-line">
          None. Some calendars name years in a repeating cycle.
          {canManage && (
            <button type="button" className="ck-ghost"
              onClick={() => edit(d => { d.yearNames = { cycle: ['First year'], anchorYear: calEpochYear(d) }; })}>Add a cycle</button>
          )}
        </div>
      ) : (
        <>
          <div className="ck-ws-line">
            Year
            <div className="ck-field">
              <input type="number" aria-label="Year the cycle starts" disabled={!canManage}
                value={draft.yearNames.anchorYear != null ? draft.yearNames.anchorYear : calEpochYear(draft)}
                onChange={e => edit(d => { const n = parseInt(e.target.value, 10); d.yearNames.anchorYear = Number.isNaN(n) ? calEpochYear(d) : n; })} />
            </div>
            is {cycle[0] || '…'}
          </div>
          <div className="ck-ws-chips">
            {cycle.map((n, i) => (
              <span className="ck-ws-chip" key={i}>
                <input value={n} size={Math.max(5, (n || '').length)} disabled={!canManage} aria-label={`Year name ${i + 1}`}
                  onChange={e => edit(d => { d.yearNames.cycle[i] = e.target.value; })} />
                {canManage && (
                  <button type="button" aria-label={`Remove ${n}`} title="Remove"
                    onClick={() => edit(d => { d.yearNames.cycle.splice(i, 1); if (!d.yearNames.cycle.length) d.yearNames = null; })}>
                    <XIcon size={13} />
                  </button>
                )}
              </span>
            ))}
            {canManage && (
              <button type="button" className="ck-ghost" style={{ height: 32 }}
                onClick={() => edit(d => { d.yearNames.cycle.push(`Year ${d.yearNames.cycle.length + 1}`); })}>
                <PlusIcon size={15} />Add name
              </button>
            )}
          </div>
        </>
      )}

      {/* Problems block saving; things worth knowing never do. */}
      {issues.errors.length > 0 && (
        <div className="ck-ws-warn bad" style={{ marginTop: '1.25rem' }}>
          <WarnIcon size={16} />
          <span>Fix before saving:<ul>{issues.errors.map((e, i) => <li key={i}>{e.message}</li>)}</ul></span>
        </div>
      )}
      {issues.warnings.length > 0 && issues.errors.length === 0 && (
        <div className="ck-ws-warn" style={{ marginTop: '1.25rem' }}>
          <WarnIcon size={16} />
          <span>Worth knowing:<ul>{issues.warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul></span>
        </div>
      )}
      {affected > 0 && (
        <div className="ck-ws-warn">
          <WarnIcon size={16} />
          <span>{affected} {affected === 1 ? 'date falls' : 'dates fall'} outside this shape, on a month or day that no longer
            exists. Saving keeps them as they are, and they read correctly again if you put those months back.</span>
        </div>
      )}
      {err && <div className="ck-ws-err">{err}</div>}

      {footerSlot && footer && createPortal(footer, footerSlot)}
    </div>
  );
}
