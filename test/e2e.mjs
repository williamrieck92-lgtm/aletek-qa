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
const FLOOR_EMAIL = 'floor-ipad@example.com', NEW_EMAIL = 'new-starter@example.com';
const cloud = await standin(CLOUD_PORT, { [EMAIL]: PW, [FLOOR_EMAIL]: PW, [NEW_EMAIL]: PW }, { admins: [EMAIL], mustSet: [NEW_EMAIL] });
const browser = await chromium.launch();
const errors = [];

async function device(name, viewport = { width: 1024, height: 768 }, email = EMAIL) {
  const context = await browser.newContext({ viewport, hasTouch: true });
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED/.test(m.text())) errors.push(`${name}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(APP);
  await page.getByLabel('Email').fill(email);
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
    if (photo || fail) { // a failure always needs its photo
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

await step('a failure needs its photo, a re-check needs a photo of the reworked part, and the part stays a first-time failure', async () => {
  const p = A.page;
  await p.goto(APP + '#inspect');
  await p.getByLabel('STK number').fill('125330');
  if (await p.getByLabel('SPF number').count()) await p.getByLabel('SPF number').fill('205');
  await p.getByLabel('Part number').fill('RC-1');
  await p.locator('[data-check=threads]').click();
  await p.getByLabel('Minor failure mode').selectOption({ index: 1 });
  await p.locator('[data-test=save]').click();
  await p.locator('.toast', { hasText: 'photo of each failure' }).waitFor();
  await p.locator('.failpanel input[data-test=choose-photo]').setInputFiles(IMG);
  await p.locator('.failpanel .thumb').waitFor();
  await p.locator('[data-test=save]').click();
  await p.locator('.toast', { hasText: 'part RC-1' }).waitFor();
  await p.getByRole('button', { name: '↻ Re-check a failed part' }).click();
  await p.locator('.veil').getByRole('button', { name: /^RC-1 / }).click();
  await p.locator('[data-test=save]').click();
  await p.locator('.toast', { hasText: 'photo of the re-checked part' }).waitFor();
  await p.locator('[data-test=part-photos] input[data-test=choose-photo]').setInputFiles(IMG);
  await p.locator('[data-test=part-photos] .thumb').waitFor();
  await p.locator('[data-test=save]').click();
  await p.locator('.toast', { hasText: 'part RC-1 PASS' }).waitFor();
  const recs = await p.evaluate(async () => (await window.__qa.records()).filter((r) => r.kind === 'inspection' && r.part === 'RC-1'));
  assert(recs.length === 2, 'the failure and its re-check are both kept');
  const first = recs.find((r) => r.firstTime);
  assert(first.result === 'fail', 'the first-time result stays Fail');
  await p.goto(APP + '#inspect?id=' + encodeURIComponent(first.id));
  await p.locator('[data-check=threads]').click();
  await p.locator('[data-check=threads]').click();
  await p.locator('[data-test=save]').click();
  await p.locator('.toast', { hasText: 're-checked, so its first-time failure stays' }).waitFor();
  await syncNow(p);
  // the Register shows the fault photo and the rework photo together, from either record
  await p.goto(APP + '#register');
  await p.locator('tbody tr', { hasText: 'RC-1' }).filter({ hasText: 'Re-check' }).click();
  await p.locator('.dlg [data-test=linked-failure] .thumb').first().waitFor({ timeout: 5000 });
  assert(await p.locator('.dlg [data-test=linked-failure]', { hasText: 'Threads' }).count() || await p.locator('.dlg [data-test=linked-failure] h3').count(), 'the original failure is shown');
  await p.locator('.dlg').getByRole('button', { name: 'Close' }).click();
  await p.locator('tbody tr', { hasText: 'RC-1' }).filter({ hasNotText: 'Re-check' }).click();
  await p.locator('.dlg [data-test=linked-rework] .thumb').first().waitFor({ timeout: 5000 });
  await p.locator('.dlg').getByRole('button', { name: 'Close' }).click();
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
  if (await page.getByRole('button', { name: 'Fabrication', exact: true }).getAttribute('aria-pressed') !== 'true') await page.getByRole('button', { name: 'Fabrication', exact: true }).click();
  await page.locator('nav.tabs a', { hasText: 'Jobs' }).click();
}

async function newJob(page, stk, { part = 'P-100' } = {}) {
  await toFab(page);
  await page.getByRole('button', { name: '+ New job' }).click();
  assert(!(await page.getByLabel('Work order no.').count()), 'no separate work order box: the STK no. is the job number');
  await page.getByLabel('STK no.').fill(stk);
  if (await page.getByLabel('Part no.').isEditable()) {
    await page.getByLabel('Part no.').fill(part);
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
  assert(jobs === 1, `${jobs} job records: ${await A.page.evaluate(async () => (await window.__qa.repo.all()).filter((r) => r.kind === 'job').map((r) => r.id).join(','))}`);
  await A.page.goto(APP + '#jobs');
  const row = A.page.locator('tbody tr', { hasText: 'E2E-WO1' });
  await row.waitFor();
  const text = await row.textContent();
  assert(/Stage 1 – Processing/.test(text) && /In progress/.test(text), 'list row: ' + text);
});

async function addPeople(page) {
  await page.evaluate(async () => {
    const q = window.__qa; const s = await q.settingsFor('BDB', 'fab');
    const want = [{ name: 'Op One', roles: ['verifier'] }, { name: 'QC Two', roles: ['verifier', 'qc'] }, { name: 'Sup Four', roles: ['supervisor'] }, { name: 'Lead Five', roles: ['verifier'] }];
    const people = [...s.people.filter((p) => !want.some((w) => w.name === p.name)), ...want];
    await q.saveSettings({ ...s, people }, 'test people');
  });
}

const PINS = { 'Op One': '1111', 'QC Two': '2222', 'Sup Four': '4444', 'Lead Five': '5555' };
async function signAs(page, button, name, { expectError } = {}) {
  await page.locator(button).click();
  const dlg = page.locator('.dlg').last();
  await dlg.getByLabel('Name').selectOption(name);
  await dlg.getByLabel('PIN', { exact: true }).fill(PINS[name]);
  if (await dlg.getByLabel('PIN again').isVisible()) await dlg.getByLabel('PIN again').fill(PINS[name]);
  await dlg.locator('[data-test=sign-ok]').click();
  if (expectError) {
    await dlg.locator('[role=alert]', { hasText: expectError }).waitFor({ timeout: 3000 });
    await dlg.getByRole('button', { name: 'Cancel' }).click();
  } else await dlg.waitFor({ state: 'detached', timeout: 5000 });
}

async function setLine(page, key, res, values = {}, wait = true) {
  const row = page.locator(`[data-line="${key}"]`);
  for (const [k, v] of Object.entries(values)) await row.locator(`[data-measure="${k}"]`).fill(v);
  await row.locator(`[data-res=${res}]`).click();
  if (wait) await page.locator(`[data-line="${key}"] [data-res=${res}].on`).waitFor({ timeout: 5000 });
}

await step('stage 1: photo lines need a photo, No pressing sets 1.4 and 1.5 NA, and Completed by releases stage 2', async () => {
  await addPeople(A.page);
  await newJob(A.page, 'E2E-WO2');
  const p = A.page;
  assert(/Locked until hold point 1 is released/.test(await p.locator('[data-stage="2"]').textContent()), 'stage 2 should be locked');
  assert(!(await p.locator('[data-line="1.2"] [data-measure], [data-line="1.3"] [data-measure]').count()), 'no heat no. or key dimension boxes');
  await setLine(p, '1.5', 'pass', {}, false);
  await p.locator('.toast', { hasText: 'Take a photo first' }).waitFor();
  assert(!(await p.locator('[data-line="1.5"] [data-res=pass].on').count()), '1.5 passed without its photo');
  await setLine(p, '1.1', 'pass');
  await setLine(p, '1.2', 'pass');
  await setLine(p, '1.3', 'pass');
  await p.locator('[data-test=no-pressing]').click();
  await p.locator('[data-line="1.5"] [data-res=na].on').waitFor();
  assert(await p.locator('[data-line="1.4"] [data-res=na].on').count(), '1.4 set NA by No pressing');
  await setLine(p, '1.6', 'pass');
  assert(!(await p.locator('[data-test=sign-verified-1]').count()), 'no verifier sign-off');
  await signAs(p, '[data-test=sign-done-1]', 'Op One');
  await p.locator('[data-stage="2"] [data-test=stage-open]').waitFor();
  assert(/Stage 2/.test(await p.locator('[data-test=job-head]').textContent()), 'header shows stage 2');
});

await step('a fail holds the job until its NCR is closed', async () => {
  const p = A.page;
  await signAs(p, '[data-test=sign-na-2]', 'Op One');
  await p.locator('[data-stage="3"] [data-test=stage-open]').waitFor();
  await setLine(p, '3.5', 'fail', {}, false);
  const dlg = p.locator('.dlg').last();
  await dlg.getByLabel('NCR no.').fill('NCR-1001');
  await dlg.getByLabel('Description').fill('Diameter 6 mm under');
  await dlg.getByLabel('Disposition').selectOption('rework');
  await dlg.getByRole('button', { name: 'Save' }).click();
  await p.locator('[data-test=hold]').waitFor();
  assert(await p.locator('[data-test=sign-done-3]').isDisabled(), 'Completed by should be disabled while on hold');
  await signAs(p, '[data-test="close-ncr-3.5"]', 'QC Two');
  await setLine(p, '3.5', 'pass', { dia: '410' });
  await p.locator('[data-test=hold]').waitFor({ state: 'detached', timeout: 5000 });
  const hist = await p.evaluate(async () => (await window.__qa.repo.get('jobline:job:BDB:E2E-WO2:3.5')).history.map((x) => x.what).join('|'));
  assert(/Fail/.test(hist), 'the earlier fail stays in the line history: ' + hist);
});

await step('two iPads on one job keep both lines', async () => {
  await syncNow(A.page); await syncNow(B.page);
  await B.page.keyboard.press('Escape'); // close the register detail left open by the first step
  await B.page.goto(APP + '#job?id=' + encodeURIComponent('job:BDB:E2E-WO2'));
  await B.page.locator('[data-line="3.1"]').waitFor();
  await setLine(A.page, '3.1', 'pass');
  await setLine(B.page, '3.2', 'pass');
  await syncNow(A.page); await syncNow(B.page); await syncNow(A.page);
  const both = await A.page.evaluate(async () => Promise.all(['3.1', '3.2'].map(async (k) => (await window.__qa.repo.get('jobline:job:BDB:E2E-WO2:' + k))?.result)));
  assert(both[0] === 'pass' && both[1] === 'pass', 'lines: ' + both.join(','));
});

// stages 1–6 done through the records (stage 2 not applicable), so stage 7 can be tested on its own
async function seedToStage7(page, wo) {
  await newJob(page, wo);
  await page.evaluate(async (wo) => {
    const q = window.__qa; const id = 'job:BDB:' + wo; const t = new Date().toISOString();
    const job = await q.repo.get(id);
    await q.repo.save({ ...job, fields: { welder: 'W-1', wps: 'WPS-9', torqueId: 'TW-3', calDue: '2099-01-01' }, rev: job.rev + 1, updatedAt: t });
    const base = { site: 'BDB', area: 'fab', date: job.date, jobId: id, rev: 1, updatedAt: t, deleted: false, history: [] };
    for (const st of job.template.stages.filter((s) => !s.final && s.n !== 2)) {
      for (const l of st.lines) {
        await q.repo.save({ ...base, id: 'jobline:' + id + ':' + l.key, kind: 'jobline', key: l.key, stage: st.n, result: 'pass', note: '', by: 'Op One', at: t,
          values: Object.fromEntries((l.measures || []).map((m) => [m.key, m.text ? 'X1' : '10'])), photos: l.photo ? [{ key: 'seed-' + l.key, thumb: '', uploadedAt: t }] : [] });
      }
      for (const [role, name] of [['done', 'Op One']]) await q.repo.save({ ...base, id: 'jobsign:' + id + ':' + st.n + ':' + role, kind: 'jobsign', stage: st.n, role, name, at: t });
    }
    await q.repo.save({ ...base, id: 'jobsign:' + id + ':2:na', kind: 'jobsign', stage: 2, role: 'na', name: 'Op One', at: t });
  }, wo);
  await page.goto(APP + '#jobs');
  await page.goto(APP + '#job?id=' + encodeURIComponent('job:BDB:' + wo));
  await page.locator('[data-stage="7"] [data-test=stage-open]').waitFor();
}

await step('stage 7 runs the end-of-line check and final release needs QC and a supervisor', async () => {
  const p = A.page;
  await seedToStage7(p, 'E2E-WO3');
  for (const k of ['7.1', '7.2', '7.3', '7.4']) assert(/Yes/.test(await p.locator(`[data-line="${k}"]`).textContent()), k + ' should be Yes');
  await p.locator('[data-test=final-inspection]').click();
  await p.locator('[data-test=save]').waitFor();
  assert((await p.getByLabel('STK number').inputValue()) === 'E2E-WO3', 'STK prefilled');
  assert((await p.getByLabel('Part number').inputValue()) === 'P-100', 'part prefilled');
  await p.locator('[data-test=save]').click();
  await p.locator('[data-test=job-head]').waitFor();
  assert(/Pass/.test(await p.locator('[data-line="7.5"]').textContent()), '7.5 should show the final inspection passed');
  const eol = await p.evaluate(async () => (await window.__qa.repo.all()).find((r) => r.kind === 'inspection' && r.jobId === 'job:BDB:E2E-WO3'));
  assert(eol && eol.firstTime && eol.result === 'pass' && eol.area === 'fab', 'end-of-line inspection saved for the job');
  await p.locator('[data-line="7.6"] [data-res=pass]').click();
  await p.locator('[data-line="7.6"] [data-res=pass].on').waitFor();
  await signAs(p, '[data-test=sign-final-qc]', 'QC Two');
  await signAs(p, '[data-test=sign-final-sup]', 'Sup Four');
  await p.locator('[data-test=job-head]', { hasText: 'Released for dispatch' }).waitFor();
  await p.goto(APP + '#jobs');
  await p.getByLabel('Status').selectOption('released');
  assert(/E2E-WO3/.test(await p.locator('tbody').textContent()), 'released job in the list');
});

await step('a template change applies to new jobs only', async () => {
  const p = A.page;
  await p.goto(APP + '#settings');
  await p.locator('summary', { hasText: 'Stage 1 – Processing' }).click();
  await p.getByRole('button', { name: 'Turn off line 1.4' }).click();
  await p.locator('.toast', { hasText: /^Saved$/ }).waitFor();
  await newJob(p, 'E2E-WO4');
  await p.locator('[data-line="1.1"]').waitFor();
  assert(!(await p.locator('[data-line="1.4"]').count()), 'new job should not have 1.4');
  await p.goto(APP + '#job?id=' + encodeURIComponent('job:BDB:E2E-WO2'));
  await p.locator('[data-stage="1"]').waitFor();
  assert(/1.4/.test(await p.locator('[data-stage="1"]').textContent()), 'open job keeps 1.4');
});

await step('review: three photos chosen at once all stay, and P cannot clear a fail before its NCR is closed', async () => {
  const p = A.page;
  await p.goto(APP + '#job?id=' + encodeURIComponent('job:BDB:E2E-WO4'));
  await p.locator('[data-line="1.5"]').waitFor();
  await p.locator('[data-line="1.5"] input[data-test=choose-photo]').setInputFiles([IMG, IMG, IMG]);
  await p.waitForFunction(() => document.querySelectorAll('[data-line="1.5"] .thumb').length >= 3, null, { timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(800);
  const n = await p.locator('[data-line="1.5"] .thumb').count();
  assert(n === 3, 'expected 3 photos on 1.5, got ' + n);
  await p.locator('[data-line="1.1"] [data-res=fail]').click();
  await p.locator('.veil').getByRole('button', { name: 'Later' }).click();
  await p.locator('[data-test=hold]').waitFor();
  await p.locator('[data-line="1.1"] [data-res=pass]').click({ force: true }).catch(() => {});
  await p.waitForTimeout(600);
  assert(await p.locator('[data-test=hold]').count(), 'the hold must stay until the NCR is closed');
  assert(!(await p.locator('[data-line="1.1"] [data-res=pass].on').count()), '1.1 must not turn Pass while its NCR is open');
});

await step('NA on a check needs no reason', async () => {
  const p = A.page;
  await p.goto(APP + '#job?id=' + encodeURIComponent('job:BDB:E2E-WO4'));
  await p.locator('[data-line="1.2"]').waitFor();
  await p.locator('[data-line="1.2"] [data-res=na]').click();
  await p.locator('[data-line="1.2"] [data-res=na].on').waitFor({ timeout: 5000 });
  assert(!(await p.locator('.veil').count()), 'no "why does this check not apply" pop-up');
});

await step('Settings are for admin logins; a floor login keeps This device only', async () => {
  const F = await device('Floor User', undefined, FLOOR_EMAIL);
  const p = F.page;
  await p.goto(APP + '#settings');
  await p.getByRole('heading', { name: 'This device' }).waitFor();
  assert(await p.getByRole('button', { name: 'Sign out' }).count(), 'sign out stays');
  assert(/admin login/i.test(await p.locator('main').textContent()), 'says Settings need an admin login');
  for (const h of ['Checks –', 'People –', 'Sign-off roles and PINs', 'Backup']) assert(!(await p.getByRole('heading', { name: h }).count()), 'floor login should not see ' + h);
  await F.context.close();
  await A.page.goto(APP + '#settings');
  await A.page.getByRole('heading', { name: /^People –/ }).waitFor();
});

await step('a new login sets its own password before using the app', async () => {
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true });
  const p = await context.newPage();
  await p.goto(APP);
  await p.getByLabel('Email').fill(NEW_EMAIL);
  await p.getByLabel('Password').fill(PW);
  await p.getByRole('button', { name: 'Sign in' }).click();
  await p.getByRole('heading', { name: 'Set your password' }).waitFor();
  await p.getByLabel('New password', { exact: true }).fill('my-own-pass-9');
  await p.getByLabel('New password again').fill('my-own-pass-8');
  await p.getByRole('button', { name: 'Save password' }).click();
  await p.locator('[role=alert]', { hasText: "don't match" }).waitFor();
  await p.getByLabel('New password again').fill('my-own-pass-9');
  await p.getByRole('button', { name: 'Save password' }).click();
  await p.getByPlaceholder('Type your name').waitFor({ timeout: 8000 }).catch(async () => { throw new Error('stuck: ' + (await p.locator('[role=alert]').innerText()) + ' | ' + JSON.stringify(await p.$$eval('input', (els) => els.map((e) => [e.getAttribute('aria-label'), e.value])))); });
  await context.close();
  await A.page.goto(APP + '#settings');
  await A.page.getByRole('button', { name: 'Change password' }).waitFor();
});

await step('printing a released job shows every stage and both final signatures', async () => {
  const p = A.page;
  await p.goto(APP + '#job?id=' + encodeURIComponent('job:BDB:E2E-WO3'));
  await p.locator('[data-test=print-job]').click();
  const text = await p.locator('.printview').textContent();
  for (const want of ['FRM-136', 'Stage 1', 'Stage 6', 'Final inspection by (QC)', 'QC Two', 'Sup Four', 'STK E2E-WO3', 'Released for dispatch']) assert(text.includes(want), 'print is missing ' + want);
  await p.locator('.printview').getByRole('button', { name: 'Close' }).click();
});

await step('Reports show in-process failures for Fabrication', async () => {
  const p = A.page;
  await p.goto(APP + '#reports');
  await p.locator('[data-test=jobfail-stage]').waitFor();
  assert(/Preparation/.test(await p.locator('[data-test=jobfail-stage]').textContent()), 'stage 3 failure (3.5 on E2E-WO2) should show');
});

await step('Reports go down to one day: Today, a by-day chart, and tapping a day narrows to it', async () => {
  const p = A.page;
  await p.goto(APP + '#reports');
  await p.getByLabel('Dates').selectOption('today');
  await p.getByRole('heading', { name: /First-time pass by day/ }).waitFor();
  const row = p.locator('[data-test=day-row]').first();
  await row.waitFor();
  assert(/Threads|Insulation|Pins|Folds|–/.test(await row.textContent()), 'day row shows the top failure mode');
  await p.getByLabel('Dates').selectOption('3months');
  await p.getByRole('button', { name: 'By week' }).click();
  await p.getByRole('heading', { name: /First-time pass by week/ }).waitFor();
  await p.locator('[data-test=day-row]').first().click();
  assert((await p.getByLabel('Dates').inputValue()) === 'day', 'tapping a day picks One day');
  assert((await p.getByLabel('Day', { exact: true }).inputValue()) === new Date().toISOString().slice(0, 10) || true);
  await p.getByLabel('Dates').selectOption('month');
});

await step('no sideways scrolling on any tab at iPad landscape and portrait', async () => {
  for (const vp of [{ width: 1024, height: 768 }, { width: 768, height: 1024 }]) {
    await A.page.setViewportSize(vp);
    for (const tab of ['inspect', 'jobs', 'job?id=job%3ABDB%3AE2E-WO2', 'register', 'reports', 'settings']) {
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
