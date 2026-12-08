// One in-process job (FRM-136): header, the 7 stages with their hold points, NCR holds.
import { h, clear, fmtDate } from './dom.js';
import { jobParts, jobStatus } from '../lib/jobs.js';
import { STATE_LABEL, stageLabel } from './jobs.js';

export async function renderJob(main, ctx, id) {
  const parts = jobParts(await ctx.records(), id);
  const { job } = parts;
  if (!job) { clear(main, h('div', { class: 'card' }, 'Job not found. ', h('a', { href: '#jobs' }, 'Back to jobs'))); return; }
  const status = jobStatus(parts);
  clear(main, h('div', { class: 'card', 'data-test': 'job-head' },
    h('div', { class: 'btns' }, h('h2', { style: { margin: 0 } }, `WO ${job.wo}`),
      h('span', { class: `res ${status.state === 'on-hold' ? 'fail' : status.state === 'released' ? 'pass' : 're'}` }, STATE_LABEL[status.state]),
      h('a', { class: 'right', href: '#jobs' }, '← All jobs')),
    h('p', { class: 'mut', style: { margin: '6px 0 0' } }, [job.part && `Part ${job.part}`, job.stk && `STK ${job.stk}`, job.drawing && `Drawing ${job.drawing}${job.drawingRev ? ` rev ${job.drawingRev}` : ''}`, `Qty ${job.qty}`, `Opened ${fmtDate(job.date)}${job.openedBy ? ` by ${job.openedBy}` : ''}`].filter(Boolean).join(' · ')),
    h('p', { style: { margin: '6px 0 0', fontWeight: 600 } }, status.state === 'released' ? 'Released for dispatch' : stageLabel(job, status.stage))));
}
