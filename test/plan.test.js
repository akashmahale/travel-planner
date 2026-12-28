import test from 'node:test';
import assert from 'node:assert/strict';
import { bestOrder, orderCost, haversine, schedule, totals, normalise, newTrip, encodeTrip, decodeTrip, addDays, guideSections } from '../src/plan.js';
import { shiftYears } from '../src/api.js';

const line = (xs) => xs.map((a) => xs.map((b) => Math.abs(a - b)));
const permutations = (a) => (a.length < 2 ? [a] : a.flatMap((x, i) => permutations([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p])));

test('best order keeps the start and visits points along a line', () => {
  assert.deepEqual(bestOrder(line([0, 30, 10, 20])), [0, 2, 3, 1]);
});

test('best order matches brute force on one-way travel times', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) % 1000;
  for (let run = 0; run < 20; run++) {
    const m = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => (i === j ? 0 : rnd() + 1)));
    for (const fixedStart of [true, false]) for (const roundTrip of [true, false]) {
      const all = permutations([0, 1, 2, 3, 4, 5]).filter((p) => !fixedStart || p[0] === 0);
      const best = Math.min(...all.map((p) => orderCost(m, p, roundTrip)));
      const got = bestOrder(m, { fixedStart, roundTrip });
      assert.equal(orderCost(m, got, roundTrip), best);
      if (fixedStart) assert.equal(got[0], 0);
    }
  }
});

test('large trips keep every stop once and never get longer', () => {
  const m = line(Array.from({ length: 20 }, (_, i) => (i * 7) % 20));
  const o = bestOrder(m);
  assert.deepEqual([...o].sort((a, b) => a - b), [...Array(20).keys()]);
  assert.equal(o[0], 0);
  assert.equal(orderCost(m, o), 19);
});

test('distance from Jaipur to Delhi is about 236 km in a straight line', () => {
  const d = haversine({ lat: 26.9155, lon: 75.819 }, { lat: 28.6139, lon: 77.209 });
  assert.ok(d > 225000 && d < 245000, String(d));
});

test('schedule carries dates across months', () => {
  const t = normalise({ start: '2027-02-27', stops: [{ lat: 1, lon: 1, nights: 0 }, { lat: 1, lon: 2, nights: 3 }, { lat: 1, lon: 3, nights: 1 }] });
  assert.deepEqual(schedule(t), [
    { arrive: '2027-02-27', leave: '2027-02-27' },
    { arrive: '2027-02-27', leave: '2027-03-02' },
    { arrive: '2027-03-02', leave: '2027-03-03' },
  ]);
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(shiftYears('2028-02-29', 1), '2027-02-28');
  assert.equal(shiftYears('2027-05-04', 2), '2025-05-04');
});

test('totals convert currencies and report missing rates', () => {
  const t = newTrip({ currency: 'INR', expenses: [
    { label: 'Taxi', amount: 0.1, currency: 'INR', cat: 'Transport' },
    { label: 'Bus', amount: 0.2, currency: 'INR', cat: 'Transport' },
    { label: 'Hotel', amount: 10, currency: 'USD', cat: 'Stay' },
    { label: 'Tea', amount: 5, currency: 'XYZ', cat: 'Food' },
  ] });
  const r = totals(t, { USD: 0.0125 });
  assert.equal(r.total, 800.3);
  assert.equal(r.byCat.Transport, 0.3);
  assert.deepEqual(r.missing.map((e) => e.label), ['Tea']);
});

test('untrusted trips are cleaned', () => {
  assert.throws(() => normalise(null));
  assert.throws(() => normalise([]));
  const t = normalise({ name: 5, start: 'x', mode: 'rocket', stops: [{ lat: 999, lon: 1 }, { lat: 1, lon: 1, nights: 2, items: [{ name: 'A', url: 'javascript:alert(1)', day: 50, lat: 'x' }, null] }] });
  assert.equal(t.stops.length, 1);
  assert.equal(t.mode, 'driving');
  assert.equal(t.stops[0].items[0].url, '');
  assert.equal(t.stops[0].items[0].day, 1);
  assert.ok(!('lat' in t.stops[0].items[0]));
});

test('a shared link gives back the same trip', async () => {
  const t = newTrip({ name: 'जयपुर ✈️', stops: [{ name: 'Jaipur', lat: 26.9, lon: 75.8, nights: 2, items: [{ name: 'Hawa Mahal', lat: 26.92, lon: 75.82, day: 1, time: '09:30' }] }] });
  const code = await encodeTrip(t);
  assert.match(code, /^[\w-]+$/);
  assert.deepEqual(await decodeTrip(code), t);
  await assert.rejects(decodeTrip('garbage'));
});

test('guide text is split on top-level headings only', () => {
  const s = guideSections('Intro\n\n== Get in ==\nHello\n=== By train ===\nTrains\n\n== Empty ==\n\n== Eat ==\nFood');
  assert.deepEqual(s.map((x) => x.title), ['Overview', 'Get in', 'Eat']);
  assert.match(s[1].text, /By train\nTrains/);
});
