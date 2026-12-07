// Inspection records: one per part checked (one row of the old checklist tabs).
import { uuid } from './ids.js';
import { DEFAULT_CHECKS } from './defaults.js';

const nowISO = () => new Date().toISOString();

export function newInspection({ site, area, date, shift = '', stk = '', spf = '', part = '', operator = '', inspector = '', checks }) {
  const list = checks || DEFAULT_CHECKS[area];
  const t = nowISO();
  return {
    id: uuid(), kind: 'inspection', site, area, date, shift, stk, spf: area === 'blankets' ? spf : '', part, operator, inspector,
    checks: Object.fromEntries(list.filter((c) => c.active !== false).map((c) => [c.key, c.optional ? 'na' : 'pass'])),
    checkInfo: Object.fromEntries(list.map((c) => [c.key, { label: c.label, mode: c.mode }])),
    result: 'pass', firstTime: true, recheckOf: null, failures: [], photos: [], notes: '',
    createdAt: t, createdBy: '', updatedAt: t, updatedBy: '', device: '', rev: 0, deleted: false, history: [],
  };
}

const NEXT = { pass: 'fail', fail: 'na', na: 'pass' };

export function cycleCheck(insp, key) {
  const next = NEXT[insp.checks[key] || 'pass'];
  return setCheck(insp, key, next);
}

export function setCheck(insp, key, value) {
  const checks = { ...insp.checks, [key]: value };
  let failures = insp.failures.filter((f) => f.check !== key || value === 'fail');
  if (value === 'fail' && !failures.some((f) => f.check === key)) {
    const info = insp.checkInfo?.[key] || {};
    failures = [...failures, { id: uuid(), check: key, mode: info.mode || '', minor: '', person: insp.operator, note: '', ncr: '', photos: [] }];
  }
  return { ...insp, checks, failures };
}

export function finalise(insp, user, what) {
  const result = insp.failures.length || Object.values(insp.checks).includes('fail') ? 'fail' : 'pass';
  const t = nowISO();
  const rev = (insp.rev || 0) + 1;
  return {
    ...insp, result, rev, updatedAt: t, updatedBy: user.id,
    createdBy: insp.createdBy || user.id,
    history: [...(insp.history || []), { at: t, by: user.name || user.id, what: what || (rev === 1 ? 'Inspected' : 'Edited') }],
  };
}

export function makeRecheck(failed, user) {
  const r = newInspection({ ...failed, inspector: user.name || failed.inspector, checks: null });
  return { ...r, checkInfo: failed.checkInfo, firstTime: false, recheckOf: failed.id };
}

export function softDelete(insp, reason, user) {
  return finalise({ ...insp, deleted: true, deletedReason: reason }, user, `Deleted: ${reason}`);
}
