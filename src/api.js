// Every outside service lives here. All are free and need no key.
import { haversine, addDays, daysBetween, today, guideSections, safeUrl } from './plan.js';

const memory = new Map();
/** Shares one request between callers and remembers the answer. Failures are not remembered. */
function cached(key, make) {
  if (!memory.has(key)) memory.set(key, make().catch((e) => { memory.delete(key); throw e; }));
  return memory.get(key);
}

async function json(url, options = {}) {
  const r = await fetch(url, { signal: AbortSignal.timeout(25000), referrerPolicy: 'strict-origin-when-cross-origin', ...options });
  if (!r.ok) throw Object.assign(new Error(`The service answered ${r.status}.`), { status: r.status, body: await r.json().catch(() => null) });
  return r.json();
}

// ---------- Place search (Photon, OpenStreetMap data) ----------
function fromPhoton(f) {
  const p = f.properties;
  const [lon, lat] = f.geometry.coordinates;
  const area = [p.street, p.city, p.state, p.country].filter((x, i, a) => x && x !== p.name && a.indexOf(x) === i).join(', ');
  return { name: p.name ?? area, area, lat, lon, kind: String(p.osm_value ?? '').replace(/_/g, ' ') };
}
function unique(items) {
  const seen = [];
  return items.filter((p) => {
    if (!p.name || seen.some((q) => q.name === p.name && haversine(p, q) < 20000)) return false;
    seen.push(p);
    return true;
  });
}
export const searchPlaces = (q, near, signal) => {
  const u = new URL('https://photon.komoot.io/api/');
  u.search = new URLSearchParams({ q, limit: 12, lang: 'en', ...(near ? { lat: near.lat, lon: near.lon, zoom: 12 } : {}) });
  return json(u, signal ? { signal } : {}).then((d) => unique(d.features.map(fromPhoton)).slice(0, 8));
};

// ---------- Distances (OSRM on routing.openstreetmap.de) ----------
const ROUTER = { driving: ['routed-car', 'driving'], cycling: ['routed-bike', 'bike'], walking: ['routed-foot', 'foot'] };
const point = (p) => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`;
const router = (service, mode, points, query) => {
  const [server, profile] = ROUTER[mode];
  return `https://routing.openstreetmap.de/${server}/${service}/v1/${profile}/${points.map(point).join(';')}?${query}`;
};
// The routing server is a shared community service, so requests go out one at a time.
let queue = Promise.resolve();
const polite = (task) => {
  const run = queue.then(task);
  queue = run.catch(() => {}).then(() => new Promise((r) => setTimeout(r, 250)));
  return run;
};

/** One leg. {road:false} means no road connects the two points. */
export const leg = (a, b, mode) => cached(`leg|${mode}|${point(a)}|${point(b)}`, () => polite(async () => {
  const none = { road: false, distance: haversine(a, b) };
  let d;
  try {
    d = await json(router('route', mode, [a, b], 'overview=simplified&geometries=geojson'));
  } catch (e) {
    if (e.body?.code === 'NoRoute' || e.body?.code === 'NoSegment') return none;
    throw e;
  }
  // A point moved far to reach a road means the answer is for somewhere else.
  if (d.code !== 'Ok' || d.waypoints.some((w) => w.distance > 20000)) return none;
  const r = d.routes[0];
  return { road: true, distance: r.distance, duration: r.duration, line: r.geometry.coordinates.map(([x, y]) => [y, x]) };
}));

/** Travel time between all pairs. Uses straight lines if any pair has no road. */
export async function matrix(points, mode) {
  try {
    const d = await polite(() => json(router('table', mode, points, 'annotations=duration')));
    if (d.code === 'Ok' && d.durations.flat().every((x) => x !== null)) return { m: d.durations, exact: true };
  } catch { /* fall through to straight lines */ }
  return { m: points.map((a) => points.map((b) => haversine(a, b))), exact: false };
}

// ---------- Sights and articles (Wikipedia) ----------
const wiki = (site, params) => json(`https://en.${site}.org/w/api.php?${new URLSearchParams({ format: 'json', formatversion: 2, origin: '*', ...params })}`);
const NOT_A_SIGHT = /constituenc|railway station|metro station|airport|^(\S+ ){0,2}(district|city|town|village|suburb|neighbou?rhood|commune|arrondissement|quarter|municipality|capital|state|kingdom|region|county|borough)\b.*\b(in|of)\b|universit|college|school|institute|company|hospital|bombing|attack|massacre|murder|riot|crash|battle|siege|treaty|election|exhibition event|newspaper|football club|event/i;

// Stadiums are linked from every match report, which would put them above real sights.
const sport = (p) => /stadium|cricket ground|\barena\b/i.test(`${p.title} ${p.description}`);

export const sights = (at) => cached(`sights|${point(at)}`, async () => {
  const d = await wiki('wikipedia', {
    action: 'query', generator: 'search', gsrlimit: 50, gsrsort: 'incoming_links_desc',
    gsrsearch: `nearcoord:15km,${at.lat},${at.lon} tourist OR landmark OR monument OR museum OR temple OR palace`,
    prop: 'pageimages|description|coordinates|info', inprop: 'url', pithumbsize: 320, pilimit: 50, colimit: 50,
  });
  return (d.query?.pages ?? [])
    .sort((a, b) => sport(a) - sport(b) || a.index - b.index)
    .filter((p) => p.coordinates?.[0] && p.title !== at.name && !NOT_A_SIGHT.test(p.description ?? '') && !/station|bombings?$/i.test(p.title))
    .map((p) => ({ name: p.title, info: p.description ?? '', lat: p.coordinates[0].lat, lon: p.coordinates[0].lon, image: safeUrl(p.thumbnail?.source), url: safeUrl(p.fullurl) }));
});

export const webSearch = (q) => cached(`web|${q}`, async () => {
  const find = (site) => wiki(site, {
    action: 'query', generator: 'search', gsrsearch: q, gsrlimit: 5, prop: 'extracts|info', inprop: 'url', exintro: 1, explaintext: 1, exlimit: 5, exchars: 220,
  }).then((d) => (d.query?.pages ?? []).sort((a, b) => a.index - b.index)
    .map((p) => ({ title: p.title, text: p.extract ?? '', url: safeUrl(p.fullurl), site: site === 'wikivoyage' ? 'Wikivoyage' : 'Wikipedia' })));
  const r = await Promise.allSettled([find('wikivoyage'), find('wikipedia')]);
  if (r.every((x) => x.status === 'rejected')) throw r[0].reason;
  return r.flatMap((x) => x.value ?? []);
});

export const guide = (stop) => cached(`guide|${point(stop)}`, async () => {
  const get = (p) => wiki('wikivoyage', { action: 'query', prop: 'extracts|info', inprop: 'url', explaintext: 1, exsectionformat: 'wiki', redirects: 1, ...p });
  const near = await wiki('wikivoyage', { action: 'query', list: 'search', srlimit: 5, srsearch: `nearcoord:40km,${stop.lat},${stop.lon} ${stop.name}` });
  const hits = near.query?.search ?? [];
  const title = (hits.find((h) => h.title.toLowerCase() === stop.name.toLowerCase()) ?? hits[0])?.title;
  if (!title) return null;
  const page = (await get({ titles: title })).query?.pages?.[0];
  return page?.extract ? { title: page.title, url: safeUrl(page.fullurl), sections: guideSections(page.extract) } : null;
});

// ---------- Food, stays and more (OpenStreetMap) ----------
export const KINDS = {
  Food: ['amenity', 'restaurant|food_court|fast_food'],
  Cafes: ['amenity', 'cafe|ice_cream'],
  Stays: ['tourism', 'hotel|hostel|guest_house|apartment'],
  Nature: ['leisure', 'park|garden|nature_reserve'],
  Shopping: ['shop', 'mall|department_store|supermarket'],
  Essentials: ['amenity', 'hospital|pharmacy|atm|police|fuel'],
};
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];

export const nearby = (at, kind) => cached(`near|${kind}|${point(at)}`, async () => {
  const [key, values] = KINDS[kind];
  const byDistance = (l) => unique(l).map((p) => ({ ...p, away: haversine(at, p) })).sort((a, b) => b.score - a.score || a.away - b.away).slice(0, 40);
  const query = `[out:json][timeout:15];nwr[${key}~"^(${values})$"][name](around:4000,${at.lat},${at.lon});out center 250;`;
  for (const url of OVERPASS) {
    try {
      const d = await json(url, { method: 'POST', body: new URLSearchParams({ data: query }), signal: AbortSignal.timeout(16000) });
      if (!d.elements.length) { if (d.remark) continue; return []; }
      return byDistance(d.elements.map(({ tags: t, ...e }) => ({
        name: t['name:en'] ?? t.name,
        lat: e.lat ?? e.center.lat,
        lon: e.lon ?? e.center.lon,
        info: [String(t[key]).replace(/_/g, ' '), t.cuisine?.replace(/_/g, ' ').split(';').slice(0, 3).join(', '), t.stars && `${t.stars} star`, t.opening_hours].filter(Boolean).join(' · '),
        url: safeUrl(t.website ?? t['contact:website']),
        // OpenStreetMap has no ratings. Well documented places come first instead.
        score: (t.wikidata ? 2 : 0) + (t.website || t['contact:website'] ? 1 : 0) + (t.opening_hours ? 1 : 0),
      })));
    } catch { /* try the next server */ }
  }
  const u = new URL('https://photon.komoot.io/reverse');
  u.search = new URLSearchParams({ lat: at.lat, lon: at.lon, radius: 4, limit: 40, lang: 'en' });
  for (const v of values.split('|')) u.searchParams.append('osm_tag', `${key}:${v}`);
  const d = await json(u);
  return byDistance(d.features.map(fromPhoton).map((p) => ({ ...p, info: [p.kind, p.area].filter(Boolean).join(' · '), url: '', score: 0 })));
});

// ---------- Weather (Open-Meteo) ----------
/** Forecast when the dates are close enough, otherwise the same dates in a past year. */
export const weather = (at, from, to) => cached(`wx|${point(at)}|${from}|${to}`, async () => {
  const now = today();
  const forecast = from >= now && daysBetween(now, to) <= 14;
  let back = 0;
  if (!forecast) while (daysBetween(shiftYears(to, back), now) < 7) back++;
  const u = new URL(forecast ? 'https://api.open-meteo.com/v1/forecast' : 'https://archive-api.open-meteo.com/v1/archive');
  const start = shiftYears(from, back);
  u.search = new URLSearchParams({
    latitude: at.lat, longitude: at.lon, timezone: 'auto', start_date: start, end_date: addDays(start, daysBetween(from, to)),
    daily: `weather_code,temperature_2m_max,temperature_2m_min,${forecast ? 'precipitation_probability_max' : 'precipitation_sum'}`,
  });
  const { daily: d } = await json(u);
  return {
    forecast,
    year: start.slice(0, 4),
    days: d.time.map((_, i) => ({
      date: addDays(from, i), max: d.temperature_2m_max[i], min: d.temperature_2m_min[i],
      text: weatherText(d.weather_code[i]),
      rain: forecast ? `${d.precipitation_probability_max[i] ?? 0}% rain` : `${d.precipitation_sum[i] ?? 0} mm rain`,
    })).filter((x) => x.max !== null),
  };
});
export function shiftYears(iso, back) {
  const y = String(Number(iso.slice(0, 4)) - back);
  const rest = iso.slice(4);
  const leap = !Number.isNaN(Date.parse(y + rest)) && new Date(y + rest).toISOString().slice(4, 10) === rest;
  return leap ? y + rest : `${y}-02-28`;
}
const weatherText = (c) => (c === 0 ? 'Clear' : c <= 2 ? 'Partly cloudy' : c === 3 ? 'Cloudy' : c <= 48 ? 'Fog' : c <= 57 ? 'Drizzle' : c <= 67 ? 'Rain' : c <= 77 ? 'Snow' : c <= 82 ? 'Showers' : c <= 86 ? 'Snow showers' : 'Thunderstorm');

// ---------- Exchange rates ----------
export const rates = (base) => cached(`fx|${base}`, async () => {
  const d = await json(`https://open.er-api.com/v6/latest/${base}`);
  if (d.result !== 'success') throw new Error('No exchange rates.');
  return d.rates;
});

// ---------- Google links (opened in a new tab; Google has no free search API) ----------
const q = encodeURIComponent;
const full = (p) => [p.name, p.area].filter(Boolean).join(', ');
export const google = {
  search: (text) => `https://www.google.com/search?q=${q(text)}`,
  place: (p, city = '') => `https://www.google.com/maps/search/?api=1&query=${q([p.name, city].filter(Boolean).join(', '))}`,
  hotels: (s) => `https://www.google.com/travel/search?q=${q(`hotels in ${full(s)}`)}`,
  flights: (a, b, date) => `https://www.google.com/travel/flights?q=${q(`flights from ${a.name} to ${b.name} on ${date}`)}`,
  route(points, mode) {
    const p = (x) => q(`${x.lat},${x.lon}`);
    const mid = points.slice(1, -1).map(p).join('%7C');
    return `https://www.google.com/maps/dir/?api=1&origin=${p(points[0])}&destination=${p(points.at(-1))}${mid ? `&waypoints=${mid}` : ''}&travelmode=${{ driving: 'driving', cycling: 'bicycling', walking: 'walking', transit: 'transit' }[mode]}`;
  },
};
