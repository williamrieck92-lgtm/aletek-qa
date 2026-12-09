// Take / choose photos, thumbnail strips and the full-size viewer.
import { h, toast } from './dom.js';
import { preparePhoto } from '../photo.js';

/** Buttons that add photos. onAdd receives { key, thumb, takenAt } after the photo is stored on this device. */
export function photoButtons(ctx, onAdd, { label = 'photo' } = {}) {
  const handle = async (input) => {
    const files = [...input.files];
    input.value = '';
    for (const f of files) {
      try {
        const p = await preparePhoto(f);
        await ctx.repo.putPhoto(p.key, p.blob);
        await onAdd({ key: p.key, thumb: p.thumb, takenAt: p.taken || new Date().toISOString() });
      } catch (e) { toast(e.message, 4000); }
    }
  };
  const cam = h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'photoin', onchange: (e) => handle(e.target) });
  const lib = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'photoin', onchange: (e) => handle(e.target), 'data-test': 'choose-photo' });
  return h('div', { class: 'btns' },
    h('button', { class: 'btn', type: 'button', onclick: () => cam.click() }, `📷 Take ${label}`),
    h('button', { class: 'btn', type: 'button', onclick: () => lib.click() }, '🖼 Choose photos'), cam, lib);
}

export function thumbStrip(photos, { onOpen, onRemove } = {}) {
  return h('div', { class: 'thumbs' }, photos.map((p) => h('div', { class: 'thumb' },
    h('img', { src: p.thumb, alt: 'Photo', onclick: () => onOpen?.(p) }),
    onRemove ? h('button', { class: 'x', type: 'button', 'aria-label': 'Remove photo', onclick: () => onRemove(p) }, '✕') : null)));
}

export async function openPhoto(ctx, rec, key) {
  const wrap = h('div', { class: 'full', role: 'dialog', 'aria-label': 'Photo' }, h('p', { style: { color: '#fff' } }, 'Loading photo…'));
  const close = () => { wrap.remove(); if (url) URL.revokeObjectURL(url); };
  let url = null;
  wrap.append(h('button', { class: 'btn', onclick: close }, 'Close'));
  wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
  document.body.append(wrap);
  try {
    const blob = await ctx.sync.photo(rec, key);
    url = URL.createObjectURL(blob);
    wrap.firstChild.replaceWith(h('img', { src: url, alt: 'Photo' }));
  } catch {
    wrap.firstChild.textContent = 'This photo is not on this device yet and could not be downloaded. Try again with a connection.';
  }
}
