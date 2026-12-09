// Aletek QA Inspection – start-up: storage, sync, sign-in, then the four screens.
import css from './styles.css';
import { createIdbBackend } from './store/idb.js';
import { createRepo } from './store/repo.js';
import { createApi } from './sync/api.js';
import { createSync } from './sync/engine.js';
import { CLOUD } from './cloud-config.js';
import { AREAS_BY_SITE, defaultSettings, settingsId } from './lib/defaults.js';
import { FRM136_V1 } from './lib/frm136.js';
import { mountShell } from './ui/shell.js';
import { renderSignIn, pickInspector, setPasswordScreen } from './ui/signin.js';

document.head.append(Object.assign(document.createElement('style'), { textContent: css }));

async function main() {
  const repo = createRepo(createIdbBackend());
  // Local testing only: ?cloud=http://localhost:54321 points the app at the stand-in server.
  const q = new URLSearchParams(location.search).get('cloud');
  if (q && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) await repo.kvSet('cloud', { url: q, anonKey: 'anon' });
  const cloud = (await repo.kvGet('cloud')) || CLOUD;
  const api = createApi(cloud, repo);
  const sync = createSync({ repo, api });
  let cache = null;
  window.addEventListener('records-changed', () => { cache = null; });

  const ctx = {
    repo, api, sync, cloud,
    prefs: { site: 'BDB', area: 'blankets', inspector: '', ...((await repo.kvGet('prefs')) || {}) },
    userId: await api.userId(),
    async setPrefs(p) {
      ctx.prefs = { ...ctx.prefs, ...p };
      if (!AREAS_BY_SITE[ctx.prefs.site]?.includes(ctx.prefs.area)) ctx.prefs.area = AREAS_BY_SITE[ctx.prefs.site][0];
      await repo.kvSet('prefs', ctx.prefs);
      window.dispatchEvent(new Event('prefs-changed'));
    },
    user: () => ({ id: ctx.userId || 'local', name: ctx.prefs.inspector || 'Unknown' }),
    async records() { return (cache ??= await repo.all()); },
    async settingsFor(site = ctx.prefs.site, area = ctx.prefs.area) {
      return (await repo.get(settingsId(site, area))) || defaultSettings(site, area);
    },
    // the in-process job template for a site+area: QC's edited copy, or FRM-136 V1
    async jobTemplate(site = ctx.prefs.site, area = ctx.prefs.area) {
      return (await repo.get(`jobtemplate:${site}:${area}`))?.template || FRM136_V1;
    },
    async saveSettings(s, what) {
      const t = new Date().toISOString();
      const next = { ...s, rev: (s.rev || 0) + 1, updatedAt: t, updatedBy: ctx.user().id, history: [...(s.history || []), { at: t, by: ctx.user().name, what }].slice(-200) };
      await repo.save(next);
      return next;
    },
  };
  window.__qa = ctx; // handy for support/debugging in the browser console

  const root = document.getElementById('app');
  const start = async () => {
    ctx.userId = await api.userId();
    sync.start();
    if (await api.mustSetPassword()) await setPasswordScreen(root, ctx);
    if (!ctx.prefs.inspector) await pickInspector(ctx, { first: true });
    mountShell(root, ctx);
  };
  // A floor iPad whose sign-in ran out still opens and saves; the chip asks to sign in again.
  // The sign-in page shows only on first use or when someone asked for it (qa-signin flag).
  const asked = sessionStorage.getItem('qa-signin');
  const signedIn = () => { sessionStorage.removeItem('qa-signin'); return start(); };
  if (await api.signedIn()) await signedIn();
  else if (ctx.prefs.inspector && !asked) await start();
  else renderSignIn(root, ctx, signedIn);
  window.__qaReady = true;

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('./sw.js').catch(() => {});
}

main().catch((e) => {
  document.getElementById('app').textContent = 'The app could not start: ' + e.message;
  console.error(e);
});
