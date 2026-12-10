// Reports: first-time pass, failure modes (tap for minor modes), checks, parts, shifts, people, days, photos.
import { h, clear, fmtPct, fmtDate, toast } from './dom.js';
import { filterRecords, summarise } from '../lib/stats.js';
import { filterBar, currentFilters, namesIn } from './filters.js';
import { barChart, lineChart, heatTable } from './charts.js';
import { thumbStrip, openPhoto } from './photos.js';
import { exportExcel } from '../export/excel.js';
import { openPrintReport } from '../export/print.js';
import { jobFailures, jobsIn } from '../lib/jobs.js';

export function checkLabels(records) {
  const m = {};
  for (const r of records) for (const [k, v] of Object.entries(r.checkInfo || {})) m[k] ??= v.label;
  return m;
}

export async function renderReports(main, ctx) {
  const all = await ctx.records();
  const names = namesIn(all);
  const body = h('div');
  const paint = () => {
    const f = currentFilters(ctx);
    const recs = filterRecords(all, f);
    const s = summarise(recs);
    // in-process (FRM-136) jobs opened in the period, Fabrication only
    const jf = f.area === 'blankets' ? null : jobFailures(all, f);
    const jobRecs = jf?.jobs ? jobsIn(all, f).flatMap((j) => j.recs) : [];
    const labels = checkLabels(recs);
    const minorsBox = h('div');
    const showMinors = (m) => clear(minorsBox, h('h3', { style: { marginTop: '12px' } }, `${m.mode}: minor failure modes`), barChart(m.minors.map((x) => ({ label: x.minor, value: x.count }))));
    const photoRecs = recs.filter((r) => r.kind === 'inspection' && r.failures.length && r.photos?.length).sort((a, b) => b.date.localeCompare(a.date));
    const photos = photoRecs.flatMap((r) => r.photos.filter((p) => p.failureId).map((p) => ({ ...p, rec: r }))).slice(0, 48);

    clear(body,
      h('div', { class: 'btns noprint', style: { marginBottom: '10px' } },
        h('button', { class: 'btn', onclick: async () => { try { await exportExcel(recs, s, f, jobRecs); } catch (e) { toast(e.message, 4000); } } }, '⬇ Excel'),
        h('button', { class: 'btn', onclick: () => openPrintReport(ctx, s, recs, f) }, '🖨 Print / PDF report')),
      h('div', { class: 'tiles' },
        tile('Parts checked', s.checked.toLocaleString()), tile('First-time pass', s.checked ? fmtPct(s.ftpPct) : '–'),
        tile('Failed parts', s.failedParts.toLocaleString()), tile('Failures found', s.failures.toLocaleString())),
      h('div', { class: 'grid2' },
        trendCard(ctx, s, paint),
        card('Failure modes', h('p', { class: 'mut small', style: { marginTop: '-6px' } }, 'Tap a bar to see its minor failure modes.'),
          barChart(s.byMode.map((m) => ({ label: m.mode, value: m.count, m })), { onClick: (r) => showMinors(r.m) }), minorsBox),
        card('Failures by check', barChart(s.byCheck.map((c) => ({ label: labels[c.check] || c.check, value: c.count })))),
        card('Parts that failed most', barChart(s.byPart.map((p) => ({ label: p.part, value: p.count })), { max: 10 })),
        card('By shift', barChart(s.byShift.filter((x) => x.checked).map((x) => ({ label: x.shift, value: x.failedParts / x.checked, title: `${x.shift}: ${x.failedParts} of ${x.checked} failed` })), { format: fmtPct })),
        card('Failures by person and mode', heatTable(s.byPersonMode))),
      jf?.jobs ? h('div', { class: 'grid2' },
        card(`In-process failures by stage (${jf.jobs} job${jf.jobs === 1 ? '' : 's'}, ${jf.onHold} on hold)`, h('div', { 'data-test': 'jobfail-stage' }, barChart(jf.byStage.map((x) => ({ label: `${x.stage} ${x.title}`, value: x.count })), { labelWidth: 190, empty: 'No in-process failures in this period.' }))),
        card('In-process checks that failed most', barChart(jf.byLine.map((x) => ({ label: `${x.key} ${x.text}`, value: x.count })), { max: 10, labelWidth: 190, empty: 'No in-process failures in this period.' }))) : null,
      card('Day by day', s.byDay.length > 1 ? h('p', { class: 'mut small', style: { marginTop: '-6px' } }, 'Tap a day to see the report for just that day.') : null, s.byDay.length ? h('div', { class: 'tablewrap' }, h('table', {},
        h('thead', {}, h('tr', {}, ['Date', 'Checked', 'Failed parts', 'Failures', 'Top failure mode', 'First-time pass'].map((t) => h('th', {}, t)))),
        h('tbody', {}, [...s.byDay].reverse().map((d) => h('tr', { 'data-test': 'day-row', style: { cursor: 'pointer' }, title: 'Show just this day', onclick: () => { Object.assign(ctx.filters, { range: 'day', day: d.date }); renderReports(main, ctx); } },
          h('td', {}, fmtDate(d.date)), h('td', {}, d.checked), h('td', {}, d.failedParts), h('td', {}, d.failures), h('td', {}, d.topMode || '–'), h('td', {}, d.checked ? fmtPct(d.ftpPct) : '–')))))) : h('p', { class: 'mut' }, 'No inspections for these filters.')),
      card(`Failure photos${photos.length ? ` (latest ${photos.length})` : ''}`, photos.length ? thumbStrip(photos, { onOpen: (p) => openPhoto(ctx, p.rec, p.key) }) : h('p', { class: 'mut' }, 'No failure photos for these filters.')));
    if (s.byMode[0]) showMinors(s.byMode[0]);
  };
  clear(main, filterBar(ctx, paint, names), body);
  paint();
}

const tile = (l, v) => h('div', { class: 'stat' }, h('div', { class: 'l' }, l), h('div', { class: 'v' }, v));
const card = (title, ...kids) => h('div', { class: 'card' }, h('h2', {}, title), kids);

/** First-time pass over time, by day or by week (by day suits a month or less). */
function trendCard(ctx, s, repaint) {
  const days = s.byDay.filter((d) => d.checked);
  const by = ctx.trendBy || (days.length <= 31 ? 'day' : 'week');
  const pick = (v) => h('button', { class: `btn${by === v ? ' dark' : ''}`, 'aria-pressed': String(by === v), onclick: () => { ctx.trendBy = v; repaint(); } }, v === 'day' ? 'By day' : 'By week');
  const pts = by === 'day'
    ? days.map((d) => ({ x: d.date.slice(5), y: d.ftpPct, title: `${fmtDate(d.date)}: ${fmtPct(d.ftpPct)} (${d.checked - d.failedParts} of ${d.checked} passed first time)` }))
    : s.byWeek.filter((w) => w.checked).map((w) => ({ x: w.week.slice(5), y: w.ftpPct, title: `${w.week}: ${fmtPct(w.ftpPct)} (${w.checked - w.failedParts} of ${w.checked} passed first time)` }));
  return h('div', { class: 'card' }, h('div', { class: 'btns' }, h('h2', { style: { margin: 0 } }, `First-time pass by ${by}`), h('span', { class: 'right btns' }, pick('day'), pick('week'))), lineChart(pts));
}
