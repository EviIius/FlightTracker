# FlightTracker

![About 11,000 aircraft on the FlightTracker globe, coloured by altitude, with daylight on the Pacific side and night falling over the Atlantic](docs/screenshots/globe.png)

A flight tracker for the whole planet, on a 3D globe or a flat map. It shows live ADS-B traffic from the [OpenSky Network](https://opensky-network.org) and [adsb.lol](https://adsb.lol). When live data isn't available it says so and switches to a deterministic simulation of a full day of scheduled flights (about 115,000 of them), built from real routes.

**Live demo: [eviiius.github.io/FlightTracker](https://eviiius.github.io/FlightTracker/)** (the simulation; live data needs the server), and the **[Insights page](https://eviiius.github.io/FlightTracker/insights.html)**, an analysis of the route network behind it.

## What you can do

- **Find anything.** Search by flight number (`BA117` or `BAW117`), callsign, registration, ICAO address, aircraft type, airport or airline. Press `/`, or `Ctrl K` (`⌘K` on a Mac).
- **Open a flight.** See its route and progress, altitude, speed and vertical rate, an altitude profile (the whole planned trip in the simulation, what was actually received in live mode), the aircraft type and registration, and the track it has flown.
- **Follow it** (`F`) while the map keeps it centred, or filter the sky by airline, altitude band, aircraft class, ground traffic or emergencies.
- **Switch projections** (`G`) between the globe and a flat map; airports, runways and callsign labels appear as you zoom in.
- **See day and night.** The sunlit side of the earth is lit and the night side darkens through twilight, with a warm band where the sun is rising or setting and a marker where it's overhead. The flight panel says whether it's day, twilight or night at the aircraft, and how high the sun is.
- **Share what you're looking at.** The URL carries the selected flight, the projection and the camera, e.g. `?flight=UAL1&map=flat`.
- **Speed up time** in the simulation (60× or 600×) to watch a day of traffic roll across the planet, with night sweeping around the globe behind it.

It works with a keyboard alone, on phones (panels become bottom sheets) and with reduced motion turned on.

<p>
  <img src="docs/screenshots/flight.png" height="400" alt="A selected flight on the flat map: its flown track, the rest of the route to Brisbane, and the flight panel">
  <img src="docs/screenshots/mobile.png" height="400" alt="The same flight on a phone, with the flight details in a bottom sheet">
</p>

## Insights: the route network, analysed

[![The 2,500 busiest connections between airports, drawn as great circles on an equal-area map](docs/screenshots/insights.png)](https://eviiius.github.io/FlightTracker/insights.html)

A second page treats the 630,481 callsign routes behind the tracker as a graph of 3,819 airports and 47,635 connections, and asks what shape that network has. Every number in its text is computed from the data:

- **Bridges, not just hubs.** Betweenness centrality finds the airports that connect one region to the rest. Perth has fewer destinations than 272 other airports, but only 8 do more to hold the network together.
- **Resilience.** Close the 100 most central airports and another 451 are cut off from the network. Close 100 at random and 17 are.
- **Blocs.** Louvain community detection finds seven blocs that don't follow the continents (modularity 0.55). Africa divides between a Paris–Frankfurt bloc and a Dubai–Doha bloc; Russia groups with Central Asia.
- **A small world.** Any two airports are 3.3 flights apart on average; the hardest trip takes 10.
- **Airline strategy.** 95% of Finnair's routes start or end in Helsinki; at Wizz Air's busiest airport it's 11%.
- **A day of flying**, from the simulation and labelled as such: traffic peaks at 16:00 UTC, and each region's busiest hour follows the sun west.

`npm run insights` computes all of it offline in about ten seconds from the published reference data, deterministically, with the repository's own unit-tested graph code ([`scripts/lib/graph.ts`](scripts/lib/graph.ts)), and writes one 350 KB file that the page reads. Methods and caveats: [docs/insights.md](docs/insights.md).

## Possible next steps

- **Live data on the public site.** The hosted demo runs the simulation only, because GitHub Pages serves static files. The server already speaks to OpenSky and adsb.lol; hosting it on a small always-on machine (see [docs/DEPLOY.md](docs/DEPLOY.md)) and setting `LIVE_API_URL` would switch the demo to real traffic.
- **City lights on the night side**, drawn from airport and population data.
- **Replay a past day** of live traffic from recorded snapshots.

## Why it was rebuilt

The first version (a Three.js globe, a Leaflet map and a small Node proxy) worked, but its live data was unreliable, and the cause was arithmetic rather than rendering. The proxy refreshed OpenSky's worldwide snapshot every 90 seconds. Each refresh costs 4 API credits, and an anonymous client gets 400 credits a day, so one open tab used up the day's allowance in about two and a half hours. After that the proxy served cached aircraft, then generated ones, so the map changed character from one refresh to the next. It also showed at most 2,500 aircraft.

The rebuild starts from those constraints:

| Problem | What changed |
| --- | --- |
| Refresh rate ignored the API quota | The server derives its refresh interval from the daily credit budget: about 15 minutes anonymously, about 90 seconds with a free OpenSky account. However many people are watching, it makes one upstream request per interval ([ADR 0002](docs/decisions/0002-server-side-data-gateway.md)). |
| Stale data looked frozen or vanished | Between worldwide refreshes, aircraft are dead-reckoned along their reported track. Zooming in to a city switches on a regional feed that refreshes every 15 seconds, and the selected aircraft gets its own lookup. |
| Live, cached and fake traffic mixed silently | One data mode at a time, always labelled. If live data fails, the app switches to the simulation once, says why, and stays there until you ask to retry ([ADR 0003](docs/decisions/0003-explicit-data-modes.md)). |
| 2,500-aircraft cap, two map engines | The full worldwide picture (10,000+ aircraft) drawn on the GPU, with one map engine for both projections ([ADR 0005](docs/decisions/0005-maplibre-globe-with-deckgl.md)). |
| No build, tests or reproducible data | TypeScript throughout, unit and end-to-end tests in CI, and a reference-data pipeline with recorded lineage ([ADR 0006](docs/decisions/0006-committed-reference-data.md)). |

## How it works

```mermaid
flowchart LR
  subgraph browser["Browser"]
    ui["React UI"] --> store[("Traffic store<br/>typed arrays")]
    sim["Simulation<br/>Web Worker"] --> store
    store --> map["MapLibre globe<br/>+ deck.gl layers"]
  end
  subgraph server["Node server"]
    api["/api"] --> cache["Stale-while-revalidate<br/>cache"]
    cache --> guard["Credit budget, rate limit,<br/>circuit breaker"]
  end
  ui -- "live mode" --> api
  guard --> opensky[("OpenSky Network<br/>worldwide")]
  guard --> adsblol[("adsb.lol<br/>regional + per-aircraft")]
  data[("Reference data<br/>routes, airports, schedule")] --> ui
  data --> sim
```

- **Server** ([`server/`](server)): a framework-free request handler (Web `Request` in, `Response` out) behind a small Node HTTP server that also serves the built site. Upstream responses are normalized, cached with single-flight loading, and sent to the browser in a columnar format about 45% smaller than row-shaped JSON.
- **Simulation** ([`src/sim/`](src/sim)): the sky is a pure function of UTC time, computed in a Web Worker from the published schedule, so every visitor sees the same flights in the same places with no server at all ([ADR 0004](docs/decisions/0004-deterministic-simulation.md)).
- **Rendering** ([`src/map/`](src/map)): aircraft live in a struct-of-arrays store outside React and are drawn by deck.gl icon layers interleaved with MapLibre, at their real altitude. Positions are recomputed only as often as the fastest aircraft would move a third of a pixel at the current zoom.

More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), and the reasoning behind each major choice in [docs/decisions](docs/decisions).

## Stack

| | Used for | Why |
| --- | --- | --- |
| TypeScript 6, Vite 8 | Everything | One language for the site, the server and the data pipeline; types shared across the wire. |
| React 19, Zustand 5 | Interface and app state | React for panels and search; the 10,000-aircraft hot path stays outside React. |
| MapLibre GL JS 6 | Basemap, globe and flat projections | Open source, vector tiles, a real globe projection. |
| deck.gl 9 | Aircraft, trails, routes | GPU instancing with binary attributes; interleaved with MapLibre's depth and projection. |
| Node 22 | API and static hosting | No framework needed; the server bundle has no runtime dependencies. |
| Vitest, Playwright | Unit and end-to-end tests | Fast unit tests against recorded API responses; browser tests against the production build. |

Basemap tiles come from [OpenFreeMap](https://openfreemap.org) (no key, no quota), with a bundled Natural Earth layer so the globe stays readable if the tile host is down. The interface is set in [B612](https://b612-font.com), the typeface Airbus designed for cockpit displays.

## Run it locally

You need Node 22.12 or newer.

```bash
npm ci
npm run dev
```

The site runs on http://localhost:5173 and the API on port 8787, using anonymous OpenSky access and adsb.lol. Add `?mode=sim` to the URL for the simulation.

```bash
npm run dev:mock   # the same, against an offline mock of both providers: no network, no quotas
```

To get a worldwide refresh every ~90 seconds instead of ~15 minutes, create a free OpenSky account, add an API client, and put its credentials in a `.env` file (see [`.env.example`](.env.example)).

## Test

```bash
npm run typecheck && npm run lint
npm test            # unit tests (Vitest)
npm run build && npm run test:e2e
```

The unit tests cover the graph algorithms behind the Insights page, geodesy, simulation determinism, provider parsing against real responses recorded from OpenSky and adsb.lol, the cache, backoff and credit-budget logic, the wire format and the client-side store. The end-to-end tests run the production build in Chromium against the offline mock: simulation and search, live mode, the fallback when live data fails, keyboard control, and the Insights page. [CI](.github/workflows/ci.yml) runs all of it on every push and pull request.

## Deploy

The production build is one Node process that serves the site and the API:

```bash
npm run build && npm start      # http://localhost:8787
```

It runs anywhere Node or Docker does. The repository includes a [Dockerfile](Dockerfile), a [Fly.io config](fly.toml) and a [GitHub Pages workflow](.github/workflows/pages.yml) for a static, simulation-only build that can optionally point at an API hosted elsewhere. [docs/DEPLOY.md](docs/DEPLOY.md) compares the options, including embedding the tracker in an existing website.

## Data

| Source | Used for | License |
| --- | --- | --- |
| [OpenSky Network](https://opensky-network.org) | Worldwide live positions | Free for non-commercial use |
| [adsb.lol](https://adsb.lol) | Regional and per-aircraft live data | ODbL 1.0 |
| [Virtual Radar Server standing data](https://github.com/vradarserver/standing-data) | Routes, airlines, aircraft types, fleets | CC0 1.0 |
| [OurAirports](https://ourairports.com/data/) | Airport size, continent and scheduled service | Public domain |
| [OpenFreeMap](https://openfreemap.org), [OpenMapTiles](https://openmaptiles.org), [OpenStreetMap](https://www.openstreetmap.org/copyright) | Basemap tiles | ODbL (OSM data) |
| [Natural Earth](https://www.naturalearthdata.com) | Offline ocean layer | Public domain |

`npm run data` rebuilds everything in [`public/data`](public/data) from pinned sources and writes a lineage and quality report to [`public/data/meta.json`](public/data/meta.json); `npm run insights` then rebuilds the analysis. Details in [docs/data-sources.md](docs/data-sources.md).

## Layout

```
server/        API: config, handler, cache, provider adapters, Node entry point
shared/        Types, wire format and geodesy shared by the server and the browser
src/
  app/         App shell, keyboard shortcuts, URL state
  components/  Panels, search, flight details, status
  data/        Feeds, traffic store, reference data, route lookup
  map/         Map style, deck.gl renderer, overlays
  sim/         Simulation engine, flight profiles, schedule, worker
  insights/    The Insights page: report, SVG chart kit, equal-area maps
scripts/       Data pipeline, network analysis, and the offline mock of the live providers
tests/         Unit tests and recorded API fixtures
e2e/           Playwright tests
docs/          Architecture, deployment, data sources, decision records
```

## License

[MIT](LICENSE). Data and map tiles keep their own licenses (above). Not for navigation or operational use: positions can be delayed, incomplete or wrong.
