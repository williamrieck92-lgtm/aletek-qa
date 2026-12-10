import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterRecords, summarise } from '../src/lib/stats.js';

let n = 0;
const insp = (o = {}) => ({ id: `i${++n}`, kind: 'inspection', site: 'BDB', area: 'blankets', date: '2026-12-01', shift: 'A Day', stk: 'S1', part: 'P1', operator: 'Op', result: 'pass', firstTime: true, failures: [], deleted: false, ...o });
const fail = (mode, minor = '', person = '', check = 'c') => ({ id: `f${++n}`, check, mode, minor, person });

test('counts first-time inspections, failures and FTP', () => {
  const recs = [];
  for (let i = 0; i < 8; i++) recs.push(insp());
  recs.push(insp({ result: 'fail', failures: [fail('Threads', 'Loose threads')] }));
  recs.push(insp({ result: 'fail', failures: [fail('Insulation'), fail('Threads', 'Loose threads')] }));
  recs.push(insp({ firstTime: false, recheckOf: 'x' }));
  const s = summarise(recs);
  assert.equal(s.checked, 10);
  assert.equal(s.failedParts, 2);
  assert.equal(s.failures, 3);
  assert.equal(s.passed, 8);
  assert.equal(s.ftpPct, 0.8);
});

test('tallies supply checked counts for imported failure-only registers', () => {
  const recs = [{ id: 't', kind: 'tally', site: 'ELP', area: 'blankets', date: '2025-12-01', checked: 31, failed: 6 }];
  for (let i = 0; i < 6; i++) recs.push(insp({ site: 'ELP', date: '2025-12-01', result: 'fail', countedInTally: true, failures: [fail('Pinning')] }));
  const s = summarise(recs);
  assert.equal(s.checked, 31);
  assert.equal(s.failedParts, 6);
  assert.ok(Math.abs(s.ftpPct - 25 / 31) < 1e-9);
  assert.equal(s.byDay[0].checked, 31);
  assert.equal(s.byWeek[0].week, '2025-W49');
});

test('byMode is sorted desc and minors add up', () => {
  const recs = [insp({ result: 'fail', failures: [fail('Folds', 'Wrong fold size'), fail('Threads', 'Loose threads')] }), insp({ result: 'fail', failures: [fail('Threads', 'Unpicked threads'), fail('Threads', 'Loose threads'), fail('Threads', '')] })];
  const s = summarise(recs);
  assert.deepEqual(s.byMode.map((m) => m.mode), ['Threads', 'Folds']);
  for (const m of s.byMode) assert.equal(m.minors.reduce((a, x) => a + x.count, 0), m.count);
  assert.equal(s.byMode[0].minors[0].minor, 'Loose threads');
});

test('person x mode table uses failure person, else operator', () => {
  const s = summarise([insp({ operator: 'Kyle', result: 'fail', failures: [fail('Insulation', '', 'Op Three'), fail('Threads')] })]);
  assert.equal(s.byPersonMode.cells['Op Three'].Insulation, 1);
  assert.equal(s.byPersonMode.cells.Kyle.Threads, 1);
  assert.equal(s.byPersonMode.totals['Op Three'], 1);
});

test('missing mode reports as Unclassified', () => {
  assert.equal(summarise([insp({ result: 'fail', failures: [fail('')] })]).byMode[0].mode, 'Unclassified');
});

test('deleted records are excluded and date filters are inclusive', () => {
  const recs = [insp({ date: '2026-12-01' }), insp({ date: '2026-12-07' }), insp({ date: '2026-12-08' }), insp({ date: '2026-12-02', deleted: true })];
  assert.equal(filterRecords(recs, { from: '2026-12-01', to: '2026-12-07' }).length, 2);
  assert.equal(filterRecords(recs, {}).length, 3);
  assert.equal(filterRecords(recs, { site: 'ELP' }).length, 0);
  assert.equal(filterRecords([insp({ part: '177-683' }), insp({ stk: '177' }), insp()], { part: '177' }).length, 2);
  assert.equal(filterRecords([insp({ failures: [fail('M', '', 'Ann')] }), insp({ operator: 'Ann' }), insp()], { person: 'Ann' }).length, 2);
});

test('a mode no longer in the settings list still reports under its saved name', () => {
  assert.equal(summarise([insp({ result: 'fail', failures: [fail('Old Mode')] })]).byMode[0].mode, 'Old Mode');
});

test('byCheck, byPart and byShift', () => {
  const s = summarise([insp({ part: 'A', shift: 'B Day', result: 'fail', failures: [fail('Threads', '', '', 'threads')] }), insp({ part: 'A', shift: 'A Day' })]);
  assert.deepEqual(s.byCheck, [{ check: 'threads', count: 1 }]);
  assert.deepEqual(s.byPart, [{ part: 'A', count: 1 }]);
  assert.deepEqual(s.byShift.find((x) => x.shift === 'B Day'), { shift: 'B Day', checked: 1, failedParts: 1 });
});

test('register-only failures without their day total do not count as failed parts', () => {
  const recs = [insp({ site: 'ELP', date: '2025-12-01', result: 'fail', countedInTally: true, operator: 'Ann', failures: [fail('Pinning', '', 'Ann')] })];
  const s = summarise(filterRecords([...recs, { id: 't', kind: 'tally', site: 'ELP', area: 'blankets', date: '2025-12-01', checked: 31, failed: 1 }], { person: 'Ann' }));
  assert.equal(s.checked, 0);
  assert.equal(s.failedParts, 0);
  assert.equal(s.passed, 0);
  assert.equal(s.failures, 1);
  assert.equal(s.byMode[0].mode, 'Pinning');
});

test('daily: byDay has failures and the top failure mode for each day', () => {
  const recs = [
    insp({ date: '2026-12-09' }),
    insp({ date: '2026-12-09', result: 'fail', failures: [fail('Threads'), fail('Threads'), fail('Folds')] }),
    insp({ date: '2026-12-10', result: 'fail', failures: [fail('Pins')] }),
  ];
  const s = summarise(recs);
  const d9 = s.byDay.find((d) => d.date === '2026-12-09'), d10 = s.byDay.find((d) => d.date === '2026-12-10');
  assert.equal(d9.checked, 2); assert.equal(d9.failedParts, 1); assert.equal(d9.failures, 3); assert.equal(d9.topMode, 'Threads');
  assert.equal(d10.failures, 1); assert.equal(d10.topMode, 'Pins');
});

test('daily: Today, Yesterday and One day date ranges', async () => {
  const { rangeDates } = await import('../src/ui/filters.js');
  assert.deepEqual(rangeDates('today', '2026-12-10'), { from: '2026-12-10', to: '2026-12-10' });
  assert.deepEqual(rangeDates('yesterday', '2026-12-10'), { from: '2026-12-09', to: '2026-12-09' });
});
