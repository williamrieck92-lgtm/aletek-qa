import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isoWeek, excelSerialToISO } from '../src/lib/dates.js';
import { stableId, uuid } from '../src/lib/ids.js';
import { DEFAULT_CHECKS, DEFAULT_MODES, defaultSettings, AREAS_BY_SITE } from '../src/lib/defaults.js';
import { newInspection, cycleCheck, finalise, makeRecheck, softDelete } from '../src/lib/model.js';

const user = { id: 'u1', name: 'Tester' };
const blanket = () => newInspection({ site: 'BDB', area: 'blankets', date: '2026-12-08', shift: 'A Day', stk: '125330', spf: '205', part: '177-683', operator: 'Tamika Cross', inspector: 'QC' });

test('isoWeek uses ISO 8601 weeks', () => {
  assert.equal(isoWeek('2026-12-07'), '2026-W50');
  assert.equal(isoWeek('2026-01-01'), '2026-W01');
  assert.equal(isoWeek('2027-01-01'), '2026-W53');
});

test('excelSerialToISO converts Excel day numbers', () => {
  assert.equal(excelSerialToISO(45992), '2025-12-01');
  assert.equal(excelSerialToISO(46356), '2026-11-30');
});

test('stableId is deterministic and uuid-shaped', () => {
  assert.equal(stableId('a', 'b'), stableId('a', 'b'));
  assert.notEqual(stableId('a', 'b'), stableId('a', 'c'));
  assert.match(stableId('a', 'b'), /^[0-9a-f-]{36}$/);
  assert.notEqual(uuid(), uuid());
});

test('default check lists match the workbooks', () => {
  assert.equal(DEFAULT_CHECKS.blankets.length, 15);
  assert.deepEqual(DEFAULT_CHECKS.blankets.filter((c) => c.optional).map((c) => c.label), ['Joins', 'Sew lines', 'Cables', 'Binding tape']);
  assert.equal(DEFAULT_CHECKS.fab.length, 13);
  assert.deepEqual(DEFAULT_CHECKS.fab.filter((c) => c.optional).map((c) => c.label), ['Pickle', 'Anti-seize']);
  for (const area of ['blankets', 'fab']) for (const c of DEFAULT_CHECKS[area]) assert.ok(DEFAULT_MODES[area].some((m) => m.name === c.mode), `${area} ${c.key} mode ${c.mode}`);
  assert.deepEqual(AREAS_BY_SITE.ELP, ['blankets']);
  assert.equal(defaultSettings('BDB', 'fab').checks.length, 13);
});

test('newInspection starts core checks as pass and optional ones as N/A', () => {
  const i = blanket();
  const v = Object.values(i.checks);
  assert.equal(v.filter((x) => x === 'pass').length, 11);
  assert.equal(v.filter((x) => x === 'na').length, 4);
  assert.equal(i.failures.length, 0);
  assert.equal(i.firstTime, true);
  assert.equal(i.kind, 'inspection');
});

test('cycleCheck adds a failure on fail and removes it after', () => {
  let i = cycleCheck(blanket(), 'insulation');
  assert.equal(i.checks.insulation, 'fail');
  assert.equal(i.failures.length, 1);
  assert.equal(i.failures[0].mode, 'Insulation');
  assert.equal(i.failures[0].person, 'Tamika Cross');
  i = cycleCheck(i, 'insulation');
  assert.equal(i.checks.insulation, 'na');
  assert.equal(i.failures.length, 0);
  i = cycleCheck(i, 'insulation');
  assert.equal(i.checks.insulation, 'pass');
});

test('finalise sets result and bumps rev', () => {
  const f = finalise(cycleCheck(blanket(), 'threads'), user);
  assert.equal(f.result, 'fail');
  assert.equal(f.rev, 1);
  assert.equal(f.updatedBy, 'u1');
  assert.equal(finalise(blanket(), user).result, 'pass');
});

test('makeRecheck links back and is not first time', () => {
  const failed = finalise(cycleCheck(blanket(), 'threads'), user);
  const r = makeRecheck(failed, user);
  assert.equal(r.firstTime, false);
  assert.equal(r.recheckOf, failed.id);
  assert.notEqual(r.id, failed.id);
  assert.equal(r.stk, '125330');
  assert.equal(r.failures.length, 0);
});

test('softDelete marks deleted with a reason', () => {
  const d = softDelete(finalise(blanket(), user), 'duplicate', user);
  assert.equal(d.deleted, true);
  assert.equal(d.deletedReason, 'duplicate');
  assert.equal(d.rev, 2);
});
