# 0002. Fetch live data through a small server that owns the quotas

**Status:** accepted, November 2026

## Context

The free live sources are rationed. OpenSky allows 400 API credits a day anonymously and 4,000 with an account, and a worldwide request costs 4. adsb.lol allows about 500 requests a day per IP without a key. The old proxy refreshed every 90 seconds regardless, which spent the anonymous allowance in about two and a half hours, then fell back to cached and generated data.

Calling the providers straight from the browser isn't an option either: cross-origin requests are refused, credentials would be exposed, and every visitor would spend quota separately.

## Decision

A small server sits between visitors and providers and is the only thing that spends quota:

- **Refresh interval from the budget.** `interval = 86,400 s / (credits / 4) × 1.05`: 908 s anonymous, 91 s with an account, so a full day of continuous use stays inside the allowance.
- **Stale-while-revalidate cache with single-flight loading.** Any number of visitors cost one upstream request per interval. Stale data is served while one refresh runs; if the refresh fails, the last good copy is served with the reason attached.
- **A gate per provider.** Exponential backoff after failures (15 s up to 15 min), honouring `Retry-After` and OpenSky's rate-limit headers; a token bucket and a daily budget for adsb.lol.
- **Shared regional entries.** Regional requests are quantized (0.25° centres, fixed radius buckets) so people looking at the same area share a cache entry.
- **One schema out.** Each provider's format is normalized to `AircraftState` and sent in a compact columnar format ([0007](0007-columnar-data-path.md)).
- **adsb.lol as the default regional provider.** airplanes.live, the original choice, now asks projects to contact them before using its API; the adapter still supports it.

## Alternatives considered

- **Serverless functions.** Each instance would have its own in-memory cache, multiplying upstream calls under load. Making that safe needs an external store (Redis, a KV service), which is more moving parts than a single small process.
- **A scheduled job writing snapshots to static storage.** Cheap to serve, but it spends quota around the clock whether or not anyone is watching, and can't serve on-demand regional detail.
- **A paid feed.** More data, but not something a portfolio project should depend on.

## Consequences

- The live tracker needs a long-running process. Without one, the site still works in simulation mode ([0003](0003-explicit-data-modes.md)).
- State is in memory: a restart forgets the cache and budget counters. The cost is at most one extra upstream request per restart.
- One instance is the right size. Running several would multiply upstream usage unless the cache moved to shared storage.
- OpenSky has been known to block some large cloud providers' address ranges, so where the server runs matters ([DEPLOY.md](../DEPLOY.md)).
