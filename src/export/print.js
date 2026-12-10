// Printable report (Print / save as PDF from the browser's print dialog). Shown in-app so it works on iPad.
import { h, fmtPct, fmtDate } from '../ui/dom.js';
import { barChart, lineChart, heatTable } from '../ui/charts.js';
import { checkLabels } from '../ui/reports.js';
import { SITES, AREAS } from '../lib/defaults.js';

export function openPrintReport(ctx, s, recs, f) {
  const labels = checkLabels(recs);
  const failRecs = recs.filter((r) => r.kind === 'inspection' && r.failures.length).sort((a, b) => a.date.localeCompare(b.date));
  const site = SITES.find((x) => x.code === f.site)?.name || 'All sites', area = AREAS.find((x) => x.code === f.area)?.name || 'All areas';
  const close = () => { view.remove(); document.body.classList.remove('printing'); };
  const view = h('div', { class: 'printview' },
    h('div', { class: 'btns noprint', style: { marginBottom: '12px' } }, h('button', { class: 'btn dark', onclick: () => window.print() }, '🖨 Print / save as PDF'), h('button', { class: 'btn', onclick: close }, 'Close')),
    h('div', { class: 'phead' }, h('div', { style: { background: '#1a1819', padding: '8px 12px', borderRadius: '6px', WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' } }, h('img', { src: 'aletek-logo.png', alt: 'Aletek', style: { height: '26px', display: 'block' } })),
      h('div', {}, h('h1', { style: { margin: 0, fontSize: '1.3rem' } }, 'QA Inspection report'), h('div', { class: 'mut' }, `${site} · ${area} · ${f.from ? fmtDate(f.from) : 'start'} to ${f.to ? fmtDate(f.to) : 'today'}${f.shift ? ' · ' + f.shift : ''}${f.person ? ' · ' + f.person : ''}`))),
    h('div', { class: 'tiles' }, [['Parts checked', s.checked], ['First-time pass', s.checked ? fmtPct(s.ftpPct) : '–'], ['Failed parts', s.failedParts], ['Failures found', s.failures]].map(([l, v]) => h('div', { class: 'stat' }, h('div', { class: 'l' }, l), h('div', { class: 'v' }, v)))),
    h('h2', {}, 'First-time pass by week'), lineChart(s.byWeek.filter((w) => w.checked).map((w) => ({ x: w.week.slice(5), y: w.ftpPct }))),
    s.byDay.length ? h('div', {}, h('h2', {}, 'Day by day'), h('table', {}, h('thead', {}, h('tr', {}, ['Date', 'Checked', 'Failed parts', 'Failures', 'Top failure mode', 'First-time pass'].map((t) => h('th', {}, t)))),
      h('tbody', {}, s.byDay.map((d) => h('tr', {}, h('td', {}, fmtDate(d.date)), h('td', {}, d.checked), h('td', {}, d.failedParts), h('td', {}, d.failures), h('td', {}, d.topMode || '–'), h('td', {}, d.checked ? fmtPct(d.ftpPct) : '–')))))) : null,
    h('h2', {}, 'Failure modes'), barChart(s.byMode.map((m) => ({ label: m.mode, value: m.count }))),
    h('h2', {}, 'Failures by check'), barChart(s.byCheck.map((c) => ({ label: labels[c.check] || c.check, value: c.count }))),
    h('h2', {}, 'Failures by person and mode'), heatTable(s.byPersonMode),
    h('h2', { class: 'pbreak' }, `Failures (${failRecs.length} parts)`),
    h('table', {}, h('thead', {}, h('tr', {}, ['Date', 'STK', 'Part', 'Failure', 'Person', 'Photos'].map((t) => h('th', {}, t)))),
      h('tbody', {}, failRecs.slice(0, 300).map((r) => h('tr', {}, h('td', {}, fmtDate(r.date)), h('td', {}, r.stk), h('td', {}, r.part),
        h('td', {}, r.failures.map((x) => h('div', {}, `${x.mode || 'Unclassified'}${x.minor ? ' – ' + x.minor : ''}${x.note ? ` (${x.note})` : ''}`))),
        h('td', {}, [...new Set(r.failures.map((x) => x.person))].join(', ')),
        h('td', {}, (r.photos || []).filter((p) => p.failureId).slice(0, 3).map((p) => h('img', { src: p.thumb, alt: 'Photo', style: { width: '64px', height: '64px', objectFit: 'cover', marginRight: '3px' } }))))))),
    failRecs.length > 300 ? h('p', { class: 'mut' }, `First 300 of ${failRecs.length} shown. Use the Excel export for the full list.`) : null,
    h('p', { class: 'mut small' }, `Printed ${new Date().toLocaleString()} by ${ctx.prefs.inspector}. Aletek QA Inspection.`));
  document.body.classList.add('printing');
  document.body.append(view);
}
