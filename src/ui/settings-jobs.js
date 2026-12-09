// Settings for in-process jobs (Fabrication): sign-off roles and PIN resets, and the FRM-136 job template.
import { h, clear, toast, promptBox, confirmBox } from './dom.js';
import { signerId } from '../lib/pins.js';
import { signSheet } from './sign.js';

const ROLES = [['verifier', 'Verifier'], ['qc', 'QC'], ['supervisor', 'Supervisor']];

/** save(change, what) is the Settings screen's save for the site+area lists (people live there). */
export function rolesCard(ctx, s, save) {
  const people = s.people.filter((p) => p.active !== false).sort((a, b) => a.name.localeCompare(b.name));
  const resetPin = async (name) => {
    const ok = await signSheet(ctx, { title: `Reset ${name}'s PIN – QC signs`, role: 'qc' });
    if (!ok) return;
    const rec = await ctx.repo.get(signerId(ctx.prefs.site, name));
    if (!rec || rec.deleted) return toast(`${name} has no PIN yet`);
    const t = new Date().toISOString();
    await ctx.repo.save({ ...rec, deleted: true, rev: (rec.rev || 0) + 1, updatedAt: t, history: [...(rec.history || []), { at: t, by: ok.name, what: 'PIN reset' }] });
    toast(`${name} sets a new PIN at their next signature`);
  };
  return h('div', { class: 'card' }, h('h2', {}, 'Sign-off roles and PINs'),
    h('p', { class: 'mut small' }, 'Verifiers release hold points (leading hands and QC). QC closes NCRs, reopens stages, resets PINs and signs final inspection. Supervisors sign the final release. Everyone can do the work and sign "Completed by". A 4-digit PIN stops casual signing as someone else; it is not strong security.'),
    people.length ? h('div', { class: 'tablewrap' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Name', ...ROLES.map(([, l]) => l), ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, people.map((p) => h('tr', {}, h('td', {}, p.name),
        ROLES.map(([r, l]) => h('td', {}, h('input', { type: 'checkbox', 'aria-label': `${l}: ${p.name}`, checked: (p.roles || []).includes(r), style: { width: '24px', minHeight: '24px' },
          onchange: (e) => save((s) => ({ ...s, people: s.people.map((x) => (x.name === p.name ? { ...x, roles: e.target.checked ? [...new Set([...(x.roles || []), r])] : (x.roles || []).filter((y) => y !== r) } : x)) }), `${p.name} ${e.target.checked ? 'is now' : 'is no longer'} ${l}`) }))),
        h('td', {}, h('button', { class: 'btn', onclick: () => resetPin(p.name) }, 'Reset PIN')))))))
      : h('p', { class: 'mut' }, 'Add people above first.'));
}

const tplId = (site, area) => `jobtemplate:${site}:${area}`;

export async function templateCard(ctx, rerender) {
  const { site, area } = ctx.prefs;
  const tpl = await ctx.jobTemplate(site, area);
  // change(latest template) is applied to the newest copy, so another device's edit made meanwhile isn't lost
  const save = async (change, what) => {
    const prev = await ctx.repo.get(tplId(site, area));
    const latest = structuredClone(prev?.template || (await ctx.jobTemplate(site, area)));
    const next = { ...change(latest), rev: (latest.rev || 1) + 1 };
    const t = new Date().toISOString();
    await ctx.repo.save({ ...(prev || { id: tplId(site, area), kind: 'jobtemplate', site, area, date: '', deleted: false, history: [] }), template: next, rev: (prev?.rev || 0) + 1, updatedAt: t, updatedBy: ctx.user().id,
      history: [...(prev?.history || []), { at: t, by: ctx.user().name, what }].slice(-200) });
    toast('Saved');
    rerender();
  };
  const editLine = (n, key, f) => (t) => ({ ...t, stages: t.stages.map((st) => (st.n === n ? { ...st, lines: st.lines.map((l) => (l.key === key ? f(l) : l)) } : st)) });
  const toggle = (on, label, onclick) => h('button', { class: `btn${on ? ' dark' : ''}`, 'aria-pressed': String(!!on), onclick }, label);
  const stages = tpl.stages.filter((st) => !st.final).map((st) => h('details', { class: 'card', style: { padding: '8px 12px', marginBottom: '6px' } },
    h('summary', { style: { fontWeight: 600, cursor: 'pointer', minHeight: '32px' } }, `Stage ${st.n} – ${st.title}`, h('span', { class: 'mut small' }, `  ${st.lines.filter((l) => l.active !== false).length} lines`)),
    st.lines.map((l) => h('div', { class: 'btns', style: { opacity: l.active === false ? 0.55 : 1, padding: '6px 0', borderTop: '1px solid var(--line)' } },
      h('span', { style: { flex: '1 1 260px' } }, h('b', {}, `${l.key} `), l.text, (l.measures || []).length ? h('span', { class: 'mut small' }, ` · records ${l.measures.map((m) => `${m.label}${m.unit ? ` (${m.unit})` : ''}`).join(', ')}`) : null),
      h('button', { class: 'btn', onclick: async () => { const v = await promptBox(`Rename ${l.key}`, 'Check', { value: l.text, ok: 'Rename' }); if (v) save(editLine(st.n, l.key, (x) => ({ ...x, text: v })), `${l.key} renamed to "${v}"`); } }, 'Rename'),
      toggle(l.photo, '📷 Photo needed', () => save(editLine(st.n, l.key, (x) => ({ ...x, photo: !x.photo })), `${l.key} photo needed ${l.photo ? 'off' : 'on'}`)),
      toggle(l.optional, 'NA allowed', () => save(editLine(st.n, l.key, (x) => ({ ...x, optional: !x.optional })), `${l.key} NA without reason ${l.optional ? 'off' : 'on'}`)),
      h('button', { class: 'btn', onclick: async () => {
        const v = await promptBox(`${l.key}: add a measured value`, 'Name and unit, e.g. "Diameter mm" or "Batch no."', { ok: 'Add' });
        if (!v) return;
        const m = /^(.*?)\s+(mm|kg|Nm|°C|m|bar|kPa)$/i.exec(v.trim());
        const label = m ? m[1] : v.trim(), unit = m ? m[2] : '';
        save(editLine(st.n, l.key, (x) => ({ ...x, measures: [...(x.measures || []), { key: `m${Date.now().toString(36)}`, label, unit, text: !unit }] })), `${l.key} records ${v}`);
      } }, '+ Value'),
      (l.measures || []).length ? h('button', { class: 'btn', onclick: async () => { if (await confirmBox(`Stop recording ${l.measures.map((m) => m.label).join(', ')} on ${l.key}?`, { ok: 'Remove' })) save(editLine(st.n, l.key, (x) => ({ ...x, measures: [] })), `${l.key} measured values removed`); } }, 'Clear values') : null,
      h('button', { class: 'btn', 'aria-label': `${l.active === false ? 'Turn on' : 'Turn off'} line ${l.key}`, onclick: () => save(editLine(st.n, l.key, (x) => ({ ...x, active: x.active === false })), `${l.key} turned ${l.active === false ? 'on' : 'off'}`) }, l.active === false ? 'Turn on' : 'Turn off'))),
    h('button', { class: 'btn dark', style: { marginTop: '6px' }, onclick: async () => {
      const v = await promptBox(`Add a check to stage ${st.n}`, 'Check', { ok: 'Add' });
      if (!v) return;
      save((t) => ({ ...t, stages: t.stages.map((x) => {
        if (x.n !== st.n) return x;
        const next = Math.max(0, ...x.lines.map((l) => Number(l.key.split('.')[1]) || 0)) + 1;
        return { ...x, lines: [...x.lines, { key: `${st.n}.${next}`, text: v, accept: '' }] };
      }) }), `Added ${v} to stage ${st.n}`);
    } }, '+ Add check')));
  return h('div', { class: 'card' }, h('h2', {}, `Job checks (FRM-136) – template rev ${tpl.rev}`),
    h('p', { class: 'mut small' }, 'Changes apply to jobs opened from now on. Jobs already open keep the checks they were opened with. Stage 7 (final inspection and release) is fixed.'),
    stages);
}
