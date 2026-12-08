import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import XLSX from 'xlsx';
import { detectWorkbook, parseWorkbook, normaliseMode, sheetsFromWorkbook } from '../src/lib/import.js';

const BL_HEAD = ['Date', 'Shift', 'STK Number', 'SPF Number', 'Part Number', 'Person Responsible', 'First Time Pass', 'Folds', 'Fold Size', 'Sew &Cuts', 'Top Sew', 'Panel size', 'Pins', 'Insulation', 'Backstitching', 'Threads', 'Joins (if applicable)', 'Sew lines (if Applicable', 'Cables (if applicable', 'Binding Tape (if applicable)', 'Etching', 'Material Quality'];
const T = true;
// Threads (index 8 of the checks) unticked, joins/cables/binding unticked, sew lines ticked
const blRow = (part, ftp, threads = T) => [46356, 'A Day', 125330, 205, part, 'Tamika Cross', ftp, T, T, T, T, T, T, T, T, threads, '', T, '', '', T, T];
const blankets = () => ({
  'QA Checklist Wk 1': [BL_HEAD, blRow('177-683', 'Fail', ''), blRow('142-808', 'Pass'), [46356, 'A Day', false, false, false, false, false, ...Array(15).fill(false)]],
  'QA Register Wk 1': [['Date', 'Shift', 'STK Number', 'SPF Number', 'Part Number', 'Issue', 'Person responsible', 'Failure Modes', 'Minor Failure Modes'],
    [46356, 'A Day', 125330, 205, '177-683', 'Threads', 'No Initials', 'Threads', 'Loose threads', '', 'Amber'],
    [46356, 'A Day', 125330, 205, '999-999', 'Insul not pushed in', 'Kyle', 'Insulation', '', ''],
    [46085, 'Combined', 126126, 106, '140-746B', 'Insul not pushed in', 'Kyle', 'Insulation', '', ''],
    ['', 0.85, '', '', '', '', '', '', '', 6]],
});
const elpaso = () => ({
  sample: [['Date', 'Part Number', 'Issue', 'Person responsible', 'Failure Modes']],
  WK49: [['Date', 'Part Number', 'Issue', 'Person responsible', 'Failure Modes'],
    ...Array.from({ length: 6 }, () => [45992, '100-159', 'Missing Pin', 'Salvador Rico', 'Pinning', '', '', '', '', 'Returns']),
    ['', 0.8064516129032258, '', '', '', '', 6, 31, '', ''],
    [45993, '100-262', 'Binding not sewn down', '', '', '', '', '', '', ''],
    ['', '', 'Multiple Threads', '', 'threads'],
    ['', 0.9, '', '', '', '', 2, 20, '', ''],
    ['', 1, '', '', '', '', 0, 40, '', '']],
});
const opts = { inspector: 'Imported' };

test('detects the three workbook kinds', () => {
  assert.equal(detectWorkbook(blankets()), 'bdb-blankets');
  assert.equal(detectWorkbook(elpaso()), 'elp-register');
  assert.equal(detectWorkbook({ 'QA checklist Week 1': [['Date', 'STK Number', 'Part Number', 'First Time Pass', 'Weld Splatter']] }), 'bdb-fab');
  assert.equal(detectWorkbook({ Sheet1: [['x']] }), null);
});

test('blanket checklist rows: unticked core check on a Fail row is a fail, unticked optional is N/A', () => {
  const r = parseWorkbook(blankets(), opts);
  const a = r.records.find((x) => x.part === '177-683');
  assert.equal(a.checks.threads, 'fail');
  assert.equal(a.checks.joins, 'na');
  assert.equal(a.checks.sewLines, 'pass');
  assert.equal(a.result, 'fail');
  assert.equal(a.stk, '125330');
  assert.equal(a.date, '2026-11-30');
  assert.equal(a.imported, true);
  assert.equal(r.records.find((x) => x.part === '142-808').result, 'pass');
});

test('register rows attach to the matching inspection, else make a failed inspection', () => {
  const r = parseWorkbook(blankets(), opts);
  const a = r.records.find((x) => x.part === '177-683');
  assert.equal(a.failures.length, 1);
  assert.equal(a.failures[0].mode, 'Threads');
  assert.equal(a.failures[0].minor, 'Loose threads');
  assert.equal(a.failures[0].person, 'No initials');
  assert.equal(a.failures[0].note, 'Threads');
  const b = r.records.find((x) => x.part === '999-999');
  assert.equal(b.result, 'fail');
  assert.equal(b.failures[0].mode, 'Insulation');
  assert.equal(r.records.filter((x) => x.kind === 'inspection').length, 4); // 2 checklist + 2 unmatched register rows
});

test('all-false template rows are skipped and odd dates are warned about', () => {
  const r = parseWorkbook(blankets(), opts);
  assert.ok(!r.records.some((x) => x.stk === 'false' || x.stk === ''));
  assert.ok(r.warnings.some((w) => w.includes('2026-03-04')));
});

test('El Paso register: failure rows become inspections and daily totals become tallies', () => {
  const r = parseWorkbook(elpaso(), opts);
  const fails = r.records.filter((x) => x.kind === 'inspection');
  assert.equal(fails.length, 8);
  assert.ok(fails.every((x) => x.site === 'ELP' && x.countedInTally && x.result === 'fail'));
  const tallies = r.records.filter((x) => x.kind === 'tally');
  assert.deepEqual(tallies.map((t) => [t.date, t.checked, t.failed]), [['2025-12-01', 31, 6], ['2025-12-02', 20, 2], ['2025-12-03', 40, 0]]);
  const dateless = fails.find((x) => x.failures[0].note === 'Multiple Threads');
  assert.equal(dateless.date, '2025-12-02');
  assert.equal(dateless.failures[0].mode, 'Threads');
  assert.equal(r.counts.tallies, 3);
});

test('normaliseMode fixes case, spelling and aliases', () => {
  assert.equal(normaliseMode('PIning', 'blankets'), 'Pinning');
  assert.equal(normaliseMode('top sew ', 'blankets'), 'Top Sew');
  assert.equal(normaliseMode('Backstiching', 'blankets'), 'Backstitching');
  assert.equal(normaliseMode('PLeat', 'blankets'), 'Folds');
  assert.equal(normaliseMode('Cables', 'blankets'), 'Cables/Wire');
  assert.equal(normaliseMode('white tape', 'blankets'), 'White Tape / Binding');
  assert.equal(normaliseMode('Bartack ', 'blankets'), 'Bartack');
  assert.equal(normaliseMode('', 'blankets'), '');
});

test('unknown modes are listed as new', () => {
  const s = elpaso(); s.WK49.push([45994, '1', 'x', 'y', 'Bartack ']);
  assert.deepEqual(parseWorkbook(s, opts).newModes, ['Bartack']);
});

test('importing the same workbook twice gives the same ids', () => {
  const ids = (s) => parseWorkbook(s, opts).records.map((x) => [x.id, ...(x.failures || []).map((f) => f.id)]).flat().sort();
  assert.deepEqual(ids(blankets()), ids(blankets()));
  assert.deepEqual(ids(elpaso()), ids(elpaso()));
});

const FIX = process.env.QA_FIXTURES;
const load = (name) => sheetsFromWorkbook(XLSX.readFile(path.join(FIX, name)), XLSX.utils);
test('real files (QA_FIXTURES)', { skip: !FIX || !fs.existsSync(path.join(FIX || '.', 'Register.xlsx')) }, () => {
  const ep = parseWorkbook(load('Register.xlsx'), opts);
  const epFails = ep.records.filter((x) => x.kind === 'inspection');
  assert.ok(epFails.length >= 764 && epFails.length <= 821, `El Paso failures ${epFails.length}`);
  assert.equal(new Set(ep.records.map((x) => x.id)).size, ep.records.length);
  const bl = parseWorkbook(load('12. December QA Checklist and Register Blankets 2026.xlsx'), opts);
  assert.ok(bl.warnings.length >= 1);
  assert.ok(bl.records.filter((x) => x.kind === 'inspection').length >= 269);
  const fab = parseWorkbook(load('12. December Fab QA Checklist and Register - Copy.xlsx'), opts);
  assert.equal(detectWorkbook(load('12. December Fab QA Checklist and Register - Copy.xlsx')), 'bdb-fab');
  assert.ok(fab.records.some((x) => x.part === '2300-034' && x.result === 'fail' && x.failures.some((f) => f.note.includes('jig'))));
});

test('ids come from the row content: an inserted row or a reused sheet name does not shift or collide', () => {
  const ids = (s) => new Map(parseWorkbook(s, opts).records.filter((r) => r.kind === 'inspection').map((r) => [r.part, r.id]));
  const base = blankets();
  const shifted = blankets();
  shifted['QA Checklist Wk 1'].splice(1, 0, blRow('000-001', 'Pass'));
  const a = ids(base), b = ids(shifted);
  assert.equal(a.get('142-808'), b.get('142-808'));
  assert.equal(a.get('177-683'), b.get('177-683'));
  const nextYear = blankets();
  nextYear['QA Checklist Wk 1'][1][0] += 364; nextYear['QA Checklist Wk 1'][2][0] += 364;
  assert.notEqual(ids(nextYear).get('142-808'), a.get('142-808'));
});

test('El Paso: a copied sheet adds no duplicate failures', () => {
  const s = elpaso();
  s['WK49 (2)'] = structuredClone(s.WK49);
  const r = parseWorkbook(s, opts);
  assert.equal(r.records.filter((x) => x.kind === 'inspection').length, 8);
});
