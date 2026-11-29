# Data sources

FlightTracker uses two kinds of data: **live feeds**, fetched by the server while the app runs, and **reference data**, built ahead of time by [`scripts/build-data.ts`](../scripts/build-data.ts) and committed to [`public/data`](../public/data). Every source is free to use; the licenses and limits are below.

## Live feeds

### OpenSky Network: the worldwide picture

- **Endpoint:** `GET https://opensky-network.org/api/states/all`, every aircraft OpenSky's receivers can see, as state vectors (position, barometric altitude, velocity, track, vertical rate, squawk, position source).
- **Limits:** API credits per day: 400 anonymous, 4,000 with an account, 8,000 for people who feed data to OpenSky. A worldwide request costs 4 credits. The server turns the allowance into a refresh interval (see [ARCHITECTURE.md](ARCHITECTURE.md#staying-inside-the-quotas)).
- **Authentication:** OAuth2 client credentials. OpenSky retired username and password authentication in March 2026.
- **Terms:** free for research and non-commercial use. The app credits OpenSky in its About panel and data panel.
- **Code:** [`server/providers/opensky.ts`](../server/providers/opensky.ts); a recorded response is in [`tests/fixtures`](../tests/fixtures).

### adsb.lol: regional detail and single aircraft

- **Endpoints:** `GET /v2/point/{lat}/{lon}/{radius}` for the area on screen when zoomed in, and `GET /v2/hex/{icao}` for the selected aircraft. Responses use the ADSBExchange v2 schema, which adds registration and aircraft type to the position data.
- **Limits:** about 500 requests a day per IP address without an API key at the time of writing. The server caps itself at 450 a day (900 with a key) and one request a second, and shares each response between everyone looking at the same area.
- **License:** data under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/), credited in the app.
- **Code:** [`server/providers/adsbx.ts`](../server/providers/adsbx.ts). The same adapter can talk to airplanes.live (`ADSBX_PROVIDER=airplanes.live`), whose API now asks projects to contact them before use, so it isn't the default.

## Reference data

Built by `npm run data`, which downloads pinned sources into `.cache/sources` (not committed), validates and joins them, and writes compact JSON plus a lineage and quality report to [`public/data/meta.json`](../public/data/meta.json).

| Source | Version | License | Provides |
| --- | --- | --- | --- |
| [Virtual Radar Server standing data](https://github.com/vradarserver/standing-data) | Commit `1e469bf5` | CC0 1.0 | 630k callsign → route records, airlines, airport codes and positions, aircraft model types, operator fleets |
| [OurAirports](https://ourairports.com/data/) | `airports.csv`, SHA-256 recorded per build | Public domain | Airport size (large, medium, small), continent, and whether it has scheduled service |
| [Natural Earth](https://www.naturalearthdata.com) 1:110m ocean | v5.1.2 | Public domain | The offline ocean layer that keeps the globe readable without tiles |

### What the pipeline checks

- **Malformed rows** in every input are counted and dropped, never silently skipped.
- **Airports** must have valid coordinates; airports referenced by routes but missing from VRS are filled in from OurAirports.
- **Route plausibility:** for the simulation, a leg must be within the range of the aircraft types that fly it, with a 20% margin, so an A320 never appears on New York–London. For live flights, the browser checks a looked-up route against the aircraft's position and marks it as doubtful, with the distance, when the aircraft is far from the great circle between the two airports (callsigns get reused for different routes).
- **Report:** `meta.json` records the inputs (repository commit, file checksum), row counts at each stage, rejects, and the size of every published file. The data panel in the app reads it.

### Calibrating the simulated day

VRS route data lists callsigns that have been seen, not a timetable, so the pipeline samples a day from it: each large operator is scaled to its approximate number of daily departures (rounded figures for 2024–25 in `DAILY_DEPARTURES`), smaller operators to a fraction of their known routes, and flagship one- and two-digit flight numbers are always kept. These figures shape a realistic sky; they are not schedule data and the simulation doesn't claim to be.

## Basemap

Vector tiles and fonts come from [OpenFreeMap](https://openfreemap.org), which serves the [OpenMapTiles](https://openmaptiles.org) schema built from [OpenStreetMap](https://www.openstreetmap.org/copyright) data (ODbL). No key or quota; attribution is shown on the map.

## Rebuilding

```bash
npm run data                         # download the pinned sources and rebuild public/data
npm run data -- --sources ../path    # reuse sources you already have
npm run insights                     # then rebuild the analysis behind the Insights page
```

The pipeline needs `git` and network access. Apart from the timestamp in `meta.json`, its output is deterministic for the same inputs, so a rebuild that changes other files means a source changed; `meta.json` shows which.
