// Settings → Import: read one of the old Excel workbooks, preview what it holds, then add it to the register.
import { h, clear, toast, loadScript } from './dom.js';
import { parseWorkbook, sheetsFromWorkbook } from '../lib/import.js';
import { settingsId } from '../lib/defaults.js';

export function importCard(ctx) {
  const out = h('div');
  const input = h('input', { type: 'file', accept: '.xlsx,.xlsm,.xls', class: 'photoin', 'data-test': 'import-file', onchange: () => read(input.files[0]) });
  async function read(file) {
    input.value = '';
    if (!file) return;
    clear(out, h('p', { class: 'mut' }, `Reading ${file.name}…`));
    try {
      await loadScript('vendor/xlsx.full.min.js');
      const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const res = parseWorkbook(sheetsFromWorkbook(wb, window.XLSX.utils), { inspector: 'Imported' });
      const have = new Set((await ctx.repo.all()).map((r) => r.id));
      const fresh = res.records.filter((r) => !have.has(r.id));
      const what = { 'bdb-blankets': 'Bundaberg blankets checklist and register', 'bdb-fab': 'Bundaberg fabrication checklist and register', 'elp-register': 'El Paso blankets register' }[res.kind];
      clear(out, h('div', { class: 'banner' },
        h('p', { style: { marginTop: 0 } }, h('b', {}, file.name), ` – ${what}`),
        h('ul', {},
          h('li', {}, `${res.counts.inspections} inspections with ${res.counts.failures} failures`),
          res.counts.tallies ? h('li', {}, `${res.counts.tallies} daily totals (parts checked per day)`) : null,
          h('li', {}, `${res.people.length} names for the people list`),
          res.newModes.length ? h('li', {}, `New failure modes to add: ${res.newModes.join(', ')}`) : null,
          h('li', {}, fresh.length === res.records.length ? 'None of it is in the app yet.' : `${res.records.length - fresh.length} already imported (skipped), ${fresh.length} new.`)),
        res.warnings.length ? h('div', {}, h('b', {}, 'Please check:'), h('ul', {}, res.warnings.map((w) => h('li', {}, w)))) : null,
        h('div', { class: 'btns' },
          h('button', { class: 'btn', onclick: () => clear(out) }, 'Cancel'),
          h('button', { class: 'btn pri', 'data-test': 'import-go', disabled: !fresh.length, onclick: async (e) => {
            e.target.disabled = true;
            await ctx.repo.saveMany(fresh);
            const s = await ctx.settingsFor(res.site, res.area);
            const known = new Set(s.people.map((p) => p.name));
            const modes = new Set(s.modes.map((m) => m.name));
            const next = { ...s, id: settingsId(res.site, res.area),
              people: [...s.people, ...res.people.filter((p) => !known.has(p)).map((name) => ({ name, active: true }))],
              modes: [...s.modes, ...res.newModes.filter((m) => !modes.has(m)).map((name) => ({ name, active: true, minors: [] }))] };
            await ctx.saveSettings(next, `Imported ${file.name}`);
            clear(out, h('p', {}, `✓ Imported ${fresh.length} records from ${file.name}. They will upload in the background.`));
            toast('Import finished');
          } }, fresh.length ? `Import ${fresh.length} records` : 'Nothing new to import'))));
    } catch (e) { clear(out, h('p', { class: 'banner' }, e.message)); }
  }
  return h('div', { class: 'card' }, h('h2', {}, 'Import from the old Excel files'),
    h('p', { class: 'mut' }, 'Choose a QA checklist and register workbook (Bundaberg blankets, Bundaberg fabrication or the El Paso register). You see what is in it before anything is added. Importing the same file twice adds nothing.'),
    h('button', { class: 'btn dark', onclick: () => input.click() }, 'Choose Excel file…'), input, out);
}
