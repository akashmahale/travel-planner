import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { h } from './dom.js';

const map = L.map('map', { zoomControl: false, worldCopyJump: true }).setView([22, 60], 3);
L.control.zoom({ position: 'bottomright' }).addTo(map);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, referrerPolicy: 'strict-origin-when-cross-origin',
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);
new ResizeObserver(() => map.invalidateSize()).observe(map.getContainer());

const layer = L.layerGroup().addTo(map);
let framed = '';

const pin = (cls, text) => L.divIcon({ className: '', html: h('span', { class: `pin ${cls}` }, text), iconSize: [28, 28], iconAnchor: [14, 14] });

/** Redraws everything. The view only moves when `frame` names something new. */
export function draw({ stops = [], items = [], found = [], legs = [], frame, focus }) {
  layer.clearLayers();
  for (const l of legs) {
    L.polyline(l.line, { className: l.road ? 'route' : 'route straight', weight: 4, opacity: 0.9, dashArray: l.road ? null : '0 9' }).addTo(layer);
  }
  const add = (p, icon, z) => L.marker([p.lat, p.lon], { icon, zIndexOffset: z, alt: p.name })
    .bindPopup(() => h('div', {}, h('strong', {}, p.name), p.info ? h('div', {}, p.info) : '', p.add ? h('button', { onclick: () => { map.closePopup(); p.add(); } }, 'Add to plan') : ''))
    .addTo(layer);
  found.forEach((p) => add(p, pin('found', ''), 0));
  items.forEach((p) => add(p, pin('item', ''), 500));
  stops.forEach((p, i) => add(p, pin('stop', String(i + 1)), 1000));
  if (frame === framed || !focus?.length) return;
  framed = frame;
  map.fitBounds(L.latLngBounds(focus.map((p) => [p.lat, p.lon])), { padding: [45, 45], maxZoom: 13 });
}
export const show = (p) => { map.setView([p.lat, p.lon], 15); map.getContainer().scrollIntoView({ block: 'nearest', behavior: 'smooth' }); };
