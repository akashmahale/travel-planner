import './style.css';
import * as api from './api.js';
import { bestOrder, CATEGORIES, addDays, dayCount, decodeTrip, encodeTrip, flightSeconds, haversine, isDate, MODES, newTrip, normalise, schedule, totals, uid } from './plan.js';
import { date, field, h, icon, km, link, money, options, time, toast } from './dom.js';
import { addTrip, load, removeTrip, save, store, trip } from './store.js';
import { draw, show } from './map.js';

const TABS = ['Route', 'Explore', 'Days', 'Budget', 'Packing'];
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'AUD', 'BDT', 'BTN', 'CAD', 'CHF', 'CNY', 'EGP', 'HKD', 'IDR', 'JPY', 'KES', 'KRW', 'LKR', 'MVR', 'MYR', 'NPR', 'NZD', 'PHP', 'QAR', 'SAR', 'SEK', 'SGD', 'THB', 'TRY', 'VND', 'ZAR'];
const ui = { tab: 'Route', stop: '', kind: 'Sights', query: '', busy: false };

// ---------- Outside data ----------
// Views ask for data while drawing; the answer triggers another draw.
const answers = new Map();
function ask(key, load) {
  if (!answers.has(key)) {
    answers.set(key, { state: 'loading' });
    load().then((data) => answers.set(key, { state: 'ready', data }), (error) => answers.set(key, { state: 'error', error })).then(() => render(true));
  }
  return answers.get(key);
}
function failed(key, what) {
  return h('p', { class: 'note bad' }, `Could not load ${what}. `, h('button', { class: 'text', onclick: () => { answers.delete(key); render(); } }, 'Try again'));
}
const askLeg = (a, b, mode) => ask(`leg|${mode}|${a.lat},${a.lon}|${b.lat},${b.lon}`, () => api.leg(a, b, mode));

// ---------- Changes ----------
function change(fn) {
  fn(trip());
  if (!save()) toast('This browser could not save the trip. Use More > Export to keep a copy.');
  render();
}
function removeFrom(list, item, name) {
  const at = list.indexOf(item);
  change(() => list.splice(at, 1));
  toast(`Removed ${name}`, { label: 'Undo', run: () => change(() => list.splice(at, 0, item)) });
}
function move(list, from, to) {
  if (to >= 0 && to < list.length) change(() => list.splice(to, 0, ...list.splice(from, 1)));
}
const activeStop = () => trip().stops.find((s) => s.id === ui.stop) ?? trip().stops.find((s) => s.nights > 0) ?? trip().stops[0];

function addStop(p) {
  change((t) => {
    t.stops.push({ id: uid(), name: p.name, area: p.area, lat: p.lat, lon: p.lon, nights: t.stops.length ? 2 : 0, items: [] });
  });
}
const dayDate = (stop, day) => addDays(schedule(trip())[trip().stops.indexOf(stop)].arrive, day);
function addItem(stop, p) {
  // New places go to the emptiest day.
  const load = Array.from({ length: dayCount(stop) }, (_, d) => stop.items.filter((i) => i.day === d).length);
  const day = load.indexOf(Math.min(...load));
  change(() => stop.items.push({ id: uid(), name: p.name, info: p.info ?? '', url: p.url ?? '', time: '', day, lat: p.lat, lon: p.lon }));
  toast(`Added ${p.name} to ${date(dayDate(stop, day))} in ${stop.name}`);
}
async function busy(task) {
  if (ui.busy) return;
  ui.busy = true;
  render();
  try { await task(); } catch { toast('Could not work out the order. Check your connection and try again.'); }
  ui.busy = false;
  render();
}
const sameIds = (a, b) => a.length === b.length && a.every((x, i) => x.id === b[i].id);

const optimiseStops = () => busy(async () => {
  const t = trip();
  const before = [...t.stops];
  const { m, exact } = await api.matrix(before, t.mode);
  if (!sameIds(before, t.stops)) return;
  const after = bestOrder(m, { roundTrip: t.roundTrip }).map((i) => before[i]);
  if (sameIds(before, after)) return toast('Your stops are already in the fastest order');
  change(() => { t.stops = after; });
  toast(exact ? 'Stops are now in the fastest order' : 'Sorted by straight-line distance, because some stops have no road between them.', { label: 'Undo', run: () => change(() => { t.stops = before; }) });
});
const optimiseDay = (stop, day) => busy(async () => {
  const before = [...stop.items];
  const all = before.filter((i) => i.day === day);
  const placed = all.filter((i) => 'lat' in i);
  const { m } = await api.matrix(placed, 'walking');
  if (!sameIds(before, stop.items)) return;
  const sorted = bestOrder(m, { fixedStart: false }).map((i) => placed[i]);
  change(() => { stop.items = [...before.filter((i) => i.day !== day), ...sorted, ...all.filter((i) => !('lat' in i))]; });
  toast(`${date(dayDate(stop, day))} is now in the fastest walking order`, { label: 'Undo', run: () => change(() => { stop.items = before; }) });
});

// ---------- Search box with suggestions ----------
// The box is kept between draws, so its suggestions survive when other data arrives.
const boxes = new Map();
function searchBox(o) {
  const old = boxes.get(o.id);
  if (old) { Object.assign(old.o, o); old.relabel(); return old.node; }
  const box = makeSearchBox(o);
  boxes.set(o.id, box);
  return box.node;
}
function makeSearchBox(o) {
  const { id } = o;
  const list = h('ul', { class: 'suggest', role: 'listbox', id: `${id}-list` });
  let timer, abort, results = [], active = -1;
  const mark = () => [...list.children].forEach((li, i) => { li.setAttribute('aria-selected', i === active); });
  const close = () => { results = []; active = -1; list.replaceChildren(); };
  const choose = (p) => { input.value = ''; close(); o.pick(p); };
  const run = async () => {
    abort?.abort();
    const text = input.value.trim();
    if (text.length < 2) return close();
    const mine = abort = new AbortController();
    try {
      const found = await api.searchPlaces(text, o.near, mine.signal);
      if (mine.signal.aborted) return;
      results = found;
      active = -1;
      list.replaceChildren(...(results.length ? results.map((p) => h('li', { role: 'option', onpointerdown: (e) => e.preventDefault(), onclick: () => choose(p) }, h('strong', {}, p.name), h('span', {}, [p.kind, p.area].filter(Boolean).join(' · ')))) : [h('li', { class: 'none' }, 'No places found. Check the spelling.')]));
    } catch {
      if (!mine.signal.aborted) list.replaceChildren(h('li', { class: 'none' }, 'Place search is not responding. Try again in a moment.'));
    }
  };
  const input = h('input', {
    id, type: 'search', autocomplete: 'off', role: 'combobox', 'aria-controls': `${id}-list`, 
    oninput: () => { clearTimeout(timer); timer = setTimeout(run, 350); },
    onblur: () => setTimeout(() => { if (document.activeElement !== input) close(); }, 150),
    onkeydown: (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (results.length) { active = (active + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length; mark(); }
      } else if (e.key === 'Enter' && results.length) choose(results[Math.max(0, active)]);
      else if (e.key === 'Escape') close();
    },
  });
  const relabel = () => { input.placeholder = o.label; input.setAttribute('aria-label', o.label); };
  relabel();
  return { o, relabel, node: h('div', { class: 'search' }, input, list) };
}

// ---------- Route ----------
function legPairs(t) {
  const pairs = t.stops.slice(1).map((b, i) => [t.stops[i], b]);
  if (t.roundTrip && t.stops.length > 1) pairs.push([t.stops.at(-1), t.stops[0]]);
  return pairs;
}
function legRow(a, b, mode, leaving) {
  const r = askLeg(a, b, mode);
  const straight = haversine(a, b);
  const parts = [];
  if (r.state === 'loading') parts.push('Loading distance…');
  else if (r.state === 'error') parts.push(failed(`leg|${mode}|${a.lat},${a.lon}|${b.lat},${b.lon}`, 'this distance'));
  else if (r.data.road) parts.push(h('b', {}, km(r.data.distance)), ` · ${time(r.data.duration)} ${mode}`);
  else parts.push(h('b', {}, 'No road route'), ` · ${km(straight)} in a straight line`);
  return h('div', { class: 'leg' }, h('div', {}, parts),
    straight > 300000 && h('div', {}, `Flying: about ${time(flightSeconds(straight))} for ${km(straight)}`),
    h('div', { class: 'links' }, link(api.google.route([a, b], mode), 'Directions'), link(api.google.route([a, b], 'transit'), 'Trains and buses'), straight > 200000 && link(api.google.flights(a, b, leaving), 'Flights')));
}
function routeView(t) {
  const dates = schedule(t);
  const pairs = legPairs(t);
  const legs = pairs.map(([a, b]) => askLeg(a, b, t.mode));
  const roads = legs.filter((l) => l.data?.road);
  const nights = t.stops.reduce((n, s) => n + s.nights, 0);
  return [
    h('div', { class: 'row' },
      field('Trip name', h('input', { id: 'name', value: t.name, maxlength: 80, onchange: (e) => change(() => { t.name = e.target.value.trim() || 'My trip'; }) })),
      field('Starts on', h('input', { id: 'start', type: 'date', value: t.start, onchange: (e) => change(() => { if (isDate(e.target.value)) t.start = e.target.value; }) }))),
    searchBox({ id: 'find-stop', label: t.stops.length ? 'Add a city or place' : 'Starting city', pick: addStop }),
    !t.stops.length && h('div', { class: 'empty' }, h('h2', {}, 'Start with your home city'), h('p', {}, 'Then add the places you want to visit. Each leg shows its distance and travel time, and Explore lists sights, food and stays at every stop.'), h('button', { onclick: example }, 'Load an example: Delhi, Jaipur, Agra')),
    t.stops.length > 0 && h('div', { class: 'bar' },
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Travel by' }, MODES.map((m) => h('button', { id: `mode-${m}`, 'aria-pressed': String(t.mode === m), onclick: () => change(() => { t.mode = m; }) }, { driving: 'Drive', cycling: 'Cycle', walking: 'Walk' }[m]))),
      h('label', { class: 'check' }, h('input', { id: 'round', type: 'checkbox', checked: t.roundTrip, onchange: (e) => change(() => { t.roundTrip = e.target.checked; }) }), 'Return to start')),
    pairs.length > 0 && h('div', { class: 'summary' },
      h('div', {}, h('b', {}, roads.length ? km(roads.reduce((s, l) => s + l.data.distance, 0)) : '–'), roads.length < pairs.length ? `by road, ${roads.length} of ${pairs.length} legs` : 'by road'),
      h('div', {}, h('b', {}, roads.length ? time(roads.reduce((s, l) => s + l.data.duration, 0)) : '–'), 'travelling'),
      h('div', {}, h('b', {}, String(nights)), nights === 1 ? 'night' : 'nights')),
    t.stops.length > 2 && h('div', { class: 'bar' }, h('button', { class: 'main', disabled: ui.busy, onclick: optimiseStops }, ui.busy ? 'Sorting…' : 'Sort by fastest route'), link(api.google.route(t.roundTrip ? [...t.stops, t.stops[0]] : t.stops, t.mode), 'Open in Google Maps')),
    h('ol', { class: 'stops' }, t.stops.map((s, i) => h('li', {},
      h('div', { class: 'stop' },
        h('span', { class: 'badge' }, String(i + 1)),
        h('div', { class: 'grow' }, h('button', { class: 'title', onclick: () => { ui.stop = s.id; ui.tab = 'Explore'; render(); } }, s.name),
          h('div', { class: 'muted' }, s.nights ? `${date(dates[i].arrive)} to ${date(dates[i].leave)}` : date(dates[i].arrive), s.area && ` · ${s.area}`)),
        h('div', { class: 'stepper' },
          h('button', { 'aria-label': `One night less in ${s.name}`, disabled: !s.nights, onclick: () => setNights(s, s.nights - 1) }, icon('minus')),
          h('span', {}, `${s.nights} ${s.nights === 1 ? 'night' : 'nights'}`),
          h('button', { 'aria-label': `One night more in ${s.name}`, onclick: () => setNights(s, s.nights + 1) }, icon('plus'))),
        h('div', { class: 'tools' },
          h('button', { 'aria-label': `Move ${s.name} up`, disabled: i === 0, onclick: () => move(t.stops, i, i - 1) }, icon('up')),
          h('button', { 'aria-label': `Move ${s.name} down`, disabled: i === t.stops.length - 1, onclick: () => move(t.stops, i, i + 1) }, icon('down')),
          h('button', { 'aria-label': `Remove ${s.name}`, onclick: () => removeFrom(t.stops, s, s.name) }, icon('remove')))),
      pairs[i] && legRow(...pairs[i], t.mode, dates[i].leave)))),
  ];
}
function setNights(s, n) {
  change(() => {
    s.nights = Math.min(365, Math.max(0, n));
    for (const i of s.items) i.day = Math.min(i.day, dayCount(s) - 1);
  });
}
function example() {
  const place = (name, area, lat, lon, nights) => ({ name, area, lat, lon, nights });
  change((t) => {
    t.name = 'Golden Triangle';
    t.roundTrip = true;
    t.stops = normalise({ stops: [place('New Delhi', 'Delhi, India', 28.6139, 77.209, 0), place('Jaipur', 'Rajasthan, India', 26.9155, 75.819, 2), place('Agra', 'Uttar Pradesh, India', 27.1753, 78.0098, 1)] }).stops;
  });
}

// ---------- Explore ----------
const stopPicker = (t, stop) => h('div', { class: 'chips places', role: 'group', 'aria-label': 'Stop' }, t.stops.map((s) => h('button', { id: `pick-${s.id}`, 'aria-pressed': String(s === stop), onclick: () => { ui.stop = s.id; render(); } }, s.name)));
const noStops = () => h('div', { class: 'empty' }, h('h2', {}, 'No stops yet'), h('p', {}, 'Add a city in Route to see what is there.'), h('button', { onclick: () => { ui.tab = 'Route'; render(); } }, 'Go to Route'));
const foundKey = (stop) => `${ui.kind}|${stop.lat},${stop.lon}`;

function exploreView(t) {
  const stop = activeStop();
  if (!stop) return noStops();
  const kinds = ['Sights', ...Object.keys(api.KINDS), 'Guide', 'Weather'];
  return [
    stopPicker(t, stop),
    h('form', { class: 'web', onsubmit: (e) => { e.preventDefault(); ui.query = e.target.q.value.trim(); ui.kind = ui.query ? 'Search' : 'Sights'; render(); } },
      h('input', { id: 'q', name: 'q', type: 'search', value: ui.query, placeholder: `Search articles about ${stop.name}`, 'aria-label': `Search articles about ${stop.name}` }), h('button', { class: 'main' }, 'Search')),
    h('div', { class: 'chips', role: 'group', 'aria-label': 'Show' }, kinds.map((k) => h('button', { id: `kind-${k}`, 'aria-pressed': String(ui.kind === k), onclick: () => { ui.kind = k; render(); } }, k))),
    { Search: searchResults, Guide: guideView, Weather: weatherView }[ui.kind]?.(t, stop) ?? placesView(stop),
  ];
}
function searchResults(t, stop) {
  const text = ui.query.toLowerCase().includes(stop.name.toLowerCase()) ? ui.query : `${ui.query} ${stop.name}`;
  const key = `web|${text}`;
  const r = ask(key, () => api.webSearch(text));
  return [
    h('div', { class: 'links' }, link(api.google.search(text), 'Search Google', 'button'), link(api.google.place({ name: text }), 'Search Google Maps', 'button')),
    r.state === 'loading' ? h('p', { class: 'note' }, 'Searching…') : r.state === 'error' ? failed(key, 'results')
      : r.data.length ? h('ul', { class: 'cards' }, r.data.map((p) => h('li', { class: 'card' }, h('div', { class: 'grow' }, link(p.url, p.title, 'title'), h('p', {}, p.text), h('span', { class: 'muted' }, p.site))))) : h('p', { class: 'note' }, 'No matching articles on Wikipedia or Wikivoyage. Try the Google links above.'),
  ];
}
function placesView(stop) {
  const key = foundKey(stop);
  const r = ask(key, () => (ui.kind === 'Sights' ? api.sights(stop) : api.nearby(stop, ui.kind)));
  return [
    searchBox({ id: `find-place-${stop.id}`, label: `Add a place in ${stop.name} by name`, near: stop, pick: (p) => addItem(stop, { ...p, info: p.kind }) }),
    h('div', { class: 'links' },
      ui.kind === 'Stays' && link(api.google.hotels(stop), 'Prices on Google Hotels'),
      link(api.google.place({ name: `${{ Sights: 'things to do', Food: 'best restaurants', Cafes: 'best cafes', Stays: 'hotels' }[ui.kind] ?? ui.kind.toLowerCase()} in ${stop.name}` }), 'Ratings on Google Maps')),
    r.state === 'loading' ? h('p', { class: 'note' }, `Loading places in ${stop.name}…`) : r.state === 'error' ? failed(key, 'places')
      : !r.data.length ? h('p', { class: 'note' }, `OpenStreetMap and Wikipedia list no ${ui.kind.toLowerCase()} here. Try the Google link above.`)
        : h('ul', { class: 'cards' }, r.data.map((p) => {
          const added = stop.items.some((i) => i.name === p.name && i.lat === p.lat);
          return h('li', { class: 'card' },
            p.image && h('img', { src: p.image, alt: '', loading: 'lazy' }),
            h('div', { class: 'grow' }, h('button', { class: 'title', onclick: () => show(p) }, p.name), h('p', {}, p.info), h('div', { class: 'links' }, h('span', { class: 'muted' }, `${km(haversine(stop, p))} from centre`), p.url && link(p.url, ui.kind === 'Sights' ? 'Read more' : 'Website'), link(api.google.place(p, stop.name), 'Google Maps'))),
            h('button', { class: 'add', disabled: added, 'aria-label': `Add ${p.name} to plan`, onclick: () => addItem(stop, p) }, added ? 'Added' : 'Add'));
        })),
  ];
}
function guideView(t, stop) {
  const key = `guide|${stop.lat},${stop.lon}`;
  const r = ask(key, () => api.guide(stop));
  if (r.state === 'loading') return h('p', { class: 'note' }, 'Loading guide…');
  if (r.state === 'error') return failed(key, 'the guide');
  if (!r.data) return h('p', { class: 'note' }, `Wikivoyage has no guide for ${stop.name}. `, link(api.google.search(`${stop.name} travel guide`), 'Search Google'));
  return [h('div', { class: 'guide' }, r.data.sections.map((s, i) => h('details', { open: i === 0 }, h('summary', {}, s.title), h('p', {}, s.text)))),
    h('p', { class: 'muted' }, 'From ', link(r.data.url, `Wikivoyage: ${r.data.title}`), ', CC BY-SA 4.0.')];
}
function weatherView(t, stop) {
  const { arrive } = schedule(t)[t.stops.indexOf(stop)];
  const last = addDays(arrive, Math.min(stop.nights, 30));
  const key = `wx|${stop.lat},${stop.lon}|${arrive}|${last}`;
  const r = ask(key, () => api.weather(stop, arrive, last));
  if (r.state === 'loading') return h('p', { class: 'note' }, 'Loading weather…');
  if (r.state === 'error') return failed(key, 'the weather');
  return [
    h('p', { class: 'note' }, r.data.forecast ? 'Forecast for your dates' : `Too far ahead for a forecast. This is the recorded weather on the same dates in ${r.data.year}.`),
    h('table', {}, h('tbody', {}, r.data.days.map((d) => h('tr', {}, h('th', { scope: 'row' }, date(d.date)), h('td', {}, d.text), h('td', {}, `${Math.round(d.min)}° to ${Math.round(d.max)}°C`), h('td', {}, d.rain))))),
  ];
}

// ---------- Days ----------
function daysView(t) {
  const dates = schedule(t);
  if (!t.stops.length) return noStops();
  let n = 0;
  return t.stops.map((stop, si) => {
    if (!stop.nights && !stop.items.length) return '';
    return h('section', { class: 'city' }, h('h2', {}, stop.name), Array.from({ length: dayCount(stop) }, (_, day) => {
      const items = stop.items.filter((i) => i.day === day);
      const placed = items.filter((i) => 'lat' in i);
      return h('div', { class: 'day' },
        h('div', { class: 'dayhead' }, h('h3', {}, `Day ${++n}`), h('span', { class: 'muted' }, date(addDays(dates[si].arrive, day))),
          placed.length > 2 && h('button', { class: 'text', disabled: ui.busy, onclick: () => optimiseDay(stop, day) }, 'Sort by walking time'),
          placed.length > 1 && link(api.google.route(placed, 'walking'), 'Google Maps')),
        h('ol', {}, items.map((item, i) => {
          const next = items[i + 1];
          return h('li', {}, itemRow(stop, day, items, item, i), next && 'lat' in item && 'lat' in next && hop(item, next));
        })),
        h('form', { class: 'web', onsubmit: (e) => { e.preventDefault(); const name = e.target.note.value.trim(); if (name) change(() => stop.items.push({ id: uid(), name: name.slice(0, 160), info: '', url: '', time: '', day })); } },
          h('input', { id: `note-${stop.id}-${day}`, name: 'note', maxlength: 160, placeholder: 'Add a booking, meal or note', 'aria-label': `Add to day ${n}` }), h('button', {}, 'Add')),
        !items.length && h('button', { class: 'text', onclick: () => { ui.stop = stop.id; ui.kind = 'Sights'; ui.tab = 'Explore'; render(); } }, `Find sights in ${stop.name}`));
    }));
  });
}
function itemRow(stop, day, items, item, i) {
  const swap = (j) => change(() => { const a = stop.items.indexOf(item), b = stop.items.indexOf(items[j]); [stop.items[a], stop.items[b]] = [stop.items[b], stop.items[a]]; });
  return h('div', { class: 'item' },
    h('div', { class: 'grow' }, 'lat' in item ? h('button', { class: 'title', onclick: () => show(item) }, item.name) : h('span', { class: 'title' }, item.name), item.info && h('div', { class: 'muted' }, item.info)),
    h('input', { id: `time-${item.id}`, type: 'time', value: item.time, 'aria-label': `Time for ${item.name}`, onchange: (e) => change(() => { item.time = e.target.value; }) }),
    dayCount(stop) > 1 && h('select', { id: `day-${item.id}`, 'aria-label': `Move ${item.name} to another day`, onchange: (e) => change(() => { item.day = Number(e.target.value); }) }, options(Array.from({ length: dayCount(stop) }, (_, d) => [String(d), date(dayDate(stop, d), { day: 'numeric', month: 'short' })]), String(day))),
    h('div', { class: 'tools' },
      h('button', { 'aria-label': `Move ${item.name} earlier`, disabled: i === 0, onclick: () => swap(i - 1) }, icon('up')),
      h('button', { 'aria-label': `Move ${item.name} later`, disabled: i === items.length - 1, onclick: () => swap(i + 1) }, icon('down')),
      h('button', { 'aria-label': `Remove ${item.name}`, onclick: () => removeFrom(stop.items, item, item.name) }, icon('remove'))));
}
function hop(a, b) {
  const mode = haversine(a, b) > 2500 ? 'driving' : 'walking';
  const r = askLeg(a, b, mode);
  return h('div', { class: 'hop' }, r.state === 'ready' && r.data.road ? `${km(r.data.distance)} · ${time(r.data.duration)} ${mode}` : r.state === 'loading' ? '…' : `${km(haversine(a, b))} in a straight line`);
}

// ---------- Budget ----------
function budgetView(t) {
  const foreign = t.expenses.some((e) => e.currency !== t.currency);
  const fx = foreign ? ask(`fx|${t.currency}`, () => api.rates(t.currency)) : { state: 'ready' };
  const sum = totals(t, fx.data);
  const days = Math.max(1, t.stops.reduce((n, s) => n + s.nights, 0));
  const currencies = (now) => options([...new Set([now, ...CURRENCIES])], now);
  const left = t.budget - sum.total;
  return [
    h('div', { class: 'row' },
      field('Trip budget', h('input', { id: 'budget', type: 'number', min: 0, step: 'any', inputmode: 'decimal', value: t.budget || '', placeholder: '0', onchange: (e) => change(() => { t.budget = Math.max(0, Number(e.target.value) || 0); }) })),
      field('Your currency', h('select', { id: 'currency', onchange: (e) => change(() => { t.currency = e.target.value; }) }, currencies(t.currency)))),
    h('div', { class: 'summary' },
      h('div', {}, h('b', {}, money(sum.total, t.currency)), 'planned'),
      h('div', {}, h('b', {}, money(Math.round(sum.total / days), t.currency)), 'per day'),
      t.budget > 0 && h('div', { class: left < 0 ? 'over' : '' }, h('b', {}, money(Math.abs(left), t.currency)), left < 0 ? 'over budget' : 'left')),
    fx.state === 'loading' && h('p', { class: 'note' }, 'Loading exchange rates…'),
    fx.state === 'error' && failed(`fx|${t.currency}`, 'exchange rates'),
    fx.state !== 'loading' && sum.missing.length > 0 && h('p', { class: 'note bad' }, `Not in the total, because there is no exchange rate: ${sum.missing.map((e) => e.label).join(', ')}.`),
    h('form', { class: 'expense', onsubmit: (e) => {
      e.preventDefault();
      const f = e.target;
      const amount = Number(f.amount.value);
      if (!(amount > 0)) return;
      ui.cat = f.cat.value;
      ui.currency = f.currency.value;
      change(() => t.expenses.push({ id: uid(), label: f.label.value.trim() || f.cat.value, amount, currency: f.currency.value, cat: f.cat.value }));
    } },
      h('input', { id: 'e-label', name: 'label', maxlength: 120, placeholder: 'Expense', 'aria-label': 'Expense' }),
      h('input', { id: 'e-amount', name: 'amount', type: 'number', min: 0, step: 'any', inputmode: 'decimal', required: true, placeholder: 'Amount', 'aria-label': 'Amount' }),
      h('select', { id: 'e-currency', name: 'currency', 'aria-label': 'Currency' }, currencies(ui.currency ?? t.currency)),
      h('select', { id: 'e-cat', name: 'cat', 'aria-label': 'Category' }, options(CATEGORIES, ui.cat ?? 'Transport')),
      h('button', { class: 'main' }, 'Add expense')),
    CATEGORIES.filter((c) => t.expenses.some((e) => e.cat === c)).map((c) => h('section', {},
      h('div', { class: 'dayhead' }, h('h3', {}, c), h('span', { class: 'muted' }, money(sum.byCat[c] ?? 0, t.currency))),
      h('ul', { class: 'plain' }, t.expenses.filter((e) => e.cat === c).map((e) => h('li', {}, h('span', { class: 'grow' }, e.label), h('span', { class: 'amount' }, money(e.amount, e.currency)), h('button', { class: 'icon', 'aria-label': `Remove ${e.label}`, onclick: () => removeFrom(t.expenses, e, e.label) }, icon('remove'))))))),
    foreign && fx.state === 'ready' && h('p', { class: 'muted' }, 'Rates by ', link('https://www.exchangerate-api.com', 'Exchange Rate API'), ', updated daily.'),
  ];
}

// ---------- Packing ----------
const BASICS = ['Passport or ID', 'Tickets and bookings', 'Cards and some cash', 'Phone and charger', 'Power adapter', 'Medicines', 'Toothbrush and toiletries', 'Clothes for each day', 'Warm layer', 'Rain jacket or umbrella', 'Comfortable shoes', 'Water bottle'];
function packingView(t) {
  return [
    h('form', { class: 'web', onsubmit: (e) => { e.preventDefault(); const text = e.target.text.value.trim(); if (text) change(() => t.packing.push({ id: uid(), text, done: false })); } },
      h('input', { id: 'pack', name: 'text', maxlength: 160, placeholder: 'Add an item', 'aria-label': 'Add an item' }), h('button', { class: 'main' }, 'Add')),
    !t.packing.length && h('div', { class: 'empty' }, h('h2', {}, 'Nothing to pack yet'), h('button', { onclick: () => change(() => { t.packing = BASICS.map((text) => ({ id: uid(), text, done: false })); }) }, `Add ${BASICS.length} basics`)),
    t.packing.length > 0 && h('p', { class: 'muted' }, `${t.packing.filter((p) => p.done).length} of ${t.packing.length} packed`),
    h('ul', { class: 'plain' }, t.packing.map((p) => h('li', {}, h('label', { class: `check grow${p.done ? ' done' : ''}` }, h('input', { id: `p-${p.id}`, type: 'checkbox', checked: p.done, onchange: (e) => change(() => { p.done = e.target.checked; }) }), p.text), h('button', { class: 'icon', 'aria-label': `Remove ${p.text}`, onclick: () => removeFrom(t.packing, p, p.text) }, icon('remove'))))),
  ];
}

// ---------- Trips: share, export, import ----------
async function share() {
  const url = `${location.origin}${location.pathname}#trip=${await encodeTrip(trip())}`;
  try { await navigator.clipboard.writeText(url); toast('Link copied. Anyone with it gets their own copy of this trip, including the budget.'); } catch { prompt('Copy this link', url); }
}
function exportTrip() {
  const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(trip(), null, 2)], { type: 'application/json' })), download: `${trip().name.replace(/[^\p{L}\p{N}]+/gu, '-') || 'trip'}.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const fileInput = h('input', { type: 'file', accept: '.json,application/json', onchange: async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try { const t = normalise(JSON.parse(await file.text())); change(() => addTrip(t)); toast(`Imported ${t.name}`); } catch { toast('That file is not a Travel Planner export'); }
} });
function deleteTrip() {
  const t = trip();
  change(() => removeTrip(t.id));
  toast(`Deleted ${t.name}`, { label: 'Undo', run: () => change(() => addTrip(t)) });
}
async function openShared() {
  const code = location.hash.match(/^#trip=(.+)$/)?.[1];
  if (!code) return;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const t = await decodeTrip(code);
    const same = store.trips.find((x) => JSON.stringify(x) === JSON.stringify(t));
    change(() => { if (same) store.current = same.id; else addTrip(t); });
    toast(`Opened ${t.name}`);
  } catch { toast('That trip link is incomplete or damaged'); }
}

// ---------- Drawing ----------
function header() {
  const act = (fn) => (e) => { e.target.closest('details').open = false; fn(); };
  return [
    h('h1', {}, h('img', { src: './favicon.svg', alt: '', width: 24, height: 24 }), 'Travel Planner'),
    h('select', { id: 'trip', 'aria-label': 'Trip', onchange: (e) => { ui.stop = ''; change(() => { store.current = e.target.value; }); } }, options(store.trips.map((t) => [t.id, t.name]), store.current)),
    h('button', { onclick: () => { ui.tab = 'Route'; ui.stop = ''; change(() => addTrip(newTrip())); } }, 'New trip'),
    h('button', { onclick: share }, 'Share'),
    h('details', { class: 'menu' }, h('summary', {}, 'More'), h('div', {},
      h('button', { onclick: act(printTrip) }, 'Print or save as PDF'), h('button', { onclick: act(exportTrip) }, 'Export to a file'),
      h('button', { onclick: act(() => fileInput.click()) }, 'Import from a file'), h('button', { onclick: act(deleteTrip) }, 'Delete this trip'))),
  ];
}
function printTrip() {
  const back = ui.tab;
  const t = trip();
  document.getElementById('panel').replaceChildren(h('h1', {}, t.name), ...TABS.filter((x) => x !== 'Explore').map((x) => h('section', { class: 'sheet' }, h('h2', {}, x), views[x](t))));
  window.print();
  ui.tab = back;
  render();
}
const views = { Route: routeView, Explore: exploreView, Days: daysView, Budget: budgetView, Packing: packingView };

function drawMap(t) {
  const stop = activeStop();
  const all = t.stops.flatMap((s) => s.items.filter((i) => 'lat' in i));
  const base = { stops: t.stops, items: all };
  if (ui.tab === 'Explore' && stop) {
    const r = answers.get(foundKey(stop));
    const found = (r?.data ?? []).map((p) => ({ ...p, add: () => addItem(stop, p) }));
    return draw({ ...base, found, focus: found.length ? [stop, ...found.slice(0, 15)] : [stop], frame: `explore|${stop.id}|${ui.kind}|${found.length}` });
  }
  const legs = legPairs(t).map(([a, b]) => {
    const l = answers.get(`leg|${t.mode}|${a.lat},${a.lon}|${b.lat},${b.lon}`)?.data;
    return l?.road ? l : { road: false, line: [[a.lat, a.lon], [b.lat, b.lon]] };
  });
  draw({ ...base, legs, focus: t.stops, frame: `route|${t.id}|${t.stops.map((s) => s.id).sort()}` });
}

let pressed = false, waiting = null, lastView = '';
/** keepTyped: only outside data arrived, so whatever is half typed stays. */
function render(keepTyped = false) {
  // Redrawing between press and release would swallow the click.
  if (pressed) { waiting = { keepTyped: keepTyped && (waiting?.keepTyped ?? true) }; return; }
  waiting = null;
  const t = trip();
  const panel = document.getElementById('panel');
  const focus = document.activeElement?.id;
  const typed = keepTyped ? [...panel.querySelectorAll('input[id]:not([type=checkbox]), form select[id]')].map((e) => [e.id, e.value]) : [];
  const caret = /^(text|search)$/.test(document.activeElement?.type) ? document.activeElement.selectionStart : null;
  const view = `${t.id}|${ui.tab}|${ui.tab === 'Explore' ? `${ui.stop}|${ui.kind}` : ''}`;
  const top = view === lastView ? panel.scrollTop : 0;
  lastView = view;
  document.title = `${t.name} · Travel Planner`;
  document.getElementById('top').replaceChildren(...header());
  document.getElementById('tabs').replaceChildren(...TABS.map((x) => h('button', { id: `tab-${x}`, role: 'tab', 'aria-selected': String(ui.tab === x), onclick: () => { ui.tab = x; render(); } }, x)));
  panel.replaceChildren(...[views[ui.tab](t)].flat(Infinity).filter(Boolean));
  panel.scrollTop = top;
  drawMap(t);
  for (const [id, value] of typed) {
    const e = document.getElementById(id);
    if (e && e.value !== value) e.value = value;
  }
  const el = focus && document.getElementById(focus);
  if (el) {
    el.focus({ preventScroll: true });
    if (caret !== null && keepTyped) el.setSelectionRange(caret, caret);
  }
}

addEventListener('pointerdown', (e) => { pressed = !e.target.closest?.('input, select') && !!e.target.closest?.('button, a, summary, label'); }, true);
for (const e of ['pointerup', 'pointercancel']) addEventListener(e, () => setTimeout(() => { pressed = false; if (waiting) render(waiting.keepTyped); }, 60), true);
addEventListener('hashchange', openShared);
// Another tab changed the trips: take its version instead of overwriting it later.
addEventListener('storage', (e) => { if (e.key?.startsWith('travel-planner')) { load(); render(); } });

load();
render();
openShared();
