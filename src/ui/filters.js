// Filter bar shared by Register and Reports. The chosen filters stay while you move between the two.
import { h, field, selectEl, suggestInput } from './dom.js';
import { SITES, AREAS } from '../lib/defaults.js';
import { todayISO, addDays } from '../lib/dates.js';

const RANGES = [['today', 'Today'], ['yesterday', 'Yesterday'], ['day', 'One day'], ['week', 'This week'], ['lastweek', 'Last week'], ['month', 'This month'], ['lastmonth', 'Last month'], ['3months', 'Last 3 months'], ['year', 'This year'], ['all', 'All time'], ['custom', 'Choose dates…']];

export function rangeDates(range, today = todayISO()) {
  const [y, m] = today.split('-').map(Number);
  const dow = (new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7; // Mon = 0
  const mon = addDays(today, -dow);
  const pad = (n) => String(n).padStart(2, '0');
  const monthStart = (yy, mm) => `${yy}-${pad(mm)}-01`;
  const lastOfMonth = (yy, mm) => addDays(mm === 12 ? monthStart(yy + 1, 1) : monthStart(yy, mm + 1), -1);
  switch (range) {
    case 'today': return { from: today, to: today };
    case 'yesterday': { const d = addDays(today, -1); return { from: d, to: d }; }
    case 'week': return { from: mon, to: addDays(mon, 6) };
    case 'lastweek': return { from: addDays(mon, -7), to: addDays(mon, -1) };
    case 'month': return { from: monthStart(y, m), to: lastOfMonth(y, m) };
    case 'lastmonth': { const [py, pm] = m === 1 ? [y - 1, 12] : [y, m - 1]; return { from: monthStart(py, pm), to: lastOfMonth(py, pm) }; }
    case '3months': return { from: addDays(today, -91), to: today };
    case 'year': return { from: `${y}-01-01`, to: `${y}-12-31` };
    default: return { from: '', to: '' };
  }
}

export function currentFilters(ctx) {
  ctx.filters ??= { range: 'month', site: ctx.prefs.site, area: ctx.prefs.area, shift: '', person: '', part: '', result: '', from: '', to: '' };
  const f = ctx.filters;
  const r = f.range === 'custom' ? { from: f.from, to: f.to } : f.range === 'day' ? { from: f.day || todayISO(), to: f.day || todayISO() } : rangeDates(f.range);
  return { site: f.site, area: f.area, shift: f.shift, person: f.person, part: f.part, result: f.result, from: r.from, to: r.to };
}

export function filterBar(ctx, onChange, { people = [], shifts = [], showResult = false } = {}) {
  currentFilters(ctx);
  const f = ctx.filters;
  const set = (k) => (e) => { f[k] = e.target.value; if (k === 'range') { custom.classList.toggle('hidden', f.range !== 'custom'); one.classList.toggle('hidden', f.range !== 'day'); if (f.range === 'day' && !f.day) { f.day = todayISO(); dayIn.value = f.day; } } onChange(); };
  const dayIn = h('input', { type: 'date', value: f.day || todayISO(), 'aria-label': 'Day', onchange: set('day') });
  const one = h('div', { class: 'row' + (f.range === 'day' ? '' : ' hidden') }, field('Day', dayIn));
  const from = h('input', { type: 'date', value: f.from, onchange: set('from') });
  const to = h('input', { type: 'date', value: f.to, onchange: set('to') });
  const custom = h('div', { class: 'row' + (f.range === 'custom' ? '' : ' hidden'), style: { flex: '2' } }, field('From', from), field('To', to));
  const [person, list] = suggestInput(people, { value: f.person, placeholder: 'Anyone', onchange: set('person') });
  const part = h('input', { value: f.part, placeholder: 'Part or STK', type: 'search', onchange: set('part') });
  let t; part.addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => set('part')(e), 350); });
  return h('div', { class: 'card noprint' }, h('div', { class: 'row' },
    field('Dates', selectEl(RANGES, f.range, { onchange: set('range') })),
    custom, one,
    field('Site', selectEl([['', 'All sites'], ...SITES.map((s) => [s.code, s.name])], f.site, { onchange: set('site') })),
    field('Area', selectEl([['', 'All areas'], ...AREAS.map((a) => [a.code, a.name])], f.area, { onchange: set('area') })),
    field('Shift', selectEl([['', 'Any shift'], ...shifts], f.shift, { onchange: set('shift') })),
    field('Person', person), list,
    field('Part / STK', part),
    showResult ? field('Result', selectEl([['', 'Any'], ['pass', 'Pass'], ['fail', 'Fail'], ['nomode', 'Needs a failure mode']], f.result, { onchange: set('result') })) : null));
}

/** People and shift names seen in the records (so filters offer what's actually there). */
export function namesIn(records) {
  const people = new Set(), shifts = new Set();
  for (const r of records) {
    if (r.kind !== 'inspection') continue;
    if (r.operator) people.add(r.operator);
    for (const x of r.failures) if (x.person) people.add(x.person);
    if (r.shift) shifts.add(r.shift);
  }
  return { people: [...people].sort(), shifts: [...shifts].sort() };
}
