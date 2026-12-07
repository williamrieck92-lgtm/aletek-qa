import { h, clear } from './dom.js';
export async function renderReports(main, ctx) { clear(main, h('div', { class: 'card' }, h('h2', {}, 'Reports'), h('p', { class: 'mut' }, 'Coming in the next step.'))); }
