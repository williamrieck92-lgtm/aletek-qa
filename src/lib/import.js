// One-off import of the old Excel checklists and registers. Works on plain arrays of rows
// ({ sheetName: [[cell, ...], ...] }) so it runs the same in Node tests and the browser.
import { excelSerialToISO, addDays } from './dates.js';
import { stableId } from './ids.js';
import { DEFAULT_CHECKS, DEFAULT_MODES, NO_INITIALS } from './defaults.js';
import { newInspection, setCheck } from './model.js';

export const sheetsFromWorkbook = (wb, utils) => Object.fromEntries(wb.SheetNames.map((n) => [n, utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '' })]));

const BL_CHECK = /^QA Checklist Wk/i, BL_REG = /^QA Register Wk/i;
const FAB_CHECK = /^QA checklist Week/i, FAB_REG = /^QA register Week/i;

export function detectWorkbook(sheets) {
  const names = Object.keys(sheets);
  const head = (n) => (sheets[n][0] || []).map((x) => String(x).trim().toLowerCase());
  const bl = names.find((n) => BL_CHECK.test(n));
  if (bl && head(bl).includes('spf number')) return 'bdb-blankets';
  const fab = names.find((n) => FAB_CHECK.test(n));
  if (fab && head(fab).includes('weld splatter')) return 'bdb-fab';
  const ep = names.find((n) => /^WK/i.test(n));
  if (ep && head(ep)[0] === 'date' && head(ep)[4] === 'failure modes') return 'elp-register';
  return null;
}

const ALIASES = {
  pin: 'Pinning', pining: 'Pinning', pinning: 'Pinning', backstiching: 'Backstitching', fold: 'Folds', pleat: 'Folds',
  cables: 'Cables/Wire', cable: 'Cables/Wire', binding: 'White Tape / Binding', 'white tape': 'White Tape / Binding',
  'top sew': 'Top Sew', material: 'Material', 'sew & cut': 'Sew & Cuts', join: 'Joining', 'sew line': 'Sew Lines', thread: 'Threads',
};
const titleCase = (s) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

export function normaliseMode(raw, area) {
  const s = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (!s) return '';
  const low = s.toLowerCase();
  const known = DEFAULT_MODES[area].find((m) => m.name.toLowerCase() === low);
  if (known) return known.name;
  if (ALIASES[low]) return ALIASES[low];
  return titleCase(s);
}

const text = (v) => (v === false || v === true || v === null || v === undefined ? '' : String(v).trim());
const person = (v) => { const t = text(v); return !t || /^no initials$/i.test(t) ? NO_INITIALS : t; };
const isSerial = (v) => typeof v === 'number' && v > 40000 && v < 80000;
/** Ids come from the row's content (plus how many times that content has appeared in the sheet), not its position,
 *  so inserted rows don't shift ids, next year's "Wk 1" tab doesn't collide, and a copied sheet adds nothing. */
const counter = () => { const seen = new Map(); return (...key) => { const k = key.join('|'); const n = (seen.get(k) || 0) + 1; seen.set(k, n); return stableId(...key, String(n)); }; };

export function parseWorkbook(sheets, { inspector = 'Imported' } = {}) {
  const kind = detectWorkbook(sheets);
  if (!kind) throw new Error("This file doesn't look like one of the QA checklist or register workbooks.");
  const out = { kind, records: [], warnings: [], newModes: [], people: [], counts: { inspections: 0, failures: 0, tallies: 0 } };
  if (kind === 'elp-register') parseElPaso(sheets, out, inspector);
  else parseBundaberg(sheets, out, inspector, kind === 'bdb-blankets' ? 'blankets' : 'fab');
  // The same row in two sheets (a copied tab) has the same id: keep the first.
  const ids = new Set();
  let dupes = 0;
  out.records = out.records.filter((r) => (ids.has(r.id) ? (dupes++, false) : ids.add(r.id)));
  if (dupes) out.warnings.push(`${dupes} rows appear twice in the file (a copied sheet?) and were counted once.`);
  const insp = out.records.filter((r) => r.kind === 'inspection');
  out.counts = { inspections: insp.length, failures: insp.reduce((n, r) => n + r.failures.length, 0), tallies: out.records.length - insp.length };
  const known = new Set(DEFAULT_MODES[out.area].map((m) => m.name));
  out.newModes = [...new Set(insp.flatMap((r) => r.failures.map((f) => f.mode)).filter((m) => m && !known.has(m)))].sort();
  out.people = [...new Set(insp.flatMap((r) => [r.operator, ...r.failures.map((f) => f.person)]).filter((p) => p && p !== NO_INITIALS))].sort();
  return out;
}

function base(site, area, inspector, fields) {
  return { ...newInspection({ site, area, inspector, ...fields }), imported: true, createdBy: 'import', updatedBy: 'import', rev: 1, createdAt: '', updatedAt: '' };
}

function failureFor(id, mode, minor, who, note) {
  return { id, check: '', mode, minor: text(minor), person: person(who), note: text(note), ncr: '', photos: [] };
}

function parseBundaberg(sheets, out, inspector, area) {
  const site = 'BDB';
  out.site = site; out.area = area;
  const checks = DEFAULT_CHECKS[area];
  const [checkRe, regRe] = area === 'blankets' ? [BL_CHECK, BL_REG] : [FAB_CHECK, FAB_REG];
  // column positions in the old workbooks
  const C = area === 'blankets' ? { date: 0, shift: 1, stk: 2, spf: 3, part: 4, person: 5, ftp: 6, first: 7 } : { date: 0, stk: 1, part: 2, ftp: 3, first: 4 };
  const R = area === 'blankets' ? { date: 0, shift: 1, stk: 2, spf: 3, part: 4, issue: 5, person: 6, mode: 7, minor: 8 } : { date: 0, stk: 1, part: 2, issue: 3, person: 4 };
  const byKey = new Map(); // date|stk|part -> inspections
  const dates = [];

  for (const [name, rows] of Object.entries(sheets)) {
    if (!checkRe.test(name)) continue;
    const idOf = counter();
    rows.forEach((r, i) => {
      if (i === 0 || !isSerial(r[C.date]) || !text(r[C.stk])) return;
      const ftp = text(r[C.ftp]).toLowerCase();
      const failRow = ftp === 'fail';
      let insp = base(site, area, inspector, {
        date: excelSerialToISO(r[C.date]), shift: C.shift != null ? text(r[C.shift]) : '', stk: text(r[C.stk]),
        spf: C.spf != null ? text(r[C.spf]) : '', part: text(r[C.part]), operator: C.person != null ? person(r[C.person]) : '',
      });
      insp.id = idOf(site, area, 'chk', insp.date, insp.stk, insp.part);
      checks.forEach((c, k) => {
        const ticked = r[C.first + k] === true;
        const v = ticked ? 'pass' : c.optional || !failRow ? 'na' : 'fail';
        insp = setCheck(insp, c.key, v);
      });
      insp.failures = insp.failures.map((f) => ({ ...f, id: stableId(insp.id, 'chk', f.check) }));
      insp.result = failRow || insp.failures.length ? 'fail' : 'pass';
      dates.push(r[C.date]);
      const key = `${insp.date}|${insp.stk}|${insp.part}`;
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(insp);
      out.records.push(insp);
    });
  }

  for (const [name, rows] of Object.entries(sheets)) {
    if (!regRe.test(name)) continue;
    const idOf = counter(), inspIdOf = counter();
    rows.forEach((r, i) => {
      if (i === 0 || !isSerial(r[R.date]) || !text(r[R.part])) return;
      const date = excelSerialToISO(r[R.date]);
      dates.push(r[R.date]);
      const mode = R.mode != null ? normaliseMode(r[R.mode], area) : '';
      const f = failureFor(idOf(site, area, 'reg', date, text(r[R.stk]), text(r[R.part]), mode, text(r[R.issue])), mode, R.minor != null ? r[R.minor] : '', r[R.person], r[R.issue]);
      const cands = byKey.get(`${date}|${text(r[R.stk])}|${text(r[R.part])}`) || [];
      const insp = cands.find((x) => x.result === 'fail' && x.failures.some((y) => !y.fromRegister)) || cands.find((x) => x.result === 'fail');
      if (insp) {
        const slot = insp.failures.find((y) => !y.fromRegister && y.mode === mode) || insp.failures.find((y) => !y.fromRegister);
        if (slot) Object.assign(slot, { ...f, id: slot.id, check: slot.check, mode: mode || slot.mode, fromRegister: true });
        else insp.failures.push({ ...f, fromRegister: true });
        return;
      }
      const n = base(site, area, inspector, {
        date, shift: R.shift != null ? text(r[R.shift]) : '', stk: text(r[R.stk]), spf: R.spf != null ? text(r[R.spf]) : '', part: text(r[R.part]), operator: person(r[R.person]),
      });
      n.id = inspIdOf(site, area, 'regi', date, text(r[R.stk]), text(r[R.part]));
      n.result = 'fail';
      n.failures = [{ ...f, fromRegister: true }];
      out.records.push(n);
    });
  }
  for (const r of out.records) for (const f of r.failures) delete f.fromRegister;

  if (dates.length) {
    const sorted = [...dates].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    for (const d of new Set(dates)) if (Math.abs(d - median) > 45) out.warnings.push(`A row is dated ${excelSerialToISO(d)}, far from the rest of the file (around ${excelSerialToISO(median)}). Check the date in Excel.`);
  }
}

const weekdayAfter = (date) => { let d = addDays(date, 1); while ([0, 6].includes(new Date(d + 'T00:00:00Z').getUTCDay())) d = addDays(d, 1); return d; };

function parseElPaso(sheets, out, inspector) {
  const site = 'ELP', area = 'blankets';
  out.site = site; out.area = area;
  const seenDates = new Set();
  for (const [name, rows] of Object.entries(sheets)) {
    if (/^sample/i.test(name) || !/^WK/i.test(name)) continue;
    const firstDate = rows.slice(1).find((r) => isSerial(r[0]))?.[0];
    if (firstDate && seenDates.has(excelSerialToISO(firstDate))) { out.warnings.push(`Sheet "${name}" skipped: its dates are already in another sheet (looks like a copy).`); continue; }
    const sheetDates = new Set();
    const idOf = counter();
    let lastDate = null, lastTally = null, failSinceTally = false;
    rows.forEach((r, i) => {
      if (i === 0) return;
      if (isSerial(r[0]) && (text(r[1]) || text(r[2]))) {
        lastDate = excelSerialToISO(r[0]); failSinceTally = true; sheetDates.add(lastDate);
        return void out.records.push(elpFailure(idOf, lastDate, r, inspector));
      }
      if (r[0] === '' && typeof r[1] === 'number' && r[1] <= 1) {
        const nums = r.slice(2).filter((v) => typeof v === 'number');
        if (nums.length < 2) return;
        const date = failSinceTally || !lastTally ? lastDate : weekdayAfter(lastTally);
        if (!date) return;
        failSinceTally = false; lastTally = date; sheetDates.add(date);
        out.records.push({ id: stableId(site, 'tally', date), kind: 'tally', site, area, date, checked: nums[1], failed: nums[0], imported: true, rev: 1, deleted: false });
        return;
      }
      if (r[0] === '' && text(r[2]) && lastDate) out.records.push(elpFailure(idOf, lastDate, r, inspector));
    });
    for (const d of sheetDates) seenDates.add(d);
  }
}

function elpFailure(idOf, date, r, inspector) {
  const insp = base('ELP', 'blankets', inspector, { date, part: text(r[1]), operator: person(r[3]) });
  insp.id = idOf('ELP', 'blankets', date, text(r[1]), text(r[2]), text(r[3]), text(r[4]));
  insp.result = 'fail';
  insp.countedInTally = true;
  insp.failures = [failureFor(stableId(insp.id, 'f'), normaliseMode(r[4], 'blankets'), '', r[3], r[2])];
  if (!text(r[3])) insp.failures[0].person = NO_INITIALS;
  return insp;
}
