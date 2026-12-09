// Register: every inspection, newest first, with filters; open one to see photos and history, edit or delete it.
import { h, clear, sheet, confirmBox, promptBox, toast, fmtDate } from './dom.js';
import { filterRecords } from '../lib/stats.js';
import { softDelete } from '../lib/model.js';
import { filterBar, currentFilters, namesIn } from './filters.js';
import { thumbStrip, openPhoto } from './photos.js';
import { SITES, AREAS } from '../lib/defaults.js';

const PAGE = 100;
const siteName = (c) => SITES.find((s) => s.code === c)?.name || c;
const areaName = (c) => AREAS.find((a) => a.code === c)?.name || c;

export async function renderRegister(main, ctx) {
  const all = (await ctx.records()).filter((r) => r.kind === 'inspection');
  const names = namesIn(all);
  const body = h('div');
  let shown = PAGE;

  const paint = () => {
    const rows = filterRecords(all, currentFilters(ctx)).filter((r) => r.kind === 'inspection')
      .sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt).localeCompare(String(a.createdAt)));
    const failed = rows.filter((r) => r.result === 'fail').length;
    clear(body,
      h('div', { class: 'btns', style: { margin: '4px 2px 8px' } }, h("b", {}, `${rows.length} ${rows.length === 1 ? "inspection" : "inspections"} · ${failed} failed`)),
      rows.length ? h('div', { class: 'card tablewrap', style: { padding: '4px 8px' } }, h('table', {},
        h('thead', {}, h('tr', {}, ['Date', 'Shift', 'STK', 'SPF', 'Part', 'Person', 'Result', 'Failure modes', '📷', 'Inspector'].map((t) => h('th', {}, t)))),
        h('tbody', {}, rows.slice(0, shown).map((r) => h('tr', { class: 'click', tabindex: '0', onclick: () => detail(ctx, r), onkeydown: (e) => { if (e.key === 'Enter') detail(ctx, r); } },
          h('td', {}, fmtDate(r.date)), h('td', {}, r.shift), h('td', {}, r.stk), h('td', {}, r.spf), h('td', {}, h('b', {}, r.part)), h('td', {}, r.operator),
          h('td', {}, !r.firstTime ? h('span', { class: 'res re' }, 'Re-check ' + (r.result === 'pass' ? '✓' : '✗')) : h('span', { class: `res ${r.result}` }, r.result === 'pass' ? 'Pass' : 'Fail')),
          h('td', {}, r.failures.map((f) => h('span', { class: 'tag' }, f.mode || 'No mode'))),
          h('td', {}, r.photos?.length || ''), h('td', { class: 'small mut' }, r.inspector)))))) : h('div', { class: 'card mut' }, 'No inspections match these filters.'),
      rows.length > shown ? h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => { shown += PAGE; paint(); } }, `Show more (${rows.length - shown} left)`)) : null);
  };
  clear(main, filterBar(ctx, () => { shown = PAGE; paint(); }, { ...names, showResult: true }), body);
  paint();
}

async function detail(ctx, r) {
  const all = (await ctx.records()).filter((x) => x.kind === 'inspection' && !x.deleted);
  const first = r.recheckOf ? all.find((x) => x.id === r.recheckOf) || null : r;
  const log = first ? [first, ...all.filter((x) => x.recheckOf === first.id).sort((a, b) => String(a.createdAt || a.date).localeCompare(String(b.createdAt || b.date)))] : [r];
  const checks = Object.entries(r.checks || {});
  const lbl = (k) => r.checkInfo?.[k]?.label || k;
  const content = h('div', {},
    h('p', {}, h('span', { class: `res ${r.result}` }, r.result === 'pass' ? 'Pass' : 'Fail'), ' ', !r.firstTime ? h('span', { class: 'res re' }, 'Re-check after rework') : null, ' ', r.imported ? h('span', { class: 'tag' }, 'Imported from Excel') : null, r.countedInTally ? h('span', { class: 'tag' }, 'Register only (no checklist)') : null),
    h('table', {}, h('tbody', {}, [
      ['Site / area', `${siteName(r.site)} · ${areaName(r.area)}`], ['Date', fmtDate(r.date)], ['Shift', r.shift], ['STK', r.stk], ['SPF', r.spf], ['Part', r.part],
      ['Person responsible', r.operator], ['Inspector', r.inspector], ['Notes', r.notes],
    ].filter(([, v]) => v).map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', {}, v))))),
    checks.length && !r.countedInTally ? h('p', {}, h('b', {}, 'Checks: '), checks.map(([k, v]) => h('span', { class: 'tag', style: v === 'fail' ? { background: 'var(--failbg)', color: 'var(--fail)', fontWeight: 700 } : {} }, `${v === 'pass' ? '✓' : v === 'fail' ? '✗' : '–'} ${lbl(k)}`))) : null,
    // one log for the part: the first inspection with its fault photos, then each re-check after rework with its photos
    log.length > 1 ? h('div', {}, h('h2', { style: { margin: '14px 0 6px' } }, 'Part log'), log.map((x) => h('div', {
      class: 'card', 'data-test': x.firstTime ? 'linked-failure' : 'linked-rework', style: { padding: '10px 12px', marginBottom: '8px', outline: x.id === r.id ? '2px solid var(--line)' : '' } },
      h('h3', { style: { margin: '0 0 6px' } }, `${x.firstTime ? 'First inspection' : 'Re-check after rework'} – ${x.result === 'pass' ? 'Pass' : 'Fail'}`, h('span', { class: 'mut small' }, `  ${fmtDate(x.date)} · ${x.inspector || ''}`)),
      failureBlocks(ctx, x), partPhotos(ctx, x)))) : h('div', {}, failureBlocks(ctx, r), partPhotos(ctx, r)),
    r.history?.length ? h('details', { style: { marginTop: '10px' } }, h('summary', {}, `History (${r.history.length})`),
      h('ul', { class: 'small' }, r.history.map((x) => h('li', {}, `${new Date(x.at).toLocaleString()} – ${x.by}: ${x.what}${x.other ? ` (the other version had notes "${x.other.notes || ''}", result ${x.other.result})` : ''}`)))) : null);
  const d = sheet(`Part ${r.part}`, content, {
    wide: true, actions: r.deleted ? [] : [
      h('button', { class: 'btn', onclick: async () => {
        const reason = await promptBox('Delete this inspection', 'Why is it being deleted?', { ok: 'Delete' });
        if (!reason) return;
        await ctx.repo.save(softDelete(r, reason, ctx.user()));
        d.close(); toast('Deleted');
      } }, 'Delete'),
      h('button', { class: 'btn dark', onclick: async () => {
        if (r.imported && !(await confirmBox('This was imported from Excel. Edit it anyway?', { ok: 'Edit' }))) return;
        d.close(); location.hash = `#inspect?id=${r.id}`;
      } }, 'Edit'),
    ],
  });
}

function failureBlocks(ctx, r) {
  const lbl = (k) => r.checkInfo?.[k]?.label || k;
  return r.failures.map((f) => h('div', { class: 'failpanel' },
    h('h3', {}, `✗ ${f.mode || 'No failure mode'}${f.minor ? ' – ' + f.minor : ''}`),
    h('p', { style: { margin: '4px 0' } }, [f.check ? `Check: ${lbl(f.check)}` : '', f.person ? `Person: ${f.person}` : '', f.ncr ? `NCR: ${f.ncr}` : ''].filter(Boolean).join(' · ')),
    f.note ? h('p', { style: { margin: '4px 0' } }, f.note) : null,
    thumbStrip((r.photos || []).filter((p) => p.failureId === f.id), { onOpen: (p) => openPhoto(ctx, r, p.key) })));
}

function partPhotos(ctx, r) {
  const ph = (r.photos || []).filter((p) => !p.failureId);
  return ph.length ? h('div', {}, h('h3', {}, r.firstTime ? 'Photos of the part' : 'Photos after rework'), thumbStrip(ph, { onOpen: (p) => openPhoto(ctx, r, p.key) })) : null;
}
