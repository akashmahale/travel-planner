// Pure trip logic: no DOM and no network, so all of it is unit tested.

export const uid = () => Math.random().toString(36).slice(2, 10);

const DAY = 86400000;
export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
export const addDays = (iso, n) => new Date(Date.parse(iso) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
export function today() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

/** Straight-line distance in metres. */
export function haversine(a, b) {
  const r = Math.PI / 180;
  const s = Math.sin(((b.lat - a.lat) * r) / 2) ** 2
    + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Rough gate-to-gate flight time in seconds: cruise at 800 km/h plus 40 minutes. */
export const flightSeconds = (metres) => (metres / 800000) * 3600 + 2400;

/**
 * Order of indexes with the lowest total cost.
 * Exact up to 12 points, a good approximation (2-opt) above that.
 * fixedStart keeps index 0 first; roundTrip adds the way back to the start.
 */
export function bestOrder(m, { fixedStart = true, roundTrip = false } = {}) {
  const n = m.length;
  if (n < 3) return [...Array(n).keys()];
  return n <= 12 ? exact(m, fixedStart, roundTrip) : approximate(m, fixedStart, roundTrip);
}

export function orderCost(m, order, roundTrip = false) {
  let c = 0;
  for (let i = 1; i < order.length; i++) c += m[order[i - 1]][order[i]];
  return roundTrip && order.length > 1 ? c + m[order.at(-1)][order[0]] : c;
}

function exact(m, fixedStart, roundTrip) {
  const n = m.length;
  const full = (1 << n) - 1;
  let best = { cost: Infinity, order: [...Array(n).keys()] };
  // A loop costs the same from any start, so one start is enough for it.
  const starts = fixedStart || roundTrip ? [0] : [...Array(n).keys()];
  for (const s of starts) {
    const cost = new Float64Array((full + 1) * n).fill(Infinity);
    const prev = new Int8Array((full + 1) * n).fill(-1);
    cost[(1 << s) * n + s] = 0;
    for (let mask = 1; mask <= full; mask++) {
      if (!(mask & (1 << s))) continue;
      for (let i = 0; i < n; i++) {
        const c = cost[mask * n + i];
        if (c === Infinity) continue;
        for (let j = 0; j < n; j++) {
          if (mask & (1 << j)) continue;
          const k = (mask | (1 << j)) * n + j;
          if (c + m[i][j] < cost[k]) { cost[k] = c + m[i][j]; prev[k] = i; }
        }
      }
    }
    for (let e = 0; e < n; e++) {
      const c = cost[full * n + e] + (roundTrip ? m[e][s] : 0);
      if (c < best.cost - 1e-9) {
        const order = [];
        for (let mask = full, i = e; i !== -1;) {
          order.unshift(i);
          const p = prev[mask * n + i];
          mask ^= 1 << i;
          i = p;
        }
        best = { cost: c, order };
      }
    }
  }
  return best.order;
}

function approximate(m, fixedStart, roundTrip) {
  const n = m.length;
  let best = [...Array(n).keys()];
  let bestCost = orderCost(m, best, roundTrip);
  for (const s of fixedStart ? [0] : [...Array(n).keys()]) {
    const left = new Set([...Array(n).keys()]);
    left.delete(s);
    let order = [s];
    while (left.size) {
      const from = order.at(-1);
      const next = [...left].reduce((a, b) => (m[from][b] < m[from][a] ? b : a));
      order.push(next);
      left.delete(next);
    }
    let cost = orderCost(m, order, roundTrip);
    for (let improved = true; improved;) {
      improved = false;
      for (let i = fixedStart ? 1 : 0; i < n - 1; i++) {
        for (let j = i + 1; j < n; j++) {
          const t = [...order.slice(0, i), ...order.slice(i, j + 1).reverse(), ...order.slice(j + 1)];
          const c = orderCost(m, t, roundTrip);
          if (c < cost - 1e-6) { order = t; cost = c; improved = true; }
        }
      }
    }
    if (cost < bestCost) { best = order; bestCost = cost; }
  }
  return best;
}

/** Days to plan at a stop: one per night, and at least one. */
export const dayCount = (stop) => Math.max(1, stop.nights);

/** Arrival and leaving date of every stop. */
export function schedule(trip) {
  let d = trip.start;
  return trip.stops.map((stop) => {
    const arrive = d;
    d = addDays(d, stop.nights);
    return { arrive, leave: d };
  });
}

/** Sums expenses in the trip currency. rates = units of each currency per 1 trip currency. */
export function totals(trip, rates) {
  const out = { total: 0, byCat: {}, missing: [] };
  for (const e of trip.expenses) {
    const rate = e.currency === trip.currency ? 1 : rates?.[e.currency];
    if (!rate) { out.missing.push(e); continue; }
    const cents = Math.round((e.amount / rate) * 100);
    out.total += cents;
    out.byCat[e.cat] = (out.byCat[e.cat] ?? 0) + cents;
  }
  out.total /= 100;
  for (const k in out.byCat) out.byCat[k] /= 100;
  return out;
}

export function newTrip(over = {}) {
  return normalise({ id: uid(), name: 'My trip', start: addDays(today(), 7), ...over });
}

const str = (v, max = 300) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v, min, max, fallback) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback);
const list = (v, max = 500) => (Array.isArray(v) ? v.slice(0, max).filter((x) => x && typeof x === 'object') : []);
export const safeUrl = (v) => {
  try { const u = new URL(v); return /^https?:$/.test(u.protocol) ? u.href : ''; } catch { return ''; }
};
const hasPoint = (o) => Number.isFinite(o.lat) && Number.isFinite(o.lon) && Math.abs(o.lat) <= 90 && Math.abs(o.lon) <= 180;

export const MODES = ['driving', 'cycling', 'walking'];
export const CATEGORIES = ['Transport', 'Stay', 'Food', 'Activities', 'Shopping', 'Other'];

/** Turns anything (old saves, shared links, imported files) into a valid trip. */
export function normalise(t) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) throw new Error('This is not a trip.');
  const code = (c, f) => (/^[A-Z]{3}$/.test(c) ? c : f);
  const currency = code(t.currency, 'INR');
  return {
    id: str(t.id, 40) || uid(),
    name: str(t.name, 80) || 'My trip',
    start: isDate(t.start) ? t.start : addDays(today(), 7),
    currency,
    budget: num(t.budget, 0, 1e12, 0),
    mode: MODES.includes(t.mode) ? t.mode : 'driving',
    roundTrip: t.roundTrip === true,
    stops: list(t.stops, 60).filter(hasPoint).map((s) => {
      const nights = Math.round(num(s.nights, 0, 365, 1));
      return {
        id: str(s.id, 40) || uid(),
        name: str(s.name, 120) || 'Stop',
        area: str(s.area, 160),
        lat: s.lat,
        lon: s.lon,
        nights,
        items: list(s.items).map((i) => ({
          id: str(i.id, 40) || uid(),
          name: str(i.name, 160) || 'Plan',
          info: str(i.info),
          url: safeUrl(i.url),
          time: /^\d\d:\d\d$/.test(i.time) ? i.time : '',
          day: Math.min(Math.round(num(i.day, 0, 365, 0)), Math.max(1, nights) - 1),
          ...(hasPoint(i) ? { lat: i.lat, lon: i.lon } : {}),
        })),
      };
    }),
    expenses: list(t.expenses, 2000).map((e) => ({
      id: str(e.id, 40) || uid(),
      label: str(e.label, 120) || 'Expense',
      amount: num(e.amount, 0, 1e12, 0),
      currency: code(e.currency, currency),
      cat: CATEGORIES.includes(e.cat) ? e.cat : 'Other',
    })),
    packing: list(t.packing).map((p) => ({ id: str(p.id, 40) || uid(), text: str(p.text, 160) || 'Item', done: p.done === true })),
  };
}

// Shared links hold the whole trip after the #, which browsers never send to a server.
async function pipe(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}
export async function encodeTrip(trip) {
  const z = await pipe(new TextEncoder().encode(JSON.stringify(trip)), new CompressionStream('deflate-raw'));
  let s = '';
  for (const b of z) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export async function decodeTrip(text) {
  const bytes = Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  return normalise(JSON.parse(new TextDecoder().decode(await pipe(bytes, new DecompressionStream('deflate-raw')))));
}

/** Splits Wikivoyage plain text ("== Heading ==") into top-level sections. */
export function guideSections(text) {
  const parts = text.split(/^==\s*([^=].*?)\s*==\s*$/m);
  const clean = (s) => s.replace(/^={3,}\s*(.*?)\s*={3,}\s*$/gm, '\n$1').replace(/\n{3,}/g, '\n\n').trim();
  const out = [{ title: 'Overview', text: clean(parts[0]) }];
  for (let i = 1; i < parts.length; i += 2) out.push({ title: parts[i], text: clean(parts[i + 1]) });
  return out.filter((s) => s.text);
}
