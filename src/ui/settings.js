// Settings: this device, lists for the current site and area (checks, failure modes, people, shifts), import, backup.
import { h, clear, field, selectEl, toast, promptBox, confirmBox } from './dom.js';
import { SITES, AREAS, AREAS_BY_SITE, NO_INITIALS } from '../lib/defaults.js';
import { pickInspector, setPasswordScreen } from './signin.js';
import { importCard } from './importer.js';
import { exportBackup } from '../export/backup.js';
import { rolesCard, templateCard } from './settings-jobs.js';

export async function renderSettings(main, ctx) {
  const { site, area } = ctx.prefs;
  let s = await ctx.settingsFor(site, area);
  const siteN = SITES.find((x) => x.code === site).name, areaN = AREAS.find((x) => x.code === area).name;
  // change(latest) is applied to the newest copy of the lists, so another device's change made meanwhile isn't lost
  const save = async (change, what) => { s = await ctx.saveSettings(change(await ctx.settingsFor(site, area)), what); toast('Saved'); renderSettings(main, ctx); };
  const email = await ctx.api.email();
  const uid = await ctx.api.userId();
  const profile = uid ? await ctx.repo.get(`profile:${uid}`) : null;

  // --- lists
  const onOff = (item, label, onToggle) => h('button', { class: 'btn', style: { minWidth: '92px' }, 'aria-label': `${label}: ${item.active === false ? 'off' : 'on'}`, onclick: onToggle }, item.active === false ? 'Turn on' : 'Turn off');
  const rename = async (current, kind) => promptBox(`Rename ${kind}`, 'New name', { value: current, ok: 'Rename' });
  const move = (arr, i, d) => { const a = [...arr]; const j = i + d; if (j < 0 || j >= a.length) return a; [a[i], a[j]] = [a[j], a[i]]; return a; };
  const rowStyle = (on) => ({ opacity: on === false ? 0.55 : 1 });

  const checks = h('div', {}, s.checks.map((c, i) => h('div', { class: 'row', style: { ...rowStyle(c.active), alignItems: 'center', marginBottom: '6px' } },
    h('div', { style: { flex: 2, fontWeight: 600 } }, c.label, c.optional ? h('span', { class: 'tag' }, 'if applicable') : null),
    h('div', { style: { flex: 2 } }, selectEl(s.modes.map((m) => m.name), c.mode, { 'aria-label': `Failure mode for ${c.label}`, onchange: (e) => save((s) => ({ ...s, checks: s.checks.map((x) => (x.key === c.key ? { ...x, mode: e.target.value } : x)) }), `Check ${c.label} now defaults to ${e.target.value}`) })),
    h('div', { class: 'btns' },
      h('button', { class: 'btn', 'aria-label': `Move ${c.label} up`, onclick: () => save((s) => ({ ...s, checks: move(s.checks, s.checks.findIndex((x) => x.key === c.key), -1) }), `Moved ${c.label}`) }, '↑'),
      h('button', { class: 'btn', 'aria-label': `Move ${c.label} down`, onclick: () => save((s) => ({ ...s, checks: move(s.checks, s.checks.findIndex((x) => x.key === c.key), 1) }), `Moved ${c.label}`) }, '↓'),
      h('button', { class: 'btn', onclick: async () => { const n = await rename(c.label, 'check'); if (n) save((s) => ({ ...s, checks: s.checks.map((x) => (x.key === c.key ? { ...x, label: n } : x)) }), `Renamed check ${c.label} to ${n}`); } }, 'Rename'),
      h('button', { class: 'btn', onclick: () => save((s) => ({ ...s, checks: s.checks.map((x) => (x.key === c.key ? { ...x, optional: !x.optional } : x)) }), `${c.label}: if applicable ${c.optional ? 'off' : 'on'}`) }, c.optional ? 'Always' : 'If applicable'),
      onOff(c, c.label, () => save((s) => ({ ...s, checks: s.checks.map((x) => (x.key === c.key ? { ...x, active: x.active === false } : x)) }), `Check ${c.label} turned ${c.active === false ? 'on' : 'off'}`))))));
  const addCheck = h('button', { class: 'btn dark', onclick: async () => {
    const n = await promptBox('Add a check', 'Check name', { ok: 'Add' }); if (!n) return;
    const key = n.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 20) + Math.random().toString(36).slice(2, 5);
    save((s) => ({ ...s, checks: [...s.checks, { key, label: n, mode: s.modes[0]?.name || '', optional: false, active: true }] }), `Added check ${n}`);
  } }, '+ Add check');

  const modes = h('div', {}, s.modes.map((m, i) => h('details', { class: 'card', style: { ...rowStyle(m.active), padding: '8px 12px', marginBottom: '6px' } },
    h('summary', { style: { fontWeight: 600, cursor: 'pointer', minHeight: '32px' } }, m.name, h('span', { class: 'mut small' }, `  ${m.minors.filter((x) => x.active !== false).length} minor modes`)),
    h('div', { class: 'btns', style: { margin: '8px 0' } },
      h('button', { class: 'btn', onclick: async () => { const n = await rename(m.name, 'failure mode'); if (n) save((s) => ({ ...s, modes: s.modes.map((x) => (x.name === m.name ? { ...x, name: n } : x)), checks: s.checks.map((c) => (c.mode === m.name ? { ...c, mode: n } : c)) }), `Renamed failure mode ${m.name} to ${n}`); } }, 'Rename'),
      onOff(m, m.name, () => save((s) => ({ ...s, modes: s.modes.map((x) => (x.name === m.name ? { ...x, active: x.active === false } : x)) }), `Failure mode ${m.name} turned ${m.active === false ? 'on' : 'off'}`)),
      h('button', { class: 'btn dark', onclick: async () => { const n = await promptBox(`Add a minor mode to ${m.name}`, 'Minor failure mode', { ok: 'Add' }); if (n) save((s) => ({ ...s, modes: s.modes.map((x) => (x.name === m.name ? { ...x, minors: [...x.minors, { name: n, active: true }] } : x)) }), `Added minor mode ${n} to ${m.name}`); } }, '+ Minor mode')),
    m.minors.map((x, j) => h('div', { class: 'btns', style: { ...rowStyle(x.active), padding: '4px 0', borderTop: '1px solid var(--line)' } },
      h('span', { style: { flex: 1 } }, x.name),
      h('button', { class: 'btn', onclick: async () => { const n = await rename(x.name, 'minor mode'); if (n) save((s) => ({ ...s, modes: s.modes.map((y) => (y.name === m.name ? { ...y, minors: y.minors.map((z) => (z.name === x.name ? { ...z, name: n } : z)) } : y)) }), `Renamed minor mode ${x.name} to ${n}`); } }, 'Rename'),
      onOff(x, x.name, () => save((s) => ({ ...s, modes: s.modes.map((y) => (y.name === m.name ? { ...y, minors: y.minors.map((z) => (z.name === x.name ? { ...z, active: z.active === false } : z)) } : y)) }), `Minor mode ${x.name} turned ${x.active === false ? 'on' : 'off'}`)))))));
  const addMode = h('button', { class: 'btn dark', onclick: async () => { const n = await promptBox('Add a failure mode', 'Failure mode', { ok: 'Add' }); if (n) save((s) => ({ ...s, modes: [...s.modes, { name: n, active: true, minors: [] }] }), `Added failure mode ${n}`); } }, '+ Add failure mode');

  const people = [...s.people].sort((a, b) => a.name.localeCompare(b.name));
  const peopleBox = h('div', { class: 'btns' }, people.length ? people.map((p) => h('span', { class: 'tag', style: { ...rowStyle(p.active), padding: '6px 10px', fontSize: '.9rem' } }, p.name, ' ',
    h('button', { class: 'btn', style: { minHeight: '30px', padding: '2px 8px', marginLeft: '4px' }, 'aria-label': `${p.active === false ? 'Turn on' : 'Turn off'} ${p.name}`, onclick: () => save((s) => ({ ...s, people: s.people.map((x) => (x.name === p.name ? { ...x, active: x.active === false } : x)) }), `${p.name} turned ${p.active === false ? 'on' : 'off'}`) }, p.active === false ? 'on' : 'off'))) : h('p', { class: 'mut' }, 'No names yet. Add them here or import an Excel file.'));
  const addPerson = h('button', { class: 'btn dark', onclick: async () => {
    const n = await promptBox('Add a person', 'Name', { ok: 'Add' });
    if (!n || n === NO_INITIALS) return;
    if (s.people.some((p) => p.name.toLowerCase() === n.toLowerCase())) return toast('Already in the list');
    save((s) => ({ ...s, people: [...s.people, { name: n, active: true }] }), `Added ${n}`);
  } }, '+ Add person');

  const shifts = h('div', { class: 'btns' }, s.shifts.map((x) => h('span', { class: 'tag', style: { padding: '6px 10px', fontSize: '.9rem' } }, x, ' ',
    h('button', { class: 'btn', style: { minHeight: '30px', padding: '2px 8px' }, 'aria-label': `Remove shift ${x}`, onclick: async () => { if (await confirmBox(`Remove the shift "${x}" from the list? Old inspections keep it.`, { ok: 'Remove' })) save((s) => ({ ...s, shifts: s.shifts.filter((y) => y !== x) }), `Removed shift ${x}`); } }, '✕'))),
    h('button', { class: 'btn dark', onclick: async () => { const n = await promptBox('Add a shift', 'Shift name', { ok: 'Add' }); if (n && !s.shifts.includes(n)) save((s) => ({ ...s, shifts: [...s.shifts, n] }), `Added shift ${n}`); } }, '+ Add shift'));

  const photoReq = h('label', { class: 'btns', style: { fontWeight: 600 } }, h('input', { type: 'checkbox', checked: !!s.photoRequiredOnFail, style: { width: '24px', minHeight: '24px' }, onchange: (e) => save((s) => ({ ...s, photoRequiredOnFail: e.target.checked }), `Photo required on fail ${e.target.checked ? 'on' : 'off'}`) }), 'A photo is required for every failure before saving');

  const deviceCard = h('div', { class: 'card' }, h('h2', {}, 'This device'),
      h('p', {}, h('b', {}, 'Inspecting: '), ctx.prefs.inspector, ' ', h('button', { class: 'btn', onclick: () => pickInspector(ctx) }, 'Change inspector')),
      h('p', {}, h('b', {}, 'Signed in as: '), email || '—', ' ', h('button', { class: 'btn', onclick: async () => {
        const waiting = (await ctx.repo.outbox()).length;
        if (await confirmBox(waiting ? `${waiting} changes haven't uploaded yet. They stay on this device and upload after you sign in again. Sign out?` : 'Sign out of this device?', { ok: 'Sign out' })) { await ctx.api.signOut(); sessionStorage.setItem('qa-signin', '1'); location.reload(); }
      } }, 'Sign out'), ' ', h('button', { class: 'btn', onclick: async () => { if (await setPasswordScreen(main, ctx, { first: false })) toast('Password changed'); } }, 'Change password')),
      uid ? h('p', {}, h('b', {}, 'This login opens on: '), profile ? `${SITES.find((x) => x.code === profile.site)?.name} · ${AREAS.find((x) => x.code === profile.area)?.name}` : 'whatever was last used', ' ',
        h('button', { class: 'btn', onclick: async () => { await ctx.repo.save({ ...(profile || {}), id: `profile:${uid}`, kind: 'profile', site, area, date: '', rev: (profile?.rev || 0) + 1, updatedAt: new Date().toISOString(), history: [] }); toast(`This login now opens on ${siteN} · ${areaN}`); renderSettings(main, ctx); } }, `Make it ${siteN} · ${areaN}`)) : null);
  // the lists, roles, job checks, import and backup are for admin logins (set in Supabase); everyone keeps This device
  if (!(await ctx.api.isAdmin({ recheck: true }))) {
    return clear(main, deviceCard, h('div', { class: 'card' }, h('h2', {}, 'Settings'),
      h('p', { class: 'mut' }, 'Checks, people, roles, job checks, import and backup can only be changed from an admin login. Ask an admin to sign in on this iPad, or to make the change from theirs.')));
  }
  clear(main,
    deviceCard,
    h('div', { class: 'card' }, h('h2', {}, `Checks – ${siteN} · ${areaN}`), h('p', { class: 'mut small' }, 'Changes apply to new inspections on every device. Old inspections keep the names they were saved with.'), checks, h('div', { class: 'btns' }, addCheck)),
    h('div', { class: 'card' }, h('h2', {}, `Failure modes – ${siteN} · ${areaN}`), modes, h('div', { class: 'btns' }, addMode)),
    h('div', { class: 'card' }, h('h2', {}, `People – ${siteN} · ${areaN}`), peopleBox, h('div', { class: 'btns', style: { marginTop: '8px' } }, addPerson)),
    area === 'fab' ? rolesCard(ctx, s, save) : null,
    area === 'fab' ? await templateCard(ctx, () => renderSettings(main, ctx)) : null,
    h('div', { class: 'card' }, h('h2', {}, `Shifts – ${siteN}`), shifts),
    h('div', { class: 'card' }, h('h2', {}, 'Photos'), photoReq),
    importCard(ctx),
    h('div', { class: 'card' }, h('h2', {}, 'Backup'), h('p', { class: 'mut' }, 'Everything is kept in the cloud once synced. A backup file is an extra copy: every inspection and every photo on this device in one .zip.'),
      h('button', { class: 'btn dark', onclick: async (e) => { e.target.disabled = true; try { const r = await exportBackup(ctx); toast(`Backup made: ${r.records} records, ${r.photos} photos`); } finally { e.target.disabled = false; } } }, 'Make a backup file')),
    s.history?.length ? h('div', { class: 'card' }, h('details', {}, h('summary', {}, `Change history for these lists (${s.history.length})`), h('ul', { class: 'small' }, [...s.history].reverse().slice(0, 50).map((x) => h('li', {}, `${new Date(x.at).toLocaleString()} – ${x.by}: ${x.what}`))))) : null);
}
