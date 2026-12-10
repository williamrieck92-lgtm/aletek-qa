// Reporting maths. Groups by the strings saved on each record, never by the current settings lists,
// so renaming a mode or person later doesn't rewrite history.
import { isoWeek } from './dates.js';
import { NO_INITIALS } from './defaults.js';

const has = (s, q) => String(s || '').toLowerCase().includes(String(q).toLowerCase());

export function filterRecords(records, f = {}) {
  return records.filter((r) => {
    if (r.deleted || (r.kind !== 'inspection' && r.kind !== 'tally')) return false;
    if (f.site && r.site !== f.site) return false;
    if (f.area && r.area !== f.area) return false;
    if (f.from && r.date < f.from) return false;
    if (f.to && r.date > f.to) return false;
    if (r.kind === 'tally') return !f.shift && !f.person && !f.part && !f.result; // day totals can't be split further
    if (f.shift && r.shift !== f.shift) return false;
    if (f.part && !has(r.part, f.part) && !has(r.stk, f.part)) return false;
    if (f.person && r.operator !== f.person && !r.failures.some((x) => x.person === f.person)) return false;
    if (f.result === 'pass' && r.result !== 'pass') return false;
    if (f.result === 'fail' && r.result !== 'fail') return false;
    if (f.result === 'nomode' && !r.failures.some((x) => !x.mode)) return false;
    return true;
  });
}

const bump = (map, key, by = 1) => map.set(key, (map.get(key) || 0) + by);
const sorted = (map, k) => [...map].map(([key, count]) => ({ [k]: key, count })).sort((a, b) => b.count - a.count || String(a[k]).localeCompare(String(b[k])));
const pct = (passed, checked) => (checked ? passed / checked : 0);

export function summarise(records) {
  const day = new Map(); // date -> { checked, failedParts }
  const dayOf = (d) => { if (!day.has(d)) day.set(d, { checked: 0, failedParts: 0, failures: 0 }); return day.get(d); };
  const dayModes = new Map(); // date -> Map(mode -> count)
  const shift = new Map();
  const modes = new Map(); const minors = new Map();
  const checks = new Map(); const parts = new Map();
  const cells = {}; const totals = {}; const modeSet = new Set();
  let checked = 0, failedParts = 0, failures = 0;
  // Register-only failures (El Paso) count as failed parts only with their day's total, or FTP would go below zero.
  const tallied = new Set(records.filter((r) => r.kind === 'tally' && !r.deleted).map((r) => `${r.site}|${r.area}|${r.date}`));

  for (const r of records) {
    if (r.deleted) continue;
    if (r.kind === 'tally') { checked += r.checked; dayOf(r.date).checked += r.checked; continue; }
    if (r.kind !== 'inspection') continue;
    for (const f of r.failures) {
      failures++;
      const mode = f.mode || 'Unclassified';
      if (r.date) { dayOf(r.date).failures++; if (!dayModes.has(r.date)) dayModes.set(r.date, new Map()); bump(dayModes.get(r.date), mode); }
      bump(modes, mode);
      if (!minors.has(mode)) minors.set(mode, new Map());
      bump(minors.get(mode), f.minor || '(not given)');
      if (f.check) bump(checks, f.check);
      const person = f.person || r.operator || NO_INITIALS;
      cells[person] = cells[person] || {};
      cells[person][mode] = (cells[person][mode] || 0) + 1;
      totals[person] = (totals[person] || 0) + 1;
      modeSet.add(mode);
    }
    if (!r.firstTime) continue;
    if (r.countedInTally && !tallied.has(`${r.site}|${r.area}|${r.date}`)) continue;
    const failed = r.result === 'fail';
    if (failed) { failedParts++; dayOf(r.date).failedParts++; if (r.part) bump(parts, r.part); }
    if (!r.countedInTally) { checked++; dayOf(r.date).checked++; }
    const s = r.shift || '(none)';
    if (!shift.has(s)) shift.set(s, { shift: s, checked: 0, failedParts: 0 });
    shift.get(s).checked++;
    if (failed) shift.get(s).failedParts++;
  }

  const byDay = [...day].sort(([a], [b]) => a.localeCompare(b)).map(([date, v]) => ({ date, ...v, topMode: dayModes.has(date) ? sorted(dayModes.get(date), 'mode')[0].mode : '', ftpPct: pct(v.checked - v.failedParts, v.checked) }));
  const week = new Map();
  for (const d of byDay) { const w = isoWeek(d.date); const v = week.get(w) || { checked: 0, failedParts: 0 }; v.checked += d.checked; v.failedParts += d.failedParts; week.set(w, v); }
  const byWeek = [...week].sort(([a], [b]) => a.localeCompare(b)).map(([w, v]) => ({ week: w, ...v, ftpPct: pct(v.checked - v.failedParts, v.checked) }));
  const byMode = sorted(modes, 'mode').map((m) => ({ ...m, minors: sorted(minors.get(m.mode), 'minor') }));
  const people = Object.keys(totals).sort((a, b) => totals[b] - totals[a] || a.localeCompare(b));

  return {
    checked, passed: checked - failedParts, failedParts, failures, ftpPct: pct(checked - failedParts, checked),
    byWeek, byDay, byMode,
    byCheck: sorted(checks, 'check'), byPart: sorted(parts, 'part'), byShift: [...shift.values()],
    byPersonMode: { people, modes: byMode.map((m) => m.mode).filter((m) => modeSet.has(m)), cells, totals },
  };
}
