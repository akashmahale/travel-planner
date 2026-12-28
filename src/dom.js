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
export const money = (n, currency) => {
  try { return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : undefined, { style: 'currency', currency }).format(n); } catch { return `${currency} ${n.toFixed(2)}`; }
};
