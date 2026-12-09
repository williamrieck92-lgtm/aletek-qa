// One in-process job (FRM-136): header, the stages with their hold points, NCR holds.
// Only the current stage can be worked; earlier stages are read-only with their signatures, later ones locked.
import { h, clear, fmtDate, toast, sheet, field, selectEl, promptBox } from './dom.js';
import { jobNo, jobParts, jobStatus, lineCanPass, stageComplete, unresolved, activeLines, stage7Auto, lineId, signId, ncrId, filterKey, ncrState, newFilter } from '../lib/jobs.js';
import { todayISO } from '../lib/dates.js';
import { hasRole } from '../lib/pins.js';
import { STATE_LABEL, stageLabel } from './jobs.js';
import { photoButtons, thumbStrip, openPhoto } from './photos.js';
import { signSheet } from './sign.js';
import { openJobPrint } from '../export/job-print.js';

const RES_LABEL = { pass: 'Pass', fail: 'Fail', na: 'Not applicable' };
const DISPOSITIONS = [['', '— choose —'], ['rework', 'Rework'], ['use-as-is', 'Use as is'], ['scrap', 'Scrap']];
const when = (iso) => (iso ? new Date(iso).toLocaleString([], { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
const stamp = (ctx, rec, what) => {
  const t = new Date().toISOString();
  return { ...rec, rev: (rec.rev || 0) + 1, updatedAt: t, updatedBy: ctx.user().id, history: [...(rec.history || []), { at: t, by: ctx.user().name, what }].slice(-100) };
};
const base = (job, kind) => ({ kind, site: job.site, area: job.area, date: job.date, jobId: job.id, rev: 0, deleted: false, history: [] });

export async function renderJob(main, ctx, id) {
  // a slower, older render must never paint over a newer one
  const seq = (ctx.jobRenderSeq = (ctx.jobRenderSeq || 0) + 1);
  const parts = jobParts(await ctx.records(), id);
  const { job } = parts;
  if (!job) { clear(main, h('div', { class: 'card' }, 'Job not found. ', h('a', { href: '#jobs' }, 'Back to jobs'))); return; }
  const status = jobStatus(parts);
  const settings = await ctx.settingsFor(job.site, job.area);
  if (seq !== ctx.jobRenderSeq) return;
  const today = todayISO();
  const me = () => ctx.prefs.inspector || ctx.user().name;
  const open = unresolved(parts);
  const redraw = () => renderJob(main, ctx, id);
  // values typed but not yet saved survive a redraw (own save or another iPad's change)
  const drafts = ((ctx.jobDrafts ??= {})[id] ??= {});

  // ---- saving
  // patch: an object, or a function of the newest stored copy (saves never start from what the screen showed)
  async function saveLine(def, patch, what) {
    const prev = (await ctx.repo.get(lineId(job.id, def.key))) || { ...base(job, 'jobline'), id: lineId(job.id, def.key), key: def.key, stage: Number(def.key.split('.')[0]), result: '', values: {}, photos: [], note: '' };
    await ctx.repo.save(stamp(ctx, { ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) }, what));
  }

  async function setResult(def, res, row) {
    const prev = parts.lines.get(def.key);
    if (res !== 'fail' && open.includes(def.key)) return toast(`${def.key} is on hold: its NCR must be closed first`, 3500);
    const values = Object.fromEntries([...row.querySelectorAll('[data-measure]')].map((el) => [el.dataset.measure, el.value.trim()]));
    const entry = { ...(prev || {}), values };
    let note = prev?.note || '';
    if (res === 'pass') { const why = lineCanPass(def, entry, job, today); if (why) return toast(why, 3500); }
    if (res === 'na' && !def.optional) {
      const r = await promptBox(`Not applicable – ${def.key}`, 'Why does this check not apply?', { ok: 'Save' });
      if (!r) return;
      note = r;
    }
    for (const k of Object.keys(values)) delete drafts[`${def.key}:${k}`];
    const at = new Date().toISOString();
    await saveLine(def, { result: res, values, note, by: me(), at, ...(res === 'fail' ? { failedAt: at } : {}) }, `${def.key} ${RES_LABEL[res]}${prev?.result && prev.result !== res ? ` (was ${RES_LABEL[prev.result]})` : ''}`);
    if (res === 'fail') await ncrSheet(def.key, def.text);
    redraw();
  }

  async function ncrSheet(key, text) {
    const prev = parts.ncrs.get(key);
    const reopened = prev?.closedAt; // a new fail after a closed NCR starts a fresh one (only 'none'/'open' NCRs reach here)
    const ncr = h('input', { value: reopened ? '' : prev?.ncr || '', autocapitalize: 'characters' });
    const desc = h('textarea', { value: reopened ? '' : prev?.description || '' });
    const disp = selectEl(DISPOSITIONS, reopened ? '' : prev?.disposition || '');
    return new Promise((resolve) => {
      const save = async () => {
        if (!ncr.value.trim()) return toast('Enter the NCR number (raise it in the NCM app)');
        const rec = { ...(prev || { ...base(job, 'jobncr'), id: ncrId(job.id, key), key }), ncr: ncr.value.trim(), description: desc.value.trim(), disposition: disp.value, closedBy: '', closedAt: '' };
        await ctx.repo.save(stamp(ctx, rec, `NCR ${rec.ncr} recorded for ${key}`));
        d.close(); resolve(true);
      };
      const d = sheet(`Non-conformance – ${key}`, h('div', {},
        h('p', { class: 'mut small', style: { marginTop: 0 } }, `${text}. Stop: tag the unit with a red hold tag and raise an NCR on ALK-FRM-052. The job stays on hold until the NCR is closed.`),
        field('NCR no.', ncr), h('div', { style: { height: '8px' } }), field('Description', desc), h('div', { style: { height: '8px' } }), field('Disposition', disp)),
      { actions: [h('button', { class: 'btn', onclick: () => { d.close(); resolve(false); } }, 'Later'), h('button', { class: 'btn pri', onclick: save }, 'Save')] });
    });
  }

  async function closeNcr(key) {
    const n = parts.ncrs.get(key);
    // no NCR, or only one closed before the latest fail: a new NCR number and disposition first
    if (ncrState(parts, key) === 'none' || !n?.disposition) { await ncrSheet(key, key); return redraw(); }
    const s = await signSheet(ctx, { title: `Close NCR ${n.ncr} (${key})`, role: 'qc' });
    if (!s) return;
    const cur = (await ctx.repo.get(n.id)) || n;
    await ctx.repo.save(stamp(ctx, { ...cur, closedBy: s.name, closedAt: new Date().toISOString() }, `NCR ${n.ncr} closed (${n.disposition}) by ${s.name}`));
    redraw();
  }

  async function sign(stage, role, o = {}) {
    const s = await signSheet(ctx, o);
    if (!s) return false;
    const prev = parts.signs.get(`${stage}:${role}`) || (await ctx.repo.get(signId(job.id, stage, role)));
    const rec = { ...(prev || { ...base(job, 'jobsign'), id: signId(job.id, stage, role) }), stage, role, name: s.name, at: new Date().toISOString(), deleted: false };
    await ctx.repo.save(stamp(ctx, rec, `${o.title} – ${s.name}`));
    redraw();
    return true;
  }

  async function reopen(n) {
    const s = await signSheet(ctx, { title: `Reopen stage ${n}`, role: 'qc' });
    if (!s) return;
    const why = await promptBox(`Reopen stage ${n}`, 'Reason', { ok: 'Reopen' });
    if (!why) return;
    for (const [k, r] of parts.signs) if (Number(k.split(':')[0]) >= n) await ctx.repo.save(stamp(ctx, { ...r, deleted: true }, `Cleared: stage ${n} reopened by ${s.name}`));
    await ctx.repo.save(stamp(ctx, (await ctx.repo.get(job.id)) || job, `Stage ${n} reopened by ${s.name}: ${why}`));
    redraw();
  }

  async function saveField(key, value) {
    const cur = (await ctx.repo.get(job.id)) || job;
    if ((cur.fields?.[key] || '') === value) return;
    await ctx.repo.save(stamp(ctx, { ...cur, fields: { ...(cur.fields || {}), [key]: value } }, `${key} set to ${value}`));
  }

  // ---- drawing
  const sigLine = (stage, role, label) => {
    const s = parts.signs.get(`${stage}:${role}`);
    return s ? h('div', { class: 'sig' }, h('span', { class: 'mut small' }, label), h('b', {}, s.name), h('span', { class: 'mut small' }, `${when(s.at)} · PIN-verified`)) : null;
  };

  function lineRow(def, editable) {
    const e = parts.lines.get(def.key);
    const row = h('div', { class: `jline ${e?.result || ''}`, 'data-line': def.key });
    const measures = (def.measures || []).map((m) => field(`${m.label}${m.unit ? ` (${m.unit})` : ''}`, h('input', {
      'data-measure': m.key, value: drafts[`${def.key}:${m.key}`] ?? e?.values?.[m.key] ?? '',
      oninput: (ev) => { drafts[`${def.key}:${m.key}`] = ev.target.value; }, inputmode: m.text ? 'text' : 'decimal', disabled: !editable, style: { maxWidth: '160px' },
      onchange: (ev) => { const v = ev.target.value.trim(); if (e) saveLine(def, (cur) => ({ values: { ...(cur.values || {}), [m.key]: v } }), `${def.key} ${m.label} ${v}`); },
    })));
    const held = open.includes(def.key);
    const resBtn = (r) => h('button', { class: `rbtn ${r}${e?.result === r ? ' on' : ''}`, 'data-res': r, disabled: !editable || (held && r !== 'fail'), title: held && r !== 'fail' ? 'Close the NCR first' : '', 'aria-pressed': String(e?.result === r), onclick: () => setResult(def, r, row) }, { pass: 'P', fail: 'F', na: 'NA' }[r]);
    const photos = e?.photos || [];
    clear(row,
      h('div', { class: 'jl-text' }, h('b', {}, `${def.key} `), def.text, def.photo ? h('span', { class: 'tag' }, '📷 photo') : null,
        def.accept ? h('div', { class: 'mut small' }, def.accept) : null,
        e?.result ? h('div', { class: 'mut small' }, `${RES_LABEL[e.result]} · ${e.by} · ${when(e.at)}${e.note ? ` · ${e.note}` : ''}`) : null),
      measures.length ? h('div', { class: 'row jl-measures' }, measures) : null,
      h('div', { class: 'btns jl-act' }, ['pass', 'fail', 'na'].map(resBtn),
        editable ? photoButtons(ctx, async (p) => { await saveLine(def, (cur) => ({ photos: [...(cur.photos || []), p] }), `${def.key} photo added`); redraw(); }, { label: 'photo' }) : null),
      photos.length ? thumbStrip(photos, { onOpen: (p) => openPhoto(ctx, e, p.key), onRemove: editable ? async (p) => { await saveLine(def, (cur) => ({ photos: (cur.photos || []).filter((x) => x.key !== p.key) }), `${def.key} photo removed`); redraw(); } : null }) : null);
    return row;
  }

  function filterTable(editable) {
    const rows = parts.filters;
    // who / when follow the flow check only, so fixing a serial typo doesn't re-open a closed NCR
    const saveRow = async (r, patch) => {
      const cur = r ? (await ctx.repo.get(r.id)) || r : newFilter(job, rows, me());
      if ('flow' in patch && patch.flow !== 'fail' && open.includes(filterKey(cur))) { toast(`Filter ${cur.n} is on hold: its NCR must be closed first`, 3500); return redraw(); }
      const at = new Date().toISOString();
      const rec = { ...cur, ...patch, ...('flow' in patch ? { by: me(), at, ...(patch.flow === 'fail' ? { failedAt: at } : {}) } : {}) };
      await ctx.repo.save(stamp(ctx, rec, `Filter ${rec.n}: ${rec.type} ${rec.serial} ${rec.flow ? RES_LABEL[rec.flow] : ''}`));
      if (patch.flow === 'fail') await ncrSheet(filterKey(rec), `Filter ${rec.n} flow direction`);
      redraw();
    };
    return h('div', { class: 'tablewrap' }, h('table', {},
      h('thead', {}, h('tr', {}, ['#', 'Filter type', 'Serial no.', 'Flow direction checked', 'By'].map((t) => h('th', {}, t)))),
      h('tbody', {}, rows.map((r) => h('tr', {},
        h('td', {}, String(r.n)),
        h('td', {}, h('input', { value: r.type, disabled: !editable, 'aria-label': `Filter ${r.n} type`, onchange: (e) => saveRow(r, { type: e.target.value.trim() }) })),
        h('td', {}, h('input', { value: r.serial, disabled: !editable, 'aria-label': `Filter ${r.n} serial no.`, onchange: (e) => saveRow(r, { serial: e.target.value.trim() }) })),
        h('td', {}, selectEl([['', '—'], ['pass', 'P'], ['fail', 'F'], ['na', 'NA']], r.flow, { disabled: !editable, 'aria-label': `Filter ${r.n} flow`, onchange: (e) => saveRow(r, { flow: e.target.value }) })),
        h('td', { class: 'mut small' }, r.by ? `${r.by} ${when(r.at)}` : ''))))),
    editable ? h('button', { class: 'btn', style: { marginTop: '6px' }, onclick: () => saveRow(null, {}) }, '+ Add filter') : null);
  }

  function stageCard(st) {
    const n = st.n;
    const released = status.stageDone(n);
    const current = !released && n === status.stage;
    const locked = !released && !current;
    const editable = current && status.state !== 'released';
    const na = st.naStage && parts.signs.get(`${n}:na`);
    const anyWork = activeLines(st).some((l) => parts.lines.get(l.key)) || (st.filters && parts.filters.length);
    const card = h('section', { class: `card stage${current ? ' current' : ''}${locked ? ' locked' : ''}`, 'data-stage': String(n) });
    const head = h('div', { class: 'btns' }, h('h2', { style: { margin: 0 } }, `Stage ${n} – ${st.title}`),
      released ? h('span', { class: 'res pass' }, na ? 'Not applicable' : 'Released') : current ? h('span', { class: 'res re', 'data-test': 'stage-open' }, 'In progress') : null,
      released && !st.final && hasAnyRole('qc') ? h('button', { class: 'btn right', onclick: () => reopen(n) }, 'Reopen stage') : null);
    if (locked) return clear(card, head, h('p', { class: 'mut' }, `Locked until hold point ${n - 1} is released.`));
    if (st.final) return clear(card, head, finalStage(st));
    const fields = (st.fields || []).map((f) => field(f.label, h('input', { type: f.type === 'date' ? 'date' : 'text', value: job.fields?.[f.key] || '', disabled: !editable, onchange: (e) => saveField(f.key, e.target.value.trim()) })));
    const done = parts.signs.get(`${n}:done`);
    const canDone = editable && stageComplete(parts, n) && !open.length;
    const hold = na ? null : h('div', { class: 'hold' },
      h('div', { class: 'mut small', style: { fontWeight: 700 } }, `HOLD POINT ${n} – release to stage ${n + 1}`),
      sigLine(n, 'done', 'Completed by'),
      editable ? h('div', { class: 'btns' },
        !done ? h('button', { class: 'btn dark', 'data-test': `sign-done-${n}`, disabled: !canDone, title: canDone ? '' : 'Every line needs a result and the job must not be on hold', onclick: () => sign(n, 'done', { title: `Completed by – hold point ${n}` }) }, 'Completed by') : null,
        null) : null);
    // e.g. "No pressing on this job": one tap sets the group's lines Not applicable
    const group = st.naGroup && editable ? activeLines(st).filter((l) => st.naGroup.keys.includes(l.key)) : [];
    const noGroup = group.length && group.some((l) => parts.lines.get(l.key)?.result !== 'na') ? h('div', { class: 'btns', style: { marginBottom: '10px' } },
      h('button', { class: 'btn', 'data-test': 'no-pressing', onclick: async () => {
        const held = group.filter((l) => open.includes(l.key));
        if (held.length) return toast(`${held.map((l) => l.key).join(', ')} on hold: close the NCR first`, 3500);
        const at = new Date().toISOString();
        for (const l of group) await saveLine(l, { result: 'na', note: st.naGroup.label, by: me(), at }, `${l.key} Not applicable (${st.naGroup.label})`);
        redraw();
      } }, st.naGroup.label), h('span', { class: 'mut small' }, `Sets ${group.map((l) => l.key).join(' and ')} to Not applicable`)) : null;
    return clear(card, head,
      fields.length ? h('div', { class: 'row', style: { marginBottom: '10px' } }, fields) : null,
      st.naStage && editable && !anyWork ? h('div', { class: 'btns', style: { marginBottom: '10px' } }, h('span', { class: 'mut' }, 'No filters or DPF in this build?'), h('button', { class: 'btn', 'data-test': `sign-na-${n}`, onclick: () => sign(n, 'na', { title: `Stage ${n} not applicable – no filters or DPF` }) }, 'Not applicable')) : null,
      na ? sigLine(n, 'na', 'Not applicable – signed by') : null,
      na ? null : noGroup,
      na ? null : h('div', {}, st.filters ? filterTable(editable) : null, activeLines(st).map((l) => lineRow(l, editable))),
      hold);
  }

  function finalStage(st) {
    const auto = stage7Auto(parts);
    const editable = status.state !== 'released' && status.stage === st.n && status.state !== 'on-hold';
    const yes = (ok) => h('span', { class: `res ${ok ? 'pass' : 'fail'}` }, ok ? 'Yes' : 'Not yet');
    const row = (l, ...right) => h('div', { class: 'jline', 'data-line': l.key }, h('div', { class: 'jl-text' }, h('b', {}, `${l.key} `), l.text, ...right.filter((x) => x?.classList?.contains('mut'))), ...right.filter((x) => !x?.classList?.contains('mut')));
    const lines = activeLines(st).map((l) => {
      const e = parts.lines.get(l.key);
      if (l.source?.startsWith('auto')) return row(l, yes(auto[l.key]));
      if (l.source === 'eol') {
        const info = e?.result ? h('div', { class: 'mut small' }, `Final inspection ${RES_LABEL[e.result]} · ${e.by} · ${when(e.at)}`) : h('div', { class: 'mut small' }, 'The end-of-line Fab inspection for this unit; it counts in first-time pass.');
        return row(l, info, e?.result ? yes(e.result === 'pass') : null,
          editable && e?.result !== 'pass' ? h('button', { class: 'btn dark', 'data-test': 'final-inspection', onclick: () => { location.hash = `#inspect?job=${encodeURIComponent(job.id)}`; } }, e?.result ? 'Inspect again' : 'Do the final inspection') : null);
      }
      return row(l, e?.result ? h('div', { class: 'mut small' }, `${e.by} · ${when(e.at)}`) : null,
        h('div', { class: 'btns' }, h('button', { class: `rbtn pass${e?.result === 'pass' ? ' on' : ''}`, 'data-res': 'pass', disabled: !editable, onclick: () => saveLine(l, { result: 'pass', by: me(), at: new Date().toISOString() }, `${l.key} Yes`).then(redraw) }, 'Yes'),
          h('button', { class: `rbtn na${e && e.result !== 'pass' ? ' on' : ''}`, 'data-res': 'no', disabled: !editable, onclick: () => saveLine(l, { result: '', by: me(), at: new Date().toISOString() }, `${l.key} No`).then(redraw) }, 'No')));
    });
    const qc = parts.signs.get(`${st.n}:final-qc`), sup = parts.signs.get(`${st.n}:final-sup`);
    const ready = status.state === 'ready-final';
    const other = (role) => (name) => { const s = parts.signs.get(`${st.n}:${role}`); return s && s.name.toLowerCase() === name.toLowerCase() ? 'The two final signatures must be different people' : null; };
    return h('div', {}, h('p', { class: 'mut small', style: { marginTop: 0 } }, 'The unit is released only when every check below is Yes.'), lines,
      h('div', { class: 'hold' }, h('div', { class: 'mut small', style: { fontWeight: 700 } }, 'FINAL RELEASE – unit approved for dispatch'),
        sigLine(st.n, 'final-qc', 'Final inspection by (QC)'), sigLine(st.n, 'final-sup', 'Released by (production supervisor)'),
        status.state === 'released' ? h('div', { class: 'res pass' }, 'Released for dispatch') : h('div', { class: 'btns' },
          !qc ? h('button', { class: 'btn dark', 'data-test': 'sign-final-qc', disabled: !ready, onclick: () => sign(st.n, 'final-qc', { title: 'Final inspection by (QC)', role: 'qc', exclude: other('final-sup') }) }, 'Final inspection by (QC)') : null,
          !sup ? h('button', { class: 'btn pri', 'data-test': 'sign-final-sup', disabled: !ready, onclick: () => sign(st.n, 'final-sup', { title: 'Released by (production supervisor)', role: 'supervisor', exclude: other('final-qc') }) }, 'Released by (supervisor)') : null)));
  }

  const roleCache = {};
  function hasAnyRole(role) { return (roleCache[role] ??= settings.people.some((p) => p.active !== false && (p.roles || []).includes(role))); }

  const holdBanner = open.length ? h('div', { class: 'card holdbar', 'data-test': 'hold' },
    h('b', {}, 'ON HOLD – '), 'the unit does not move until each NCR below is closed.',
    open.map((k) => {
      const n = ncrState(parts, k) === 'none' ? null : parts.ncrs.get(k);
      const label = k.startsWith('F') ? `Filter ${parts.filters.find((f) => filterKey(f) === k)?.n ?? k.slice(1)}` : k;
      return h('div', { class: 'btns', style: { marginTop: '8px' } },
        h('span', {}, h('b', {}, label), n ? ` · NCR ${n.ncr}${n.disposition ? ` · ${n.disposition}` : ' · no disposition yet'}` : ' · no NCR recorded'),
        n ? h('button', { class: 'btn dark', 'data-test': `close-ncr-${k}`, onclick: () => closeNcr(k) }, n.disposition ? 'Close NCR' : 'Add disposition')
          : h('button', { class: 'btn dark', onclick: async () => { await ncrSheet(k, k); redraw(); } }, 'Record NCR'));
    })) : null;

  clear(main,
    h('div', { class: 'card', 'data-test': 'job-head' },
      h('div', { class: 'btns' }, h('h2', { style: { margin: 0 } }, `STK ${jobNo(job)}`),
        h('span', { class: `res ${status.state === 'on-hold' ? 'fail' : status.state === 'released' ? 'pass' : 're'}` }, STATE_LABEL[status.state]),
        h('button', { class: 'btn right', 'data-test': 'print-job', onclick: () => openJobPrint(ctx, parts) }, '🖨 Print record'),
        h('a', { href: '#jobs' }, '← All jobs')),
      h('p', { class: 'mut', style: { margin: '6px 0 0' } }, [job.part && `Part ${job.part}`, job.drawing && `Drawing ${job.drawing}${job.drawingRev ? ` rev ${job.drawingRev}` : ''}`, `Qty ${job.qty}`, `Opened ${fmtDate(job.date)}${job.openedBy ? ` by ${job.openedBy}` : ''}`].filter(Boolean).join(' · ')),
      h('p', { style: { margin: '6px 0 0', fontWeight: 600 } }, status.state === 'released' ? 'Released for dispatch' : stageLabel(job, status.stage))),
    holdBanner,
    job.template.stages.map(stageCard));
}
