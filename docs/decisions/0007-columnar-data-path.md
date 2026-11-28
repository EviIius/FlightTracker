# 0007. Columnar wire format and a typed-array store outside React

**Status:** accepted, November 2026

## Context

The app tracks 10,000 to 14,000 aircraft and moves them every frame when zoomed in. One JavaScript object per aircraft per update, React state for positions, or rebuilding layer data from objects would create garbage-collection pauses and needless re-renders.

## Decision

- **Wire:** the API sends each snapshot column by column (one array per field), about 45% smaller than an array of objects before compression, and simple to validate (every column must have `count` entries).
- **Store:** aircraft live in a struct of arrays (`Float64Array` positions, `Float32Array` altitudes and speeds, `Uint8Array` flags and classes) in [`src/data/traffic.ts`](../../src/data/traffic.ts), outside React. Updates bump a version number instead of creating new objects.
- **Rendering:** deck.gl layers read binary attributes built straight from those arrays. Positions are recomputed only when the fastest aircraft would have moved a third of a pixel at the current zoom.
- **React** subscribes to small Zustand slices (the selection, filters, feed status, a per-second summary), never to aircraft positions.

## Consequences

- Smooth motion with 10,000+ aircraft on modest hardware, and no frame-by-frame React work.
- The store is less idiomatic than React state: code that reads it goes through a few accessors and the version counter, and is covered by unit tests.
