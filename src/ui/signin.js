// First screen (sign in once per device) and the "who is inspecting" picker.
import { h, clear, field, sheet } from './dom.js';
import { CLOUD } from '../cloud-config.js';
import { NO_INITIALS } from '../lib/defaults.js';

export function renderSignIn(root, ctx, onDone) {
  const email = h('input', { type: 'email', autocomplete: 'username', 'aria-label': 'Email' });
  const pw = h('input', { type: 'password', autocomplete: 'current-password', 'aria-label': 'Password' });
  const url = h('input', { value: ctx.cloud.url }), key = h('input', { value: ctx.cloud.anonKey });
  const msg = h('p', { class: 'mut', role: 'alert' });
  const btn = h('button', { class: 'btn pri big', type: 'submit', style: { width: '100%' } }, 'Sign in');
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      btn.disabled = true; msg.textContent = 'Signing in…';
      try {
        if (url.value.trim() !== ctx.cloud.url || key.value.trim() !== ctx.cloud.anonKey) {
          await ctx.repo.kvSet('cloud', { url: url.value.trim(), anonKey: key.value.trim() });
          msg.textContent = 'Project changed – reloading…';
          sessionStorage.setItem('qa-pending-email', email.value);
          return location.reload();
        }
        await ctx.api.signIn(email.value, pw.value);
        msg.textContent = 'Loading the register…';
        await ctx.sync.syncNow();
        const profile = await ctx.repo.get(`profile:${await ctx.api.userId()}`);
        if (profile?.site) await ctx.setPrefs({ site: profile.site, area: profile.area });
        await onDone();
      } catch (err) { msg.textContent = err.message; btn.disabled = false; }
    },
  },
  field('Email', email), h('div', { style: { height: '10px' } }), field('Password', pw), h('div', { style: { height: '14px' } }), btn, msg,
  h('details', { class: 'small' }, h('summary', { class: 'mut' }, 'Use a different project'),
    h('p', { class: 'mut' }, `Default: ${CLOUD.url}`), field('Project URL', url), field('Publishable key', key)));
  email.value = sessionStorage.getItem('qa-pending-email') || '';
  clear(root, h('div', { class: 'gate' }, h('div', { class: 'card' },
    h('img', { src: 'aletek-logo.png', alt: 'Aletek', style: { height: '34px', marginBottom: '8px' } }),
    h('h1', {}, 'QA Inspection'),
    h('p', { class: 'mut' }, 'Sign in once on this device. Floor iPads use the shared login for the area; inspectors then pick their own name.'),
    form)));
  setTimeout(() => (email.value ? pw : email).focus(), 50);
}

/** Ask who is inspecting on this device. Resolves when a name is chosen. */
export function pickInspector(ctx, { first = false } = {}) {
  return new Promise(async (resolve) => {
    const s = await ctx.settingsFor();
    const names = s.people.filter((p) => p.active !== false).map((p) => p.name).sort();
    const other = h('input', { placeholder: 'Type your name', 'aria-label': 'Your name' });
    let dlg;
    const choose = async (name) => {
      if (!name || name === NO_INITIALS) return;
      await ctx.setPrefs({ inspector: name });
      dlg.close(); resolve(name);
    };
    other.addEventListener('keydown', (e) => { if (e.key === 'Enter') choose(other.value.trim()); });
    dlg = sheet(first ? 'Who is inspecting?' : 'Change inspector', h('div', {},
      h('p', { class: 'mut' }, 'Your name goes on every inspection you save on this device until you change it.'),
      names.length ? h('div', { class: 'list' }, names.map((n) => h('button', { onclick: () => choose(n) }, n))) : null,
      h('div', { class: 'row', style: { marginTop: '10px' } }, field(names.length ? 'Someone else' : 'Your name', other), h('button', { class: 'btn dark', onclick: () => choose(other.value.trim()) }, 'Use this name'))));
    if (first) dlg.el.querySelector('button[aria-label=Close]')?.remove();
  });
}
