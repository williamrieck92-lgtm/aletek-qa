# Aletek QA Inspection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an offline-capable inspection app (iPad and PC) for Blankets and Fab end-of-line checks at Bundaberg and El Paso. It has per-record shared sync to Supabase, photos, failure-mode reporting and import of the existing Excel registers.

**Architecture:** A vanilla-JS PWA bundled with esbuild, laid out like `C:\rca tool\pwa`. Records are JSON documents in IndexedDB with an outbox. A sync engine pulls rows by a server sequence number and pushes the outbox to one Supabase table (`qa_records`), with photos in a private bucket (`qa-photos`). Pure logic (model, stats, import, merge) lives in `src/lib/` and is unit-tested under Node. The UI is plain DOM modules in `src/ui/`, tested end-to-end with Playwright against a local Supabase stand-in.

**Tech Stack:** Node 24, esbuild, node:test, Playwright, ExcelJS, SheetJS `xlsx` 0.18.5 (import), exifr, fflate, @fontsource/montserrat. No framework, no chart library (plain SVG).

**Spec:** `docs/superpowers/specs/2026-12-08-qa-inspection-design.md`

## Global Constraints

- Project root `C:\rca tool\qa-inspection\`, its own git repo; commit after every task with the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Supabase project `kelykmqzfajgzfogtkua`, URL `https://kelykmqzfajgzfogtkua.supabase.co`, publishable key as in `pwa/src/cloud-config.js`. Own table `qa_records`, own bucket `qa-photos`. Never touch `ncr_sync_state`, `ncr-sync`, `sync_state` or `sync`. Never put a service_role key in the app.
- Sites `BDB` (Bundaberg) and `ELP` (El Paso). Areas `blankets` and `fab`. Default `AREAS_BY_SITE = { BDB: ['blankets','fab'], ELP: ['blankets'] }`.
- Photos: max edge 2560 px JPEG; thumbnail ~240 px stored in the record. Reuse `pwa/src/photo.js`.
- Weeks: ISO 8601 (Mon–Sun), labelled `YYYY-Www`. Dates `YYYY-MM-DD` in the device's local time.
- Deletion is soft only (`deleted: true` + `deletedReason`). RLS grants no DELETE.
- **No real Aletek data is committed** (the repo will be public). Tests that use the real workbooks read them from `process.env.QA_FIXTURES` and skip when it isn't set.
- Look and feel: Aletek, as in the NCM app (dark header `#1a1819`, red `#e30414`, Montserrat). Touch targets at least 44 px. Must work at 1024×768 (iPad landscape), 768×1024 and 1366×768 (PC).
- All UI copy is in plain English, with no jargon on screen.

## Review Focus

1. **The same record edited on two devices while offline.** Both versions are kept: the later `updatedAt` wins and the losing version is stored in `history`. → test in Task 4.
2. **The app is closed or killed during a sync or photo upload.** The outbox and pending photos survive a restart and are retried, with no duplicate rows. → tests in Task 4 (outbox replay) and Task 9 (e2e reload mid-queue).
3. **The same workbook imported twice, or overlapping files.** Stable ids mean the second run changes nothing. → test in Task 3.
4. **A shared iPad's sign-in expires during a long offline shift.** Records stay queued; if the refresh token fails, the chip says "Sign in again" and nothing is lost. → test in Task 4.
5. **A check, mode, person or minor mode is renamed or turned off in Settings.** Old records keep showing and reporting under the name they were saved with. → test in Task 2 (stats use stored strings) and Task 8.

---

### Task 1: Project scaffold and core model

**Files:**
- Create: `package.json`, `.gitignore` (`node_modules/`, `dist/`, `test-results/`), `src/lib/dates.js`, `src/lib/ids.js`, `src/lib/defaults.js`, `src/lib/model.js`
- Copy: `C:\rca tool\pwa\public\*` → `public/`
- Test: `test/model.test.mjs`

**Interfaces:**
- Produces:
  - `dates.js`: `isoWeek(dateStr) -> 'YYYY-Www'`, `excelSerialToISO(n) -> 'YYYY-MM-DD'`, `todayISO() -> string`
  - `ids.js`: `uuid() -> string`, `stableId(...parts: string[]) -> string` (deterministic, uuid-shaped: SHA-1 of the joined parts, version nibble 5)
  - `defaults.js`: `SITES`, `AREAS_BY_SITE`, `DEFAULT_SHIFTS = { BDB: ['A Day','B Day','Combined'], ELP: ['Day','Night'] }`, `DEFAULT_CHECKS = { blankets: Check[], fab: Check[] }`, `DEFAULT_MODES = { blankets: Mode[], fab: Mode[] }`, `defaultSettings(site, area) -> Settings`. `Check = { key, label, optional: bool, mode: string, active: true }` (where `mode` is the failure mode a fail on this check defaults to). `Mode = { name, active, minors: [{ name, active }] }`. Lists exactly as spec §7.
  - `model.js`: `newInspection({ site, area, date, shift, stk, spf, part, operator, inspector, checks }) -> Inspection` (checks start `'pass'`, optional ones `'na'`); `cycleCheck(insp, key) -> Inspection` (pass→fail→na→pass; going to fail adds a failure `{ id, check: key, mode: check.mode, minor: '', person: insp.operator, note: '', ncr: '', photos: [] }`, leaving fail removes it); `finalise(insp, user) -> Inspection` (sets `result`, `rev+1`, `updatedAt`, `updatedBy`, pushes a history line); `makeRecheck(failed, user) -> Inspection` (`firstTime:false`, `recheckOf`, same header fields); `softDelete(insp, reason, user)`.

- [ ] **Step 1:** `package.json`: `"type":"module"`; scripts `test: node --test test/*.test.mjs`, `build: node scripts/build.mjs`, `serve: node scripts/serve.mjs`, `standin: node scripts/standin.mjs`, `test:e2e: node test/e2e.mjs`; dependencies as in Tech Stack (same versions as `pwa/package.json`), plus devDependencies esbuild and playwright. Run `npm install`. Expected: no errors.
- [ ] **Step 2: Write failing tests** in `test/model.test.mjs`:
  - `isoWeek('2026-12-07') === '2026-W50'`, `isoWeek('2026-01-01') === '2026-W01'`, `isoWeek('2027-01-01') === '2026-W53'`
  - `excelSerialToISO(45992) === '2025-12-01'`, `excelSerialToISO(46356) === '2026-11-30'`
  - `stableId('a','b') === stableId('a','b')` and `!== stableId('a','c')`, and it matches `/^[0-9a-f-]{36}$/`
  - `DEFAULT_CHECKS.blankets.length === 15` and the optional keys are exactly Joins, Sew lines, Cables, Binding tape; `DEFAULT_CHECKS.fab.length === 13` with Pickle and Anti-seize optional
  - `newInspection` blankets: 11 checks `'pass'`, 4 `'na'`, `failures.length === 0`, `firstTime === true`
  - `cycleCheck` on Insulation → `'fail'` with one failure, mode `'Insulation'`, person = operator; cycled again → `'na'` with failures empty
  - `finalise` with one fail → `result === 'fail'`, `rev === 1`; with none → `'pass'`
  - `makeRecheck(failed).firstTime === false && .recheckOf === failed.id`
- [ ] **Step 3:** Run `npm test`. Expected: FAIL (modules missing).
- [ ] **Step 4:** Implement the four modules to the interfaces above.
- [ ] **Step 5:** Run `npm test`. Expected: PASS.
- [ ] **Step 6:** Commit `feat: scaffold and inspection model`.

### Task 2: Reporting statistics

**Files:**
- Create: `src/lib/stats.js`
- Test: `test/stats.test.mjs`

**Interfaces:**
- Consumes: `isoWeek` (Task 1); records `{ kind: 'inspection'|'tally', ... }`
- Produces: `filterRecords(records, f) -> records`, where `f = { site?, area?, from?, to?, shift?, person?, part?, result? }` and soft-deleted records are always excluded. `summarise(records) -> Summary`:
  ```
  { checked, passed, failedParts, failures, ftpPct,             // ftpPct = passed / checked (0 when checked = 0)
    byWeek:  [{ week, checked, failedParts, ftpPct }],
    byDay:   [{ date, checked, failedParts, ftpPct }],
    byMode:  [{ mode, count, minors: [{ minor, count }] }],    // sorted desc
    byCheck: [{ check, count }], byPart: [{ part, count }], byShift: [{ shift, checked, failedParts }],
    byPersonMode: { people: string[], modes: string[], cells: { [person]: { [mode]: n } }, totals: { [person]: n } } }
  ```
  Counting rules: `checked` = first-time inspections without `countedInTally` + the sum of `tally.checked`. `failedParts` = first-time inspections with `result 'fail'`. `passed = checked − failedParts`. Re-checks never count toward checked. `failures` = the number of failure entries. A failure's person is `failure.person || inspection.operator || 'No initials'`. A missing mode shows as `'Unclassified'`. Group by the **stored strings** and never look anything up in the current settings.

- [ ] **Step 1: Write failing tests:**
  - 10 first-time inspections with 2 failed (one with 2 failures) plus 1 re-check → `checked 10, failedParts 2, failures 3, ftpPct 0.8`
  - A tally `{ date:'2025-12-01', checked: 31 }` plus 6 failed inspections with `countedInTally` → `checked 31, failedParts 6, ftpPct ≈ 0.8065` (matches El Paso WK49 day 1, 0.80645)
  - `byMode` is sorted desc and its minors add up to the mode count
  - `byPersonMode.cells['Tamika Cross']['Insulation'] === 1`
  - Soft-deleted records are excluded, and `filterRecords` with `from/to` is inclusive
  - **(Review Focus 5)** A record whose mode `'Old Mode'` is no longer in `DEFAULT_MODES` still shows in `byMode` as `'Old Mode'`
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement `stats.js`.
- [ ] **Step 4:** Run `npm test`. Expected: PASS.
- [ ] **Step 5:** Commit `feat: reporting statistics`.

### Task 3: Import of the existing registers

**Files:**
- Create: `src/lib/import.js`
- Test: `test/import.test.mjs` (synthetic workbooks built with `xlsx` in the test, plus optional real files from `QA_FIXTURES`)

**Interfaces:**
- Consumes: `excelSerialToISO`, `stableId`, `newInspection`, `DEFAULT_CHECKS`, `DEFAULT_MODES`
- Produces: `detectWorkbook(wb) -> 'bdb-blankets'|'bdb-fab'|'elp-register'|null` (by sheet names and header row), `parseWorkbook(wb, { fileName, inspector }) -> { records, warnings: string[], newModes: string[], counts: { inspections, failures, tallies } }`, `normaliseMode(raw, area) -> string`.

Rules (spec §10, column positions taken from the real files):
- **BDB blankets**: sheets matching `/^QA Checklist Wk/`. Columns: 0 date (serial), 1 shift, 2 STK, 3 SPF, 4 part, 5 person, 6 First Time Pass, 7–21 the 15 checks in `DEFAULT_CHECKS.blankets` order. Skip rows where STK is `false` or empty. For each check, `true` → pass; `false` on an optional check → na; `false` on a core check → fail if the row is Fail, else na. `result` comes from column 6. Register sheets `/^QA Register Wk/`: columns 0 date, 1 shift, 2 STK, 3 SPF, 4 part, 5 issue, 6 person, 7 mode, 8 minor (ignore columns ≥ 9). Data rows have a numeric date and a part. Attach each to the first failed inspection with the same date, STK and part that doesn't already have that register row, as a failure `{ check: first failed check key or '', mode, minor, person, note: issue }`. If there's no match, create a failed inspection. Warn on any date more than 45 days from the sheet's median date (e.g. the `46085` row).
- **BDB fab**: `/^QA checklist Week/`. Columns: 0 date, 1 STK, 2 part, 3 First Time Pass, 4–16 the 13 fab checks. `/^QA register Week/`: 0 date, 1 STK, 2 part, 3 issue, 4 person → failure with `mode: ''`.
- **ELP register** (every sheet except names starting `sample`): a row with numeric col 0 > 40000 is a failure row (0 date, 1 part, 2 issue, 3 person, 4 mode) → its own failed inspection (`site 'ELP'`, `area 'blankets'`, `countedInTally: true`). A row with numeric col 0 ≤ 1 and a numeric col 2 is a daily total → `tally { date: last failure date seen on the sheet, checked: col 2, failed: col 1 }`. A row with an empty col 0 but an issue in col 2 belongs to the previous date.
- `normaliseMode`: trim, case-insensitive, and aliases `pin, pining → Pinning`; `backstiching → Backstitching`; `fold, pleat → Folds`; `cables → Cables/Wire`; `binding, white tape → White Tape / Binding`; `top sew → Top Sew`; `material → Material`. Anything unknown is title-cased, kept, and listed in `newModes`.
- Ids: `stableId(fileName-independent key)`: `site|area|sheet|rowIndex` for inspections, `+|reg|rowIndex` for failures, `site|tally|date` for tallies. Every imported record has `imported: true`.

- [ ] **Step 1: Write failing tests** using a workbook built in memory (`XLSX.utils.aoa_to_sheet`) that copies the real layout:
  - A blankets checklist row with Threads `false` and FTP `Fail` → Threads `'fail'`, Joins `'na'`
  - A register row with matching date, STK and part → attached to that inspection (no new inspection), mode `Threads`, minor `Loose threads`
  - Rows full of `false` are skipped
  - The ELP sheet `WK49` rows from spec data (`45992 | 100-159 | Missing Pin | Salvador Rico | Pinning` ×6, then `0.806… | 6 | 31`) → 6 inspections plus a tally `{ date:'2025-12-01', checked:31, failed:6 }`
  - `normaliseMode('PIning') === 'Pinning'`, `normaliseMode('top sew ') === 'Top Sew'`, `normaliseMode('Bartack ')` → `'Bartack'` and listed in `newModes`
  - **(Review Focus 3)** Parsing the same workbook twice gives an identical set of ids
  - When `QA_FIXTURES` is set: the real El Paso `Register.xlsx` gives 774 failures (±0), and the real BDB blankets file has ≥ 1 warning (the `46085` row)
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement `import.js`.
- [ ] **Step 4:** Run `npm test`, then `QA_FIXTURES="<folder with the real workbooks>" npm test`. Expected: PASS for both.
- [ ] **Step 5:** Commit `feat: import existing QA registers`.

### Task 4: Local store, outbox and sync engine

**Files:**
- Create: `src/store/idb.js` (adapted from `pwa/src/idb.js`: database `aletek-qa`, stores `records`, `files`, `kv`), `src/store/memory.js` (the same interface in memory, for tests), `src/store/repo.js`, `src/lib/merge.js`, `src/sync/api.js`, `src/sync/engine.js`, `src/cloud-config.js`, `scripts/standin.mjs`, `docs/supabase-setup.sql`
- Test: `test/sync.test.mjs`

**Interfaces:**
- Backend interface (idb and memory): `get(store, key)`, `put(store, key, value)`, `del(store, key)`, `all(store) -> value[]`, `keys(store)`.
- `repo.js`: `createRepo(backend) -> { save(record), saveMany(records), get(id), all({ kind? }), putPhoto(key, blob), getPhoto(key), outbox() -> ids[], clearOutbox(ids), kvGet(k), kvSet(k, v), applyRemote(rows) -> changedCount }`. `save` puts the record in `records`, adds its id to the `outbox` kv set, and emits `window`/`EventTarget` event `records-changed` when available.
- `merge.js`: `mergeRecord(local, remote) -> record`. If the local record has unpushed edits and `remote.rev > local.baseRev`: the winner is the one with the later `updatedAt`; append `{ at, by, what: 'Edited on two devices – kept the later version', other: <loser without history> }` to the winner's history; `rev = max(rev) + 1`; the result stays in the outbox. Otherwise the remote record replaces the local one.
- `api.js`: `createApi({ url, anonKey }, kv) -> { signIn(email, pw), signOut(), userId(), token(), pullSince(seq, limit=500) -> rows[], upsert(rows), uploadPhoto(path, blob), downloadPhoto(path) -> Blob }`. REST: `GET /rest/v1/qa_records?seq=gt.{n}&order=seq.asc&limit={limit}`, `POST /rest/v1/qa_records?on_conflict=id` with `Prefer: resolution=merge-duplicates,return=minimal`. Storage: `/storage/v1/object/qa-photos/{path}` with `x-upsert: true`. The token-refresh logic is copied from `pwa/src/sync.js` `token()`.
- Row shape: `{ id, kind, site, area, date, data (the whole record), rev, deleted, updated_by }`. The server sets `updated_at` and `seq`.
- `engine.js`: `createSync({ repo, api, now }) -> { start(), stop(), syncNow() -> Promise<{ pulled, pushed, photos }>, status() }`. Each cycle: pull (paging until fewer than limit come back) → `applyRemote` via `mergeRecord` → push the outbox in batches of 100 → upload photos listed in records whose `key` is not in kv `uploaded_photos`. Status is `'off'|'idle'|'syncing'|'offline'|'signed-out'|'error'` plus `waiting: n`, dispatched as event `sync-status`. Triggers: start, 5 s after `records-changed`, every 60 s, `online`, and `visibilitychange` to hidden.
- `docs/supabase-setup.sql`: table `qa_records` (spec §9 columns, `seq bigint not null`), sequence `qa_records_seq`, a `before insert or update` trigger setting `seq = nextval(...)` and `updated_at = now()`, an index on `seq`, RLS on, `authenticated` select/insert/update policies (`using (true)`), `revoke all from anon`, a private bucket `qa-photos` (50 MB limit) with authenticated select/insert/update policies limited to `bucket_id = 'qa-photos'`. It must be safe to run again.
- `standin.mjs`: `standin(port, users) -> { server, rows, objects, log }` emulating the auth token endpoints (as in `pwa/scripts/standin.mjs`), `qa_records` GET with `seq=gt.` and POST upsert (assigning increasing seq), and storage for `qa-photos`. It runs alone too: `node scripts/standin.mjs 54321`.

- [ ] **Step 1: Write failing tests** (memory backend plus the stand-in on a random port):
  - Device A saves 3 inspections → `syncNow` → device B `syncNow` → B has the same 3 with the same data
  - A new photo is uploaded once; a second `syncNow` uploads 0
  - **(Review Focus 1)** A and B both edit record X offline (A at t1, B at t2 > t1) → after both sync, both hold B's version, `history` has one "Edited on two devices" entry containing A's version, and the stand-in holds the same
  - **(Review Focus 2)** Save → throw away the repo object and make a new one on the same backend → the outbox still lists the id → sync pushes it once (stand-in row count unchanged on a second sync)
  - **(Review Focus 4)** Expired access token plus a refresh token the stand-in rejects → status `'signed-out'`, outbox unchanged, records still readable
  - Server down (closed port) → status `'offline'`, `waiting` = outbox size
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement the store, merge, api, engine, stand-in and SQL.
- [ ] **Step 4:** Run `npm test`. Expected: PASS.
- [ ] **Step 5:** Commit `feat: shared per-record sync with outbox`.

### Task 5: App shell, sign-in and inspector picker

**Files:**
- Create: `src/index.html`, `src/app.js`, `src/styles.css`, `src/ui/dom.js`, `src/ui/shell.js`, `src/ui/signin.js`, `src/ui/sync-chip.js`
- Copy: `pwa/src/photo.js` → `src/photo.js` (unchanged apart from `THUMB_EDGE = 240`)
- Create: `scripts/build.mjs`, `scripts/serve.mjs` (adapted from `pwa/`: entry `src/app.js`, html from `src/index.html`, vendored `exceljs.min.js` and `xlsx.full.min.js` loaded on demand, fonts, manifest name `Aletek QA Inspection` / short name `Aletek QA`, cache prefix `aletek-qa-`)

**Interfaces:**
- `dom.js`: `h(tag, attrs, ...children) -> Element`, `toast(msg)`, `confirmBox(msg) -> Promise<bool>`, `sheet(title, content) -> { close }` (modal bottom sheet on iPad, centred dialog on PC).
- `shell.js`: `mountShell(root, ctx)`. Header: logo, site selector, area toggle (only areas in `AREAS_BY_SITE` for that site), sync chip, inspector chip ("Inspecting: Name ▾ / Change inspector"). Tabs: Inspect, Register, Reports, Settings. The route lives in `location.hash` (`#inspect`, `#register`, `#reports`, `#settings`).
- `ctx` (made in `app.js`, passed to every screen): `{ repo, sync, api, prefs: { site, area, inspector }, setPrefs(p), settingsFor(site, area) -> Settings (the saved settings record, else defaultSettings) }`.
- `signin.js`: the first screen when there's no session: email and password → `api.signIn`; "use a different project" fields (url and key), as in NCM. After sign-in, read the `profile:<userId>` settings record for the default site and area. Then the inspector picker: the people list for the site and area plus "Someone else…" (free text that is added to the list). Saved in kv `inspector`.

- [ ] **Step 1:** Implement the modules above and the build; `npm run build` gives `dist/` with `index.html`, `sw.js` and `manifest.webmanifest`.
- [ ] **Step 2:** Start the stand-in and `npm run serve`; check it in the built-in browser at 1024×768: the sign-in screen shows; signing in with the stand-in user shows the inspector picker; picking a name shows the shell with the four tabs and "Inspecting: Name".
- [ ] **Step 3:** Commit `feat: app shell, sign-in and inspector picker`.

### Task 6: Inspect screen with photos

**Files:**
- Create: `src/ui/inspect.js`, `src/ui/failure-panel.js`, `src/ui/photos.js`

**Interfaces:**
- Consumes: `newInspection`, `cycleCheck`, `finalise`, `makeRecheck` (Task 1), `repo.save`, `repo.putPhoto`, `preparePhoto` (from `photo.js`), `ctx.settingsFor`
- `photos.js`: `photoButtons({ onAdd(photoObj) })` → "Take photo" (`<input type=file accept="image/*" capture="environment">`) and "Choose photos" (`multiple`). Each file → `preparePhoto` → `repo.putPhoto(key, blob)` → `onAdd({ key, thumb, takenAt, failureId? })`. `thumbStrip(photos, { onOpen, onRemove })`.
- Layout as in spec §8: the header fields (date defaults to today, shift, STK, SPF for blankets only), then part and person responsible (a list with type-ahead from settings people), then a grid of check tiles (green ✓ pass, red ✗ fail, grey – N/A; one tap cycles). Each fail shows a failure panel underneath: mode (defaults to the check's mode), minor (from that mode's active minors), person, note, NCR no., photo buttons. "Save & next part" → `finalise` → `repo.save` → toast "Saved – part 177-683 FAIL (1)", and clears part, person and checks while keeping date, shift, STK and SPF. If `settings.photoRequiredOnFail` is on and a failure has no photo, saving is blocked with a message. "Re-check a failed part" button → search failed first-time inspections (last 30 days, same site and area) by part or STK → `makeRecheck` loads into the form. A counter at the top shows "Today: n checked · n failed".

- [ ] **Step 1:** Implement the modules.
- [ ] **Step 2:** In the built-in browser at 1024×768 against the stand-in: inspect a blankets part with Insulation failed, minor "Insulation not pushed to the edge", a photo chosen from a test JPEG → Save & next → the toast shows, STK is kept, and the record is in `repo.all()` with one failure and one photo whose thumbnail is set. Repeat for Fab with Weld spatter failed. Repeat at 768×1024 and check no horizontal scrolling.
- [ ] **Step 3:** Commit `feat: inspect screen with failure capture and photos`.

### Task 7: Register screen

**Files:**
- Create: `src/ui/register.js`, `src/ui/filters.js`

**Interfaces:**
- `filters.js`: `filterBar(ctx, initial, onChange) -> Element`, with site, area, date range (quick picks: this week, last week, this month, last 3 months), shift, person, part/STK search, result. It produces the `f` object for `filterRecords` (Task 2). Shared with Task 8.
- Register: rows newest first (date, shift, STK, SPF, part, person, result chip, failure modes, thumbnail count), 100 at a time with "Show more". Tap opens the record in the Inspect form for editing (imported records ask "This was imported from Excel – edit it anyway?" first). The record detail shows history lines and full-size photos (getPhoto, else download through the api and cache). Delete asks for a reason → `softDelete`. A "Needs a failure mode" quick filter lists failures with an empty mode (fab imports).

- [ ] **Step 1:** Implement.
- [ ] **Step 2:** In the browser: the records from Task 6 are listed; filter by result Fail shows only the failed ones; editing a record adds a history line and bumps rev; deleting hides it, and it stays hidden after reload.
- [ ] **Step 3:** Commit `feat: register screen`.

### Task 8: Reports, exports and Settings

**Files:**
- Create: `src/ui/reports.js`, `src/ui/charts.js`, `src/export/excel.js`, `src/export/print.js`, `src/ui/settings.js`, `src/ui/importer.js`, `src/export/backup.js`

**Interfaces:**
- `charts.js` (plain SVG, Aletek palette, labels on bars): `barChart(rows, { label, value, onClick? })`, `lineChart(points, { x, y, format })`, `heatTable(byPersonMode)`.
- Reports (with the Task 7 filter bar): tiles for Parts checked, First-time pass %, Failed parts, Failures; FTP % by week (line); failure modes Pareto (bar, tap → minor-mode bars); failures by check; worst 10 part numbers; by shift; person × mode table; daily table (date, checked, failed, FTP %, matching the old register line); failure photo gallery (thumbnails, tap → full size with its record).
- `excel.js`: `exportExcel(records, filters) -> Blob` with sheets **Inspections** (one row per inspection, one column per check), **Failures** (date, shift, STK, SPF, part, check, mode, minor, person, note, NCR, photo count) and **Summary** (the Reports tables). File name `Aletek QA <site> <area> <from> to <to>.xlsx`.
- `print.js`: `openPrintReport(summary, records, filters)` opens an Aletek-branded printable page (tiles, Pareto, person × mode, failures list with thumbnails) with a Print / PDF button.
- Settings: device defaults (site, area, inspector); per site and area, lists of checks, failure modes → minor modes, people and shifts (add, rename, reorder, turn on/off; never delete). Each change is saved as the settings record with a history line. "Photo required on fail" toggle. Sign-in: shows the account, sign out, and "Default site/area for this login" (writes `profile:<userId>`). Import: pick an .xlsx → `detectWorkbook` → `parseWorkbook` → preview (counts, warnings, new modes) → Import → `repo.saveMany`; new modes are added to settings. Backup: export a zip of records JSON and photos (fflate).
- **Review Focus 5:** renaming a mode in Settings changes only the list, not old records. Old records keep the saved name in Register and Reports.

- [ ] **Step 1:** Implement.
- [ ] **Step 2:** Import the three real workbooks from Downloads through the Settings importer (browser), with checks: the preview counts match the Task 3 test numbers; the BDB blankets warning about the `46085` date shows; Reports for BDB Blankets, Dec 2026 week 1 shows the daily FTP for 30 Nov ≈ 88.8 %; ELP Reports shows Pinning and Top Sew as the top two modes.
- [ ] **Step 3:** Rename the mode "Etching" to "Etch" in Settings → the Reports Pareto still shows the old records under "Etching" and new failures under "Etch".
- [ ] **Step 4:** Export Excel and open it with `xlsx` in a node one-liner. Expected: 3 sheets, with Failures row count = the failures tile.
- [ ] **Step 5:** Commit `feat: reports, exports, settings and import`.

### Task 9: End-to-end tests, README and delivery

**Files:**
- Create: `test/e2e.mjs`, `test/fixtures/sample.jpg` (a generated 800×600 test image, not a real photo), `README.md`

**Interfaces:**
- Consumes: the whole built app, `standin`, `serve`

- [ ] **Step 1: Write `test/e2e.mjs`** (Playwright Chromium; the stand-in and dist server on random ports; the app pointed at the stand-in through the "use a different project" fields). Two browser contexts A and B with the same shared login:
  - A inspects a blankets part with one fail and a photo → B shows it in Register within one manual sync (click the chip → "Sync now"), and B opens the full photo
  - A goes offline (`context.setOffline(true)`) → saves 2 parts → the chip reads "Offline – 2 waiting" → reload the page while offline (the app opens from the service worker) → back online → the chip reads "Synced" and the stand-in has the rows once each (**Review Focus 2**)
  - The iPad viewport 1024×768 and the portrait viewport 768×1024 have no horizontal scrollbar on any tab (`scrollWidth <= clientWidth`)
- [ ] **Step 2:** Run `npm run build && npm run test:e2e`. Expected: all pass.
- [ ] **Step 3:** README (in the style of `pwa/README.md`): install on iPad and PC, Supabase set-up (run `docs/supabase-setup.sql`; add the shared floor logins and named logins under Authentication → Users with Auto Confirm), shared iPad use and Change inspector, photos, import, reports, backup, and how sync behaves.
- [ ] **Step 4:** Commit `test: end-to-end sync, offline and layout; README`.
- [ ] **Step 5 (only with the user's OK):** create the GitHub repo `williamrieck1991/aletek-qa`, add a Pages deploy workflow copied from `pwa/.github/workflows/`, and push. The user runs `docs/supabase-setup.sql` in Supabase and adds the logins.
