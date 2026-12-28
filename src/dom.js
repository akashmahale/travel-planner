/** Builds an element. Text is always inserted as text, so outside data can never run as code. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'open') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false && c !== ''));
  return el;
}
// Lucide outlines (ISC licence).
const ICONS = { up: 'm5 12 7-7 7 7M12 19V5', down: 'M12 5v14M19 12l-7 7-7-7', x: 'M18 6 6 18M6 6l12 12', minus: 'M5 12h14', plus: 'M5 12h14M12 5v14' };
export function icon(name) {
  const el = (tag, props) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in props) e.setAttribute(k, props[k]); return e; };
  const svg = el('svg', { class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': 'true' });
  svg.append(el('path', { d: ICONS[name] }));
  return svg;
}
export const link = (href, text, cls = '') => h('a', { href, target: '_blank', rel: 'noopener noreferrer', class: cls }, text);
export const field = (label, control) => h('label', { class: 'field' }, h('span', {}, label), control);
export const options = (values, current) => values.map((v) => {
  const [value, text] = Array.isArray(v) ? v : [v, v];
  return h('option', { value, selected: value === current }, text);
});

let timer;
export function toast(text, action) {
  const box = document.getElementById('toast');
  clearTimeout(timer);
  box.replaceChildren(h('span', {}, text), action ? h('button', { onclick: () => { box.replaceChildren(); action.run(); } }, action.label) : '');
  timer = setTimeout(() => box.replaceChildren(), 7000);
}

export const km = (m) => (m < 950 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toLocaleString(undefined, { maximumFractionDigits: m < 20000 ? 1 : 0 })} km`);
export const time = (s) => {
  const m = Math.max(1, Math.round(s / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
};
export const date = (iso, o = { weekday: 'short', day: 'numeric', month: 'short' }) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { ...o, timeZone: 'UTC' });
export const money = (n, currency, whole = false) => {
  try { return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : undefined, { style: 'currency', currency, ...(whole ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}) }).format(n); } catch { return `${currency} ${n.toFixed(whole ? 0 : 2)}`; }
};
