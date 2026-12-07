# Aletek QA Inspection – design

Date: 2026-12-08 · Owner: William Rieck · Status: draft for approval

## 1. Intent

One quality inspection app for **Blankets** and **Fabrication** replaces:

| Today | Becomes |
|---|---|
| `12. December QA Checklist and Register Blankets 2026.xlsx` (Bundaberg): weekly checklist tabs (about 450 parts a week, 15 checks) and register tabs (issue, person, failure mode, minor mode, daily failure rate), plus a Summary tab (failures by person × mode) | Blanket end-of-line inspection plus the reports |
| `12. December Fab QA Checklist and Register.xlsx` (Bundaberg): weekly checklist (13 checks) and a small register | Fab end-of-line inspection plus the reports |
| `Register.xlsx` (El Paso blankets): one tab per week, failures only, plus daily pass-rate totals | The same blanket inspection, with site = El Paso |
| `Fabrication Quality Check Record` (BDB-AUS-ALK-FRM-136, 7-stage hold-point record) | **Phase 2**, not this build |

Why: the user wants to **report on failures and failure modes** across both product lines and both sites, from one place and without monthly spreadsheets. They also want it to work like their other apps: on PC and iPad, offline-capable and synced, with **photos taken against each inspection**.

Success looks like this: inspectors log every part on an iPad on the floor, as fast as ticking the spreadsheet. Failures carry a failure mode, a minor mode, the person responsible and a photo. The weekly and monthly reports (first-time-pass %, Pareto of failure modes, failures per person and per part number) come out of the app with no spreadsheet work.

## 2. Goals, non-goals, anti-goals

**Goals**
- Fast end-of-line inspection for Blankets and Fab, at Bundaberg and El Paso.
- Several inspectors entering records at the same time on different iPads and PCs, without losing anyone's work.
- Works with no signal and syncs when the connection is back.
- Photos on an inspection and on each failure, taken with the iPad camera or chosen from the library.
- Reporting: FTP %, failure rate over time, Pareto by failure mode and drill-down to minor mode, by check item, by person responsible, by part number, by shift and by site. Exports to Excel and a printable or PDF report.
- Lists (checks, failure modes, minor modes, people, shifts) can be edited in the app, with no code change.
- Import of the existing Bundaberg December files and the El Paso register so history is there from day one.

**Non-goals (this build)**
- The 7-stage Fab Quality Check Record with hold points (phase 2).
- Raising NCRs automatically in the NCM app. A failure can hold a free-text NCR number. Linking the two apps comes later.
- Teams, desktop (Electron) or Claude-artifact editions. The installed app covers PC and iPad.
- AI features.

**Anti-goals (it fails if any of these happen, even if it technically works)**
- Inspection on the floor is slower than ticking the spreadsheet.
- An inspection logged on one device is silently lost or overwritten by another device.
- It stops working when Wi-Fi drops.
- It needs Aletek IT to deploy or run.

## 3. Constraints

- No IT involvement. Hosted on GitHub Pages like the NCM app; data in the existing Supabase project `kelykmqzfajgzfogtkua`, with **its own table(s) and bucket**, never touching the Compliance or NCM tables.
- The Supabase free tier pauses after 7 days of no use, and storage is limited (1 GB on free). Photos must be resized: up to 2560 px JPEG with a small thumbnail, as in the NCM app.
- iPad Safari: the Home Screen app has its own storage, and storage can be evicted if the app isn't used, so sync is the real copy of the records.
- Supabase sign-ups are switched off; users are added by hand in the dashboard.

## 4. Approaches considered

1. **Offline installable app (PWA) with per-record shared sync** – **chosen**. It's built the same way as the NCM iPad/PC app (esbuild bundle, service worker, IndexedDB, the same photo code), but each inspection syncs as its own row, so several people can work at once. Works offline and needs no IT.
2. Online-only web app on Supabase. Simpler, but inspections fail when Wi-Fi drops on the floor. Rejected.
3. Microsoft Lists or Power Apps. Needs IT licensing and set-up, with weak photo and offline support. Rejected.

The NCM app's whole-database snapshot sync ("two copies changed, pick one") was ruled out, because several inspectors log at once.

## 5. Decided with the user

- Blankets and Fab in one app.
- Several inspectors enter records at the same time → shared, per-record sync.
- Fab: **end-of-line check first**; the staged hold-point record is phase 2.
- Approach 1 (offline PWA with shared sync), plus importing the existing registers and an editable Fab failure-mode list built the same way as Blankets.
- **Sign-in (decided 2026-12-08, option b):** floor iPads use one shared login per site or area. The inspector picks their name from the people list at the start of the shift; the app remembers it on that device until changed, and it's stamped on every record as `inspector`. QC and supervisors use their own logins on PC, and their records show their own name. The header shows who is inspecting, with a one-tap "Change inspector".

## 6. Data model

All records are JSON documents held in IndexedDB on the device and synced to Supabase.

**Inspection** (one per part checked, matching one row of today's checklist tabs)
```
id            uuid (made on the device)
site          'BDB' | 'ELP'
area          'blankets' | 'fab'
date          'YYYY-MM-DD'      week number worked out from it (ISO week, Mon–Sun)
shift         from the site's shift list (e.g. A Day, B Day, Combined)
stk           STK number
spf           SPF number (blankets only)
part          part number
operator      person responsible for the part (from the people list; "No initials" allowed)
inspector     who did the check (the signed-in user's display name)
checks        { checkKey: 'pass' | 'fail' | 'na' }   from the area's check list at the time of inspection
result        'pass' | 'fail'   fail if any check is fail
firstTime     true unless this is a re-check of an earlier failed inspection
recheckOf     id of the failed inspection this re-checks (optional)
failures      [{ id, check, mode, minor, person, note, ncr, photos: [photoKey] }]
photos        [{ key, thumb (data URL, ~240 px), takenAt, failureId? }]
notes         free text
createdAt, createdBy, updatedAt, updatedBy, device
rev           integer, +1 on every save
deleted       soft delete flag + deletedReason
history       [{ at, by, what }]   short audit trail of edits
```
"First-time pass" = `firstTime && result == 'pass'`. A failed part that's reworked gets a **Re-check** (a new inspection with `recheckOf`), so FTP % stays right and rework passes are still recorded.

**Tally** (imported history only). The El Paso register records failures plus daily totals, not every checked part. Imported days become `{ site, area, date, shift?, checked: N }` so failure-rate history is right without inventing pass rows.

**Settings documents** (synced, one per area/site): the check list (key, label, "if applicable" flag, order, active), the failure-mode tree (mode → minor modes, active flags), the people list per site/area (with active flag), shifts per site, and options such as "photo required on fail". Removing an item only marks it inactive, so old records still show it.

## 7. Starting lists (editable in the app)

**Blanket checks:** Folds, Fold size, Sew & Cuts, Top sew, Panel size, Pins, Insulation, Backstitching, Threads, Joins*, Sew lines*, Cables*, Binding tape*, Etching, Material quality (* = if applicable, defaults to N/A).

**Blanket failure modes → minor modes** (built from the 2026 register list; the builder sorts the existing flat minor list under its parents):
- Folds – Material not caught in fold, In too far on fold, Wrong fold size, Traintracks, Fold not sewn down
- Sew & Cuts – Sew & Cut the wrong shape, Missing Sew & Cut, In too far on Sew & Cut, Material not caught in Sew & Cut
- Top Sew – Skipped stitches, In too far on top sew, Birdsnests, Fell off second stitch, Missed second stitch
- Sew Lines – Missed sewline, Skipped stitches
- Insulation – Insulation not pushed to the edge, Corners not pushed out, Corners not locked down
- Backstitching – Not backstitched
- Threads – Loose threads, Unpicked threads
- Joining – Not joined in far enough, Joined in too far, Part not joined, Material not caught in join, Material not caught in sew together
- Pinning – Missing pin, Pin not turned / cut, Pin too long, Wrong pin type (flat vs spring)
- Cables/Wire – Wrong cable size, Cables on wrong side, Wire too short, Ran over cable
- White Tape / Binding – Missed white tape, Binding not sewn down
- Etching – Part not etched, Wrong number etched, Etch faded, Missed turbo badge
- Material – Hole in material
- Training

**Fab checks** (from the Fab checklist): Weld spatter, Pin holes, Correct badge, Breather hole, Pickle*, Anti-seize*, Dints/damage, QA sheet, Material correct to drawing, Correct dimensions, QC photos, Missed welds, Assembly.

**Fab failure modes → minor modes** (first draft; the user edits in the app):
- Welding – Weld spatter, Pin holes / porosity, Missed weld, Undersize / wrong weld, Undercut / crack
- Badge & marking – Wrong badge, Missing badge, Flow direction wrong, STK / part no. not marked
- Breather hole – Missing, Wrong position / size
- Finish – Not pickled / heat tint, Anti-seize missing, Dints / damage, Sharp edges
- Dimensions & fit – Out of tolerance, Doesn't fit jig, Wrong material / thickness
- Assembly – Missing part, Wrong orientation, Bolts not torqued / marked
- Documentation – QA sheet incomplete, QC photos missing

**People:** imported from the Summary tab (Bundaberg blankets), the register names (El Paso) and the Fab register.

## 8. Screens (iPad-first, also works on PC)

```
┌ Aletek QA Inspection     [BDB ▾] [Blankets | Fab]        ☁ Synced  William ┐
│ Inspect   Register   Reports   Settings                                     │
├─────────────────────────────────────────────────────────────────────────────┤
│ Date 08/12  Shift [A Day▾]  STK [125330]  SPF [205]      ← kept between parts│
│ Part no. [177-683]   Person responsible [Tamika Cross ▾]                     │
│                                                                              │
│  Folds ✓   Fold size ✓   Sew&Cuts ✓   Top sew ✓   Panel ✓   Pins ✓          │
│  Insulation ✗   Backstitch ✓   Threads ✓   Joins –   Sew lines –  …          │
│  ↳ Insulation FAILED: mode [Insulation▾] minor [Not pushed to edge▾]         │
│     person [Tamika Cross▾]  note […]  NCR# […]  [📷 Take photo] [🖼 Choose]   │
│                                                                              │
│ [📷 Photo of part]                     [ Save & next part ]  (Re-check …)    │
└──────────────────────────────────────────────────────────────────────────────┘
```
- **Inspect**: all checks start as Pass (or N/A for "if applicable"). Tap once for Fail, again for N/A, again for Pass. Tapping Fail opens that check's failure panel with the mode already chosen from the check. Date, shift, STK and SPF stay filled between parts. Big touch targets. "Save & next" clears only the part, the person and the checks. Re-check: search a failed part, which pre-fills it and links back.
- **Register**: searchable list (STK, part, person, mode), filters (site, area, date range, week, shift, result), photo thumbnails, opens to edit. Edits are recorded in history. Delete means soft delete with a reason.
- **Reports**: filters as in Register. Tiles: parts checked, FTP %, failures, failure rate. Weekly trend; Pareto of failure modes, tap a bar for its minor modes; failures by check item; person × mode table (replaces the Summary tab); worst part numbers; daily failure rate (matches today's register line); gallery of failure photos. Exports: **Excel** (Inspections sheet, Failures register sheet, Summary sheet for the filtered range) and a **printable or PDF** weekly report with photos.
- **Settings**: lists from §6 and §7, the site and area default for this device, sync and sign-in, import, backup export.

## 9. Sync design

Supabase objects (one SQL script, `docs/supabase-setup.sql`, the user runs it once):
- `qa_records` table: `id uuid pk, kind text ('inspection'|'tally'|'settings'), site, area, date, data jsonb, rev int, deleted bool, updated_by uuid, updated_at timestamptz default now(), seq bigint` set from a sequence by a trigger on every insert or update.
- RLS: signed-in users can select, insert and update; nobody can delete (soft delete only). anon gets nothing.
- Private bucket `qa-photos`: `<site>/<record id>/<photo key>.jpg`, signed-in read and insert.

Client:
- Every save goes to IndexedDB **and** an outbox. A sync loop (on open, a few seconds after a change, every 60 s, and when the connection comes back) **pushes** outbox rows (upsert) and **pulls** rows with `seq > lastSeq`.
- Conflicts are per record: if the server's `rev` is newer than the one the edit started from, the later save wins and the losing version is kept in `history`, so nothing silently disappears. Two inspectors rarely edit the same part, and **new** inspections can't conflict.
- Photos: saved on the device first, then uploaded in the background. Thumbnails ride in the record, so lists and reports draw without downloading. Full photos download when opened.
- Header chip: Synced, Syncing…, Offline – n waiting, or red ⚠ when sign-in is needed.
- The NCM app's 7-day backup reminder isn't needed, because the server is the real copy. **Export backup (.zip)** is kept in Settings.

## 10. Import (one-off, in Settings → Import)

- Bundaberg blankets workbook: each checklist row becomes an inspection (ticked = pass, unticked "if applicable" = N/A, unticked otherwise = fail, First Time Pass column = result). Each register row is attached as a failure to the matching inspection (date + STK + part + person); if there's no match, a failed inspection is created.
- Bundaberg fab workbook: the same, using the fab checks.
- El Paso `Register.xlsx`: failure rows become failed inspections (part, issue as note, person, mode normalised for spelling and case, e.g. "PIning", "top sew"), and the daily total lines become tallies.
- Excel serial dates are converted (45992 = 2025-12-01). Blank template rows (all `false`) are skipped. The import shows a preview with counts before it commits, and running it again doesn't create duplicates (a stable id is made from the source file, sheet and row).

## 11. Build and delivery

- New folder `C:\rca tool\qa-inspection\`, its own git repo, structured like `pwa/`: `src/` (vanilla JS modules), `scripts/build.mjs` (esbuild, service worker from the file list), `public/` (Aletek icons and logo), `docs/`. Copied from `pwa/` and adapted: `photo.js`, `idb.js`, the sync auth and REST helpers, and the Montserrat/Aletek styling.
- Tests: `node --test` for the logic (week numbers, FTP and rate maths, import parsing against the real files, merging sync conflicts, outbox) and a Playwright end-to-end test (inspect → fail → photo → save; two simulated devices syncing against a stand-in server like `pwa/scripts/standin.mjs`).
- Hosting: GitHub Pages under the user's `williamrieck1991` account (new repo, e.g. `aletek-qa`); pushing deploys it. Creating the repo and pushing are done only with the user's OK.

## 12. Sign-in set-up

- William adds the Supabase users by hand (sign-ups stay off): for example `qa-bdb-blankets@…`, `qa-bdb-fab@…`, `qa-elp-blankets@…`, plus individual QC and supervisor logins. Each login can be given a default site and area (stored in a settings record keyed by user id), so a floor iPad opens on the right screen.
- Records keep both `updated_by` (the Supabase login) and `inspector` (the name picked), so reports can tell a shared login apart from a named one.

## 13. Calls made by Claude (check these)

- "Photo required on fail" starts **off**: the failure panel asks for a photo but saving isn't blocked. Each area can turn it on in Settings.
- Any signed-in user can edit the lists in Settings, and every change is logged in the settings history. No separate admin role in this build.
- Fab is set up for Bundaberg only. El Paso starts with Blankets only; Fab can be added for El Paso in Settings.
- Dates and weeks use the device's local date. Weeks are ISO (Mon–Sun), matching the weekly tabs.
- Imported historic rows are marked `imported: true` and can't be edited by accident (Edit asks first).

## 14. Left to the builder

- Exact visual styling (follow the NCM app's Aletek look: dark header, Montserrat, brand colours).
- Chart rendering approach (plain SVG; no chart library needed).
- Thumbnail size and quality, sync timings, retry and back-off.
- Sorting the existing flat minor-mode list under its parent modes (§7) wherever the data shows it.
- How the Excel export is laid out in detail (reuse ExcelJS as in `pwa/src/excel.js`).
