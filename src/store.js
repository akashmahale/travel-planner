import { normalise, newTrip } from './plan.js';

const KEY = 'travel-planner.v1';
export const store = { trips: [], current: '' };

export function load() {
  let raw = null;
  try {
    raw = localStorage.getItem(KEY);
    const d = JSON.parse(raw);
    if (d) { store.trips = d.trips.map(normalise); store.current = d.current; }
  } catch {
    // Keep unreadable data aside rather than overwriting it.
    try { if (raw) localStorage.setItem(`${KEY}.damaged`, raw); } catch { /* storage is off */ }
  }
  if (!store.trips.length) store.trips = [newTrip()];
  if (!store.trips.some((t) => t.id === store.current)) store.current = store.trips[0].id;
}
/** Returns false if the browser refused to save. */
export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(store)); return true; } catch { return false; }
}
export const trip = () => store.trips.find((t) => t.id === store.current);
export function addTrip(t) {
  if (store.trips.some((x) => x.id === t.id)) t.id = Math.random().toString(36).slice(2, 10);
  store.trips.push(t);
  store.current = t.id;
}
export function removeTrip(id) {
  store.trips = store.trips.filter((t) => t.id !== id);
  if (!store.trips.length) store.trips.push(newTrip());
  store.current = store.trips[0].id;
}
