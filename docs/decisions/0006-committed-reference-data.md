# 0006. Build reference data with a reproducible pipeline and commit the output

**Status:** accepted, November 2026

## Context

Turning a live position into something meaningful needs reference data: which route a callsign flies, airport names and positions, aircraft types, operators and fleets. The simulation needs a schedule. The best open sources are large (hundreds of thousands of rows), maintained by third parties, and change over time.

## Decision

- [`scripts/build-data.ts`](../../scripts/build-data.ts) runs an acquire, validate, transform, publish pipeline over pinned public-domain and CC0 sources (a fixed VRS commit, a checksummed OurAirports file, a tagged Natural Earth release).
- It writes compact JSON to `public/data`, with the callsign-route lookup split into ~1,800 shards so one lookup downloads at most ~100 KB.
- It records lineage and quality figures in `meta.json`: source versions, row counts, rejects, output sizes. The app's data panel shows some of them.
- The output is **committed**. Builds, CI and deployments never depend on third-party hosts being up, and data changes arrive as reviewable diffs. `.gitattributes` marks the folder as generated.

## Alternatives considered

- **Fetch sources during every build.** Builds would be slower, flaky, and not reproducible.
- **Fetch reference data at runtime from the original hosts.** Cross-origin limits, other people's bandwidth and availability, and no validation step.
- **A database.** The data is read-only and looked up by key; static files on a CDN are faster and cost nothing to run.

## Consequences

- About 11 MB of generated JSON in the repository.
- Refreshing the data is a deliberate step (`npm run data`), reviewed like code.
