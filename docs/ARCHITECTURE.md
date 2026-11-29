# Architecture

FlightTracker has three parts: a browser app, a small API server, and a data pipeline that produces the reference data both of them use. The browser app also runs on its own (simulation only) when no server is available. An analysis step on top of the published data feeds a second page, [Insights](insights.md).

```mermaid
flowchart TB
  subgraph pipeline["Data pipeline (npm run data)"]
    vrs[("VRS standing data")] --> etl["scripts/build-data.ts"]
    oa[("OurAirports")] --> etl
    ne[("Natural Earth")] --> etl
    etl --> pub[("public/data<br/>+ meta.json lineage")]
    pub --> analysis["scripts/build-insights.ts<br/>npm run insights"]
    analysis --> mart[("insights.json")]
  end
  subgraph server["API server (server/)"]
    handler["Request handler"] --> caches["SWR caches"]
    caches --> providers["Provider adapters<br/>OpenSky, adsb.lol"]
  end
  subgraph browser["Browser (src/)"]
    feed["Feed controller"] --> traffic[("Traffic store")]
    worker["Simulation worker"] --> feed
    traffic --> renderer["Renderer<br/>MapLibre + deck.gl"]
    ui["React panels, search"] <--> traffic
  end
  providers --> opensky[("OpenSky Network")]
  providers --> adsblol[("adsb.lol")]
  feed -- "/api/*" --> handler
  pub --> worker
  pub --> ui
  mart --> report["Insights page<br/>src/insights"]
```

## Live data

### Endpoints

| Endpoint | Upstream | Fresh for | Notes |
| --- | --- | --- | --- |
| `GET /api/aircraft` | OpenSky `/states/all` | The credit-budget interval: ~15 min anonymous, ~90 s with an account | The worldwide picture. |
| `GET /api/region?lat=&lon=&radius=` | adsb.lol `/v2/point` | 15 s | Centre quantized to 0.25° and radius to 25–250 nm buckets so nearby viewers share cache entries. |
| `GET /api/aircraft/{hex}` | adsb.lol `/v2/hex` | 10 s | The selected aircraft, when the regional feed doesn't already cover it. |
| `GET /api/health` | none | never cached | Provider status, credentials, last error, backoff and refresh interval. |

The handler ([`server/handler.ts`](../server/handler.ts)) is a plain function from a Web `Request` to a `Response`, so it runs unchanged under Node ([`server/node.ts`](../server/node.ts)), in tests, or on any runtime with the Fetch API. The Node entry point adds static file serving with Brotli/gzip, immutable caching for hashed assets and path-traversal protection.

### Staying inside the quotas

OpenSky gives an anonymous client 400 API credits a day and a registered one 4,000; a worldwide request costs 4. [`server/config.ts`](../server/config.ts) turns the budget into the shortest refresh interval that lasts a full day, with 5% headroom:

```
interval = 86,400 s / (daily credits / 4) × 1.05     → 908 s anonymous, 91 s with an account
```

Three mechanisms make the interval hold no matter how many people are watching:

- **Stale-while-revalidate cache with single-flight loading** ([`server/cache.ts`](../server/cache.ts)). Fresh entries are served directly; stale ones are served while one background refresh runs; concurrent misses share a single upstream request. If a refresh fails, the cache keeps serving the last good value and says why (`upstreamError` in the response).
- **Provider gate** ([`server/gate.ts`](../server/gate.ts)), a circuit breaker per provider: after a failure it backs off for 15 s, doubling to a 15-minute ceiling, and honours `Retry-After` and OpenSky's rate-limit headers.
- **Rate limiter and daily budget** for adsb.lol: a token bucket (1 request per second) and a daily allowance (450 requests unkeyed, under its ~500-per-IP limit).

OpenSky credentials use the OAuth2 client-credentials flow; tokens are cached until shortly before they expire.

### Normalization and the wire format

Provider adapters ([`server/providers/`](../server/providers)) convert each upstream schema into one `AircraftState` shape ([`shared/types.ts`](../shared/types.ts)): feet, knots and feet per minute, trimmed callsigns, emergency squawks, position source. Records without a position, or whose position is too old relative to the snapshot, are dropped and counted.

Responses use a column-oriented format ([`shared/wire.ts`](../shared/wire.ts)): one array per field instead of one object per aircraft, about 45% smaller before compression. Each response carries metadata: provider, data time, cache status, the scope's refresh interval, seconds until the next refresh, quota remaining, records rejected, and any warnings.

### In the browser

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Server cache
  participant O as OpenSky
  participant A as adsb.lol
  B->>S: GET /api/aircraft
  S->>O: /states/all (at most once per interval)
  O-->>S: ~10,000 state vectors
  S-->>B: columnar snapshot + meta
  Note over B: replace the worldwide picture,<br/>dead-reckon until the next one
  loop while zoomed in (zoom ≥ 6), every 15 s
    B->>S: GET /api/region
    S->>A: /v2/point (shared, rate-limited)
    S-->>B: regional snapshot
    Note over B: merge; fresher positions win
  end
  loop selected aircraft, every 12 s unless the region covers it
    B->>S: GET /api/aircraft/{hex}
  end
```

The feed controller ([`src/data/feed.ts`](../src/data/feed.ts)) runs exactly one data source at a time:

```mermaid
stateDiagram-v2
  [*] --> Live: default when a server is configured
  [*] --> Simulation: ?mode=sim, or a static build
  Live --> Simulation: first request fails, or no on-schedule data for 6 min
  Live --> Simulation: visitor switches
  Simulation --> Live: visitor switches (never automatic)
```

Within live mode the status pill reads *Live* while worldwide data is on schedule (no older than the server's refresh interval plus three minutes) and *Live, delayed* otherwise, with the data's age always shown. Merging follows three rules ([`src/data/traffic.ts`](../src/data/traffic.ts)):

- A worldwide snapshot replaces the previous one. Its aircraft stay until the next snapshot, however long that takes.
- Regional and per-aircraft data merge in; for each aircraft the fresher report wins. Aircraft seen only by the regional feed expire after five minutes of silence.
- Identity fields (registration, type, operator) learned from one source are kept when another source lacks them.

Between reports, aircraft are dead-reckoned along their last track and ground speed: for up to 150 s below FL150, where aircraft turn often, and up to the worldwide refresh interval plus three minutes (20 min at most) for en-route traffic. When a new report arrives, the difference between the guess and the report is blended out over 1.6 s instead of jumping.

## Simulation

The simulation ([`src/sim/`](../src/sim)) computes every flight from the published schedule as a pure function of UTC time. Nothing is random at runtime and nothing comes from a server, so two visitors looking at the same moment see the same aircraft in the same places, and a shared link shows the same sky.

- **Schedule.** The pipeline turns ~630,000 callsign-route records into a day of about 115,000 flights by 1,536 operators. Large operators are calibrated to their approximate daily departures; flagship flight numbers (one or two digits) are always included. Departure times are derived from hashes at runtime, so they aren't stored.
- **Leg table.** All legs (later legs of multi-stop flights included) live in parallel typed arrays, a struct of arrays of a few megabytes that moves between threads without copying.
- **Flight profiles.** Each leg's altitude and speed follow a few linear segments chosen by aircraft performance class (taxi, takeoff, climb, cruise, descent, approach). Distance flown has a closed form, so sampling a position is O(segments) with no integration loop.
- **Geometry.** Aircraft follow the great circle between airports with a smooth per-flight lateral offset, so parallel flights on a busy city pair don't render as one line.
- **Worker.** A Web Worker emits every airborne and taxiing aircraft once per second (four times a second when time-lapsing) as transferable typed arrays.

The same engine powers the offline mock of OpenSky and adsb.lol ([`scripts/mock-upstream.ts`](../scripts/mock-upstream.ts)) used in development and end-to-end tests.

## Rendering

- **One map engine, two projections.** MapLibre GL renders the basemap in globe or Web Mercator projection; deck.gl layers are interleaved into MapLibre's render pass through `MapLibreOverlay`, so aircraft share its camera and projection.
- **Instanced icons with binary attributes.** Aircraft are grouped into eight silhouette classes (narrow-body, wide-body, four-engine, regional, turboprop, business jet, light aircraft, helicopter), one `IconLayer` each, fed directly from typed arrays without per-aircraft objects.
- **Real altitude.** Icons sit at their actual altitude (plus a 1.5 km floor). That is truthful when the map is pitched and keeps icons off the globe's surface, where they would z-fight. They don't write depth, so they never clip each other.
- **Projection-aware headings.** Icon rotation depends on the projection; the globe and flat maps need different angle conventions.
- **Adaptive update rate.** Positions are recomputed only when the fastest aircraft would have moved a third of a pixel at the current zoom: rarely at globe scale, every frame when zoomed in on an airport.
- **Trails and routes.** Each aircraft keeps up to 64 track points at least 20 s apart. The selected flight's track is drawn as segments coloured by altitude; its planned or looked-up route is a great-circle arc.
- **Labels and overlays.** Callsign labels appear from zoom 7.5 (at most 350 at a time).
- **Day and night.** `src/domain/sun.ts` places the sun with NOAA's solar position algorithm (about 0.01°, unit-tested against 2026's equinoxes and solstices and New York's published sunrise and sunset). `src/map/daylight.ts` shades every pixel of a 512 × 512 Web Mercator canvas by the sun's elevation there, through a lookup table with a fixed dither so the twilight gradient doesn't band, and MapLibre drapes it over the globe or flat map as a canvas source below the labels. It follows the traffic clock: in real time it redraws every 30 seconds of clock time, and at 600× four times a second, so night sweeps visibly around the globe.

The React tree never re-renders per frame: the traffic store and renderer live outside it, and panels subscribe to small Zustand slices such as the selected flight and the feed status.

## Reference data

```mermaid
flowchart LR
  acquire["Acquire<br/>pinned commit + SHA-256"] --> validate["Validate<br/>malformed rows counted"]
  validate --> transform["Transform<br/>join airports, routes, fleets;<br/>check route plausibility"]
  transform --> publish["Publish<br/>compact JSON, sharded lookups"]
  publish --> report["meta.json<br/>lineage + quality report"]
```

| Output | Size | Used for |
| --- | --- | --- |
| `airports.json` | 389 KB | 4,274 airports with size and continent, busiest first so hubs get short indices |
| `airlines.json` | 186 KB | Names and callsign prefixes |
| `aircraft-types.json` | 138 KB | Type names and performance classes |
| `routes/` | 9.1 MB in ~1,800 shards | Callsign → route lookup for live flights; each lookup downloads one shard of at most ~100 KB |
| `sim/flights.json`, `sim/fleets.json` | 1.2 MB | The simulated day |
| `basemap/ocean.json` | 78 KB | Offline fallback basemap, and the Insights maps |
| `insights.json` | 347 KB | The Insights page: network metrics, blocs, airline and simulated-day aggregates ([methods](insights.md)) |

The route check rejects legs an aircraft type couldn't plausibly fly (beyond its range with a 20% margin) and, for live flights, routes whose great circle is far from the aircraft's current position. Sizes are uncompressed; the server sends them with Brotli.

## Insights page

A second entry point (`insights.html`, built by Vite alongside `index.html`) that loads neither MapLibre nor deck.gl. `scripts/build-insights.ts` reads the published reference data, builds the route graph with the typed-array graph code in `scripts/lib/graph.ts` (CSR adjacency, Brandes betweenness, BFS path lengths, union-find robustness, Louvain), aggregates the simulated day with the same leg table the simulation worker uses, and writes `insights.json`. The page draws it with a small SVG chart kit (`src/insights/charts.tsx`) and Equal Earth maps (`src/insights/projection.ts`), and computes every figure its text quotes from that file when it loads. Methods and limits are in [insights.md](insights.md).

## What happens when things fail

| Failure | What the visitor sees |
| --- | --- |
| OpenSky unreachable or rate-limited on the first request | The simulation, with the reason in a notice |
| OpenSky stops answering later | The last worldwide picture keeps moving by dead reckoning, marked *Live, delayed* with its age; after six minutes without on-schedule data, a single switch to the simulation |
| adsb.lol quota spent or unreachable | Regional detail pauses; the worldwide picture carries on |
| Tile host down | The Natural Earth ocean layer keeps the globe readable; street-level detail and place labels are missing |
| No server (static hosting) | Simulation only; the data panel explains that live data isn't enabled on this deployment |
| Tab in the background | Polling pauses, so a forgotten tab costs no quota |
