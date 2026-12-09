import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workbookData } from '../src/export/excel.js';
import { summarise } from '../src/lib/stats.js';
import { newInspection, cycleCheck, finalise } from '../src/lib/model.js';

const user = { id: 'u', name: 'T' };
const mk = (part, ...fails) => finalise(fails.reduce((i, k) => cycleCheck(i, k), newInspection({ site: 'BDB', area: 'blankets', date: '2026-12-08', shift: 'A Day', stk: '1', spf: '2', part, operator: 'Op', inspector: 'QC' })), user);

test('Excel export: one Failures row per failure, one Inspections row per inspection, a column per check', () => {
  const recs = [mk('a'), mk('b', 'threads', 'insulation'), mk('c', 'folds'), { id: 't', kind: 'tally', site: 'ELP', area: 'blankets', date: '2026-12-01', checked: 5, failed: 0 }];
  const s = summarise(recs);
  const d = workbookData(recs, s);
  assert.equal(d.inspections.rows.length, 3);
  assert.equal(d.failures.rows.length, s.failures);
  assert.equal(d.failures.rows.length, 3);
  const head = d.inspections.cols.map((c) => c[0]);
  assert.ok(head.includes('Insulation') && head.includes('Material quality'));
  const b = d.inspections.rows.find((r) => r[7] === 'b');
  assert.equal(b[head.indexOf('Threads')], 'Fail');
  assert.equal(b[head.indexOf('Joins')], 'N/A');
  assert.deepEqual(d.failures.rows.map((r) => r[9]).sort(), ['Folds', 'Insulation', 'Threads']);
});

test('workbookData adds Jobs and Job lines sheets when jobs are given', async () => {
  const { FRM136_V1 } = await import('../src/lib/frm136.js');
  const { newJob, lineId } = await import('../src/lib/jobs.js');
  const job = newJob({ site: 'BDB', area: 'fab', stk: 'W7', part: 'P', openedBy: 'Op', date: '2026-12-09', template: FRM136_V1 });
  const ln = { id: lineId(job.id, '3.5'), kind: 'jobline', jobId: job.id, key: '3.5', stage: 3, result: 'fail', values: { dia: '404' }, photos: [], by: 'Op', at: '2026-12-09T01:00:00Z', date: '2026-12-09', deleted: false };
  const d = workbookData([], summarise([]), [job, ln]);
  assert.equal(d.jobs.rows.length, 1);
  assert.equal(d.jobs.rows[0][0], 'W7');
  assert.equal(d.jobs.cols[0][0], 'STK');
  assert.ok(!d.jobs.cols.some((c) => c[0] === 'WO'), 'no WO column');
  assert.equal(d.jobLines.cols[0][0], 'STK');
  assert.equal(d.jobLines.rows.length, 1);
  assert.ok(d.jobLines.rows[0].includes('Fail'));
  assert.ok(d.jobLines.rows[0].some((c) => String(c).includes('404')));
  assert.equal(workbookData([], summarise([])).jobs, undefined);
});
