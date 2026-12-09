// In-process Fab jobs (FRM-136): one job per work order, split into small synced records so two iPads
// working the same job never overwrite each other:
//   job        header + template snapshot + stage fields      id job:<site>:<STK no.>
//   jobline    one checklist line's result, values, photos     id jobline:<jobId>:<key>
//   jobfilter  one stage-2 filter row                          id jobfilter:<jobId>:<n>
//   jobsign    one hold-point signature                        id jobsign:<jobId>:<stage>:<role>
//   jobncr     the NCR for a failed line                       id jobncr:<jobId>:<key>
// Status is always worked out from these records, never trusted from a cached field.

const nowISO = () => new Date().toISOString();
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

export const normWO = (wo) => String(wo || '').trim().toUpperCase();
export const jobId = (site, wo) => `job:${site}:${normWO(wo)}`;
export const lineId = (id, key) => `jobline:${id}:${key}`;
export const filterId = (id, n) => `jobfilter:${id}:${n}`;
export const signId = (id, stage, role) => `jobsign:${id}:${stage}:${role}`;
export const ncrId = (id, key) => `jobncr:${id}:${key}`;
export const FILTER_KEY = (n) => `F${n}`;
/** A filter row's hold key: rows made since the review carry a unique key, older ones their number. */
export const filterKey = (f) => FILTER_KEY(f.key ?? f.n); // a failed filter row holds the job like a line

/** The job's number as people see it: the STK no. (jobs opened before STK became the number show their WO). */
export const jobNo = (job) => job?.stk || job?.wo || '';

/** The STK no. is the job number (it is the work order); `wo` keeps the same value for older code and records. */
export function newJob({ site, area, stk, part = '', drawing = '', drawingRev = '', qty = 1, openedBy = '', date, template }) {
  const t = nowISO();
  return {
    id: jobId(site, stk), kind: 'job', site, area, date, stk: normWO(stk), wo: normWO(stk), part, drawing, drawingRev, qty: Number(qty) || 1,
    openedBy, template: structuredClone(template), fields: {}, notes: '',
    createdAt: t, updatedAt: t, updatedBy: '', rev: 0, deleted: false, history: [],
  };
}

/** Collect a job's records. */
export function jobParts(records, id) {
  const parts = { job: null, lines: new Map(), filters: [], signs: new Map(), ncrs: new Map() };
  for (const r of records) {
    if (r.deleted) continue;
    if (r.kind === 'job' && r.id === id) parts.job = r;
    else if (r.jobId !== id) continue;
    else if (r.kind === 'jobline') parts.lines.set(r.key, r);
    else if (r.kind === 'jobfilter') parts.filters.push(r);
    else if (r.kind === 'jobsign') parts.signs.set(`${r.stage}:${r.role}`, r);
    else if (r.kind === 'jobncr') parts.ncrs.set(r.key, r);
  }
  parts.filters.sort((a, b) => a.n - b.n);
  return parts;
}

export const activeLines = (stage) => (stage?.lines || []).filter((l) => l.active !== false);
const stageOf = (parts, n) => parts.job?.template?.stages.find((s) => s.n === n);

/** null when the line may be set to Pass, otherwise the reason. */
export function lineCanPass(def, entry, job, today) {
  for (const m of def.measures || []) {
    const v = String(entry?.values?.[m.key] ?? '').trim();
    if (!v) return `Enter ${m.label}${m.unit ? ` (${m.unit})` : ''} first`;
    if (!m.text && !Number.isFinite(Number(v))) return `${m.label} must be a number`;
  }
  if (def.photo && !(entry?.photos || []).length) return 'Take a photo first';
  if (def.needsCal) {
    const due = job?.fields?.[def.needsCal];
    if (!due) return 'Enter the tool calibration due date first';
    if (due < today) return 'Tool calibration overdue – do not use';
  }
  return null;
}

/** Keys of failed lines / filter rows whose NCR isn't closed after the fail. */
export function unresolved(parts) {
  const out = [];
  for (const [key, r] of parts.lines) if (failTime(r) && ncrState(parts, key) !== 'closed') out.push(key);
  for (const f of parts.filters) { const key = filterKey(f); if (failTime(f) && ncrState(parts, key) !== 'closed') out.push(key); }
  return out;
}

/** When the line / filter row last failed; a fail stays on record after the result is changed, until its NCR is closed. */
function failTime(r) {
  const failing = r.result === 'fail' || r.flow === 'fail';
  return r.failedAt || (failing ? r.at : '') || '';
}

function failTimeOf(parts, key) {
  if (key.startsWith('F')) { const f = parts.filters.find((x) => filterKey(x) === key); return f ? failTime(f) : ''; }
  const l = parts.lines.get(key);
  return l ? failTime(l) : '';
}

/** 'none' (no NCR, or only one closed before the latest fail), 'open', or 'closed' (with a disposition, after the latest fail). */
export function ncrState(parts, key) {
  const n = parts.ncrs.get(key);
  if (!n || n.deleted) return 'none';
  const failed = failTimeOf(parts, key);
  if (n.closedAt && failed && String(n.closedAt) < String(failed)) return 'none';
  return n.closedAt && n.disposition ? 'closed' : 'open';
}

/** A new filter row. Its id and key are unique, so rows added on two iPads offline both survive. */
export function newFilter(job, filters, by) {
  const n = Math.max(0, ...filters.map((f) => Number(f.n) || 0)) + 1;
  const key = `${n}-${Math.random().toString(36).slice(2, 6)}`;
  return { id: filterId(job.id, key), kind: 'jobfilter', site: job.site, area: job.area, date: job.date, jobId: job.id, n, key, type: '', serial: '', flow: '', by, at: '', rev: 0, deleted: false, history: [] };
}

const stageNA = (parts, n) => !!parts.signs.get(`${n}:na`);

/** Every active line in a (non-final) stage has a result. */
export function stageComplete(parts, n) {
  const st = stageOf(parts, n);
  if (!st) return false;
  if (st.naStage && stageNA(parts, n)) return true;
  return activeLines(st).every((l) => parts.lines.get(l.key)?.result);
}

function stageFailKeys(parts, n, open) {
  return open.filter((k) => (k.startsWith('F') ? n === 2 : Number(k.split('.')[0]) === n));
}

/** Released: verified (or stage 2 NA) and nothing in the stage is failed without a closed NCR. */
function stageReleased(parts, n, open) {
  const st = stageOf(parts, n);
  if (st?.final) return !!(parts.signs.get(`${n}:final-qc`) && parts.signs.get(`${n}:final-sup`));
  const signed = !!parts.signs.get(`${n}:verified`) || (st?.naStage && stageNA(parts, n));
  return signed && !stageFailKeys(parts, n, open).length;
}

export function jobStatus(parts) {
  const open = unresolved(parts);
  const stages = parts.job?.template?.stages || [];
  const done = (n) => stageReleased(parts, n, open);
  const current = stages.find((s) => !done(s.n));
  const base = { onHold: open, stageDone: done };
  if (!current) return { ...base, stage: stages.at(-1)?.n ?? 0, state: 'released' };
  const n = current.n;
  if (open.length) return { ...base, stage: Math.min(n, ...open.map((k) => (k.startsWith('F') ? 2 : Number(k.split('.')[0])))), state: 'on-hold' };
  if (current.final) {
    const a = stage7Auto(parts);
    const ready = Object.values(a).every(Boolean) && finalLinesOk(parts);
    return { ...base, stage: n, state: ready ? 'ready-final' : 'in-progress' };
  }
  return { ...base, stage: n, state: parts.signs.get(`${n}:done`) ? 'waiting-verifier' : 'in-progress' };
}

/** Stage 7 lines the person enters or the end-of-line inspection supplies (7.5, 7.6). */
export function finalLinesOk(parts) {
  const st = (parts.job?.template?.stages || []).find((s) => s.final);
  return activeLines(st).filter((l) => l.source === 'eol' || l.source === 'manual').every((l) => {
    const e = parts.lines.get(l.key);
    if (e?.result === 'pass') return true;
    // a failed final inspection accepted on its NCR (use as is) counts; rework or scrap needs a passing re-inspection
    const n = parts.ncrs.get(l.key);
    return e?.result === 'fail' && n?.disposition === 'use-as-is' && n.closedAt && String(n.closedAt) >= String(e.at);
  });
}

/** null when `name` may sign Verified for the stage, otherwise the reason. */
export function canVerify(parts, n, name) {
  const doneBy = parts.signs.get(`${n}:done`)?.name;
  const didLine = [...parts.lines.values()].some((l) => l.stage === n && same(l.by, name));
  const didFilter = n === 2 && parts.filters.some((f) => same(f.by, name));
  if (same(doneBy, name) || didLine || didFilter) return 'The verifier must not be the person who did the work';
  return null;
}

/** Stage 7 lines the app works out itself. */
export function stage7Auto(parts) {
  const stages = (parts.job?.template?.stages || []).filter((s) => !s.final);
  const open = unresolved(parts);
  const live = stages.filter((s) => !(s.naStage && stageNA(parts, s.n)));
  const holds = stages.every((s) => (s.naStage && stageNA(parts, s.n)) || (parts.signs.get(`${s.n}:done`) && parts.signs.get(`${s.n}:verified`)));
  const lines = live.every((s) => activeLines(s).every((l) => { const e = parts.lines.get(l.key); return e?.result && e.by && e.at; }));
  const photos = live.every((s) => activeLines(s).filter((l) => l.photo).every((l) => {
    const e = parts.lines.get(l.key);
    if (e?.result === 'na') return true;
    return (e?.photos || []).length && e.photos.every((p) => p.uploadedAt);
  }));
  const ncrs = !open.length && [...parts.ncrs.values()].every((n) => n.disposition);
  return { '7.1': holds, '7.2': lines, '7.3': !!photos, '7.4': ncrs };
}

/** The job's end-of-line (stage 7.5) inspection: the latest one saved against it. */
export function eolFor(records, id) {
  let best = null;
  for (const r of records) if (r.kind === 'inspection' && r.jobId === id && !r.deleted && (!best || String(r.createdAt) > String(best.createdAt))) best = r;
  return best;
}

/** Jobs of a site+area opened within the date filter, with their records and status. */
export function jobsIn(records, f = {}) {
  const byJob = new Map();
  for (const r of records) {
    if (r.kind !== 'job' || r.deleted) continue;
    if (f.site && r.site !== f.site) continue;
    if (f.area && r.area !== f.area) continue;
    if (f.from && r.date < f.from) continue;
    if (f.to && r.date > f.to) continue;
    byJob.set(r.id, [r]);
  }
  for (const r of records) if (r.jobId && byJob.has(r.jobId)) byJob.get(r.jobId).push(r);
  return [...byJob.entries()].map(([id, recs]) => { const parts = jobParts(recs, id); return { id, recs, parts, status: jobStatus(parts) }; });
}

const everFailed = (l) => l.result === 'fail' || (l.history || []).some((x) => / Fail( |$)/.test(x.what || ''));

/** In-process failures (lines that failed at any point) by stage and by line, for jobs in the filter. */
export function jobFailures(records, f = {}) {
  const jobs = jobsIn(records, f);
  const stage = new Map(), line = new Map();
  let total = 0;
  for (const { parts } of jobs) {
    const tpl = parts.job.template;
    for (const l of parts.lines.values()) {
      if (!everFailed(l)) continue;
      total++;
      const st = tpl.stages.find((s) => s.n === l.stage);
      const k = stage.get(l.stage) || { stage: l.stage, title: st?.title || `Stage ${l.stage}`, count: 0 };
      k.count++; stage.set(l.stage, k);
      const d = st?.lines.find((x) => x.key === l.key);
      const lk = line.get(l.key) || { key: l.key, text: d?.text || l.key, count: 0 };
      lk.count++; line.set(l.key, lk);
    }
  }
  const sort = (a, b) => b.count - a.count || String(a.key ?? a.stage).localeCompare(String(b.key ?? b.stage), undefined, { numeric: true });
  return { total, jobs: jobs.length, onHold: jobs.filter((j) => j.status.state === 'on-hold').length, byStage: [...stage.values()].sort(sort), byLine: [...line.values()].sort(sort) };
}

/** Rows for the Excel "Jobs" sheet. */
export function jobSummaryRows(records, f = {}) {
  return jobsIn(records, f).map(({ parts, status }) => ({ job: parts.job, status }));
}
