// Inspect screen: header kept between parts, tap-to-cycle check tiles, a failure panel per failed check, photos.
import { h, clear, field, selectEl, suggestInput, toast, sheet, confirmBox, fmtDate } from './dom.js';
import { newInspection, cycleCheck, finalise, makeRecheck, saveProblem } from '../lib/model.js';
import { todayISO, addDays } from '../lib/dates.js';
import { NO_INITIALS } from '../lib/defaults.js';
import { photoButtons, thumbStrip, openPhoto } from './photos.js';
import { lineId } from '../lib/jobs.js';

const ICON = { pass: '✓', fail: '✗', na: '–' };
const WORD = { pass: 'Pass', fail: 'Fail', na: 'Not applicable' };

export async function renderInspect(main, ctx) {
  const qs = new URLSearchParams(location.hash.split('?')[1] || '');
  const editId = qs.get('id');
  // #inspect?job=<id>: the stage 7.5 end-of-line inspection for an in-process job
  const forJob = !editId && qs.get('job') ? (await ctx.repo.get(qs.get('job'))) || null : null;
  let editing = editId ? (await ctx.repo.get(editId)) || null : null;
  const site = editing?.site || ctx.prefs.site, area = editing?.area || ctx.prefs.area;
  const settings = await ctx.settingsFor(site, area);
  const hdrKey = `inspectHeader:${site}:${area}`;
  const hdr = { date: todayISO(), shift: settings.shifts[0] || '', stk: '', spf: '', ...((await ctx.repo.kvGet(hdrKey)) || {}) };
  if (hdr.day !== todayISO()) { hdr.date = todayISO(); hdr.day = todayISO(); } // a new day starts on today's date
  const people = settings.people.filter((p) => p.active !== false).map((p) => p.name).sort();

  const fresh = () => newInspection({ site, area, date: hdr.date, shift: hdr.shift, stk: hdr.stk, spf: hdr.spf, inspector: ctx.prefs.inspector, checks: settings.checks });
  let draft = editing ? structuredClone(editing) : fresh();
  if (forJob) Object.assign(draft, { stk: forJob.stk || forJob.wo || draft.stk, part: forJob.part || '', jobId: forJob.id });

  const saveHdr = () => (editing ? null : ctx.repo.kvSet(hdrKey, { ...hdr, day: todayISO() })); // editing an old record never changes the header for new parts
  const checkLabel = (key) => draft.checkInfo?.[key]?.label || settings.checks.find((c) => c.key === key)?.label || key;

  // --- header fields
  const date = h('input', { type: 'date', value: draft.date, onchange: (e) => { draft.date = hdr.date = e.target.value; saveHdr(); } });
  const shiftOpts = [...new Set([...settings.shifts.filter(Boolean), draft.shift].filter(Boolean))];
  const shift = selectEl(shiftOpts, draft.shift, { onchange: (e) => { draft.shift = hdr.shift = e.target.value; saveHdr(); } });
  const stk = h('input', { value: draft.stk, inputmode: 'numeric', oninput: (e) => { draft.stk = hdr.stk = e.target.value.trim(); saveHdr(); } });
  const spf = h('input', { value: draft.spf, inputmode: 'numeric', oninput: (e) => { draft.spf = hdr.spf = e.target.value.trim(); saveHdr(); } });
  const part = h('input', { value: draft.part, autocapitalize: 'characters', oninput: (e) => { draft.part = e.target.value.trim(); } });
  const [person, personList] = suggestInput(people, { value: draft.operator === NO_INITIALS ? '' : draft.operator, placeholder: 'Name or leave blank' });
  person.addEventListener('change', () => {
    const prev = draft.operator; draft.operator = person.value.trim();
    for (const f of draft.failures) if (!f.person || f.person === prev) f.person = draft.operator;
    paintFailures();
  });
  const notes = h('textarea', { value: draft.notes || '', placeholder: 'Anything else about this part', oninput: (e) => { draft.notes = e.target.value; } });

  const grid = h('div', { class: 'checks', role: 'group', 'aria-label': 'Checks' });
  const fails = h('div');
  const partPhotos = h('div', { 'data-test': 'part-photos' });
  const counter = h('div', { class: 'counter' });
  // stays on screen after 'Save & next part' clears the form, so it's clear the part was recorded
  const lastSaved = h('div', { class: 'lastsaved', 'data-test': 'last-saved', role: 'status' });
  const banner = h('div');

  function paintGrid() {
    clear(grid, Object.keys(draft.checks).map((key) => {
      const v = draft.checks[key];
      return h('button', { type: 'button', class: `tile ${v}`, 'data-check': key, 'aria-label': `${checkLabel(key)}: ${WORD[v]}. Tap to change.`, onclick: () => { draft = cycleCheck(draft, key); paintGrid(); paintFailures(); } },
        h('span', { class: 'ic', 'aria-hidden': 'true' }, ICON[v]), h('span', {}, checkLabel(key)));
    }));
  }

  function modeNames(current) {
    const names = settings.modes.filter((m) => m.active !== false).map((m) => m.name);
    return current && !names.includes(current) ? [...names, current] : names;
  }
  function minorNames(mode, current) {
    const m = settings.modes.find((x) => x.name === mode);
    const names = (m?.minors || []).filter((x) => x.active !== false).map((x) => x.name);
    return ['', ...(current && !names.includes(current) ? [...names, current] : names)];
  }

  function paintFailures() {
    clear(fails, draft.failures.map((f) => {
      const minor = h('select', { 'aria-label': 'Minor failure mode', onchange: (e) => { f.minor = e.target.value; } });
      const fillMinor = () => clear(minor, minorNames(f.mode, f.minor).map((n) => h('option', { value: n, selected: n === f.minor }, n || '— choose —')));
      fillMinor();
      const mode = selectEl([['', '— choose —'], ...modeNames(f.mode)], f.mode, { 'aria-label': 'Failure mode', onchange: (e) => { f.mode = e.target.value; f.minor = ''; fillMinor(); } });
      const [who, whoList] = suggestInput(people, { value: f.person === NO_INITIALS ? '' : f.person, 'aria-label': 'Person responsible', oninput: (e) => { f.person = e.target.value.trim(); } });
      const photos = draft.photos.filter((p) => p.failureId === f.id);
      return h('div', { class: 'failpanel', 'data-failure': f.check || f.id },
        h('h3', {}, `✗ ${f.check ? checkLabel(f.check) : 'Failure'} failed`),
        h('div', { class: 'row' }, field('Failure mode', mode), field('Minor failure mode', minor), field('Person responsible', who), whoList),
        h('div', { class: 'row', style: { marginTop: '8px' } },
          field('What was wrong', h('input', { value: f.note, placeholder: 'Describe the fault', oninput: (e) => { f.note = e.target.value; } })),
          field('NCR no. (if raised)', h('input', { value: f.ncr, oninput: (e) => { f.ncr = e.target.value.trim(); } }))),
        h('div', { style: { marginTop: '8px' } },
          photoButtons(ctx, (p) => { draft.photos.push({ ...p, failureId: f.id }); f.photos = [...(f.photos || []), p.key]; paintFailures(); }, { label: 'photo of fault' }),
          thumbStrip(photos, { onOpen: (p) => openPhoto(ctx, draft, p.key), onRemove: (p) => { removePhoto(p.key); paintFailures(); } })));
    }));
  }

  function removePhoto(key) {
    draft.photos = draft.photos.filter((p) => p.key !== key);
    for (const f of draft.failures) f.photos = (f.photos || []).filter((k) => k !== key);
  }

  function paintPartPhotos() {
    clear(partPhotos,
      photoButtons(ctx, (p) => { draft.photos.push(p); paintPartPhotos(); }, { label: 'photo of part' }),
      thumbStrip(draft.photos.filter((p) => !p.failureId), { onOpen: (p) => openPhoto(ctx, draft, p.key), onRemove: (p) => { removePhoto(p.key); paintPartPhotos(); } }));
  }

  async function paintCounter() {
    const today = todayISO();
    const recs = (await ctx.records()).filter((r) => r.kind === 'inspection' && !r.deleted && r.site === site && r.area === area && r.date === today && r.firstTime);
    counter.textContent = `Today: ${recs.length} checked · ${recs.filter((r) => r.result === 'fail').length} failed`;
  }

  function paintBanner() {
    clear(banner, forJob ? h('div', { class: 'banner' }, `Final inspection (FRM-136 7.5) for STK ${forJob.stk || forJob.wo}. Saving returns to the job. `, h('a', { href: `#job?id=${encodeURIComponent(forJob.id)}` }, 'Back to the job'))
      : editing ? h('div', { class: 'banner' }, `Editing the inspection of part ${editing.part} (${fmtDate(editing.date)}). `, h('a', { href: '#register' }, 'Back to the register'))
      : draft.recheckOf ? h('div', { class: 'banner' }, `Re-check of part ${draft.part} after rework. It won't count as a first-time result. `, h('button', { class: 'btn', onclick: () => { draft = fresh(); fill(); } }, 'Cancel re-check')) : null);
  }

  function fill() {
    date.value = draft.date; shift.value = draft.shift; stk.value = draft.stk; spf.value = draft.spf; part.value = draft.part;
    person.value = draft.operator === NO_INITIALS ? '' : draft.operator; notes.value = draft.notes || '';
    paintGrid(); paintFailures(); paintPartPhotos(); paintBanner();
  }

  async function save() {
    if (!draft.stk) { stk.focus(); return toast('Enter the STK number'); }
    if (!draft.part) { part.focus(); return toast('Enter the part number'); }
    const rechecked = !!editing && (await ctx.records()).some((r) => r.recheckOf === editing.id && !r.deleted);
    const problem = saveProblem(draft, { original: editing, rechecked });
    if (problem) return toast(problem, 4000);
    if (editing?.result === 'fail' && editing.firstTime && !draft.failures.length && !(await confirmBox('This part was saved as a failure. Changing it to a pass removes it from first-time pass. Only do this if the failure was entered by mistake.', { ok: 'Change to pass' }))) return;
    if (draft.failures.some((f) => !f.mode) && !(await confirmBox('A failure has no failure mode chosen. Save anyway?', { ok: 'Save anyway' }))) return;
    draft.operator = draft.operator || NO_INITIALS;
    for (const f of draft.failures) f.person = f.person || draft.operator;
    if (!editing) draft.inspector = ctx.prefs.inspector;
    draft.device = navigator.userAgent.includes('iPad') || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent)) ? 'iPad' : 'PC';
    const rec = finalise(draft, ctx.user(), editing ? 'Edited' : draft.recheckOf ? 'Re-checked after rework' : 'Inspected');
    await ctx.repo.save(rec);
    const fl = rec.failures.length;
    toast(`Saved – part ${rec.part} ${rec.result === 'fail' ? `FAIL (${fl})` : 'PASS'}`);
    clear(lastSaved, '✓ Saved part ', h('b', {}, rec.part), ` (STK ${rec.stk}) – ${rec.result === 'fail' ? `FAIL (${fl})` : 'PASS'} at ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. `, h('a', { href: '#register' }, 'See it in the register'));
    if (editing) { location.hash = '#register'; return; }
    if (forJob) {
      await saveFinalLine(ctx, forJob, rec);
      location.hash = `#job?id=${encodeURIComponent(forJob.id)}`;
      return;
    }
    draft = fresh();
    fill();
    paintCounter();
    part.focus();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function recheck() {
    const since = addDays(todayISO(), -30);
    const all = (await ctx.records()).filter((r) => r.kind === 'inspection' && !r.deleted && r.site === site && r.area === area);
    const done = new Set(all.filter((r) => r.recheckOf).map((r) => r.recheckOf));
    const failed = all.filter((r) => r.firstTime && r.result === 'fail' && r.date >= since && !done.has(r.id)).sort((a, b) => b.date.localeCompare(a.date));
    const q = h('input', { placeholder: 'Search part or STK number', 'aria-label': 'Search part or STK number' });
    const list = h('div', { class: 'list' });
    const paint = () => {
      const s = q.value.trim().toLowerCase();
      const rows = failed.filter((r) => !s || r.part.toLowerCase().includes(s) || String(r.stk).toLowerCase().includes(s)).slice(0, 50);
      clear(list, rows.length ? rows.map((r) => h('button', { onclick: () => { d.close(); draft = makeRecheck(r, ctx.user()); draft.inspector = ctx.prefs.inspector; draft.date = todayISO(); fill(); } },
        `${r.part} · STK ${r.stk} · ${fmtDate(r.date)} · ${r.failures.map((f) => f.mode || f.check).join(', ')}`)) : h('p', { class: 'mut' }, 'No failed parts waiting for a re-check in the last 30 days.'));
    };
    q.addEventListener('input', paint);
    const d = sheet('Re-check a failed part', h('div', {}, q, h('div', { style: { height: '10px' } }), list));
    paint();
    setTimeout(() => q.focus(), 50);
  }

  clear(main,
    banner,
    lastSaved,
    h('div', { class: 'card' },
      h('div', { class: 'btns', style: { marginBottom: '10px' } }, counter, editing ? null : h('button', { class: 'btn right', onclick: recheck }, '↻ Re-check a failed part')),
      h('div', { class: 'row' }, field('Date', date), field('Shift', shift), field('STK number', stk), area === 'blankets' ? field('SPF number', spf) : null),
      h('div', { class: 'row', style: { marginTop: '10px' } }, field('Part number', part), field('Person responsible', person), personList)),
    h('div', { class: 'card' }, h('h2', {}, 'Checks'), h('p', { class: 'mut small', style: { marginTop: '-6px' } }, 'Tap a check to mark it Fail, tap again for Not applicable.'), grid, fails),
    h('div', { class: 'card' }, h('h2', {}, 'Photos and notes'), partPhotos, h('div', { style: { height: '10px' } }), field('Notes', notes)),
    h('div', { class: 'btns', style: { justifyContent: 'flex-end', marginBottom: '30px' } },
      editing ? h('a', { class: 'btn', href: '#register', style: { textDecoration: 'none', display: 'inline-flex', alignItems: 'center' } }, 'Cancel') : h('button', { class: 'btn', onclick: async () => { if (await confirmBox('Clear this part and start again?', { ok: 'Clear' })) { draft = fresh(); fill(); } } }, 'Clear'),
      h('button', { class: 'btn pri big', 'data-test': 'save', onclick: save }, editing ? 'Save changes' : 'Save & next part')));
  fill();
  paintCounter();
  if (!editing) (draft.stk ? part : stk).focus({ preventScroll: true });
}

// The job's line 7.5 follows its end-of-line inspection: pass ticks it; fail holds the job until an NCR is closed.
async function saveFinalLine(ctx, job, insp) {
  const id = lineId(job.id, '7.5');
  const prev = await ctx.repo.get(id);
  const t = new Date().toISOString();
  const result = insp.result === 'fail' ? 'fail' : 'pass';
  await ctx.repo.save({
    ...(prev || { id, kind: 'jobline', site: job.site, area: job.area, date: job.date, jobId: job.id, key: '7.5', stage: 7, values: {}, photos: [], note: '', rev: 0, deleted: false, history: [] }),
    result, ...(result === 'fail' ? { failedAt: t } : {}), inspection: insp.id, by: ctx.prefs.inspector || ctx.user().name, at: t, deleted: false,
    rev: (prev?.rev || 0) + 1, updatedAt: t, updatedBy: ctx.user().id,
    history: [...(prev?.history || []), { at: t, by: ctx.user().name, what: `7.5 final inspection ${result === 'pass' ? 'Pass' : 'Fail'}` }],
  });
}
