// Excel export of the filtered inspections: Inspections, Failures and Summary sheets (ExcelJS, loaded on demand).
import { loadScript } from '../ui/dom.js';
import { isoWeek } from '../lib/dates.js';
import { SITES, AREAS } from '../lib/defaults.js';
import { jobSummaryRows, jobParts, jobNo } from '../lib/jobs.js';

const BRAND = 'FF1A1819';
function sheet(wb, name, cols, rows) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = cols.map(([header, width]) => ({ header, width }));
  ws.getRow(1).eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND } }; });
  for (const r of rows) ws.addRow(r);
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  return ws;
}

/** jobRecs (optional): job and job-line records for the in-process sheets. */
export function workbookData(recs, s, jobRecs) {
  const insp = recs.filter((r) => r.kind === 'inspection').sort((a, b) => a.date.localeCompare(b.date));
  const keys = [], label = {};
  for (const r of insp) for (const k of Object.keys(r.checks || {})) if (!label[k]) { keys.push(k); label[k] = r.checkInfo?.[k]?.label || k; }
  const word = { pass: 'Pass', fail: 'Fail', na: 'N/A' };
  const siteN = (c) => SITES.find((x) => x.code === c)?.name || c, areaN = (c) => AREAS.find((x) => x.code === c)?.name || c;
  const out = {
    inspections: {
      cols: [['Date', 12], ['Week', 10], ['Site', 11], ['Area', 12], ['Shift', 10], ['STK', 10], ['SPF', 8], ['Part', 14], ['Person responsible', 22], ['Inspector', 18], ['Result', 8], ['First time', 10], ['Failures', 9], ...keys.map((k) => [label[k], 12]), ['Notes', 30]],
      rows: insp.map((r) => [r.date, isoWeek(r.date), siteN(r.site), areaN(r.area), r.shift, r.stk, r.spf, r.part, r.operator, r.inspector, r.result === 'pass' ? 'Pass' : 'Fail', r.firstTime ? 'Yes' : 'Re-check', r.failures.length, ...keys.map((k) => word[r.checks?.[k]] || ''), r.notes || '']),
    },
    failures: {
      cols: [['Date', 12], ['Week', 10], ['Site', 11], ['Area', 12], ['Shift', 10], ['STK', 10], ['SPF', 8], ['Part', 14], ['Check', 18], ['Failure mode', 20], ['Minor failure mode', 32], ['Person responsible', 22], ['What was wrong', 40], ['NCR no.', 12], ['Photos', 8], ['Inspector', 18]],
      rows: insp.flatMap((r) => r.failures.map((f) => [r.date, isoWeek(r.date), siteN(r.site), areaN(r.area), r.shift, r.stk, r.spf, r.part, label[f.check] || f.check || '', f.mode || 'Unclassified', f.minor, f.person, f.note, f.ncr, (f.photos || []).length, r.inspector])),
    },
  };
  if (jobRecs) Object.assign(out, jobSheets(jobRecs));
  return out;
}

const STATE = { 'in-progress': 'In progress', 'on-hold': 'On hold', 'ready-final': 'Ready for final release', released: 'Released' };
const WORD = { pass: 'Pass', fail: 'Fail', na: 'N/A' };

function jobSheets(jobRecs) {
  const jobs = jobSummaryRows(jobRecs).sort((a, b) => a.job.date.localeCompare(b.job.date));
  const lineRows = [];
  for (const { job } of jobs) {
    const parts = jobParts(jobRecs, job.id);
    for (const l of [...parts.lines.values()].sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }))) {
      const def = job.template.stages.flatMap((st) => st.lines).find((d) => d.key === l.key);
      const values = (def?.measures || []).map((m) => (l.values?.[m.key] ? `${m.label} ${l.values[m.key]}${m.unit ? ' ' + m.unit : ''}` : '')).filter(Boolean).join('; ');
      lineRows.push([jobNo(job), l.stage, l.key, def?.text || '', WORD[l.result] || '', values, l.by || '', l.at ? l.at.slice(0, 16).replace('T', ' ') : '', l.note || '', (l.photos || []).length, parts.ncrs.get(l.key)?.ncr || '']);
    }
  }
  return {
    jobs: {
      cols: [['STK', 14], ['Part', 14], ['Drawing', 14], ['Rev', 6], ['Qty', 6], ['Opened', 12], ['Opened by', 16], ['Stage', 8], ['Status', 22]],
      rows: jobs.map(({ job, status }) => [jobNo(job), job.part, job.drawing, job.drawingRev, job.qty, job.date, job.openedBy, status.state === 'released' ? 'Done' : status.stage, STATE[status.state]]),
    },
    jobLines: {
      cols: [['STK', 14], ['Stage', 7], ['Line', 7], ['Check', 44], ['Result', 8], ['Measured', 30], ['By', 16], ['When', 17], ['Note', 30], ['Photos', 8], ['NCR no.', 12]],
      rows: lineRows,
    },
  };
}

export async function exportExcel(recs, s, f, jobRecs) {
  await loadScript('vendor/exceljs.min.js');
  const wb = new window.ExcelJS.Workbook();
  wb.creator = 'Aletek QA Inspection';
  const d = workbookData(recs, s, jobRecs?.length ? jobRecs : undefined);
  sheet(wb, 'Inspections', d.inspections.cols, d.inspections.rows);
  sheet(wb, 'Failures', d.failures.cols, d.failures.rows);
  if (d.jobs) { sheet(wb, 'Jobs', d.jobs.cols, d.jobs.rows); sheet(wb, 'Job lines', d.jobLines.cols, d.jobLines.rows); }
  const sum = wb.addWorksheet('Summary');
  const add = (...r) => sum.addRow(r);
  const bold = () => { sum.lastRow.font = { bold: true }; };
  add('Aletek QA Inspection – summary'); bold();
  add('Filters', `${f.site || 'All sites'} · ${f.area || 'All areas'} · ${f.from || 'start'} to ${f.to || 'today'}${f.shift ? ' · ' + f.shift : ''}${f.person ? ' · ' + f.person : ''}${f.part ? ' · ' + f.part : ''}`);
  add('Parts checked', s.checked); add('First-time pass', s.ftpPct); sum.lastRow.getCell(2).numFmt = '0.0%';
  add('Failed parts', s.failedParts); add('Failures found', s.failures); add();
  add('Failure mode', 'Count', 'Minor failure mode', 'Count'); bold();
  for (const m of s.byMode) { add(m.mode, m.count); for (const x of m.minors) add('', '', x.minor, x.count); }
  add(); add('Week', 'Checked', 'Failed', 'First-time pass'); bold();
  for (const w of s.byWeek) { add(w.week, w.checked, w.failedParts, w.ftpPct); sum.lastRow.getCell(4).numFmt = '0.0%'; }
  add(); add('Date', 'Checked', 'Failed parts', 'First-time pass', 'Failures', 'Top failure mode'); bold();
  for (const x of s.byDay) { add(x.date, x.checked, x.failedParts, x.ftpPct, x.failures, x.topMode); sum.lastRow.getCell(4).numFmt = '0.0%'; }
  add(); add('Person', ...s.byPersonMode.modes, 'Total'); bold();
  for (const p of s.byPersonMode.people) add(p, ...s.byPersonMode.modes.map((m) => s.byPersonMode.cells[p]?.[m] || ''), s.byPersonMode.totals[p]);
  sum.getColumn(1).width = 30; sum.getColumn(3).width = 34;
  const buf = await wb.xlsx.writeBuffer();
  const name = `Aletek QA ${f.site || 'All'} ${f.area || 'All'} ${f.from || 'start'} to ${f.to || 'now'}.xlsx`;
  download(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), name);
  return d;
}

export function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
