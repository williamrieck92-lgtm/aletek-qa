// A job laid out like the paper FRM-136 record, to print or save as PDF for the job folder and auditors.
import { h, fmtDate } from '../ui/dom.js';
import { jobStatus, activeLines, stage7Auto, unresolved } from '../lib/jobs.js';

const WORD = { pass: 'P', fail: 'F', na: 'NA' };
const when = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : '');

export function openJobPrint(ctx, parts) {
  const { job } = parts;
  const status = jobStatus(parts);
  const sig = (stage, role, label) => {
    const s = parts.signs.get(`${stage}:${role}`);
    return h('tr', {}, h('td', {}, label), h('td', {}, s?.name || ''), h('td', {}, s ? 'PIN-verified' : ''), h('td', {}, when(s?.at)));
  };
  const sigTable = (...rows) => h('table', { class: 'psig' }, h('thead', {}, h('tr', {}, ['', 'Print name', 'Signature', 'Date'].map((t) => h('th', {}, t)))), h('tbody', {}, rows));
  const auto = stage7Auto(parts);
  const stageBlock = (st) => {
    const na = st.naStage && parts.signs.get(`${st.n}:na`);
    const fields = (st.fields || []).map((f) => `${f.label}: ${job.fields?.[f.key] || '—'}`).join(' · ');
    const lines = activeLines(st).map((l) => {
      const e = parts.lines.get(l.key);
      const vals = (l.measures || []).map((m) => (e?.values?.[m.key] ? `${m.label} ${e.values[m.key]}${m.unit ? ' ' + m.unit : ''}` : '')).filter(Boolean).join('; ');
      const res = st.final && l.source?.startsWith('auto') ? (auto[l.key] ? 'Yes' : 'No') : st.final ? (e?.result === 'pass' ? 'Yes' : e?.result === 'fail' ? 'F' : 'No') : WORD[e?.result] || '';
      return h('tr', {}, h('td', {}, l.key), h('td', {}, l.text, vals ? h('div', { class: 'mut small' }, vals) : null, e?.note ? h('div', { class: 'mut small' }, e.note) : null),
        h('td', {}, res), h('td', {}, e?.by || ''), h('td', {}, when(e?.at)),
        h('td', {}, (e?.photos || []).slice(0, 4).map((p) => h('img', { src: p.thumb, alt: 'Photo', style: { width: '48px', height: '48px', objectFit: 'cover', marginRight: '2px' } }))));
    });
    return h('div', { class: 'pstage' },
      h('h2', {}, `Stage ${st.n} – ${st.title}`),
      fields ? h('p', { class: 'mut small' }, fields) : null,
      na ? h('p', {}, `Not applicable – no filters or DPF in this build. ${na.name}, ${when(na.at)} (PIN-verified)`) : null,
      !na && st.filters && parts.filters.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Filter #', 'Type', 'Serial no.', 'Flow', 'By', 'Date'].map((t) => h('th', {}, t)))),
        h('tbody', {}, parts.filters.map((f) => h('tr', {}, h('td', {}, f.n), h('td', {}, f.type), h('td', {}, f.serial), h('td', {}, WORD[f.flow] || ''), h('td', {}, f.by), h('td', {}, when(f.at)))))) : null,
      !na ? h('table', {}, h('thead', {}, h('tr', {}, ['#', 'Check', st.final ? 'Yes / No' : 'Result', 'Name', 'Date', 'Photos'].map((t) => h('th', {}, t)))), h('tbody', {}, lines)) : null,
      st.final ? h('div', {}, h('h3', {}, 'FINAL RELEASE – unit approved for dispatch'), sigTable(sig(st.n, 'final-qc', 'Final inspection by (QC)'), sig(st.n, 'final-sup', 'Released by (production supervisor)')))
        : na ? null : h('div', {}, h('h3', {}, `HOLD POINT ${st.n} – release to stage ${st.n + 1}`), sigTable(sig(st.n, 'done', 'Completed by (operator)'), sig(st.n, 'verified', 'Verified / released by'))));
  };
  const ncrs = [...parts.ncrs.values()];
  const close = () => { view.remove(); document.body.classList.remove('printing'); };
  const view = h('div', { class: 'printview' },
    h('div', { class: 'btns noprint', style: { marginBottom: '12px' } }, h('button', { class: 'btn dark', onclick: () => window.print() }, '🖨 Print / save as PDF'), h('button', { class: 'btn', onclick: close }, 'Close')),
    h('div', { class: 'phead' }, h('div', { style: { background: '#1a1819', padding: '8px 12px', borderRadius: '6px', WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' } }, h('img', { src: 'aletek-logo.png', alt: 'Aletek', style: { height: '26px', display: 'block' } })),
      h('div', {}, h('h1', { style: { margin: 0, fontSize: '1.3rem' } }, 'Fabrication Quality Check Record'), h('div', { class: 'mut' }, `${job.template.form || 'BDB-AUS-ALK-FRM-136'} · template rev ${job.template.rev}`))),
    h('h2', {}, `WO ${job.wo}`),
    h('table', {}, h('tbody', {}, [['Part / STK no.', [job.part, job.stk && `STK ${job.stk}`].filter(Boolean).join(' · ')], ['Drawing no. and revision', `${job.drawing || ''} ${job.drawingRev ? 'rev ' + job.drawingRev : ''}`], ['Quantity', job.qty], ['Record opened by', job.openedBy], ['Date opened', fmtDate(job.date)],
      ['Status', status.state === 'released' ? 'Released for dispatch' : status.state === 'on-hold' ? `On hold (${unresolved(parts).join(', ')})` : `Stage ${status.stage}`]].map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', {}, String(v ?? '')))))),
    job.template.stages.map(stageBlock),
    h('h2', {}, 'Non-conformance log'),
    ncrs.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Check #', 'Description', 'NCR no.', 'Disposition', 'Closed by', 'Date'].map((t) => h('th', {}, t)))),
      h('tbody', {}, ncrs.map((n) => h('tr', {}, h('td', {}, n.key), h('td', {}, n.description), h('td', {}, n.ncr), h('td', {}, n.disposition), h('td', {}, n.closedBy), h('td', {}, when(n.closedAt))))))
      : h('p', { class: 'mut' }, 'No non-conformances recorded.'),
    h('p', { class: 'mut small' }, `Printed ${new Date().toLocaleString()} by ${ctx.prefs.inspector}. Signatures are name + PIN, recorded in the Aletek QA Inspection app.`));
  document.body.classList.add('printing');
  document.body.append(view);
}
