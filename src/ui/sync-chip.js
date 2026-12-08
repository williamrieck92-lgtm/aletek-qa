// Header chip showing sync state; tap for details and "Sync now".
import { h, sheet, toast } from './dom.js';

const label = (s) => ({
  idle: s.waiting ? `☁ ${s.waiting} waiting` : '☁ Synced',
  syncing: '☁ Syncing…',
  offline: `☁ Offline – ${s.waiting} waiting`,
  'signed-out': '⚠ Sign in again',
  error: '⚠ Sync problem',
}[s.state] || '☁');

export function syncChip(ctx) {
  const chip = h('button', { class: 'chip', 'aria-live': 'polite', onclick: () => details(ctx) });
  const paint = () => {
    const s = ctx.sync.status();
    chip.textContent = label(s);
    chip.className = 'chip' + (s.state === 'signed-out' || s.state === 'error' ? ' bad' : s.state === 'offline' ? ' warn' : '');
  };
  paint();
  window.addEventListener('sync-status', paint);
  return chip;
}

async function details(ctx) {
  const s = ctx.sync.status();
  const email = await ctx.api.email();
  const body = h('div', {},
    h('p', {}, h('b', {}, 'Status: '), label(s)),
    s.message ? h('p', { class: 'mut' }, s.message) : null,
    h('p', {}, h('b', {}, 'Last synced: '), s.lastSync ? new Date(s.lastSync).toLocaleString() : 'not yet'),
    h('p', {}, h('b', {}, 'Signed in as: '), email || 'not signed in'),
    h('p', { class: 'mut small' }, 'Inspections save on this device first and upload when there is a connection. Every device sees everyone\'s inspections.'));
  const actions = [h('button', { class: 'btn dark', onclick: async () => { d.close(); await ctx.sync.syncNow(); toast(label(ctx.sync.status())); } }, 'Sync now')];
  if (s.state === 'signed-out' || !email) actions.unshift(h('button', { class: 'btn pri', onclick: async () => { await ctx.api.signOut(); sessionStorage.setItem('qa-signin', '1'); location.reload(); } }, 'Sign in again'));
  const d = sheet('Sync', body, { actions });
}
