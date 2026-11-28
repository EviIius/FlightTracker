import { haversineKm, initialBearingDeg } from '../../shared/geo.ts';
import { PERFORMANCE, type Performance } from '../domain/aircraftClass.ts';
import { buildProfile } from './profile.ts';
import { hash32, pickWeighted, rand } from './random.ts';

/** `public/data/sim/flights.json` — see scripts/build-data.ts for the encoding. */
export interface SimFlightsFile {
  airlines: string[];
  counts: number[];
  numbers: string;
  legs: string;
}

export type FleetsFile = Record<string, [type: string, count: number][]>;

/** Minimal airport columns the simulation needs. */
export interface AirportColumns {
  code: string[];
  lat: Float64Array;
  lon: Float64Array;
  elevFt: Float32Array;
  size: Uint8Array;
}

/**
 * Every simulated leg of the day as parallel typed arrays (struct-of-arrays): ~130k legs
 * cost ~6 MB and can be transferred between threads without copying.
 */
export interface LegTable {
  count: number;
  flight: Int32Array;
  legNo: Uint8Array;
  legCount: Uint8Array;
  from: Uint16Array;
  to: Uint16Array;
  /** Pushback time, seconds after 00:00 UTC. Later legs of a multi-stop flight may exceed 86,400. */
  startSec: Int32Array;
  /** Pushback to on-blocks, seconds. */
  totalSec: Int32Array;
  taxiOutSec: Uint16Array;
  taxiInSec: Uint16Array;
  cruiseFt: Uint16Array;
  cruiseKt: Uint16Array;
  climbFpm: Uint16Array;
  descentFpm: Uint16Array;
  distanceKm: Float32Array;
  /** Peak lateral deviation from the great circle, km (signed: + is right of track). */
  offsetKm: Float32Array;
  type: Uint16Array;
  seed: Uint32Array;
  /** Flight-level columns. */
  flightAirline: Uint16Array;
  flightNumber: string[];
  airlines: string[];
  types: string[];
}

/** Relative departure demand by local hour: quiet nights, morning and evening banks. */
const LOCAL_HOUR_WEIGHTS = [
  0.12, 0.08, 0.06, 0.06, 0.12, 0.45, 1.0, 1.0, 0.95, 0.9, 0.82, 0.78, 0.78, 0.8, 0.8, 0.84, 0.9, 0.95, 0.95, 0.85, 0.7,
  0.5, 0.34, 0.2,
];
const HOUR_CDF = (() => {
  const total = LOCAL_HOUR_WEIGHTS.reduce((a, b) => a + b, 0);
  let acc = 0;
  return LOCAL_HOUR_WEIGHTS.map((w) => (acc += w / total));
})();

function localDepartureSeconds(u: number): number {
  const hour = HOUR_CDF.findIndex((c) => u < c);
  const lo = hour === 0 ? 0 : HOUR_CDF[hour - 1];
  const within = (u - lo) / (HOUR_CDF[hour] - lo);
  return Math.floor((hour + within) * 3600);
}

const GENERIC_FLEETS: [maxKm: number, types: [string, number][]][] = [
  [700, [['AT76', 2], ['DH8D', 1], ['E75L', 2], ['CRJ9', 2], ['A320', 3], ['B738', 3]]],
  [4500, [['A320', 4], ['A20N', 3], ['A321', 2], ['A21N', 2], ['B738', 4], ['B38M', 3], ['A319', 1], ['E190', 1]]],
  [7500, [['A21N', 2], ['B752', 1], ['B788', 2], ['A332', 2], ['A339', 1], ['B763', 1]]],
  [99_999, [['B789', 3], ['B77W', 3], ['A359', 3], ['A35K', 1], ['A388', 1], ['B78X', 1], ['A333', 1]]],
];

/** Still-air range must cover the leg with ~20% to spare (reserves, winds, payload). */
const RANGE_MARGIN = 1.2;

function chooseType(airline: string, maxLegKm: number, fleets: FleetsFile, u: number): string {
  const fleet = (fleets[airline] ?? []).filter(([type]) => PERFORMANCE[type]);
  const capable = fleet.filter(([type]) => PERFORMANCE[type].rangeKm >= maxLegKm * RANGE_MARGIN);
  if (capable.length > 0) return pickWeighted(capable, u);
  const longest = [...fleet].sort((a, b) => PERFORMANCE[b[0]].rangeKm - PERFORMANCE[a[0]].rangeKm)[0];
  if (longest && PERFORMANCE[longest[0]].rangeKm >= maxLegKm) return longest[0];
  const generic = GENERIC_FLEETS.find(([maxKm]) => maxLegKm * RANGE_MARGIN <= maxKm)![1];
  return pickWeighted(generic, u);
}

/** Cruise level by stage length, nudged to the semicircular rule (odd FL eastbound, even westbound). */
export function chooseCruiseFt(distanceKm: number, bearingDeg: number, perf: Performance, u: number): number {
  const turboprop = perf.icon === 'turboprop' || perf.icon === 'light' || perf.icon === 'heli';
  let base: number;
  if (turboprop) base = distanceKm < 300 ? 16_000 : 22_000;
  else if (distanceKm < 250) base = 17_000;
  else if (distanceKm < 500) base = 26_000;
  else if (distanceKm < 1000) base = 33_000;
  else if (distanceKm < 3000) base = 35_000;
  else base = 37_000;
  const jitter = (Math.floor(u * 3) - 1) * 2000;
  let ft = Math.min(base + jitter, perf.ceilingFt - 2000);
  ft = Math.max(9000, Math.round(ft / 1000) * 1000);
  const eastbound = bearingDeg < 180;
  const odd = (ft / 1000) % 2 === 1;
  if (eastbound !== odd) ft += ft + 1000 <= perf.ceilingFt ? 1000 : -1000;
  return ft;
}

export function buildLegTable(source: SimFlightsFile, airports: AirportColumns, fleets: FleetsFile): LegTable {
  const numbers = source.numbers.split(',');
  const legStrings = source.legs.split(';');
  const flightCount = numbers.length;
  const flightAirline = new Uint16Array(flightCount);
  {
    let f = 0;
    source.counts.forEach((count, airlineIdx) => {
      for (let i = 0; i < count; i++) flightAirline[f++] = airlineIdx;
    });
  }

  const types: string[] = [];
  const typeIndex = new Map<string, number>();
  const rows: number[][] = [];

  for (let f = 0; f < flightCount; f++) {
    const airline = source.airlines[flightAirline[f]];
    const callsign = airline + numbers[f];
    const stops = legStrings[f]
      .split('.')
      .filter((token) => !token.startsWith('!'))
      .map((token) => parseInt(token, 36));
    if (stops.length < 2) continue;

    const flightSeed = hash32(callsign);
    let maxLegKm = 0;
    const legKm: number[] = [];
    for (let i = 1; i < stops.length; i++) {
      const km = haversineKm(airports.lat[stops[i - 1]], airports.lon[stops[i - 1]], airports.lat[stops[i]], airports.lon[stops[i]]);
      legKm.push(km);
      maxLegKm = Math.max(maxLegKm, km);
    }
    const type = chooseType(airline, maxLegKm, fleets, rand(flightSeed, 2));
    if (!typeIndex.has(type)) typeIndex.set(type, types.push(type) - 1);
    const perf = PERFORMANCE[type];

    // First pushback in local time at the origin (timezone approximated from longitude).
    const tz = Math.round(airports.lon[stops[0]] / 15);
    let start = (((localDepartureSeconds(rand(flightSeed, 1)) - tz * 3600) % 86_400) + 86_400) % 86_400;

    for (let leg = 0; leg < stops.length - 1; leg++) {
      const from = stops[leg];
      const to = stops[leg + 1];
      const seed = hash32(`${callsign}#${leg}`);
      const distanceKm = legKm[leg];
      const bearing = initialBearingDeg(airports.lat[from], airports.lon[from], airports.lat[to], airports.lon[to]);
      const cruiseKt = Math.round(perf.cruiseKt * (0.97 + rand(seed, 4) * 0.06));
      const requestedFt = chooseCruiseFt(distanceKm, bearing, perf, rand(seed, 3));
      const profile = buildProfile(distanceKm, requestedFt, cruiseKt, perf.climbFpm, perf.descentFpm);
      const busy = airports.size[from] >= 3;
      const taxiOut = Math.round((busy ? 12 : 7) * 60 + rand(seed, 6) * (busy ? 10 : 7) * 60);
      const taxiIn = Math.round(4 * 60 + rand(seed, 7) * 6 * 60);
      const offset = (rand(seed, 5) * 2 - 1) * Math.min(40, distanceKm * 0.015);
      const total = Math.round(taxiOut + profile.airborneSec + taxiIn);
      rows.push([
        f, leg, stops.length - 1, from, to, start, total, taxiOut, taxiIn, profile.cruiseFt, cruiseKt,
        perf.climbFpm, perf.descentFpm, distanceKm, offset, typeIndex.get(type)!, seed,
      ]);
      start += total + Math.round((35 + rand(seed, 8) * 20) * 60);
    }
  }

  const n = rows.length;
  const table: LegTable = {
    count: n,
    flight: new Int32Array(n),
    legNo: new Uint8Array(n),
    legCount: new Uint8Array(n),
    from: new Uint16Array(n),
    to: new Uint16Array(n),
    startSec: new Int32Array(n),
    totalSec: new Int32Array(n),
    taxiOutSec: new Uint16Array(n),
    taxiInSec: new Uint16Array(n),
    cruiseFt: new Uint16Array(n),
    cruiseKt: new Uint16Array(n),
    climbFpm: new Uint16Array(n),
    descentFpm: new Uint16Array(n),
    distanceKm: new Float32Array(n),
    offsetKm: new Float32Array(n),
    type: new Uint16Array(n),
    seed: new Uint32Array(n),
    flightAirline,
    flightNumber: numbers,
    airlines: source.airlines,
    types,
  };
  rows.forEach((r, i) => {
    table.flight[i] = r[0];
    table.legNo[i] = r[1];
    table.legCount[i] = r[2];
    table.from[i] = r[3];
    table.to[i] = r[4];
    table.startSec[i] = r[5];
    table.totalSec[i] = r[6];
    table.taxiOutSec[i] = r[7];
    table.taxiInSec[i] = r[8];
    table.cruiseFt[i] = r[9];
    table.cruiseKt[i] = r[10];
    table.climbFpm[i] = r[11];
    table.descentFpm[i] = r[12];
    table.distanceKm[i] = r[13];
    table.offsetKm[i] = r[14];
    table.type[i] = r[15];
    table.seed[i] = r[16];
  });
  return table;
}

/** Callsign of a leg, e.g. "UAL1". */
export function legCallsign(table: LegTable, leg: number): string {
  const flight = table.flight[leg];
  return table.airlines[table.flightAirline[flight]] + table.flightNumber[flight];
}
