# 0001. Rebuild from scratch on TypeScript, Vite and React

**Status:** accepted, November 2026

## Context

The first version was a 45 KB browser script and a 23 KB Node server in plain JavaScript, loading Three.js, Leaflet and Lucide from CDNs. There was no build step, no types and no tests. The globe (Three.js) and the flat map (Leaflet) each had their own markers, selection and track drawing, so every feature was written twice. The live-data path, the part that most needed fixing, ran through all of it.

## Decision

Rebuild rather than refactor:

- **TypeScript everywhere**: browser, server, data pipeline and tests. Types in `shared/` describe the wire format once for both ends.
- **Vite** for the dev server and production build (code-split into map, deck.gl, React and app chunks), and to bundle the server into a single file with no runtime dependencies.
- **React 19** for the interface around the map (search, panels, status), with **Zustand** for app state. The per-frame aircraft path stays outside React ([0007](0007-columnar-data-path.md)).
- **Vitest** and **Playwright** for unit and end-to-end tests, **ESLint** with the React hooks rules, and CI on every push.

## Alternatives considered

- **Incremental refactor.** The data path, both renderers and the UI all needed replacing; keeping the shell would have meant working around it.
- **Next.js or another full-stack framework.** Nothing here benefits from server rendering: the app is a canvas plus panels, and the server is four JSON endpoints. A framework would add a runtime and a deployment model for no gain.
- **No UI framework.** Search with keyboard navigation, panels, filters and responsive sheets are where React earns its keep; the hot path doesn't touch it anyway.

## Consequences

- A build step and a `node_modules` folder, where the old version ran with `node server.js`.
- About 650 KB of gzipped JavaScript, most of it MapLibre and deck.gl, loaded in parallel chunks.
- Refactoring is safe: the compiler and tests catch what used to surface in the browser console.
