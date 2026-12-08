# Fab in-process checks (FRM-136) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Jobs tab where a Bundaberg Fab work order moves through the 7 FRM-136 stages with stop points, photos, name + PIN sign-off by a different verifier, NCR holds, and a stage 7 that runs the existing end-of-line inspection.

**Architecture:** Pure logic in `src/lib/jobs.js` (template, records, status rules) and `src/lib/pins.js`; a job is split into small synced records (`job`, `jobline`, `jobfilter`, `jobsign`, `jobncr`, `signer`) in the existing `qa_records` table so two iPads on one job never overwrite each other; UI in `src/ui/jobs.js` (list), `src/ui/job.js` (one job), `src/ui/sign.js` (PIN sheet).

**Tech Stack:** existing vanilla-JS PWA (esbuild), IndexedDB repo, Supabase sync, node:test, Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-12-09-fab-in-process-design.md`

## Global Constraints

- Repo is public: no staff names or real data committed (tests use made-up names like "Op One", "QC Two").
- No new Supabase tables or buckets; nothing touches NCM/Compliance objects; no service_role key.
- Everything saves on the device first and syncs per record; works offline.
- Existing tests, imports, reports and end-of-line inspections keep passing unchanged.
- BDB · fab only in this phase; template stored per site+area (`jobtemplate:<site>:<area>`).
- PIN: 4 digits, stored only as salted SHA-256 hash; 5 wrong tries on a device pause that name for 1 minute.
- Touch targets ≥ 44 px; no sideways scrolling at 1024×768 and 768×1024.
- Plain wording in the app; "Completed by", "Verified / released by", "On hold", "Released for dispatch" exactly.

## Review Focus

1. **Same WO opened on two iPads while offline** → must end up as one job, not two (job id is derived from site + WO, not a random uuid).
2. **A Fail recorded on one iPad after another iPad signed the hold point** → job must show On hold and the next stage must not be workable until the NCR is closed.
3. **Template edited in Settings while jobs are open** → open jobs keep their snapshot; new jobs get the new revision.
4. **7.3 photos uploaded** checked on a device that didn't take the photos → must use a flag stored on the record (`uploadedAt` on the photo), not the device-local uploaded list.
5. **Wrong PIN, unknown name, or verifier who did a line in that stage** → refused with a clear message; nothing is signed.

Each line above has a test in the task that owns it (marked **RF1–RF5**).

---

### Task 1: Job template and record model

**Files:**
- Create: `src/lib/jobs.js`, `src/lib/frm136.js` (the V1 template data)
- Test: `test/jobs.test.mjs`

**Interfaces:**
- Produces:
  - `FRM136_V1` – `{ rev: 1, stages: [{ n, title, hold, fields?: [{key,label,type:'text'|'date'}], filters?: true, naStage?: true, lines: [{ key, text, accept, measures?: [{key,label,unit}], photo?: true, optional?: true, source?: 'auto-holds'|'auto-lines'|'auto-photos'|'auto-ncrs'|'eol'|'manual' }] }] }` – all 7 stages and every line of FRM-136 V1 verbatim (1.1–1.6, 2.1–2.2 + filter table, 3.1–3.14, 4.1–4.9 with fields welder/WPS, 5.1–5.7, 6.1–6.6 with fields torqueId/calDue, 7.1–7.6).
  - `jobId(site, wo)` → `job:<site>:<wo trimmed, upper-cased>`; `lineId(jobId, key)`, `filterId(jobId, n)`, `signId(jobId, stage, role)`, `ncrId(jobId, key)`.
  - `newJob({ site, area, wo, part, stk, drawing, drawingRev, qty, openedBy, date, template })` → job record with `template` snapshot.
  - `jobParts(records, jobId)` → `{ job, lines: Map(key→rec), filters: [], signs: Map(`${stage}:${role}`→rec), ncrs: Map(key→rec) }`.
  - `lineCanPass(lineDef, entry, job, today)` → `null | 'reason'` (missing measures; photo required; 6.4 with `calDue < today` → `'Tool calibration overdue – do not use'`).
  - `jobStatus(parts)` → `{ stage, state: 'in-progress'|'waiting-verifier'|'on-hold'|'ready-final'|'released', onHold: [lineKeys], stageDone(n): bool }` where a stage counts as released only when `verified` (or `na` for stage 2) is signed **and** none of its lines is `fail` without a closed NCR (RF2).
  - `canVerify(parts, stage, name)` → `null | 'reason'` (refuses the "Completed by" signer and anyone who recorded a line or filter row in that stage).
  - `stage7Auto(parts)` → `{ '7.1': bool, '7.2': bool, '7.3': bool, '7.4': bool }`; 7.3 true only when every `photo` line has ≥1 photo and every photo has `uploadedAt` (RF4).

- [ ] **Step 1: Write the failing tests** in `test/jobs.test.mjs`:
  - `FRM136_V1 has 7 stages and the form's line keys` – stage line keys equal `['1.1'..'1.6']`, `['2.1','2.2']`, 14 lines in stage 3, 9 in 4, 7 in 5, 6 in 6, 6 in 7; stage 2 `naStage` and `filters` true; `3.5` measures `[{label:'Diameter',unit:'mm'}]`.
  - `jobId is the same for the same WO typed differently` (RF1) – `jobId('BDB',' wo123 ') === jobId('BDB','WO123')`.
  - `a line can't pass without its measured value or required photo`.
  - `6.4 can't pass when the torque wrench calibration is overdue`.
  - `a stage is released only after Completed by and Verified, and the next stage opens`.
  - `a fail recorded after the hold point was signed puts the job on hold` (RF2) – lines + signs for stage 1 verified, then a `jobline` 1.3 fail with later `at` → `state === 'on-hold'`, `stage === 1`.
  - `closing the NCR with a disposition lifts the hold`.
  - `stage 2 marked not applicable skips to stage 3`.
  - `the verifier can't be someone who did a line in that stage` (RF5).
  - `a job keeps its template snapshot when the template changes` (RF3).
  - `7.3 needs every required photo uploaded, judged from the record` (RF4).
- [ ] **Step 2: Run** `node --test test/jobs.test.mjs` – Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `src/lib/frm136.js` and `src/lib/jobs.js` per the interfaces. Records use the existing record shape (`kind, site, area, date, rev:0, updatedAt, deleted:false, history:[]`); `jobline` has `{ jobId, key, stage, result, values:{}, photos:[], note, by, at }`.
- [ ] **Step 4: Run** `npm test` – Expected: all pass (existing 44 + new).
- [ ] **Step 5: Commit** `feat(jobs): FRM-136 template, job records and stage rules`.

### Task 2: PINs and roles

**Files:**
- Create: `src/lib/pins.js`
- Modify: `src/lib/defaults.js` (people entries may carry `roles: ['verifier'|'qc'|'supervisor']`)
- Test: `test/pins.test.mjs`

**Interfaces:**
- Produces: `signerId(site, name)`; `async makeSigner(site, name, pin, by)` → signer record `{ salt, hash, setAt, by }` (pin must match `/^\d{4}$/`); `async checkPin(signer, pin)` → bool; `createLockout(kv)` with `async blocked(name)` → seconds left, `async fail(name)`, `async ok(name)` (5 fails → 60 s); `hasRole(settings, name, role)`.
- [ ] **Step 1: Tests:** `a PIN is stored only as a salted hash` (record JSON doesn't contain the PIN; two signers with the same PIN have different hashes); `checkPin accepts the right PIN and refuses a wrong one`; `5 wrong PINs pause the name for a minute` (fake clock); `a PIN must be 4 digits`; `hasRole reads the people list`.
- [ ] **Step 2:** `node --test test/pins.test.mjs` – Expected: FAIL.
- [ ] **Step 3: Implement** with `crypto.subtle.digest('SHA-256', salt + ':' + pin)`; salt = 16 random bytes hex.
- [ ] **Step 4:** `npm test` – Expected: all pass.
- [ ] **Step 5: Commit** `feat(jobs): PIN hashing, lockout and roles`.

### Task 3: Sync marks uploaded photos on the record

**Files:**
- Modify: `src/sync/engine.js` (photo upload loop)
- Test: `test/sync.test.mjs`

**Interfaces:**
- Produces: after a photo of a `jobline` record uploads, the engine saves the record with that photo's `uploadedAt` set (one save per record per cycle), so every device can see it (RF4).
- [ ] **Step 1: Test** `a job line's photo is marked uploaded on the record after it uploads` – device A saves a jobline with a photo, syncs; device B pulls; B's copy has `photos[0].uploadedAt`.
- [ ] **Step 2:** run – Expected: FAIL.
- [ ] **Step 3: Implement**; inspections stay as they are (no extra rev bumps).
- [ ] **Step 4:** `npm test` – Expected: all pass.
- [ ] **Step 5: Commit** `feat(sync): record photo upload on job lines`.

### Task 4: Jobs list, new job, and the PIN sheet

**Files:**
- Create: `src/ui/jobs.js` (`renderJobs(main, ctx)`), `src/ui/sign.js` (`signSheet(ctx, { title, roles?, exclude?:fn(name)→reason, setIfNew:true })` → resolves `{ name }` or null)
- Modify: `src/ui/shell.js` (ROUTES gains `jobs` between Inspect and Register, only shown when the current area is fab), `src/app.js` (`ctx.jobTemplate(site, area)` = `jobtemplate:` record or `FRM136_V1`), `src/styles.css`
- Test: `test/e2e.mjs`

**Interfaces:**
- Consumes: Task 1 `newJob, jobId, jobParts, jobStatus`; Task 2 `makeSigner, checkPin, createLockout, hasRole`.
- Produces: `#jobs` list (filters: status, stage, search WO/STK/part; default not released); `+ New job` form (WO required; existing WO opens that job); `#job?id=<jobId>` route used by Task 5. `signSheet`: pick name (people list, active), PIN pad; first-time name → "Set your PIN" (enter twice) and saves the signer record; wrong PIN → "PIN not right – n tries left"; lockout message.
- [ ] **Step 1: e2e step** `a new job opens at stage 1 and the same WO opens the same job` (switch to Fabrication; create WO E2E-WO1; go back; New job with `e2e-wo1 ` → lands on the same job; list shows "Stage 1 – Processing", "In progress").
- [ ] **Step 2:** `npm run build && node test/e2e.mjs` – Expected: that step FAILS.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** build + e2e – Expected: all pass; `npm test` passes.
- [ ] **Step 5: Commit** `feat(jobs): jobs list, new job and PIN sign sheet`.

### Task 5: Working a stage, hold points, NCR holds, reopen

**Files:**
- Create: `src/ui/job.js` (`renderJob(main, ctx, id)`)
- Modify: `src/ui/shell.js` (route `job`; `records-changed` redraws the job screen only when no input on it has focus), `src/styles.css`
- Test: `test/e2e.mjs`

**Interfaces:**
- Consumes: Tasks 1, 2, 4; `photoButtons, thumbStrip, openPhoto` from `src/ui/photos.js`.
- Produces: job screen per spec §6.2–6.3 – header block; stage cards (current editable, earlier read-only with signatures, later greyed "Locked until hold point n is released"); line row P/F/NA + measures + 📷 + note; NA on non-optional asks a reason; F opens the NCR sheet (NCR no., description, disposition) and shows the red On hold banner; "Close NCR" (QC role, PIN); stage fields; filter table + "Not applicable" for stage 2; "Completed by" (enabled when no blanks and not on hold) and "Verified / released by" (verifier role, `canVerify`); "Reopen stage" (QC role, PIN, reason) clears that and later stages' signs (lines kept) and writes the job history.
- [ ] **Step 1: e2e steps:**
  - `stage 1: lines need their values and photo, then Completed by and Verified release stage 2` – PIN set for "Op One" and "QC Two" on first use; Verified by Op One is refused with "The verifier must not be the person who did the work"; stage 2 locked before release, open after.
  - `a fail holds the job until its NCR is closed` – F on 3.5 → On hold; Completed by disabled; close NCR (rework) with QC PIN; redo 3.5 → hold lifted.
  - `two iPads on one job keep both lines` (A records 1.1, B records 1.2 without syncing between, then both sync → both lines present).
- [ ] **Step 2:** build + e2e – Expected: the new steps FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** build + e2e + `npm test` – Expected: all pass, incl. no sideways scroll on `#jobs` and `#job` (add both to the iPad-size loop).
- [ ] **Step 5: Commit** `feat(jobs): stages, hold points, NCR holds and reopen`.

### Task 6: Stage 7, end-of-line link and final release

**Files:**
- Modify: `src/ui/job.js`, `src/ui/inspect.js` (`#inspect?job=<jobId>` prefills STK/part, stores `jobId` on the inspection, after save returns to `#job?id=`), `src/lib/jobs.js` (`stage7Auto` already; add `eolFor(records, jobId)` → latest non-deleted inspection with that `jobId`)
- Test: `test/jobs.test.mjs`, `test/e2e.mjs`

**Interfaces:**
- Produces: stage 7 card – 7.1–7.4 shown as automatic ticks with the reason when not met; 7.5 "Do the final inspection" (pass ticks it; fail → hold with NCR as in Task 5); 7.6 manual Yes/No; "Final inspection by (QC)" and "Released by (production supervisor)" – two different people, roles checked, PIN; job state `released`, banner "Released for dispatch".
- [ ] **Step 1: Tests:** unit `eolFor picks the latest inspection linked to the job`; e2e `stage 7 runs the end-of-line check and final release needs QC and a supervisor` (job seeded through stages 1–6 via `window.__qa` helpers, final inspection saved, the inspection counts in Reports first-time pass, release by QC + supervisor, list shows Released).
- [ ] **Step 2:** run – Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `npm test`, build, e2e – Expected: all pass.
- [ ] **Step 5: Commit** `feat(jobs): stage 7 with end-of-line inspection and final release`.

### Task 7: Settings (roles, PIN reset, template), reports, Excel, print

**Files:**
- Modify: `src/ui/settings.js` (people role ticks Verifier/QC/Supervisor; Reset PIN needs a QC PIN and deletes the person's signer via soft delete; Job template card for fab: rename/reorder/add/turn off lines, set measures/photo/optional, saved to `jobtemplate:` with `rev+1`), `src/ui/reports.js` + `src/lib/jobs.js` (`jobFailures(records, f)` → by stage and by line; jobs on hold count), `src/export/excel.js` (sheets "Jobs" and "Job lines"), create `src/export/job-print.js` (`openJobPrint(ctx, parts)` – FRM-136 layout, PIN-verified signatures, NCR log, thumbnails, template rev)
- Test: `test/jobs.test.mjs`, `test/export.test.mjs`, `test/e2e.mjs`

- [ ] **Step 1: Tests:** unit `jobFailures counts failed lines by stage and line within the date filter`; export `workbookData adds Jobs and Job lines sheets when jobs are given`; e2e `a template change applies to new jobs only` (RF3, through Settings UI) and `printing a released job shows every stage and both final signatures`.
- [ ] **Step 2:** run – Expected: FAIL.
- [ ] **Step 3: Implement.** Charts reuse `src/ui/charts.js` single-colour bars.
- [ ] **Step 4:** `npm test`, build, e2e, `QA_FIXTURES=<folder> npm test` – Expected: all pass, real-file counts unchanged.
- [ ] **Step 5: Commit** `feat(jobs): roles, PIN reset, template editor, reports, Excel and print`.

### Task 8: Docs, review and deploy

**Files:**
- Modify: `README.md` (Jobs section, roles and PINs), `docs/supabase-setup.sql` (comment only: job record kinds; no schema change)
- [ ] **Step 1:** full suite: `npm test && npm run build && node test/e2e.mjs` – Expected: all pass.
- [ ] **Step 2:** commit `docs: Fab in-process jobs`.
- [ ] **Step 3:** final whole-branch review, fix pass, then `git push` (deploys via Actions) and confirm the live script contains `renderJob`.
