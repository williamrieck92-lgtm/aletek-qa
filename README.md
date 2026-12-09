# Aletek QA Inspection – iPad and PC app

End-of-line quality inspection for **Blankets** and **Fabrication**, at Bundaberg and El Paso. It replaces the monthly
"QA Checklist and Register" workbooks. Every part is checked on an iPad or PC, failures are recorded with a failure
mode, a minor failure mode, the person responsible and photos, and the reports (first-time pass, failure modes,
people, parts, shifts) come straight out of the app.

- Works with no signal: inspections save on the device and upload when there's a connection.
- **Shared register:** every device sees everyone's inspections. Several inspectors can work at the same time.
- Same set-up as the NCM app: hosted on GitHub Pages, data in the existing Supabase project, no IT needed.

## Install

- **iPad / iPhone:** open the app link in **Safari** → Share → **Add to Home Screen** → open it from the icon.
  Use the Home Screen app only (Safari and the Home Screen app keep separate copies on the device).
- **Windows PC:** open the link in Edge or Chrome → **Install app** in the address bar.

## Supabase set-up (once)

1. Supabase → project `kelykmqzfajgzfogtkua` → **SQL Editor** → New query → paste all of
   [`docs/supabase-setup.sql`](docs/supabase-setup.sql) → **Run**. It's safe to run again. It creates its own table
   (`qa_records`) and photo bucket (`qa-photos`) and doesn't touch the NCM or Compliance data.
2. Check **Authentication → Sign In / Providers → Allow new users to sign up** is **off**.
3. Add the logins under **Authentication → Users → Add user** (tick **Auto Confirm User**):
   - shared floor logins, one per area, e.g. `qa-bdb-blankets@…`, `qa-bdb-fab@…`, `qa-elp-blankets@…`
   - your own login, and one each for QC and supervisors who use a PC.

## Shared iPads: who is inspecting

Each floor iPad is signed in once with its area's shared login. At the start of a shift the inspector taps the name
chip at the top right (**👤 Name**) and picks their own name; it's stamped on every inspection saved on that iPad
until it's changed. In **Settings → This device → Make it …** a login can be set to open on its own site and area.

## Inspecting

1. Date, shift, STK and SPF stay filled in between parts. Enter the part number and the person responsible.
2. Every check starts as ✓ Pass ("if applicable" checks start as – N/A). Tap a check once for ✗ Fail, again for N/A.
3. A failed check opens a panel: failure mode (already set from the check), minor mode, person, what was wrong,
   NCR no. and **📷 Take photo of fault** / **🖼 Choose photos**. Every failure needs a photo before it saves.
4. **Save & next part.** The counter shows today's checked and failed parts.
5. After rework, **↻ Re-check a failed part** finds the failed part and records the re-check, with a photo of the
   reworked part. The original failure always counts against first-time pass; a re-checked part can't be edited to a pass.

## In-process jobs (Fabrication, FRM-136)

The **Jobs** tab (shown when the area is Fabrication) puts the *Fabrication Quality Check Record*
(BDB-AUS-ALK-FRM-136) on the app: one job per STK no. (work order), moving through 7 stages.

- **+ New job**: STK no. (the work order number, and the job's number), part no., drawing no. + rev, quantity. Typing an STK that is already open opens that job.
- **Lines**: P / F / NA. Lines that ask for a measurement need the value; photo lines need a photo. The name picked on
  the iPad and the time are recorded with each line.
- **Hold points (stop points)**: the next stage stays locked until **Completed by** is signed (name + PIN).
- **No pressing on this job** (stage 1) sets 1.4 and 1.5 to Not applicable in one tap.
- **Fail**: the job goes **On hold**. Record the NCR no. (raised in the NCM app) and its disposition; QC closes it
  with their PIN. Rework means the line is redone; the earlier Fail stays in its history.
- **Stage 2** can be signed *Not applicable* when there are no filters or DPF.
- **Stage 7**: 7.1–7.4 are worked out by the app; 7.5 is the normal end-of-line Fab inspection (it counts in
  first-time pass); final release needs **QC** and a **Supervisor**.
- **Print record** lays the job out like the paper form, for the job folder.
- **PINs**: 4 digits, set by each person at their first signature, stored only as a salted hash. QC can reset one in
  Settings. Five wrong tries pause the name for a minute on that iPad. It deters casual signing as someone else; it is
  not strong security.
- **Settings → Sign-off roles and PINs** marks people as QC or Supervisor. **Settings → Job checks** edits
  the FRM-136 lines; open jobs keep the checks they were opened with.

## Register and reports

- **Register:** every inspection, newest first, with filters (dates, site, area, shift, person, part / STK, result,
  "Needs a failure mode"). Tap one to see its photos and history, **Edit** it or **Delete** it (with a reason;
  nothing is ever removed for good).
- **Reports:** parts checked, first-time pass %, failed parts, failures; first-time pass by week; failure modes (tap a
  bar for its minor modes); failures by check; parts that failed most; by shift; failures by person and mode; day by
  day; failure photos. **⬇ Excel** (Inspections, Failures, Summary sheets) and **🖨 Print / PDF report**.

## Settings

Only **admin logins** can change Settings. Everyone else sees just *This device* (change inspector, sign out).
Make a login an admin with `docs/supabase-admin.sql` in the Supabase SQL editor; the database also skips
Settings and job-check changes from other logins.

- Lists for the current site and area: checks (rename, reorder, if applicable, on/off, default failure mode),
  failure modes and minor modes, people, shifts. Old inspections keep the names they were saved with.
- "A photo is required for every failure before saving" (off by default).
- **Import from the old Excel files:** the Bundaberg blankets and fab checklist/register workbooks and the El Paso
  register. You see a preview (counts, anything odd to check) before importing; importing a file twice adds nothing.
- **Make a backup file:** every record and photo on the device in one .zip.

## How sync works

- Saves go to the device first. The app syncs on opening, a few seconds after each save, every minute, when signal
  returns and when you switch away. The chip shows **☁ Synced**, **☁ Syncing…**, **☁ Offline – n waiting** or a red
  **⚠** (sign in again / sync problem). Tap it for details and **Sync now**.
- If two devices change the same inspection before syncing, the later change is kept and the other version is saved
  in that inspection's history.
- Photos upload in the background and download on other devices when opened.
- Free Supabase projects pause after 7 days without use; the app keeps working offline, then restore the project on
  supabase.com and it carries on.

## Developing

```
npm install
npm test                 # logic, import, sync (against a local stand-in)
QA_FIXTURES=<folder with the real workbooks> npm test   # also checks the real files (never committed)
npm run build            # dist/
node test/e2e.mjs        # two devices, offline, layouts (Playwright)
node scripts/dev.mjs     # http://localhost:5190/?cloud=http://localhost:54321  (qa@example.com / qa-pass)
```

The repo is public: no staff names or real inspection data are committed. People lists are filled by the importer
or in Settings.
