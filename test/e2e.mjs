// End-to-end checks in Chromium (Playwright). Run after `npm run build`:  node test/e2e.mjs
// 1. Device A inspects a failed part with a photo; device B (same shared login) sees it and opens the photo.
// 2. Offline: A saves two parts, the chip shows them waiting, the page reopens with no signal (service worker),
//    then back online they upload once each.  3. No sideways scrolling on any tab at iPad sizes.  4. No console errors.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { serve } from '../scripts/serve.mjs';
import { standin } from '../scripts/standin.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = path.join(ROOT, 'dist');
const APP_PORT = 5182, CLOUD_PORT = 5192;
const CLOUD = `http://localhost:${CLOUD_PORT}`;
const APP = `http://localhost:${APP_PORT}/?cloud=${encodeURIComponent(CLOUD)}`;
const EMAIL = 'qa-bdb-blankets@example.com', PW = 'floor-pass';
const IMG = path.join(ROOT, 'test', 'fixtures', 'sample.jpg');

let failures = 0;
async function step(name, fn) {
  const t = Date.now();
  try { await fn(); console.log(`  ok   ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`); }
  catch (e) { failures++; console.log(`  FAIL ${name}\n       ${String(e?.stack || e).split('\n').slice(0, 10).join('\n       ')}`); }
}
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };

if (!fs.existsSync(path.join(DIST, 'index.html'))) { console.error('Run npm run build first.'); process.exit(1); }
await serve(DIST, APP_PORT);
const cloud = await standin(CLOUD_PORT, { [EMAIL]: PW });
const browser = await chromium.launch();
const errors = [];

async function device(name, viewport = { width: 1024, height: 768 }) {
  const context = await browser.newContext({ viewport, hasTouch: true });
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED/.test(m.text())) errors.push(`${name}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(APP);
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByPlaceholder('Type your name').fill(name);
  await page.getByRole('button', { name: 'Use this name' }).click();
  await page.locator('nav.tabs').waitFor();
  return { context, page };
}

async function syncNow(page) {
  await page.evaluate(() => window.__qa.sync.syncNow());
}

async function inspect(page, { stk = '125330', part, fail, photo = false }) {
  await page.goto(APP.replace('?', '?') + '#inspect');
  await page.getByLabel('STK number').fill(stk);
  if (await page.getByLabel('SPF number').count()) await page.getByLabel('SPF number').fill('205');
  await page.getByLabel('Part number').fill(part);
  if (fail) {
    await page.locator(`[data-check=${fail}]`).click();
    await page.getByLabel('Minor failure mode').selectOption({ index: 1 });
    if (photo) {
      await page.locator('.failpanel input[data-test=choose-photo]').setInputFiles(IMG);
      await page.locator('.failpanel .thumb').waitFor();
    }
  }
  await page.locator('[data-test=save]').click();
  await page.locator('.toast', { hasText: `part ${part}` }).waitFor();
}

// a real JPEG for the photo steps, drawn in the browser once
if (!fs.existsSync(IMG)) {
  const p = await browser.newPage();
  const b64 = await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 800; c.height = 600; const g = c.getContext('2d'); g.fillStyle = '#c33'; g.fillRect(0, 0, 800, 600); g.fillStyle = '#fff'; g.font = '64px sans-serif'; g.fillText('TEST PHOTO', 180, 320); return c.toDataURL('image/jpeg', 0.8).split(',')[1]; });
  fs.mkdirSync(path.dirname(IMG), { recursive: true });
  fs.writeFileSync(IMG, Buffer.from(b64, 'base64'));
  await p.close();
}

const A = await device('Inspector A');
const B = await device('Inspector B');

await step('A inspects a failed part with a photo; B sees it and opens the photo', async () => {
  await inspect(A.page, { part: 'E2E-1', fail: 'insulation', photo: true });
  // the part number clears for the next part, so a line that stays says what was saved
  const last = await A.page.locator('[data-test=last-saved]').textContent({ timeout: 2000 });
  assert(/E2E-1/.test(last) && /FAIL/.test(last), 'last saved line says: ' + last);
  await A.page.waitForTimeout(3000);
  assert(await A.page.locator('[data-test=last-saved]', { hasText: 'E2E-1' }).isVisible(), 'last saved line went away');
  await syncNow(A.page);
  assert([...cloud.rows.values()].some((r) => r.data.part === 'E2E-1'), 'row not uploaded');
  assert([...cloud.objects.keys()].some((k) => k.startsWith('qa-photos/BDB/')), 'photo not uploaded');
  await syncNow(B.page);
  await B.page.goto(APP + '#register');
  await B.page.locator('tbody tr', { hasText: 'E2E-1' }).click();
  await B.page.locator('.dlg .thumb img').first().click();
  const w = await B.page.locator('.full img').evaluate((img) => new Promise((ok) => (img.complete ? ok(img.naturalWidth) : (img.onload = () => ok(img.naturalWidth)))));
  assert(w === 800, `full photo width ${w}`);
  await B.page.locator('.full button').click();
});

await step('offline: saves wait, the app reopens with no signal, then each uploads once', async () => {
  await A.page.goto(APP + '#inspect');
  await A.page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 15000 }).catch(() => A.page.reload());
  await A.page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 15000 });
  await A.context.setOffline(true);
  await inspect(A.page, { part: 'OFF-1' });
  await inspect(A.page, { part: 'OFF-2', fail: 'threads' });
  await syncNow(A.page);
  const chip = await A.page.locator('.top .chip').first().textContent();
  assert(/Offline – 2 waiting/.test(chip), `chip says "${chip}"`);
  await A.page.reload();
  await A.page.locator('nav.tabs').waitFor({ timeout: 10000 });
  assert((await A.page.evaluate(async () => (await window.__qa.repo.outbox()).length)) === 2, 'outbox lost on reload');
  await A.context.setOffline(false);
  await syncNow(A.page);
  await A.page.locator('.top .chip', { hasText: 'Synced' }).waitFor({ timeout: 10000 });
  const parts = [...cloud.rows.values()].map((r) => r.data.part);
  assert(parts.filter((p) => p === 'OFF-1').length === 1 && parts.filter((p) => p === 'OFF-2').length === 1, `rows: ${parts.join(',')}`);
  await syncNow(B.page);
  assert(await B.page.evaluate(async () => (await window.__qa.repo.all()).some((r) => r.part === 'OFF-2' && r.result === 'fail')), 'B did not get OFF-2');
});

await step('a Settings change made on a page opened before another device changed the lists keeps both changes', async () => {
  await A.page.goto(APP + '#settings');
  await A.page.locator('main .card').first().waitFor();
  // B adds a check while A's Settings page is already showing the old lists; A then syncs in the background
  await B.page.evaluate(async () => { const s = await window.__qa.settingsFor(); await window.__qa.saveSettings({ ...s, checks: [...s.checks, { key: 'fromb', label: 'From B', mode: s.modes[0].name, optional: false, active: true }] }, 'Added check From B'); });
  await syncNow(B.page); await syncNow(A.page);
  const first = await A.page.evaluate(async () => (await window.__qa.settingsFor()).checks[0]);
  await A.page.getByRole('button', { name: `${first.label}: on` }).click();
  await A.page.waitForTimeout(300);
  const s = await A.page.evaluate(async () => (await window.__qa.settingsFor()).checks);
  assert(s.some((c) => c.key === 'fromb'), "B's new check was lost");
  assert(s.find((c) => c.key === first.key).active === false, "A's change was lost");
});

async function toFab(page) {
  await page.goto(APP + '#jobs');
  if (await page.getByRole('button', { name: 'Fabrication' }).getAttribute('aria-pressed') !== 'true') await page.getByRole('button', { name: 'Fabrication' }).click();
  await page.locator('nav.tabs a', { hasText: 'Jobs' }).click();
}

async function newJob(page, wo, { part = 'P-100', stk = '125400' } = {}) {
  await toFab(page);
  await page.getByRole('button', { name: '+ New job' }).click();
  await page.getByLabel('Work order no.').fill(wo);
  if (await page.getByLabel('Part no.').isEditable()) {
    await page.getByLabel('Part no.').fill(part);
    await page.getByLabel('STK no.').fill(stk);
    await page.getByLabel('Drawing no.').fill('DWG-1');
    await page.getByLabel('Drawing rev').fill('B');
  }
  await page.getByRole('button', { name: 'Open job' }).click();
  await page.locator('[data-test=job-head]').waitFor();
}

await step('a new job opens at stage 1 and the same WO opens the same job', async () => {
  await newJob(A.page, 'E2E-WO1');
  assert(/E2E-WO1/.test(await A.page.locator('[data-test=job-head]').textContent()), 'job header');
  await newJob(A.page, 'e2e-wo1 ');
  const jobs = await A.page.evaluate(async () => (await window.__qa.repo.all()).filter((r) => r.kind === 'job').length);
  assert(jobs === 1, `${jobs} job records`);
  await A.page.goto(APP + '#jobs');
  const row = A.page.locator('tbody tr', { hasText: 'E2E-WO1' });
  await row.waitFor();
  const text = await row.textContent();
  assert(/Stage 1 – Processing/.test(text) && /In progress/.test(text), 'list row: ' + text);
});

await step('no sideways scrolling on any tab at iPad landscape and portrait', async () => {
  for (const vp of [{ width: 1024, height: 768 }, { width: 768, height: 1024 }]) {
    await A.page.setViewportSize(vp);
    for (const tab of ['inspect', 'register', 'reports', 'settings']) {
      await A.page.goto(APP + '#' + tab);
      await A.page.locator('main .card').first().waitFor();
      await A.page.waitForTimeout(300);
      const [sw, cw] = await A.page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
      assert(sw <= cw, `${tab} at ${vp.width}×${vp.height}: scrollWidth ${sw} > ${cw}`);
    }
  }
});

await step('a floor iPad whose sign-in ran out keeps working and asks to sign in again', async () => {
  await A.page.goto(APP + '#inspect');
  await A.page.locator('nav.tabs').waitFor();
  await A.page.evaluate(() => window.__qa.repo.kvSet('session', null));
  await A.page.reload();
  await A.page.locator('nav.tabs').waitFor({ timeout: 5000 });
  await A.page.locator('.top .chip', { hasText: 'Sign in again' }).waitFor({ timeout: 5000 });
  await inspect(A.page, { part: 'NOSIGN-1' });
  assert((await A.page.evaluate(async () => (await window.__qa.repo.outbox()).length)) >= 1, 'inspection not kept for upload');
  // tapping the chip's "Sign in again" opens the sign-in page
  await A.page.locator('.top .chip').first().click();
  await A.page.getByRole('button', { name: 'Sign in again', exact: true }).click();
  await A.page.getByLabel('Email').waitFor({ timeout: 5000 });
  await A.page.getByLabel('Email').fill(EMAIL);
  await A.page.getByLabel('Password').fill(PW);
  await A.page.getByRole('button', { name: 'Sign in' }).click();
  await A.page.locator('nav.tabs').waitFor();
  await syncNow(A.page);
  assert([...cloud.rows.values()].some((r) => r.data.part === 'NOSIGN-1'), 'did not upload after signing in again');
  assert(!(await A.page.evaluate(() => sessionStorage.getItem('qa-signin'))), 'sign-in flag left set');
});

await step('no console errors', async () => { assert(!errors.length, errors.join('\n')); });

await browser.close();
console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
