// Jobs tab (Fab in-process, FRM-136): list of work orders with their stage and status, and + New job.
import { h, clear, field, selectEl, toast, sheet, fmtDate } from './dom.js';
import { newJob, jobId, jobParts, jobStatus, normWO } from '../lib/jobs.js';
import { todayISO } from '../lib/dates.js';

export const STATE_LABEL = { 'in-progress': 'In progress', 'waiting-verifier': 'Waiting for verifier', 'on-hold': 'On hold', 'ready-final': 'Ready for final release', released: 'Released' };
export const stageLabel = (job, n) => { const s = job.template.stages.find((x) => x.n === n); return s ? `Stage ${n} – ${s.title}` : ''; };

/** Jobs for the site+area with their worked-out status (records grouped once). */
export function jobsWithStatus(records, site, area) {
  const byJob = new Map();
  for (const r of records) {
    if (r.kind === 'job' && r.site === site && r.area === area && !r.deleted) byJob.set(r.id, [r]);
  }
  for (const r of records) if (r.jobId && byJob.has(r.jobId)) byJob.get(r.jobId).push(r);
  return [...byJob.entries()].map(([id, recs]) => {
    const parts = jobParts(recs, id);
    const last = recs.reduce((m, r) => (String(r.updatedAt || r.at || '') > m ? String(r.updatedAt || r.at || '') : m), '');
    return { job: parts.job, parts, status: jobStatus(parts), last };
  });
}

export async function renderJobs(main, ctx) {
  const { site, area } = ctx.prefs;
  if (area !== 'fab') { clear(main, h('div', { class: 'card' }, 'In-process jobs are for Fabrication. Choose Fabrication at the top.')); return; }
  const f = (ctx.jobFilters ??= { state: 'open', q: '' });
  const q = h('input', { placeholder: 'Search WO, STK or part', 'aria-label': 'Search WO, STK or part', value: f.q, oninput: (e) => { f.q = e.target.value; paint(); } });
  const state = selectEl([['open', 'Not released'], ['on-hold', 'On hold'], ['waiting-verifier', 'Waiting for verifier'], ['ready-final', 'Ready for final release'], ['released', 'Released'], ['all', 'All']], f.state,
    { 'aria-label': 'Status', onchange: (e) => { f.state = e.target.value; paint(); } });
  const body = h('tbody');
  const count = h('span', { class: 'mut small' });

  async function paint() {
    const s = f.q.trim().toLowerCase();
    const rows = jobsWithStatus(await ctx.records(), site, area)
      .filter(({ status }) => f.state === 'all' || (f.state === 'open' ? status.state !== 'released' : status.state === f.state))
      .filter(({ job }) => !s || [job.wo, job.stk, job.part].some((v) => String(v || '').toLowerCase().includes(s)))
      .sort((a, b) => (b.status.state === 'on-hold') - (a.status.state === 'on-hold') || b.last.localeCompare(a.last));
    count.textContent = `${rows.length} job${rows.length === 1 ? '' : 's'}`;
    clear(body, rows.length ? rows.map(({ job, status, last }) => h('tr', { style: { cursor: 'pointer' }, onclick: () => { location.hash = `#job?id=${encodeURIComponent(job.id)}`; } },
      h('td', {}, h('b', {}, job.wo)),
      h('td', {}, job.part || '', job.stk ? h('div', { class: 'mut small' }, `STK ${job.stk}`) : null),
      h('td', {}, status.state === 'released' ? 'Done' : stageLabel(job, status.stage)),
      h('td', {}, h('span', { class: `res ${status.state === 'on-hold' ? 'fail' : status.state === 'released' ? 'pass' : 're'}` }, STATE_LABEL[status.state])),
      h('td', { class: 'mut small' }, fmtDate(job.date), last ? h('div', {}, new Date(last).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })) : null)))
      : h('tr', {}, h('td', { colspan: 5, class: 'mut' }, 'No jobs here yet. Use + New job.')));
  }

  clear(main, h('div', { class: 'card' },
    h('div', { class: 'btns', style: { marginBottom: '10px' } }, h('h2', { style: { margin: 0 } }, 'Jobs in progress'), count,
      h('button', { class: 'btn pri right', onclick: () => openNewJob(ctx) }, '+ New job')),
    h('div', { class: 'row', style: { marginBottom: '10px' } }, field('Search', q), field('Status', state)),
    h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['WO', 'Part', 'Stage', 'Status', 'Opened / last activity'].map((t) => h('th', {}, t)))), body))));
  await paint();
}

export async function openNewJob(ctx) {
  const { site, area } = ctx.prefs;
  const inp = (label, attrs = {}) => { const el = h('input', { ...attrs }); return [field(label, el), el]; };
  const [fWo, wo] = inp('Work order no.', { autocapitalize: 'characters' });
  const [fPart, part] = inp('Part no.', { autocapitalize: 'characters' });
  const [fStk, stk] = inp('STK no.', { inputmode: 'numeric' });
  const [fDwg, dwg] = inp('Drawing no.', { autocapitalize: 'characters' });
  const [fRev, rev] = inp('Drawing rev', { autocapitalize: 'characters', style: { maxWidth: '120px' } });
  const [fQty, qty] = inp('Quantity', { type: 'number', min: 1, value: 1, inputmode: 'numeric' });
  const note = h('p', { class: 'mut small' });
  wo.addEventListener('input', async () => {
    const ex = normWO(wo.value) && (await ctx.repo.get(jobId(site, wo.value)));
    note.textContent = ex && !ex.deleted ? `WO ${ex.wo} is already open – "Open job" takes you to it.` : '';
  });
  const go = async () => {
    if (!normWO(wo.value)) { wo.focus(); return toast('Enter the work order number'); }
    const id = jobId(site, wo.value);
    const ex = await ctx.repo.get(id);
    if (!ex || ex.deleted) {
      const job = newJob({ site, area, wo: wo.value, part: part.value.trim(), stk: stk.value.trim(), drawing: dwg.value.trim(), drawingRev: rev.value.trim(), qty: qty.value, openedBy: ctx.prefs.inspector || '', date: todayISO(), template: await ctx.jobTemplate(site, area) });
      const t = new Date().toISOString();
      await ctx.repo.save({ ...job, rev: (ex?.rev || 0) + 1, updatedAt: t, updatedBy: ctx.user().id, history: [{ at: t, by: ctx.user().name, what: 'Job opened' }] });
      ctx.sync?.soon?.();
    }
    d.close();
    location.hash = `#job?id=${encodeURIComponent(id)}`;
  };
  const d = sheet('New job', h('div', {},
    h('p', { class: 'mut small', style: { marginTop: 0 } }, 'Complete before any material is cut. Every later check is made against the drawing and revision recorded here.'),
    h('div', { class: 'row' }, fWo, fQty), note,
    h('div', { class: 'row', style: { marginTop: '10px' } }, fPart, fStk),
    h('div', { class: 'row', style: { marginTop: '10px' } }, fDwg, fRev)),
  { actions: [h('button', { class: 'btn pri', onclick: go }, 'Open job')] });
  // focus the WO box unless typing has already started somewhere in the form
  setTimeout(() => { if (!d.el.contains(document.activeElement)) wo.focus(); }, 50);
}
