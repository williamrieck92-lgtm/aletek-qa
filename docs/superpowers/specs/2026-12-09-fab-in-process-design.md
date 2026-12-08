# Fab in-process checks (FRM-136 on the app) – design

Date: 2026-12-09. Phase 2 of the QA Inspection app (`docs/superpowers/specs/2026-12-08-qa-inspection-design.md`).
Source: BDB-AUS-ALK-FRM-136 *Fabrication Quality Check Record* V1 (the paper form is the guideline).

## 1. Intent and why

Today the app records the **end-of-line** Fab check only. Fabrication also has a paper record, FRM-136, that travels
with each job through 7 stages, each ending in a **hold point**: the operator signs the stage complete, a second person
verifies and releases it, and the next stage may not start until then. The user wants this record on the app, so that:

- each step is a real **stop point** – the app will not let the next stage start until the previous one is released;
- every check can carry **photos** taken on the iPad;
- **sign-off and verification** are recorded against a person, with a PIN, and can be audited;
- in-process failures are reported alongside the end-of-line ones.

## 2. Decisions the user made

| Question | Decision |
|---|---|
| How strong is a signature? | **Name + 4-digit PIN** (B). Each person sets their PIN once. |
| One record per… | **Work order number.** The whole quantity moves through the stages together; a failure holds the WO record. |
| Relationship to the end-of-line check | **Stage 7 includes it** (A). At stage 7 the existing 13-check Fab inspection opens for that WO/STK/part; its result counts in first-time pass and failure modes as today, and completing it ticks 7.5. |
| Where it lives | Inside the existing QA Inspection app, as a new **Jobs** tab (the only sensible way: same sign-in, sync, photos, people; a separate app or the NCM app would duplicate all of that and lose the stage 7 link). |

Calls I made, put to the user before writing (no objection): a Fail puts the job on hold until an NCR number and a
disposition are recorded (the NCR itself is still raised in the NCM app); measured-value lines need the value to pass;
photo lines need a photo to pass; a released stage is locked and editing it needs a QC PIN, logged in history; stages
and lines are editable in Settings; PINs are stored hashed; anyone signed in can open a job.

## 3. Goals, non-goals, anti-goals

**Goals**
- Open a job (WO no., part/STK no., drawing no. + rev, quantity, opened by, date opened) on a PC or an iPad.
- Work the 7 stages in order, each line P / F / NA with the doer's name and time, measured values and photos.
- Hold points: operator signs "Completed by" (name + PIN), a different person signs "Verified / released by" (name + PIN).
- Stage 2 (filters / DPF) can be marked Not applicable with name + PIN; otherwise a filter table is recorded.
- Stage 7: release checks, mostly worked out by the app; the end-of-line inspection runs inside it; final release by
  QC inspector **and** production supervisor (two PIN signatures).
- A Fail stops the job (on hold) until an NCR no. + disposition are recorded and closed by someone with name + PIN.
- Jobs list: open jobs by stage, on hold, released; search by WO / STK / part.
- Print a completed job laid out like FRM-136 (for the job folder and auditors), photos included as thumbnails.
- Reports: in-process failures by stage and by line, alongside the existing end-of-line figures.

**Non-goals (this phase)**
- Raising the NCR from this app (stays in the NCM app; we store its number).
- Splitting a WO into units, or per-unit serial tracking beyond the filter / DPF serials on the form.
- Scheduling or the Fab schedule workbook (separate app).
- El Paso or blankets in-process records (BDB fab only; the template is per site+area so others can be added later).

**Anti-goals (would make it a failure even if it works)**
- Two people working the same job on two iPads and one of them silently losing their entries.
- A stage that can be released with blank lines, or by the same person who did the work.
- Slowing the floor: a line must take one or two taps; a PIN only at hold points, never per line.
- Anything that breaks the existing end-of-line records, first-time pass history or imports.

## 4. Approaches

| Approach | Trade-off | Verdict |
|---|---|---|
| **New Jobs tab in this app, job data split into small synced records** | Reuses sync, photos, people, print; small records mean two iPads on one job don't overwrite each other | **Chosen** |
| One big job record per WO | Simplest code, but the app's "later edit wins" rule on a whole record would drop lines entered on another iPad at the same time | Rejected (anti-goal 1) |
| Separate app / inside NCM | Second sign-in and people list; no stage 7 link; NCM syncs differently | Rejected |

## 5. Data (all in the existing `qa_records` table and `qa-photos` bucket; no new tables)

Every record keeps the existing shape (`id, kind, site, area, date, rev, updatedAt, updatedBy, deleted, history`), so
sync, the two-device rule (client and SQL) and backup work unchanged. A job is split into small records so that each
is mostly written by one person:

| kind | id | holds | written by |
|---|---|---|---|
| `job` | `job:<site>:<WO, trimmed and upper-cased>` (so the same WO opened on two iPads offline is one job) | WO no., part/STK no., drawing no. + rev, quantity, opened by/at, **template snapshot** (stages + lines as they were when opened), stage-level fields (welder name/ID, WPS no., torque wrench ID + calibration due), status cache | opener; header edits by QC |
| `jobline` | `jobline:<jobId>:<lineKey>` | result P/F/NA, measured values, photos, note, done by (inspector name on the device), done at | whoever does that line |
| `jobfilter` | `jobfilter:<jobId>:<n>` | stage 2 filter row: type, serial no., flow direction checked P/F/NA, by, at | operator |
| `jobsign` | `jobsign:<jobId>:<stage>:<role>` | role (`done` / `verified` / `na` / `final-qc` / `final-sup` / `reopen`), name, at, PIN check passed | signer |
| `jobncr` | `jobncr:<jobId>:<lineKey>` | NCR no., description, disposition (rework / use-as-is / scrap), closed by + at (name + PIN) | QC |
| `signer` | `signer:<site>:<name lowercased>` | salted PIN hash, set at, reset by | the person; QC on reset |
| settings | `jobtemplate:<site>:<area>` | the stage/line template (editable in Settings), seeded from FRM-136 V1 | QC |

- The **template** has stages → lines. A line has: key (e.g. `3.5`), text, acceptance text, `measures` (list of labelled
  values with units, e.g. `Diameter (mm)`), `photo` (required to pass), `optional` (NA allowed without a note).
  Stage 2 has a `filters` table flag and the whole-stage NA option. Stage 7 lines have a `source` saying how the app
  works them out (see §6.4).
- A job **snapshots** its template when opened (like `checkInfo` on inspections), so a later template revision never
  changes an open or closed job.
- **Job status** (open at stage n / on hold / ready for final release / released) is always worked out from the child
  records; the cached copy on `job` is only for the list and is recomputed on every change.
- Photos use the existing photo path (`site/<record id>/<photo key>`) against the `jobline` id.

## 6. Behaviour

### 6.1 Opening a job
Jobs tab → **+ New job**: WO no. (required, unique per site – opening an existing WO opens that job), part/STK no.,
drawing no. + rev, quantity, then "Open job". Opened by = the device's inspector; date = today.

### 6.2 Working a stage
- Only the **current stage** is editable. Earlier stages show read-only with their signatures; later stages show
  greyed with "Locked until hold point n is released".
- Each line is a row: text and acceptance; **P / F / NA** buttons; measured value boxes when the line has them; a
  📷 button; a note. Tapping a result records the device's inspector and the time (that is the "initials and date").
- A line can't be **P** until its measured values are filled in, and, if `photo` is set, at least one photo is taken.
- **NA** on a non-optional line asks for a short reason.
- **F** puts the job **on hold** (red banner on the job and in the list) and opens the NCR entry for that line: NCR no.,
  description, disposition. The hold lifts when every failed line's NCR has a disposition and is **closed** by a
  person with name + PIN. A line whose NCR is dispositioned "rework" is redone (set again to P with a new time); the
  old F stays in its history.
- Stage-level fields (welder, WPS, torque wrench + calibration due) are entered at the top of their stage. If the
  torque wrench calibration date is in the past, line 6.4 can't pass ("Tool calibration overdue – do not use").

### 6.3 Hold points (the stop points)
- **Completed by**: enabled when every line in the stage has a result (no blanks) and the job is not on hold. The
  person picks their name and enters their PIN.
- **Verified / released by**: a different person, name + PIN. The app refuses anyone who recorded a line in that stage
  or signed "Completed by" ("The verifier must not be the person who did the work"). Only people marked **Verifier** in
  Settings can verify (leading hands and QC inspectors).
- Release unlocks the next stage. Stage 2 "Not applicable – no filters or DPF" is one name + PIN signature and skips
  straight to stage 3.
- A released stage is **locked**. **Reopen stage** needs a person marked **QC** with their PIN and a reason; it clears
  that stage's and all later stages' hold-point signatures (lines are kept), and is written to the job history.

### 6.4 Stage 7 – final inspection and release
| Line | How it is worked out |
|---|---|
| 7.1 Hold points 1–6 signed by both | automatic from `jobsign` |
| 7.2 Every line has a result, name and date | automatic from `jobline` |
| 7.3 Required photos saved | automatic: every `photo` line has a photo **and** it has uploaded (not just waiting on the iPad) |
| 7.4 NCRs closed or dispositioned | automatic from `jobncr` |
| 7.5 Final visual … | the **end-of-line Fab inspection**: "Do the final inspection" opens the existing Inspect screen prefilled with STK, part, and the job link (`inspection.jobId`); saving returns to the job. Pass ticks 7.5; Fail puts the job on hold with an NCR as above. It counts in first-time pass and failure modes exactly like any other inspection |
| 7.6 Marked off on schedule | manual Yes / No |

**Final release** needs every 7.x = Yes, then two signatures: final inspection by **QC** and released by a
**Supervisor** (two different people, roles set in Settings). The job shows **Released for dispatch**.

### 6.5 People, roles and PINs
- The existing per-site+area **people** list gains role ticks: **Verifier**, **QC**, **Supervisor** (everyone can be an
  operator). Settings → People.
- First time a person signs anything, they set a 4-digit PIN (enter twice). Stored as a salted SHA-256 hash in their
  `signer` record; plain digits are never stored or synced. 5 wrong tries on a device pauses that name for 1 minute.
- **Reset PIN** (Settings → People): needs a QC person's name + PIN; the person sets a new one at their next signature.
- Honest limit, stated in Settings: a 4-digit PIN stops casual signing-as-someone-else; it is not strong security.

### 6.6 Jobs list and reports
- **Jobs** tab: list with WO, part/STK, stage (e.g. "Stage 4 – Fabrication"), status chip (In progress / Waiting for
  verifier / **On hold** / Ready for final release / Released), last activity; filters: status, stage, search
  (WO / STK / part), date opened. Default: not released.
- **Reports** (fab): two more charts in the existing single-colour style – in-process failures **by stage** and the
  **top failing lines**, for the filtered period – and a count of jobs on hold. Existing end-of-line figures unchanged
  (stage 7 inspections are already in them).
- **Excel export** gains a "Jobs" sheet (one row per job, status and dates) and a "Job lines" sheet (failures and
  measured values).

### 6.7 Print
"Print record" on a job lays it out like FRM-136: header block, job identification, each stage's table with result,
name, date and measured values, hold-point signatures (name + date/time; "PIN-verified" in place of a wet signature),
filter table, NCR log, final release, photo thumbnails per stage, and the template revision the job used.

## 7. Settings
- **Job template** (BDB · Fab): stages and lines editable like the checks list (rename, reorder, add, turn off, set
  measured values / photo required / optional). Seeded from FRM-136 V1 exactly. Saving bumps the template revision;
  open jobs keep their snapshot.
- **People**: role ticks and Reset PIN, as above.

## 8. Constraints (carried from phase 1)
- Repo is public: no staff names or real data committed; FRM-136 line text is fine (it's a form, no names).
- No new Supabase tables or buckets; never touch NCM/Compliance objects; no service_role key in the app.
- Works offline on the iPad; everything saves on the device first and syncs per record.
- Existing tests, imports and reports keep passing unchanged.

## 9. Left to the builder
- Exact layout of the job screen at iPad portrait/landscape and PC widths (no sideways scrolling, 44 px targets).
- How measured-value boxes validate (numbers only, with units shown).
- Wording of toasts and empty states, following the existing app's plain style.
- Whether the Jobs list needs paging (expect tens of open jobs, hundreds per year).

## 10. Builder check (self-review – no subagent run for this doc) – calls I made
- **Two iPads on one job**: solved by splitting the job into per-line / per-signature records rather than changing the
  merge rule. *My call.*
- **"Initials" per line** = the device's picked inspector, no PIN; PIN only at hold points (anti-goal: slowing the floor). *My call.*
- **Verifier exclusion** covers anyone who recorded a line in that stage, not just the "Completed by" signer – the
  form says "the person who did the work". *My call.*
- **7.3 photos** means uploaded, so a released job's photos are in the cloud, not stuck on one iPad. *My call.*
- **Reopen** clears later signatures but keeps lines. *My call.*
- **WO number unique per site**; reopening the same WO opens the existing job. *My call.*
