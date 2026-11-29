/**
 * Analytics layer: turns the published reference data (public/data) into the figures on
 * the Insights page (public/data/insights.json). Runs offline from committed data:
 *
 *   npm run insights
 *
 * Two inputs, kept apart on purpose because they mean different things:
 * - The route network: every callsign route recorded in Virtual Radar Server's standing
 *   data (real, crowd-sourced). Used for structure: hubs, connectivity, communities.
 * - The simulated day: the schedule the simulation flies (real routes, modelled timings
 *   and frequencies). Used for volumes over time and distance.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { haversineKm } from '../shared/geo.ts';
import type { Insights, Region } from '../shared/insights.ts';
import { buildLegTable, type AirportColumns, type FleetsFile, type SimFlightsFile } from '../src/sim/schedule.ts';
import { hash32 } from '../src/sim/random.ts';
import {
  betweenness,
  buildGraph,
  degreeOf,
  largestComponent,
  louvain,
  modularity,
  pathLengths,
  robustness,
} from './lib/graph.ts';

const ROOT = resolve(import.meta.dirname, '..');
const DATA = join(ROOT, 'public/data');
const read = <T>(path: string): T => JSON.parse(readFileSync(join(DATA, path), 'utf8')) as T;
const started = Date.now();
const log = (message: string) => console.log(`[insights ${((Date.now() - started) / 1000).toFixed(1)}s] ${message}`);

// ─── Load ───────────────────────────────────────────────────────────────────

type AirportRow = [string, string, string, string, string, string, number, number, number, number, string];
const airportFile = read<{ fields: string[]; rows: AirportRow[] }>('airports.json');
const A = airportFile.rows.map(([code, icao, iata, name, city, country, lat, lon, elevFt, size, continent]) => ({
  code,
  icao,
  iata,
  name,
  city,
  country,
  lat,
  lon,
  elevFt,
  size,
  // OurAirports files much of Siberia under Europe; count Russia east of the Urals as Asia.
  region: (country === 'RU' && lon > 60 ? 'AS' : continent || 'XX') as Region | 'XX' | 'AN',
}));
const label = (i: number) => A[i].iata || A[i].icao || A[i].code;
const airlines = read<Record<string, [name: string, iata: string]>>('airlines.json');
const meta = read<{ generatedAt: string; lineage: Record<string, Record<string, string>>; report: Record<string, Record<string, number>> }>('meta.json');

// Callsign routes, all operators. Each route is a list of airport indices; '!' marks an
// airport outside the published set, which breaks the route at that point.
interface Route {
  prefix: string;
  number: string;
  stops: (number | null)[];
}
const routes: Route[] = [];
const shardIndex = read<Record<string, 0 | 1>>('routes/index.json');
const decode = (legs: string) => legs.split('.').map((t) => (t.startsWith('!') ? null : parseInt(t, 36)));
for (const [prefix, split] of Object.entries(shardIndex)) {
  // Large operators are split into one file per leading character of the flight number.
  const files = split
    ? readdirSync(join(DATA, 'routes', prefix))
        .sort()
        .map((name) => `routes/${prefix}/${name}`)
    : [`routes/${prefix}.json`];
  for (const file of files) {
    for (const [number, legs] of Object.entries(read<Record<string, string>>(file))) routes.push({ prefix, number, stops: decode(legs) });
  }
}
log(`${routes.length.toLocaleString()} callsign routes from ${Object.keys(shardIndex).length} operators`);


const round = (x: number, digits: number) => Math.round(x * 10 ** digits) / 10 ** digits;
const REGIONS: Region[] = ['NA', 'SA', 'EU', 'AF', 'AS', 'OC'];

// ─── The route network ──────────────────────────────────────────────────────

const legsOf = (r: Route) => {
  const out: [number, number][] = [];
  for (let k = 1; k < r.stops.length; k++) {
    const a = r.stops[k - 1];
    const b = r.stops[k];
    if (a !== null && b !== null && a !== b) out.push([a, b]);
  }
  return out;
};
const edges: [number, number, number][] = [];
for (const r of routes) for (const [a, b] of legsOf(r)) edges.push([a, b, 1]);
const g = buildGraph(A.length, edges);
const degree = Array.from({ length: g.n }, (_, i) => degreeOf(g, i));
const withRoutes = degree.filter((d) => d > 0).length;
const lcc = largestComponent(g);
const inLcc = new Uint8Array(g.n);
for (const i of lcc) inLcc[i] = 1;
log(`network: ${withRoutes} airports, ${(g.offsets[g.n] / 2).toLocaleString()} connections, ${lcc.length} connected`);

const centrality = betweenness(g);
const pairs = ((lcc.length - 1) * (lcc.length - 2)) / 2;
log('betweenness done');

const paths = pathLengths(g, lcc);
// One shortest itinerary across the diameter. Of the many equally short ones, take the one
// through the busiest airports: walk back from the destination, always to the predecessor
// with the most destinations.
const farthest = (() => {
  const [from, to] = paths.farthest;
  const dist = new Int32Array(g.n).fill(-1);
  const queue = [from];
  dist[from] = 0;
  for (let head = 0; head < queue.length; head++) {
    const u = queue[head];
    for (let e = g.offsets[u]; e < g.offsets[u + 1]; e++) {
      const v = g.targets[e];
      if (dist[v] < 0) {
        dist[v] = dist[u] + 1;
        queue.push(v);
      }
    }
  }
  const trip = [to];
  for (let at = to; at !== from; ) {
    let best = -1;
    for (let e = g.offsets[at]; e < g.offsets[at + 1]; e++) {
      const v = g.targets[e];
      if (dist[v] === dist[at] - 1 && (best < 0 || degree[v] > degree[best])) best = v;
    }
    trip.push((at = best));
  }
  return trip.reverse();
})();
log(`paths: mean ${paths.mean.toFixed(3)}, diameter ${paths.diameter}`);

const steps = Array.from({ length: 41 }, (_, k) => k * 5);
const byDestinations = lcc.slice().sort((a, b) => degree[b] - degree[a] || a - b);
const byCentrality = lcc.slice().sort((a, b) => centrality[b] - centrality[a] || a - b);
const RANDOM_RUNS = 20;
const randomCurves = Array.from({ length: RANDOM_RUNS }, (_, run) =>
  robustness(g, lcc.slice().sort((a, b) => hash32(`${run}:${a}`) - hash32(`${run}:${b}`) || a - b), steps, lcc.length),
);
const randomMean = steps.map((_, k) => randomCurves.reduce((sum, curve) => sum + curve[k], 0) / RANDOM_RUNS);
/** Airports left outside the largest connected group, not counting the closed ones. */
const cutOff = (stillConnected: number[], digits = 0) => stillConnected.map((share, k) => round(lcc.length * (1 - share) - steps[k], digits));
log('robustness done');

const community = louvain(g);
const blocsByCommunity = new Map<number, number[]>();
for (const i of lcc) blocsByCommunity.set(community[i], [...(blocsByCommunity.get(community[i]) ?? []), i]);
const ranked = [...blocsByCommunity.values()].sort((a, b) => b.length - a.length);
const blocs = ranked.filter((members) => members.length >= 100);
log(`communities: ${ranked.length}, ${blocs.length} blocs of 100+, modularity ${modularity(g, community).toFixed(3)}`);

// Output indices: airports in the connected network, busiest first.
const order = lcc.slice().sort((a, b) => degree[b] - degree[a] || a - b);
const outIndex = new Map(order.map((i, k) => [i, k]));
const blocOf = new Map<number, number>();
blocs.forEach((members, b) => members.forEach((i) => blocOf.set(i, b)));

const pairWeights = new Map<number, number>();
for (const [a, b] of edges) {
  if (!inLcc[a]) continue;
  const key = a < b ? a * g.n + b : b * g.n + a;
  pairWeights.set(key, (pairWeights.get(key) ?? 0) + 1);
}
const topConnections = [...pairWeights]
  .sort((x, y) => y[1] - x[1] || x[0] - y[0])
  .slice(0, 2500)
  .map(([key, w]) => [outIndex.get(Math.floor(key / g.n))!, outIndex.get(key % g.n)!, w] as [number, number, number]);

// ─── Airlines: how concentrated each network is on its busiest airport ──────

const MIN_LEGS = 300;
const byAirline = new Map<string, { legs: number; touches: Map<number, number> }>();
for (const r of routes) {
  const stats = byAirline.get(r.prefix) ?? { legs: 0, touches: new Map<number, number>() };
  for (const [a, b] of legsOf(r)) {
    stats.legs++;
    stats.touches.set(a, (stats.touches.get(a) ?? 0) + 1);
    stats.touches.set(b, (stats.touches.get(b) ?? 0) + 1);
  }
  byAirline.set(r.prefix, stats);
}
const airlineRows = [...byAirline]
  .filter(([code, s]) => s.legs >= MIN_LEGS && airlines[code])
  .map(([code, s]) => {
    const [hub, touches] = [...s.touches].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0];
    return { code, name: airlines[code][0], legs: s.legs, destinations: s.touches.size, hub, hubShare: touches / s.legs };
  })
  .filter((row) => outIndex.has(row.hub))
  .sort((a, b) => b.legs - a.legs);
log(`airlines: ${airlineRows.length} with ${MIN_LEGS}+ legs`);

// ─── The simulated day ──────────────────────────────────────────────────────

const columns: AirportColumns = {
  code: A.map((a) => a.code),
  lat: Float64Array.from(A, (a) => a.lat),
  lon: Float64Array.from(A, (a) => a.lon),
  elevFt: Float32Array.from(A, (a) => a.elevFt),
  size: Uint8Array.from(A, (a) => a.size),
};
const simSource = read<SimFlightsFile>('sim/flights.json');
const legs = buildLegTable(simSource, columns, read<FleetsFile>('sim/fleets.json'));
const BUCKET_MIN = 10;
const buckets = (24 * 60) / BUCKET_MIN;
const total = new Array<number>(buckets).fill(0);
const regional = REGIONS.map(() => new Array<number>(buckets).fill(0));
for (let i = 0; i < legs.count; i++) {
  const takeoff = legs.startSec[i] + legs.taxiOutSec[i];
  const airborne = legs.totalSec[i] - legs.taxiOutSec[i] - legs.taxiInSec[i];
  const region = REGIONS.indexOf(A[legs.from[i]].region as Region);
  for (let b = 0; b < buckets; b++) {
    const since = (((b * BUCKET_MIN * 60 - takeoff) % 86_400) + 86_400) % 86_400;
    if (since < airborne) {
      total[b]++;
      if (region >= 0) regional[region][b]++;
    }
  }
}
const BIN_KM = 500;
const SHORT_KM = 1500;
const LONG_KM = 4000;
const km = Array.from(legs.distanceKm).sort((a, b) => a - b);
const distanceCounts = new Array<number>(Math.ceil(km[km.length - 1] / BIN_KM)).fill(0);
for (const d of km) distanceCounts[Math.min(distanceCounts.length - 1, Math.floor(d / BIN_KM))]++;
log(`simulated day: ${legs.count.toLocaleString()} legs`);

// Longest recorded routes between large airports, confirmed by at least two callsigns (an
// outbound and a return). Single-callsign pairs include charters, delivery flights and
// multi-stop routes recorded without their stops.
const longestPairs = new Map<string, { a: number; b: number; km: number; callsigns: Set<string> }>();
for (const r of routes) {
  for (const [a, b] of legsOf(r)) {
    if (A[a].size < 3 || A[b].size < 3) continue;
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    const entry = longestPairs.get(key) ?? { a: Math.min(a, b), b: Math.max(a, b), km: haversineKm(A[a].lat, A[a].lon, A[b].lat, A[b].lon), callsigns: new Set<string>() };
    entry.callsigns.add(r.prefix + r.number);
    longestPairs.set(key, entry);
  }
}
const byLength = [...longestPairs.values()].sort((x, y) => y.km - x.km || x.a - y.a);
const asRoute = (p: (typeof byLength)[number]) => ({
  from: label(p.a),
  to: label(p.b),
  fromCity: A[p.a].city,
  toCity: A[p.b].city,
  km: Math.round(p.km),
  callsigns: [...p.callsigns].sort().slice(0, 4),
});
const longest = byLength.filter((p) => p.callsigns.size >= 2).slice(0, 8).map(asRoute);
const unconfirmed = byLength.filter((p) => p.callsigns.size < 2 && p.km > longest[0].km);
log(`longest: ${longest[0].from}–${longest[0].to} ${longest[0].km} km; ${unconfirmed.length} longer single-callsign pairs set aside`);

// ─── Write ──────────────────────────────────────────────────────────────────

const report = meta.report;
const insights: Insights = {
  version: 1,
  dataGeneratedAt: meta.generatedAt,
  network: {
    callsignRoutes: routes.length,
    operators: Object.keys(shardIndex).length,
    legs: edges.length,
    airports: withRoutes,
    connections: g.offsets[g.n] / 2,
    connectedAirports: lcc.length,
  },
  airports: {
    code: order.map(label),
    name: order.map((i) => A[i].name),
    city: order.map((i) => A[i].city),
    country: order.map((i) => A[i].country),
    region: order.map((i) => (REGIONS.includes(A[i].region as Region) ? (A[i].region as Region) : 'OC')),
    lon: order.map((i) => round(A[i].lon, 3)),
    lat: order.map((i) => round(A[i].lat, 3)),
    destinations: order.map((i) => degree[i]),
    centrality: order.map((i) => round(centrality[i] / pairs, 6)),
    community: order.map((i) => blocOf.get(i) ?? -1),
  },
  connections: topConnections,
  communities: {
    modularity: round(modularity(g, community), 4),
    count: ranked.length,
    blocs: blocs.map((members) => {
      const regions: Partial<Record<Region, number>> = {};
      for (const i of members) {
        const r = A[i].region as Region;
        if (REGIONS.includes(r)) regions[r] = (regions[r] ?? 0) + 1;
      }
      const hubs = members
        .slice()
        .sort((a, b) => degree[b] - degree[a] || a - b)
        .slice(0, 8)
        .map((i) => outIndex.get(i)!);
      return { size: members.length, hubs, regions };
    }),
    otherAirports: lcc.length - blocs.reduce((sum, members) => sum + members.length, 0),
  },
  paths: {
    // The histogram counts ordered pairs; publish unordered pairs.
    pairs: paths.histogram.map((count) => count / 2),
    share: paths.histogram.map((count) => Number((count / paths.pairs).toPrecision(4))),
    mean: round(paths.mean, 4),
    diameter: paths.diameter,
    farthest: farthest.map((i) => outIndex.get(i)!),
  },
  robustness: {
    steps,
    random: cutOff(randomMean, 1),
    byDestinations: cutOff(robustness(g, byDestinations, steps, lcc.length)),
    byCentrality: cutOff(robustness(g, byCentrality, steps, lcc.length)),
    randomRuns: RANDOM_RUNS,
  },
  airlines: {
    code: airlineRows.map((r) => r.code),
    name: airlineRows.map((r) => r.name),
    legs: airlineRows.map((r) => r.legs),
    destinations: airlineRows.map((r) => r.destinations),
    hub: airlineRows.map((r) => outIndex.get(r.hub)!),
    hubShare: airlineRows.map((r) => round(r.hubShare, 4)),
    minLegs: MIN_LEGS,
  },
  day: {
    bucketMinutes: BUCKET_MIN,
    total,
    regions: REGIONS.map((id, k) => ({ id, counts: regional[k] })),
    flights: simSource.counts.reduce((a, b) => a + b, 0),
    legs: legs.count,
  },
  distances: {
    binKm: BIN_KM,
    counts: distanceCounts,
    medianKm: Math.round(km[Math.floor(km.length / 2)]),
    shortShare: round(km.filter((d) => d < SHORT_KM).length / km.length, 4),
    longShare: round(km.filter((d) => d > LONG_KM).length / km.length, 4),
    shortKm: SHORT_KM,
    longKm: LONG_KM,
  },
  longest,
  unconfirmedLongest: { count: unconfirmed.length, example: unconfirmed.length ? asRoute(unconfirmed[0]) : null },
  pipeline: {
    standingDataCommit: meta.lineage.standingData.commit,
    ourAirportsSha256: meta.lineage.ourAirports.sha256,
    routeRows: report.routes.rows,
    routesKept: report.routes.kept,
    malformedRoutes: report.routes.droppedMalformed,
    airportRows: report.airports.standingDataRows,
    airportsAdded: report.airports.addedFromOurAirports,
    airportsDropped: report.airports.droppedInvalid,
    implausibleRoutes: report.simulation.rejectedRoutes,
    publishedAirports: report.publish.airports,
    simulatedFlights: report.simulation.dailyFlights,
  },
};

const out = join(DATA, 'insights.json');
writeFileSync(out, JSON.stringify(insights));
log(`wrote ${out} (${(readFileSync(out).length / 1024).toFixed(0)} KB)`);
