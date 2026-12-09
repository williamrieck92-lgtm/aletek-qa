// Header (site, area, sync, inspector) + tabs. Screens render into <main>.
import { h, clear } from './dom.js';
import { SITES, AREAS, AREAS_BY_SITE } from '../lib/defaults.js';
import { syncChip } from './sync-chip.js';
import { pickInspector } from './signin.js';
import { renderInspect } from './inspect.js';
import { renderRegister } from './register.js';
import { renderReports } from './reports.js';
import { renderSettings } from './settings.js';
import { renderJobs } from './jobs.js';
import { renderJob } from './job.js';

// jobs: Fabrication only; job: one job, reached from the list (not a tab)
const ROUTES = { inspect: ['Inspect', renderInspect], jobs: ['Jobs', renderJobs], job: ['', (main, ctx) => renderJob(main, ctx, new URLSearchParams(location.hash.split('?')[1] || '').get('id'))], register: ['Register', renderRegister], reports: ['Reports', renderReports], settings: ['Settings', renderSettings] };

export function mountShell(root, ctx) {
  const main = h('main', { id: 'main' });
  const nav = h('nav', { class: 'tabs', 'aria-label': 'Screens' });
  const header = h('header', { class: 'top' });
  clear(root, header, nav, main);

  const paintHeader = () => {
    const areas = AREAS_BY_SITE[ctx.prefs.site];
    clear(header,
      h('img', { class: 'logo', src: 'aletek-logo.png', alt: 'Aletek' }),
      h('span', { class: 'title' }, 'QA Inspection'),
      h('select', { 'aria-label': 'Site', onchange: (e) => ctx.setPrefs({ site: e.target.value }) }, SITES.map((s) => h('option', { value: s.code, selected: s.code === ctx.prefs.site }, s.name))),
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Area' }, AREAS.filter((a) => areas.includes(a.code)).map((a) =>
        h('button', { class: a.code === ctx.prefs.area ? 'on' : '', 'aria-pressed': String(a.code === ctx.prefs.area), onclick: () => ctx.setPrefs({ area: a.code }) }, a.name))),
      syncChip(ctx),
      h('button', { class: 'chip', title: 'Change inspector', onclick: () => pickInspector(ctx) }, `👤 ${ctx.prefs.inspector || 'Who?'}`));
    document.documentElement.style.setProperty('--toph', header.offsetHeight + 'px');
  };

  let current = null;
  const route = () => {
    const name = (location.hash.slice(1) || 'inspect').split('?')[0];
    const key = ROUTES[name] ? name : 'inspect';
    const tabKey = key === 'job' ? 'jobs' : key;
    const tabs = Object.entries(ROUTES).filter(([k, [label]]) => label && (k !== 'jobs' || ctx.prefs.area === 'fab'));
    clear(nav, tabs.map(([k, [label]]) => h('a', { href: '#' + k, class: k === tabKey ? 'on' : '', 'aria-current': k === tabKey ? 'page' : null }, label)));
    current = key;
    const p = ROUTES[key][1](main, ctx);
    if (p?.catch) p.catch((e) => { clear(main, h('div', { class: 'card' }, 'Something went wrong: ' + e.message)); console.error(e); });
  };
  window.addEventListener('hashchange', route);
  window.addEventListener('prefs-changed', () => { paintHeader(); route(); });
  // keep read-only screens current as other devices' inspections arrive (never redraw a half-filled inspection)
  let t;
  // (checked again when the timer fires: a sheet opened or typing started in the meantime must not be wiped)
  const quiet = () => current === 'register' || current === 'reports' || current === 'jobs' || (current === 'job' && !document.querySelector('.veil') && !main.contains(document.activeElement));
  window.addEventListener('records-changed', () => { if (quiet()) { clearTimeout(t); t = setTimeout(() => { if (quiet()) route(); }, 400); } });
  window.addEventListener('resize', () => document.documentElement.style.setProperty('--toph', header.offsetHeight + 'px'));
  paintHeader();
  route();
}
