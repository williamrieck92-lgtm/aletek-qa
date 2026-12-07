// Plain-SVG charts: one series each (one ink colour), thin marks, rounded data ends, hover tooltips via <title>.
import { h } from './dom.js';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, ...kids) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v); for (const c of kids.flat()) if (c != null) el.append(c instanceof Node ? c : document.createTextNode(String(c))); return el; };
const INK = '#3b3738', GRID = '#e4e4e4', AXIS = '#5c5c5c';
const trunc = (t, n) => (String(t).length > n ? String(t).slice(0, n - 1) + '…' : String(t));

/** Horizontal bars, biggest first. rows: [{ label, value, title? }] */
export function barChart(rows, { onClick, format = (v) => v, max = 15, labelWidth = 150, empty = 'Nothing to show for these filters.' } = {}) {
  if (!rows.length) return h('p', { class: 'mut' }, empty);
  const shown = rows.slice(0, max);
  const W = 460, rowH = 28, top = 4, plotW = W - labelWidth - 46;
  const H = top + shown.length * rowH + 4;
  const maxV = Math.max(...shown.map((r) => r.value), 1);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': shown.map((r) => `${r.label} ${format(r.value)}`).join(', ') });
  shown.forEach((r, i) => {
    const y = top + i * rowH, w = Math.max(2, (r.value / maxV) * plotW);
    const g = s('g', { class: 'bar', style: onClick ? 'cursor:pointer' : null, tabindex: onClick ? '0' : null, role: onClick ? 'button' : null },
      s('title', {}, r.title || `${r.label}: ${format(r.value)}`),
      s('rect', { x: 0, y, width: W, height: rowH, fill: 'transparent' }), // hover target bigger than the mark
      s('text', { x: labelWidth - 8, y: y + rowH / 2 + 4, 'text-anchor': 'end', 'font-size': 12, fill: '#1a1819' }, trunc(r.label, 22)),
      s('rect', { x: labelWidth, y: y + 5, width: w, height: rowH - 10, rx: 4, fill: INK }),
      s('text', { x: labelWidth + w + 6, y: y + rowH / 2 + 4, 'font-size': 12, fill: '#1a1819', 'font-weight': 600 }, format(r.value)));
    if (onClick) { g.addEventListener('click', () => onClick(r)); g.addEventListener('keydown', (e) => { if (e.key === 'Enter') onClick(r); }); }
    g.addEventListener('mouseenter', () => g.querySelector('rect:nth-of-type(2)').setAttribute('fill', '#e30414'));
    g.addEventListener('mouseleave', () => g.querySelector('rect:nth-of-type(2)').setAttribute('fill', INK));
    svg.append(g);
  });
  return h('div', {}, svg, rows.length > max ? h('p', { class: 'mut small' }, `Top ${max} of ${rows.length} shown. The Excel export has them all.`) : null);
}

/** Line over time on a fixed 0–100 % axis. points: [{ x: label, y: 0..1, title }] */
export function lineChart(points, { yMin = 0, empty = 'Nothing to show for these filters.' } = {}) {
  if (!points.length) return h('p', { class: 'mut' }, empty);
  const W = 460, H = 220, L = 40, R = 12, T = 12, B = 30;
  const lo = Math.min(yMin, ...points.map((p) => p.y));
  const x = (i) => L + (points.length === 1 ? (W - L - R) / 2 : (i / (points.length - 1)) * (W - L - R));
  const y = (v) => T + (1 - (v - lo) / (1 - lo || 1)) * (H - T - B);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': points.map((p) => `${p.x} ${(p.y * 100).toFixed(1)}%`).join(', ') });
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => lo + t * (1 - lo));
  for (const t of ticks) svg.append(s('line', { x1: L, x2: W - R, y1: y(t), y2: y(t), stroke: GRID }), s('text', { x: L - 6, y: y(t) + 4, 'text-anchor': 'end', 'font-size': 11, fill: AXIS }, `${Math.round(t * 100)}%`));
  const every = Math.ceil(points.length / 8);
  points.forEach((p, i) => { if (i % every === 0 || i === points.length - 1) svg.append(s('text', { x: x(i), y: H - 12, 'text-anchor': 'middle', 'font-size': 11, fill: AXIS }, p.x)); });
  svg.append(s('polyline', { points: points.map((p, i) => `${x(i)},${y(p.y)}`).join(' '), fill: 'none', stroke: INK, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
  points.forEach((p, i) => svg.append(s('g', {}, s('title', {}, p.title || `${p.x}: ${(p.y * 100).toFixed(1)}%`),
    s('circle', { cx: x(i), cy: y(p.y), r: 14, fill: 'transparent' }),
    s('circle', { cx: x(i), cy: y(p.y), r: 4.5, fill: INK, stroke: '#fff', 'stroke-width': 2 }))));
  const last = points[points.length - 1];
  svg.append(s('text', { x: Math.min(x(points.length - 1), W - R - 4), y: y(last.y) - 10, 'text-anchor': 'end', 'font-size': 12, 'font-weight': 700, fill: '#1a1819' }, `${(last.y * 100).toFixed(1)}%`));
  return svg;
}

/** Person × failure mode counts, cells tinted by count (one hue, light → dark). */
export function heatTable({ people, modes, cells, totals }, { max = 30 } = {}) {
  if (!people.length) return h('p', { class: 'mut' }, 'No failures for these filters.');
  const top = Math.max(1, ...people.flatMap((p) => modes.map((m) => cells[p]?.[m] || 0)));
  const shade = (n) => (n ? `rgba(227,4,20,${0.12 + 0.6 * (n / top)})` : 'transparent');
  return h('div', { class: 'tablewrap' }, h('table', { class: 'heat' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Person'), modes.map((m) => h('th', {}, m)), h('th', {}, 'Total'))),
    h('tbody', {}, people.slice(0, max).map((p) => h('tr', {}, h('td', {}, p),
      modes.map((m) => { const n = cells[p]?.[m] || 0; return h('td', { style: { background: shade(n), fontWeight: n ? 600 : 400 }, title: `${p} – ${m}: ${n}` }, n || ''); }),
      h('td', {}, h('b', {}, totals[p])))))));
}
