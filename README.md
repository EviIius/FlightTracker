# FlightTracker

FlightTracker is a live aircraft-position dashboard with a 3D globe, a 2D map, searchable aircraft lists, and a built-in data-quality assessment.

## What Changed

- Added a Node backend proxy at `/api/flights` so the browser no longer calls third-party flight APIs directly.
- Uses OpenSky Network live state vectors for current aircraft positions.
- Adds server-side caching, rate-limit metadata, optional OpenSky OAuth credentials, and a demo fallback.
- Rebuilt the frontend as an operational dashboard with:
  - 3D Three.js globe
  - 2D Leaflet map
  - live metrics
  - search and filters
  - selected-aircraft inspector
  - selected-aircraft globe focus
  - 2D/3D selected-track overlays
  - selected-aircraft persistence across refreshes and reloads
  - tracking-readiness assessment

## Run

```bash
npm start
```

Open:

```text
http://127.0.0.1:3000
```

No install step is required for the local server because it uses Node's built-in modules. The frontend loads Three.js, Leaflet, and Lucide from CDNs.

## Optional OpenSky Credentials

Anonymous OpenSky access works for local testing, but it is rate-limited. For authenticated access, set:

```bash
OPENSKY_CLIENT_ID=your-client-id
OPENSKY_CLIENT_SECRET=your-client-secret
```

Then restart the server.

Useful server settings:

```bash
PORT=3000
FLIGHT_CACHE_TTL_MS=90000
FLIGHT_LIMIT=2500
```

## Data Accuracy Assessment

The current live feed is enough for a useful situational map of aircraft positions. It is not enough by itself for full airline-style real-time tracking.

OpenSky state vectors include useful live fields such as ICAO24, callsign, country of origin, latitude, longitude, altitude, velocity, heading, vertical rate, on-ground state, squawk, signal source, and category.

When a live aircraft is selected, FlightTracker draws the evidence it actually has:

- observed in-session trail points after refreshes
- a forward projected track based on current heading and speed
- a full route line only when a route-capable data source supplies endpoint/path coordinates

The selected aircraft is preserved by ICAO24/callsign through API refreshes and browser reloads. If a plane temporarily disappears from the feed, the app keeps the last-known selected state until the aircraft reappears or the selection is cleared.

OpenSky state vectors do not include:

- departure airport
- arrival airport
- route geometry
- gate or terminal
- scheduled, estimated, or actual arrival/departure times
- delay or cancellation state

For production-grade flight tracking, combine ADS-B position data with a commercial route/status provider such as FlightAware AeroAPI, Cirium, OAG, RadarBox, or ADS-B Exchange, then reconcile by ICAO24, callsign, and timestamp.

References:

- [OpenSky API documentation](https://openskynetwork.github.io/opensky-api/)
- [OpenSky REST API documentation](https://openskynetwork.github.io/opensky-api/rest.html)

## File Structure

```text
FlightTracker/
├── assets/
│   ├── earth-blue-marble.jpg
│   └── earth-night.jpg
├── config.js
├── index.html
├── package.json
├── script.js
├── server.js
├── styles.css
└── README.md
```

## API

```text
GET /api/health
GET /api/regions
GET /api/flights?region=global&limit=2500
```

Supported regions:

- `global`
- `north_america`
- `europe`
- `atlantic`
- `asia_pacific`

The `/api/flights` response includes:

- `flights`: normalized aircraft records
- `meta`: source, cache, rate-limit, and region metadata
- `assessment`: readiness and data-gap analysis
- `regions`: available region options
