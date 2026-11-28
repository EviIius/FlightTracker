# 0004. Simulate the sky as a pure function of UTC time

**Status:** accepted, November 2026

## Context

A portfolio piece has to look right when someone opens it, including when the live feeds are rate-limited, blocked or down, and when the site is hosted without a server. The old demo mode generated aircraft at random, which looked fake on any closer look.

## Decision

Model a full day of real scheduled flying and compute it on demand:

- The data pipeline samples a day of about 115,000 flights from real callsign-route records, calibrated per operator to approximate daily departure counts, keeping flagship flight numbers.
- Departure times, lateral offsets and other per-flight details come from hashes of the flight's identity, and cruise levels from its distance and direction, so nothing is random at runtime.
- Each flight follows a climb, cruise and descent profile for its aircraft class along the great circle; position at any moment has a closed form.
- A Web Worker evaluates every active flight once per second and hands the results to the main thread as transferable typed arrays.

The same engine generates the offline mock of OpenSky and adsb.lol used for development and the end-to-end tests.

## Alternatives considered

- **Record and replay real traffic.** Large to store, a loop that repeats, and OpenSky's terms are written for research and non-commercial use rather than redistribution of recorded data.
- **Random traffic.** Cheap, and obviously fake: aircraft on routes nobody flies, at the wrong times.

## Consequences

- Every visitor sees the same sky at the same moment, so a shared link to a simulated flight works.
- It needs no server, so the site works on static hosting.
- It is a model: real routes, modelled positions. The interface labels it as such everywhere it appears.
