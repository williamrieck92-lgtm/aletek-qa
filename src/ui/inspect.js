import { h, clear } from './dom.js';
export async function renderInspect(main, ctx) { clear(main, h('div', { class: 'card' }, h('h2', {}, 'Inspect'), h('p', { class: 'mut' }, 'Coming in the next step.'))); }
