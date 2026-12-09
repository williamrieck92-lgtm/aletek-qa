import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { standin } from '../scripts/standin.mjs';
import { createMemoryBackend } from '../src/store/memory.js';
import { createRepo } from '../src/store/repo.js';
import { createApi } from '../src/sync/api.js';
import { createSync } from '../src/sync/engine.js';
import { mergeRecord } from '../src/lib/merge.js';
import { newInspection, finalise, cycleCheck } from '../src/lib/model.js';

let srv, url;
const USER = 'qa-bdb-blankets@example.com', PW = 'floor-pass';
const FLOOR = 'floor-ipad@example.com', NEWBIE = 'new-starter@example.com';
before(async () => { srv = await standin(0, { [USER]: PW, [FLOOR]: PW, [NEWBIE]: PW }, { admins: [USER], mustSet: [NEWBIE] }); url = `http://localhost:${srv.port}`; });
after(() => srv.server.close());

const user = { id: 'u', name: 'Tester' };
const insp = (part) => finalise(newInspection({ site: 'BDB', area: 'blankets', date: '2026-12-08', shift: 'A Day', stk: '1', spf: '2', part, operator: 'Op', inspector: 'QC' }), user);

async function device(cfgUrl = url, who = USER) {
  const backend = createMemoryBackend();
  const repo = createRepo(backend);
  const api = createApi({ url: cfgUrl, anonKey: 'anon' }, repo);
  await api.signIn(who, PW);
  const sync = createSync({ repo, api });
  return { backend, repo, api, sync };
}

test('records saved on one device arrive on another', async () => {
  const a = await device(), b = await device();
  for (const p of ['p1', 'p2', 'p3']) await a.repo.save(insp(p));
  const r = await a.sync.syncNow();
  assert.equal(r.pushed, 3);
  assert.equal((await a.repo.outbox()).length, 0);
  await b.sync.syncNow();
  const got = (await b.repo.all({ kind: 'inspection' })).map((x) => x.part).sort();
  assert.ok(['p1', 'p2', 'p3'].every((p) => got.includes(p)));
  const one = (await b.repo.all()).find((x) => x.part === 'p2');
  assert.equal(one._dirty, undefined);
  assert.equal(one.stk, '1');
});

test('a photo uploads once and downloads on another device', async () => {
  const a = await device(), b = await device();
  const rec = { ...insp('photo-part'), photos: [{ key: 'ph-1.jpg', thumb: 'data:x', takenAt: '' }] };
  await a.repo.putPhoto('ph-1.jpg', new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }));
  await a.repo.save(rec);
  assert.equal((await a.sync.syncNow()).photos, 1);
  assert.equal((await a.sync.syncNow()).photos, 0);
  assert.ok(srv.objects.has(`qa-photos/BDB/${rec.id}/ph-1.jpg`));
  await b.sync.syncNow();
  const blob = await b.sync.photo(await b.repo.get(rec.id), 'ph-1.jpg');
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [1, 2, 3]);
});

test('the same record edited on two devices keeps the later edit and records the other', async () => {
  const a = await device(), b = await device();
  const rec = insp('conflict');
  await a.repo.save(rec);
  await a.sync.syncNow();
  await b.sync.syncNow();
  const ea = finalise({ ...(await a.repo.get(rec.id)), notes: 'from A' }, user);
  ea.updatedAt = '2026-12-08T01:00:00.000Z';
  const eb = finalise({ ...(await b.repo.get(rec.id)), notes: 'from B' }, user);
  eb.updatedAt = '2026-12-08T02:00:00.000Z';
  await a.repo.save(ea);
  await b.repo.save(eb);
  await a.sync.syncNow();
  await b.sync.syncNow();
  await a.sync.syncNow();
  const fa = await a.repo.get(rec.id), fb = await b.repo.get(rec.id);
  assert.equal(fa.notes, 'from B');
  assert.equal(fb.notes, 'from B');
  const h = fb.history.filter((x) => x.what.startsWith('Edited on two devices'));
  assert.equal(h.length, 1);
  assert.equal(h[0].other.notes, 'from A');
  assert.equal(srv.rows.get(rec.id).data.notes, 'from B');
});

test('mergeRecord prefers the later edit either way round', () => {
  const l = { id: 'x', rev: 2, _baseRev: 1, _dirty: true, updatedAt: '2026-12-08T03:00:00Z', notes: 'L', history: [] };
  const r = { id: 'x', rev: 2, updatedAt: '2026-12-08T01:00:00Z', notes: 'R', history: [] };
  const m = mergeRecord(l, r);
  assert.equal(m.notes, 'L');
  assert.equal(m.rev, 3);
  assert.equal(m.history.at(-1).other.notes, 'R');
});

test('the outbox survives a restart and is pushed once', async () => {
  const a = await device();
  const rec = insp('restart');
  await a.repo.save(rec);
  const repo2 = createRepo(a.backend);
  assert.deepEqual(await repo2.outbox(), [rec.id]);
  const sync2 = createSync({ repo: repo2, api: createApi({ url, anonKey: 'anon' }, repo2) });
  await sync2.syncNow();
  const before = srv.rows.size;
  await sync2.syncNow();
  assert.equal(srv.rows.size, before);
  assert.equal([...srv.rows.values()].filter((x) => x.id === rec.id).length, 1);
});

test('an expired sign-in that cannot refresh keeps records queued', async () => {
  const a = await device();
  await a.repo.save(insp('expired'));
  const s = await a.repo.kvGet('session');
  await a.repo.kvSet('session', { ...s, expires_at: 1, refresh_token: 'bad' });
  // the app reopened later (a new api reads the stored, expired session)
  const sync = createSync({ repo: a.repo, api: createApi({ url, anonKey: 'anon' }, a.repo) });
  await sync.syncNow();
  assert.equal(sync.status().state, 'signed-out');
  assert.equal((await a.repo.outbox()).length, 1);
  assert.equal((await a.repo.all()).length, 1);
});

test('no connection shows offline with the number waiting', async () => {
  const a = await device();
  const api = createApi({ url: 'http://localhost:1', anonKey: 'anon' }, a.repo);
  const sync = createSync({ repo: a.repo, api });
  await a.repo.save(insp('o1'));
  await a.repo.save(insp('o2'));
  await sync.syncNow();
  assert.equal(sync.status().state, 'offline');
  assert.equal(sync.status().waiting, 2);
});

test('pull pages through more rows than one page', async () => {
  const a = await device(), b = await device();
  const recs = Array.from({ length: 12 }, (_, i) => insp(`page${i}`));
  await a.repo.saveMany(recs);
  await a.sync.syncNow();
  const sync = createSync({ repo: b.repo, api: b.api, pageSize: 5 });
  await sync.syncNow();
  const parts = new Set((await b.repo.all()).map((x) => x.part));
  assert.ok(recs.every((r) => parts.has(r.part)));
});

test('a local edit made while a push is in flight stays queued', async () => {
  const a = await device();
  const rec = insp('inflight');
  await a.repo.save(rec);
  const ob = await a.repo.outbox();
  const snapshot = await a.repo.get(rec.id);
  await a.repo.save(finalise(cycleCheck(await a.repo.get(rec.id), 'threads'), user));
  await a.repo.markPushed([snapshot]);
  assert.deepEqual(await a.repo.outbox(), ob);
});

// ---- final review fixes ----
const findLocal = async (d, part) => (await d.repo.all()).find((x) => x.part === part);

test('a row that commits late with a lower sequence number is still pulled', async () => {
  const a = await device(), b = await device();
  await a.repo.save(insp('early-seq'));
  await a.sync.syncNow();
  await b.sync.syncNow();
  const top = Math.max(...[...srv.rows.values()].map((r) => r.seq));
  const late = insp('late-commit');
  // another device's transaction took seq (top - 1) but only became visible now
  srv.rows.set(late.id, { id: late.id, kind: 'inspection', site: 'BDB', area: 'blankets', date: late.date, data: late, rev: late.rev, deleted: false, seq: top - 1 });
  await b.sync.syncNow();
  assert.ok(await findLocal(b, 'late-commit'), 'late row was skipped');
});

test('saving a copy that is older than the stored record keeps both versions', async () => {
  const a = await device();
  const rec = insp('stale');
  await a.repo.save(rec);
  await a.sync.syncNow();
  const draft = await a.repo.get(rec.id); // screen opened at rev 1
  // meanwhile another device's edit (rev 2) arrives
  await a.repo.applyRemote([{ data: { ...draft, rev: 2, notes: 'other device', updatedAt: '2026-12-08T01:00:00.000Z' } }]);
  const mine = finalise({ ...draft, notes: 'mine' }, user); // rev 2 from a stale base
  mine.updatedAt = '2026-12-08T02:00:00.000Z';
  await a.repo.save(mine);
  const got = await a.repo.get(rec.id);
  assert.equal(got.notes, 'mine');
  assert.ok(got.rev > 2);
  assert.ok(got.history.some((x) => x.what.startsWith('Edited on two devices') && x.other.notes === 'other device'));
});

test('the server keeps both versions when two devices push the same rev', async () => {
  const a = await device(), b = await device();
  const rec = insp('server-guard');
  await a.repo.save(rec);
  await a.sync.syncNow();
  await b.sync.syncNow();
  const ea = finalise({ ...(await a.repo.get(rec.id)), notes: 'A' }, user); ea.updatedAt = '2026-12-08T05:00:00.000Z';
  const eb = finalise({ ...(await b.repo.get(rec.id)), notes: 'B' }, user); eb.updatedAt = '2026-12-08T04:00:00.000Z';
  // both pulled already; push without pulling in between (a race inside one cycle)
  await a.api.upsert([{ id: rec.id, kind: 'inspection', site: 'BDB', area: 'blankets', date: ea.date, data: ea, rev: ea.rev, deleted: false }]);
  await b.api.upsert([{ id: rec.id, kind: 'inspection', site: 'BDB', area: 'blankets', date: eb.date, data: eb, rev: eb.rev, deleted: false }]);
  const row = srv.rows.get(rec.id);
  assert.equal(row.data.notes, 'A');
  assert.ok(row.rev > ea.rev);
  assert.ok(row.data.history.some((x) => x.other?.notes === 'B'));
});

test("a device's own echo after an in-flight edit is not a conflict", async () => {
  const a = await device();
  const rec = insp('echo');
  await a.repo.save(rec);
  const sent = await a.repo.get(rec.id);
  await a.api.upsert([{ id: sent.id, kind: 'inspection', site: 'BDB', area: 'blankets', date: sent.date, data: (({ _dirty, _baseRev, ...d }) => d)(sent), rev: sent.rev, deleted: false }]);
  await a.repo.save(finalise({ ...(await a.repo.get(rec.id)), notes: 'edited during push' }, user));
  await a.repo.markPushed([sent]);
  await a.sync.syncNow(); // pulls its own echo, then pushes the edit
  const got = await a.repo.get(rec.id);
  assert.equal(got.notes, 'edited during push');
  assert.ok(!got.history.some((x) => x.what.startsWith('Edited on two devices')), 'false conflict recorded');
});

test('identical records imported on two devices merge without conflict entries', async () => {
  const a = await device(), b = await device();
  const rec = { ...insp('same-import'), id: 'aaaaaaaa-0000-5000-8000-000000000001', imported: true, createdAt: '', updatedAt: '', history: [] };
  await a.repo.save(rec);
  await b.repo.save(structuredClone(rec));
  await a.sync.syncNow();
  await b.sync.syncNow();
  const got = await b.repo.get(rec.id);
  assert.equal(got.history.length, 0);
  assert.equal((await b.repo.outbox()).length, 0);
});

test('a rejected access token is refreshed once and the call retried', async () => {
  const a = await device();
  await a.repo.save(insp('retry-401'));
  const s = await a.repo.kvGet('session');
  await a.repo.kvSet('session', { ...s, access_token: 'tok-bogus-user' });
  const sync = createSync({ repo: a.repo, api: createApi({ url, anonKey: 'anon' }, a.repo) });
  await sync.syncNow();
  assert.equal(sync.status().state, 'idle');
  assert.equal((await a.repo.outbox()).length, 0);
});

test("a job line's photo is marked uploaded on the record after it uploads", async () => {
  const a = await device(), b = await device();
  const t = new Date().toISOString();
  const line = { id: 'jobline:job:BDB:W9:1.5', kind: 'jobline', site: 'BDB', area: 'fab', date: '2026-12-09', jobId: 'job:BDB:W9', key: '1.5', stage: 1, result: 'pass', values: {}, photos: [{ key: 'jl-1.jpg', thumb: 'data:x', takenAt: t }], by: 'Op One', at: t, rev: 1, updatedAt: t, deleted: false, history: [] };
  await a.repo.putPhoto('jl-1.jpg', new Blob([new Uint8Array([9])], { type: 'image/jpeg' }));
  await a.repo.save(line);
  await a.sync.syncNow();
  assert.ok(srv.objects.has(`qa-photos/BDB/${line.id}/jl-1.jpg`));
  await b.sync.syncNow();
  const got = await b.repo.get(line.id);
  assert.ok(got.photos[0].uploadedAt, 'B sees the photo as uploaded');
  assert.equal((await a.repo.outbox()).length, 0, 'the mark itself was pushed in the same sync');
  const before = (await a.repo.get(line.id)).rev;
  await a.sync.syncNow();
  assert.equal((await a.repo.get(line.id)).rev, before, 'no extra edits once marked');
});

test('review: marking a job photo uploaded keeps an edit made while it uploaded', async () => {
  const a = await device();
  const t = new Date().toISOString();
  const line = { id: 'jobline:job:BDB:W8:1.5', kind: 'jobline', site: 'BDB', area: 'fab', date: '2026-12-09', jobId: 'job:BDB:W8', key: '1.5', stage: 1, result: '', values: {}, photos: [{ key: 'jl-8.jpg', thumb: 'data:x', takenAt: t }], by: '', at: '', rev: 1, updatedAt: t, deleted: false, history: [] };
  await a.repo.putPhoto('jl-8.jpg', new Blob([new Uint8Array([8])], { type: 'image/jpeg' }));
  await a.repo.save(line);
  const getPhoto = a.repo.getPhoto.bind(a.repo);
  a.repo.getPhoto = async (k) => { // the operator taps Pass while the photo is on its way up
    const cur = await a.repo.get(line.id);
    await a.repo.save({ ...cur, result: 'pass', by: 'Op One', rev: cur.rev + 1, updatedAt: new Date(Date.now() + 5).toISOString() });
    a.repo.getPhoto = getPhoto;
    return getPhoto(k);
  };
  await a.sync.syncNow();
  const got = await a.repo.get(line.id);
  assert.equal(got.result, 'pass', 'the Pass survives');
  assert.ok(got.photos[0].uploadedAt);
});

test('admin: only admin logins change Settings and job checks; others are told and the cloud skips their changes', async () => {
  const admin = await device(), floor = await device(url, FLOOR);
  assert.equal(await admin.api.isAdmin(), true);
  assert.equal(await floor.api.isAdmin(), false);
  const t = new Date().toISOString();
  const rec = (id, by) => ({ id, kind: id.split(':')[0], site: 'BDB', area: 'fab', date: '', rev: 1, updatedAt: t, deleted: false, history: [], note: by });
  await floor.repo.save(rec('settings:BDB:zz', 'floor'));
  await floor.repo.save(rec('jobtemplate:BDB:zz', 'floor'));
  await floor.repo.save(rec('signer:BDB:op zz', 'floor'));
  await floor.sync.syncNow();
  assert.equal((await floor.repo.outbox()).length, 0, 'nothing left stuck in the outbox');
  assert.ok(!srv.rows.has('settings:BDB:zz') && !srv.rows.has('jobtemplate:BDB:zz'), 'cloud skipped the floor login settings');
  assert.ok(srv.rows.has('signer:BDB:op zz'), 'PINs are still set by anyone');
  await admin.repo.save(rec('settings:BDB:zz', 'admin'));
  await admin.sync.syncNow();
  assert.equal(srv.rows.get('settings:BDB:zz').data.note, 'admin');
});

test('admin: a login made admin while signed in is recognised when Settings next checks', async () => {
  const floor = await device(url, FLOOR);
  assert.equal(await floor.api.isAdmin(), false);
  srv.setAdmin(FLOOR, true);
  try {
    assert.equal(await floor.api.isAdmin({ recheck: true }), true);
  } finally { srv.setAdmin(FLOOR, false); }
  assert.equal(await floor.api.isAdmin({ recheck: true }), false, 'and loses it again');
});

test('password: a new login must set its own password, which then replaces the starting one', async () => {
  const d = await device(url, NEWBIE);
  assert.equal(await d.api.mustSetPassword(), true);
  assert.equal(await (await device()).api.mustSetPassword(), false, 'other logins are not asked');
  await assert.rejects(d.api.setPassword('short'), /at least 8/);
  await d.api.setPassword('my-own-pass-9');
  assert.equal(await d.api.mustSetPassword(), false);
  const again = createApi({ url, anonKey: 'anon' }, createRepo(createMemoryBackend()));
  await assert.rejects(again.signIn(NEWBIE, PW), /not accepted/);
  await again.signIn(NEWBIE, 'my-own-pass-9');
  assert.equal(await again.mustSetPassword(), false, 'not asked again');
});
