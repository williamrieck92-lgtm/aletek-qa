import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FRM136_V1 } from '../src/lib/frm136.js';
import { jobId, lineId, signId, ncrId, filterId, newJob, jobParts, lineCanPass, jobStatus, canVerify, stage7Auto, eolFor, jobFailures, jobSummaryRows, ncrState, newFilter, unresolved, jobNo } from '../src/lib/jobs.js';

const T = (m) => `2026-12-09T0${m}:00:00.000Z`; // times in order: T(1) < T(2) …
const job0 = () => newJob({ site: 'BDB', area: 'fab', stk: '125330', part: 'P-1', drawing: 'D-9', drawingRev: 'B', qty: 2, openedBy: 'Op One', date: '2026-12-09', template: FRM136_V1 });
const line = (job, key, result, extra = {}) => {
  const st = Number(key.split('.')[0]);
  return { id: lineId(job.id, key), kind: 'jobline', site: 'BDB', area: 'fab', jobId: job.id, key, stage: st, result, values: {}, photos: [], note: '', by: 'Op One', at: T(1), deleted: false, ...extra };
};
const sign = (job, stage, role, name, at = T(2)) => ({ id: signId(job.id, stage, role), kind: 'jobsign', jobId: job.id, stage, role, name, at, deleted: false });
const stageDefs = (n) => FRM136_V1.stages.find((s) => s.n === n);
// every line of a stage passed, with the values and photos it needs
function passStage(job, n, by = 'Op One', at = T(1)) {
  return stageDefs(n).lines.map((d) => line(job, d.key, 'pass', {
    by, at,
    values: Object.fromEntries((d.measures || []).map((m) => [m.key, m.text ? 'X1' : '12'])),
    photos: d.photo ? [{ key: `ph-${d.key}`, thumb: '', uploadedAt: T(1) }] : [],
  }));
}
const released = (job, n) => [...passStage(job, n), sign(job, n, 'done', 'Op One'), sign(job, n, 'verified', 'QC Two')];

test('FRM136_V1 has 7 stages and the form\'s line keys', () => {
  const keys = (n) => stageDefs(n).lines.map((l) => l.key);
  assert.equal(FRM136_V1.stages.length, 7);
  assert.deepEqual(keys(1), ['1.1', '1.2', '1.3', '1.4', '1.5', '1.6']);
  assert.deepEqual(keys(2), ['2.1', '2.2']);
  assert.equal(keys(3).length, 14);
  assert.equal(keys(4).length, 9);
  assert.equal(keys(5).length, 7);
  assert.equal(keys(6).length, 6);
  assert.equal(keys(7).length, 6);
  assert.equal(stageDefs(2).naStage, true);
  assert.equal(stageDefs(2).filters, true);
  assert.deepEqual(stageDefs(3).lines.find((l) => l.key === '3.5').measures.map(({ label, unit }) => ({ label, unit })), [{ label: 'Diameter', unit: 'mm' }]);
});

test('jobId is the same for the same STK no. typed differently', () => {
  assert.equal(jobId('BDB', ' wo123 '), jobId('BDB', 'WO123'));
  assert.notEqual(jobId('BDB', 'WO123'), jobId('ELP', 'WO123'));
  assert.equal(job0().id, jobId('BDB', ' 125330'));
});

test('a line can\'t pass without its measured value or required photo', () => {
  const job = job0();
  const d35 = stageDefs(3).lines.find((l) => l.key === '3.5');
  assert.match(lineCanPass(d35, line(job, '3.5', ''), job, '2026-12-09'), /Diameter/);
  assert.equal(lineCanPass(d35, line(job, '3.5', '', { values: { [d35.measures[0].key]: '410' } }), job, '2026-12-09'), null);
  const d15 = stageDefs(1).lines.find((l) => l.key === '1.5');
  assert.match(lineCanPass(d15, line(job, '1.5', ''), job, '2026-12-09'), /photo/i);
  assert.equal(lineCanPass(d15, line(job, '1.5', '', { photos: [{ key: 'a' }] }), job, '2026-12-09'), null);
});

test('6.4 can\'t pass when the torque wrench calibration is overdue', () => {
  const job = { ...job0(), fields: { torqueId: 'TW-3', calDue: '2026-12-01' } };
  const d64 = stageDefs(6).lines.find((l) => l.key === '6.4');
  const entry = line(job, '6.4', '', { values: Object.fromEntries(d64.measures.map((m) => [m.key, '45'])) });
  assert.equal(lineCanPass(d64, entry, job, '2026-12-09'), 'Tool calibration overdue – do not use');
  assert.equal(lineCanPass(d64, entry, { ...job, fields: { torqueId: 'TW-3', calDue: '2027-01-01' } }, '2026-12-09'), null);
});

test('a stage is released only after Completed by and Verified, and the next stage opens', () => {
  const job = job0();
  let st = jobStatus(jobParts([job, ...passStage(job, 1)], job.id));
  assert.equal(st.stage, 1); assert.equal(st.state, 'in-progress');
  st = jobStatus(jobParts([job, ...passStage(job, 1), sign(job, 1, 'done', 'Op One')], job.id));
  assert.equal(st.stage, 1); assert.equal(st.state, 'waiting-verifier');
  st = jobStatus(jobParts([job, ...released(job, 1)], job.id));
  assert.equal(st.stage, 2); assert.equal(st.state, 'in-progress');
  assert.equal(st.stageDone(1), true);
});

test('a fail recorded after the hold point was signed puts the job on hold', () => {
  const job = job0();
  const recs = [job, ...released(job, 1)].map((r) => (r.key === '1.3' ? { ...r, result: 'fail', at: T(3) } : r));
  const st = jobStatus(jobParts(recs, job.id));
  assert.equal(st.state, 'on-hold');
  assert.equal(st.stage, 1);
  assert.deepEqual(st.onHold, ['1.3']);
});

test('closing the NCR with a disposition lifts the hold', () => {
  const job = job0();
  const recs = [job, ...released(job, 1)].map((r) => (r.key === '1.3' ? { ...r, result: 'fail', at: T(3) } : r));
  const open = { id: ncrId(job.id, '1.3'), kind: 'jobncr', jobId: job.id, key: '1.3', ncr: 'NCR-77', description: 'dross', disposition: 'use-as-is', closedBy: '', closedAt: '', deleted: false };
  assert.equal(jobStatus(jobParts([...recs, open], job.id)).state, 'on-hold');
  const closed = { ...open, closedBy: 'QC Two', closedAt: T(4) };
  const st = jobStatus(jobParts([...recs, closed], job.id));
  assert.equal(st.state, 'in-progress');
  assert.equal(st.stage, 2);
});

test('stage 2 marked not applicable skips to stage 3', () => {
  const job = job0();
  const st = jobStatus(jobParts([job, ...released(job, 1), sign(job, 2, 'na', 'Op One', T(3))], job.id));
  assert.equal(st.stage, 3);
});

test('the verifier can\'t be someone who did a line in that stage', () => {
  const job = job0();
  const lines = passStage(job, 1).map((l) => (l.key === '1.2' ? { ...l, by: 'Helper Three' } : l));
  const parts = jobParts([job, ...lines, sign(job, 1, 'done', 'Op One')], job.id);
  assert.match(canVerify(parts, 1, 'Op One'), /must not be the person who did the work/);
  assert.match(canVerify(parts, 1, 'helper three'), /must not be the person who did the work/);
  assert.equal(canVerify(parts, 1, 'QC Two'), null);
});

test('a job keeps its template snapshot when the template changes', () => {
  const tpl = structuredClone(FRM136_V1);
  const job = newJob({ site: 'BDB', area: 'fab', stk: 'W1', openedBy: 'Op One', date: '2026-12-09', template: tpl });
  tpl.stages[0].lines.push({ key: '1.7', text: 'New line', accept: '' });
  tpl.rev = 2;
  assert.equal(job.template.rev, 1);
  assert.equal(job.template.stages[0].lines.length, 6);
});

test('7.3 needs every required photo uploaded, judged from the record', () => {
  const job = job0();
  let recs = [job];
  for (const n of [1, 3, 4, 5, 6]) recs.push(...released(job, n));
  recs.push(sign(job, 2, 'na', 'Op One'));
  assert.equal(stage7Auto(jobParts(recs, job.id))['7.3'], true);
  recs = recs.map((r) => (r.key === '4.4' ? { ...r, photos: [{ key: 'ph-4.4', thumb: '' }] } : r));
  const a = stage7Auto(jobParts(recs, job.id));
  assert.equal(a['7.3'], false);
  assert.equal(a['7.1'], true);
  assert.equal(a['7.2'], true);
  assert.equal(a['7.4'], true);
});

test('record ids are stable per job, line, stage and role', () => {
  const id = jobId('BDB', 'W1');
  assert.equal(lineId(id, '3.5'), `jobline:${id}:3.5`);
  assert.equal(signId(id, 4, 'verified'), `jobsign:${id}:4:verified`);
  assert.equal(filterId(id, 2), `jobfilter:${id}:2`);
});

test('eolFor picks the latest inspection linked to the job', () => {
  const job = job0();
  const insp = (id, at, extra = {}) => ({ id, kind: 'inspection', jobId: job.id, createdAt: at, deleted: false, result: 'pass', ...extra });
  const recs = [insp('a', T(1), { result: 'fail' }), insp('b', T(3)), insp('c', T(5), { deleted: true }), { ...insp('d', T(6)), jobId: 'job:BDB:OTHER' }];
  assert.equal(eolFor(recs, job.id).id, 'b');
  assert.equal(eolFor([], job.id), null);
});

test('final release needs both final signatures', () => {
  const job = job0();
  const recs = [job, sign(job, 2, 'na', 'Op One')];
  for (const n of [1, 3, 4, 5, 6]) recs.push(...released(job, n));
  recs.push(line(job, '7.5', 'pass'), line(job, '7.6', 'pass'));
  assert.equal(jobStatus(jobParts(recs, job.id)).state, 'ready-final');
  recs.push(sign(job, 7, 'final-qc', 'QC Two'));
  assert.equal(jobStatus(jobParts(recs, job.id)).state, 'ready-final');
  recs.push(sign(job, 7, 'final-sup', 'Sup Four'));
  assert.equal(jobStatus(jobParts(recs, job.id)).state, 'released');
});

test('a failed final inspection closed as use-as-is lets the job be released', () => {
  const job = job0();
  const recs = [job, sign(job, 2, 'na', 'Op One')];
  for (const n of [1, 3, 4, 5, 6]) recs.push(...released(job, n));
  recs.push(line(job, '7.5', 'fail', { at: T(3) }), line(job, '7.6', 'pass'));
  assert.equal(jobStatus(jobParts(recs, job.id)).state, 'on-hold');
  const ncr = { id: ncrId(job.id, '7.5'), kind: 'jobncr', jobId: job.id, key: '7.5', ncr: 'NCR-9', disposition: 'use-as-is', closedBy: 'QC Two', closedAt: T(4), deleted: false };
  assert.equal(jobStatus(jobParts([...recs, ncr], job.id)).state, 'ready-final');
  const rework = { ...ncr, disposition: 'rework' };
  assert.equal(jobStatus(jobParts([...recs, rework], job.id)).state, 'in-progress', 'rework needs a passing re-inspection');
});

test('jobFailures counts failed lines by stage and line within the date filter', () => {
  const job = job0();
  const old = { ...newJob({ site: 'BDB', area: 'fab', stk: 'OLD', openedBy: 'x', date: '2026-10-01', template: FRM136_V1 }) };
  const fixed = line(job, '3.5', 'pass', { date: '2026-12-09', history: [{ what: '3.5 Fail' }, { what: '3.5 Pass (was Fail)' }] });
  const recs = [job, old, line(job, '1.3', 'fail', { date: '2026-12-09' }), fixed, line(job, '3.6', 'fail', { date: '2026-12-09' }),
    line(old, '1.3', 'fail', { date: '2026-10-01' }), line(job, '1.1', 'pass', { date: '2026-12-09' })];
  const r = jobFailures(recs, { site: 'BDB', area: 'fab', from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(r.byStage.map((x) => [x.stage, x.count]), [[3, 2], [1, 1]]);
  assert.equal(r.byLine[0].count, 1);
  assert.equal(r.total, 3);
  assert.equal(r.onHold, 1, 'the open 1.3 / 3.6 fails hold one job');
  assert.equal(r.jobs, 1);
});

test('review: a failed line set back to Pass stays on hold until its NCR is closed', () => {
  const job = job0();
  const flipped = line(job, '1.3', 'pass', { at: T(4), failedAt: T(3) });
  assert.deepEqual(unresolved(jobParts([job, flipped], job.id)), ['1.3'], 'no NCR at all');
  const ncr = { id: ncrId(job.id, '1.3'), kind: 'jobncr', jobId: job.id, key: '1.3', ncr: 'N1', disposition: 'rework', closedAt: '', deleted: false };
  assert.deepEqual(unresolved(jobParts([job, flipped, ncr], job.id)), ['1.3'], 'NCR recorded, not closed');
  assert.deepEqual(unresolved(jobParts([job, flipped, { ...ncr, closedAt: T(5), closedBy: 'QC Two' }], job.id)), []);
  assert.equal(stage7Auto(jobParts([job, flipped, ncr], job.id))['7.4'], false);
});

test('review: a closure older than the latest fail counts as no NCR', () => {
  const job = job0();
  const ln = line(job, '1.3', 'fail', { at: T(5), failedAt: T(5) });
  const ncr = { id: ncrId(job.id, '1.3'), kind: 'jobncr', jobId: job.id, key: '1.3', ncr: 'N1', disposition: 'rework', closedAt: T(3), deleted: false };
  assert.equal(ncrState(jobParts([job, ln, ncr], job.id), '1.3'), 'none');
  assert.equal(ncrState(jobParts([job, ln, { ...ncr, closedAt: '' }], job.id), '1.3'), 'open');
  assert.equal(ncrState(jobParts([job, ln, { ...ncr, closedAt: T(6) }], job.id), '1.3'), 'closed');
});

test('review: filters added on two iPads offline get different ids; a serial edit keeps the fail time', () => {
  const job = job0();
  const a = newFilter(job, [], 'Op One'), b = newFilter(job, [], 'Lead Five');
  assert.notEqual(a.id, b.id);
  assert.notEqual(a.key, b.key);
  const failed = { ...a, flow: 'fail', failedAt: T(3), at: T(3) };
  const ncr = { id: ncrId(job.id, 'F' + a.key), kind: 'jobncr', jobId: job.id, key: 'F' + a.key, ncr: 'N2', disposition: 'rework', closedAt: T(4), deleted: false };
  const edited = { ...failed, serial: 'S-9', flow: 'pass', at: T(5) };
  assert.deepEqual(unresolved(jobParts([job, edited, ncr], job.id)), []);
  assert.deepEqual(unresolved(jobParts([job, { ...failed, flow: 'pass' }], job.id)), ['F' + a.key]);
});

test('the STK number is the job number', () => {
  const j = newJob({ site: 'BDB', area: 'fab', stk: ' 125330 ', openedBy: 'Op One', date: '2026-12-09', template: FRM136_V1 });
  assert.equal(j.id, 'job:BDB:125330');
  assert.equal(j.stk, '125330');
  assert.equal(jobNo(j), '125330');
  assert.equal(jobNo({ wo: 'OLD-1' }), 'OLD-1', 'jobs opened before the change still show their number');
});
