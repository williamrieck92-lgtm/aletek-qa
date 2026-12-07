import { h, clear } from './dom.js';
export async function renderSettings(main, ctx) { clear(main, h('div', { class: 'card' }, h('h2', {}, 'Settings'), h('p', { class: 'mut' }, 'Coming in the next step.'))); }
