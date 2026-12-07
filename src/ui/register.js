import { h, clear } from './dom.js';
export async function renderRegister(main, ctx) { clear(main, h('div', { class: 'card' }, h('h2', {}, 'Register'), h('p', { class: 'mut' }, 'Coming in the next step.'))); }
