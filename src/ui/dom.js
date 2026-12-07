// Small DOM helpers. h('div', { class: 'x', onclick }, ...children)
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (['value', 'checked', 'selected', 'disabled', 'htmlFor', 'innerHTML'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, kids);
  return el;
}
function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k === null || k === undefined || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}
export const clear = (el, ...kids) => { el.replaceChildren(); append(el, kids); return el; };

export function toast(msg, ms = 2600) {
  const t = h('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), ms);
}

export function sheet(title, content, { wide = false, actions = [] } = {}) {
  const close = () => { veil.remove(); document.removeEventListener('keydown', esc); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  const dlg = h('div', { class: 'dlg' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'btns', style: { marginBottom: '10px' } }, h('h2', { style: { margin: 0 } }, title), h('button', { class: 'btn right', onclick: () => close(), 'aria-label': 'Close' }, 'Close')),
    content, actions.length ? h('div', { class: 'btns', style: { marginTop: '14px', justifyContent: 'flex-end' } }, actions) : null);
  const veil = h('div', { class: 'veil', onclick: (e) => { if (e.target === veil) close(); } }, dlg);
  document.body.append(veil);
  document.addEventListener('keydown', esc);
  return { close, el: dlg };
}

export function confirmBox(msg, { ok = 'OK', danger = false } = {}) {
  return new Promise((resolve) => {
    let s;
    const done = (v) => { s.close(); resolve(v); };
    s = sheet('Please confirm', h('p', {}, msg), { actions: [h('button', { class: 'btn', onclick: () => done(false) }, 'Cancel'), h('button', { class: 'btn ' + (danger ? 'pri' : 'dark'), onclick: () => done(true) }, ok)] });
  });
}

export function promptBox(title, label, { value = '', ok = 'OK', required = true } = {}) {
  return new Promise((resolve) => {
    const inp = h('input', { value, 'aria-label': label });
    let s;
    const done = (v) => { s.close(); resolve(v); };
    const go = () => { if (required && !inp.value.trim()) return inp.focus(); done(inp.value.trim()); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    s = sheet(title, h('div', { class: 'field' }, h('label', {}, label), inp), { actions: [h('button', { class: 'btn', onclick: () => done(null) }, 'Cancel'), h('button', { class: 'btn dark', onclick: go }, ok)] });
    setTimeout(() => inp.focus(), 50);
  });
}

let fid = 0;
/** A labelled form field; the label is linked to the control so screen readers and tests can find it. */
export function field(label, input) {
  if (input instanceof Element) { if (!input.id) input.id = `f${++fid}`; return h('div', { class: 'field' }, h('label', { for: input.id }, label), input); }
  return h('div', { class: 'field' }, h('label', {}, label), input);
}

export function selectEl(options, value, attrs = {}) {
  return h('select', attrs, options.map((o) => { const [v, t] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v, selected: v === value }, t); }));
}

/** Text input with suggestions (datalist). */
let dl = 0;
export function suggestInput(values, attrs = {}) {
  const id = `dl${++dl}`;
  return [h('input', { ...attrs, list: id, autocomplete: 'off' }), h('datalist', { id }, values.map((v) => h('option', { value: v })))];
}

export function loadScript(src) {
  return new Promise((resolve, reject) => {
    if ([...document.scripts].some((s) => s.src.endsWith(src))) return resolve();
    const s = document.createElement('script');
    s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('Could not load ' + src));
    document.head.append(s);
  });
}

export const fmtPct = (x) => `${(x * 100).toFixed(1)}%`;
export const fmtDate = (d) => { if (!d) return ''; const [y, m, dd] = d.split('-'); return `${dd}/${m}/${y.slice(2)}`; };
