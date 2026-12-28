# Travel Planner

Plan any trip in the browser: route and distances, best order of stops, sights, food, stays, a travel guide, weather, day plans, budget and packing. No account and no API keys.

## Run it

    npm install
    npm run dev      # http://localhost:5199
    npm test
    npm run build

Every push to `main` is tested, built and deployed to GitHub Pages by `.github/workflows/deploy.yml`. In the repository, Settings > Pages > Source must be **GitHub Actions**.

## Where the information comes from

| What | Service |
|---|---|
| Place search | Photon (OpenStreetMap) |
| Distances, times, best order | OSRM on routing.openstreetmap.de |
| Sights and web search | Wikipedia, Wikivoyage |
| Food, stays, shops | OpenStreetMap through Overpass, with Photon as a fallback |
| Weather | Open-Meteo: forecast up to 14 days ahead, otherwise the same dates in a past year |
| Exchange rates | open.er-api.com |

Google has no free search API that a public site can use safely, so ratings, live prices, flights, trains and buses open on Google in a new tab.

These are shared free services for light, non-commercial use. Driving times do not include live traffic, and flying times are estimates from the distance.

## Your data

Trips are saved only in your browser (`localStorage`). Clearing site data deletes them, so use More > Export to keep a copy. A share link carries the whole trip after the `#`, which is not sent to the web server. Place names, coordinates and dates are sent to the services above to look things up.

## Code

- `src/plan.js`: trip rules, ordering, dates, totals. No network or page code, covered by `test/`.
- `src/api.js`: every outside service.
- `src/main.js`: the screens. `src/map.js`: the map. `src/store.js`: saving.
