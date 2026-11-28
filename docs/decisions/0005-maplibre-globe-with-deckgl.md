# 0005. MapLibre's globe with deck.gl layers instead of Three.js and Leaflet

**Status:** accepted, November 2026

## Context

The old app drew the globe with Three.js on a satellite texture and the flat map with Leaflet: two engines, two sets of markers and selection logic, and a globe without borders, labels or airports. The tracker needs to draw 10,000+ moving aircraft smoothly in both projections over a vector basemap.

## Decision

- **MapLibre GL JS** renders the basemap from OpenFreeMap vector tiles in **globe** or **Web Mercator** projection; switching is a style change, not a different engine.
- **deck.gl** draws aircraft, trails and routes through `MapLibreOverlay` in interleaved mode, sharing MapLibre's camera, projection and depth buffer.
- Aircraft are instanced icons fed from typed arrays, placed at their real altitude above a 1.5 km floor, with depth writes off. That avoids z-fighting with the globe surface and keeps icons from clipping each other.
- Icon rotation is computed per projection, since the globe and flat maps use different angle conventions.

## Alternatives considered

- **CesiumJS.** A full 3D globe engine, heavier than needed, and its best imagery and terrain sit behind a token.
- **globe.gl / Three.js.** Good for a decorative globe, but no vector basemap, labels or flat projection.
- **Mapbox GL JS.** Similar capabilities under a proprietary license with a required token.
- **deck.gl's own `GlobeView`.** No basemap of its own and less mature than MapLibre's globe.

## Consequences

- One rendering path for both projections, and real geography: coastlines, borders, airports, runways, place names.
- A dependency on MapLibre's globe projection, whose quirks (depth, icon orientation) are handled in one place, [`src/map/renderer.ts`](../../src/map/renderer.ts).
- If the tile host is unreachable, a bundled Natural Earth ocean layer keeps the globe readable.
