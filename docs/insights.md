# Insights: methods

The [Insights page](https://eviiius.github.io/FlightTracker/insights.html) analyses the route data behind FlightTracker as a network. This document describes how each figure is computed, what it can and can't tell you, and how to rebuild it. Every sentence on the page that quotes a number computes that number from the data when the page loads, so the text can't drift from the figures.

## Pipeline

```mermaid
flowchart LR
  sources[("VRS standing data<br/>OurAirports<br/>Natural Earth")] --> build["npm run data<br/>scripts/build-data.ts"]
  build --> published[("public/data<br/>airports, routes,<br/>simulated schedule,<br/>meta.json lineage")]
  published --> app["Live map"]
  published --> insights["npm run insights<br/>scripts/build-insights.ts"]
  insights --> mart[("public/data/insights.json<br/>~350 KB")]
  mart --> page["Insights page"]
```

The analysis reads only the published files, never the raw sources, so it sees exactly what the live map sees. It runs offline in about ten seconds, is deterministic (the same inputs always give byte-identical output) and has no dependencies beyond the repository's own graph code in [`scripts/lib/graph.ts`](../scripts/lib/graph.ts), which is unit-tested in [`tests/graph.test.ts`](../tests/graph.test.ts).

```sh
npm run data       # only when the sources change
npm run insights   # rebuilds public/data/insights.json
```

`insights.json` is typed by [`shared/insights.ts`](../shared/insights.ts). Airport and airline records are columnar (parallel arrays) and other sections refer to airports by index, which keeps the file small enough to load with the page.

## The network

- **Routes.** Every callsign route in the Virtual Radar Server standing data (630,481 of them, from 1,536 operators). A route such as `BAW117 LHR-JFK` contributes one leg; a multi-stop route contributes one leg per hop. A stop outside the published airport set breaks the route at that point.
- **Graph.** Airports are nodes. Each leg adds weight 1 to the undirected edge between its two airports; self-loops are dropped. The weight of an edge is therefore the number of callsign route legs that fly it, not the number of flights.
- **Connected network.** All analysis below runs on the largest connected component: 3,819 airports, each reachable from every other. Five airports with routes sit outside it.
- **Destinations** are an airport's distinct neighbours (its degree).
- **Regions** come from the OurAirports continent of each airport, with one change: Russian airports east of 60°E count as Asia, because OurAirports files much of Siberia under Europe. The rule applies only to the analysis; the published airport file keeps the OurAirports value.

## Hubs: betweenness centrality

Brandes' algorithm on the unweighted graph: for every pair of airports, find all shortest paths (fewest flights) and give each airport on them an equal share of the credit. The score is divided by (N−1)(N−2)/2, the number of pairs not involving the airport, so it reads as "share of all pairs whose shortest connection runs through here". Distances, schedules and frequencies are ignored: a bridge is a bridge however rarely it's flown.

The headline airport is the one in the top ten by centrality with the fewest destinations. The paragraph's outliers are the top-20 airports ranked below 150th by destinations.

## Resilience: closing airports

The classic robustness test from network science (Albert, Jeong and Barabási, 2000). Airports are removed in a fixed order, 5 at a time up to 200, and after each step the analysis counts the **open airports cut off**: those not removed but no longer in the largest connected group. Three orders:

- **Most central first**: by betweenness on the intact network.
- **Most destinations first**: by degree on the intact network.
- **At random**: the mean of 20 shuffles. Shuffles use a seeded hash, so the result is reproducible.

The targeted orders are computed once, on the intact network, rather than recomputed after each removal (a "static" rather than "adaptive" attack). An adaptive attack would do more damage, so these figures understate how fragile the network is to targeted closures.

## Small world: path lengths

A breadth-first search from every airport gives the fewest flights between every pair (7,290,471 pairs). The page shows the distribution, the mean (3.3) and the diameter (10). The itinerary shown is one of the shortest paths between a pair at the diameter: walking back from the destination, it always steps to the neighbour with the most destinations, which favours recognisable connecting airports. Routes include cargo and charter flights, so a "trip" may not be bookable.

## Blocs: community detection

Louvain community detection on the weighted graph (resolution 1). Node order is fixed, so the partition is deterministic. The partition's modularity is 0.55: 0 means no more clustering than chance, and values above about 0.3 are usually read as strong community structure.

Communities of at least 100 airports are shown as blocs; the rest (56 airports in 8 small communities, such as Iceland with Greenland) are counted but not drawn. Each bloc is named after the first three distinct cities among its busiest airports (the Moscow bloc's three busiest airports are all in Moscow). For the Africa sentence, a country counts as African when most of its airports are in Africa, so the Canary Islands count toward Africa's airports but Spain is never listed as an African country.

## Airline strategy

For each operator with at least 300 recorded legs and a known name (343 airlines): the airports it serves, its busiest airport (the one most of its legs start or end at), and the share of its legs touching that airport. The headline compares only airlines with at least 3,000 legs, because a small carrier with one base trivially scores near 100%.

## The simulated day

These sections use the same deterministic simulation as the live map's fallback mode: real routes from the standing data, with timings and frequencies from a model rather than published schedules. The page labels them as simulated.

- **Aircraft in the air**: for each 10-minute bucket, legs that have taken off (after taxi-out) and not yet landed (before taxi-in). Regions are by departure airport.
- **Regional timing**: each region's curve is drawn from its own quietest moment to its busiest, so the rows compare timing, not size. The tooltip and table give the counts.
- **Distances**: great-circle length of every simulated leg, in 500 km bins; "short" is under 1,500 km and "long-haul" over 4,000 km.

## Longest routes

Great-circle distances between large airports (OurAirports `large_airport`) that are recorded under at least two distinct callsigns, usually an outbound and a return. Pairs recorded under a single callsign are set aside and reported separately: they include charters, delivery flights and multi-stop routes recorded without their intermediate stops (São Paulo to Xiamen at 18,447 km, for example).

## Known limits

- **Coverage bias.** Routes are recorded where Virtual Radar Server users run receivers, so Europe is over-represented: Ryanair has 48,841 recorded legs, Delta 4,225. Network shape (who connects to whom) is more robust to this than volume; that's why the page measures structure rather than traffic.
- **Each callsign route counts once**, however often it flies, and passenger, cargo and charter flights are mixed.
- **Centrality and path lengths count flights, not kilometres or hours.**
- **The simulated day is a model.** Its routes are real; its timings and frequencies aren't from schedules.

## Chart conventions

The charts follow one small system ([`src/insights/charts.tsx`](../src/insights/charts.tsx)): thin marks on hairline axes, one validated categorical pair (cyan `#14a9dc`, amber `#d98a17`) plus a neutral reference grey (`#6b7d96`) on the page background `#040a14`, checked for colour-vision deficiency separation and contrast. Every chart has a hover or tap layer, a legend when it has two or more series, text in the page's text colours rather than series colours, and a "Show the numbers" table with the underlying values. Maps use the Equal Earth projection, which is equal-area, so dense regions look as dense as they are.
