/**
 * Reference-data pipeline: acquire → validate → transform → publish.
 *
 * Produces the static datasets the app ships with (airports, airlines, aircraft types,
 * callsign→route lookup shards, the simulation schedule and a fallback basemap) plus a
 * lineage/quality report in public/data/meta.json.
 *
 *   npm run data                       # fetch sources into .cache/sources and rebuild
 *   npm run data -- --sources ../src   # reuse an existing source checkout
 *
 * Sources (all public domain / CC0, see docs/data-sources.md):
 *   - VRS standing-data (CC0)  routes, airlines, airports, model types, aircraft
 *   - OurAirports (public domain) airport size and scheduled-service flags
 *   - Natural Earth 1:110m (public domain) offline ocean fallback for the globe
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { haversineKm } from '../shared/geo.ts';
import { parseCsvRecords } from './lib/csv.ts';

const STANDING_DATA_REPO = 'https://github.com/vradarserver/standing-data';
const STANDING_DATA_COMMIT = '1e469bf57185491f1c1c7f35a8f63a83a4fe9294';
const OURAIRPORTS_URL = 'https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/airports.csv';
const NATURAL_EARTH_BASE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1]);

const ROOT = resolve(import.meta.dirname, '..');
const SOURCES = resolve(args.get('sources') ?? join(ROOT, '.cache/sources'));
const OUT = resolve(args.get('out') ?? join(ROOT, 'public/data'));

type Report = Record<string, number | string>;
const report: Record<string, Report> = {};

function log(stage: string, message: string) {
  console.log(`[${stage}] ${message}`);
}

// ─── Acquire ────────────────────────────────────────────────────────────────

async function download(url: string, target: string) {
  if (existsSync(target)) return;
  log('acquire', `GET ${url}`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} → ${response.status}`);
  writeFileSync(target, Buffer.from(await response.arrayBuffer()));
}

function git(cwd: string, ...gitArgs: string[]) {
  execFileSync('git', gitArgs, { cwd, stdio: ['ignore', 'ignore', 'inherit'] });
}

async function acquire() {
  mkdirSync(SOURCES, { recursive: true });
  const sd = join(SOURCES, 'standing-data');
  if (!existsSync(join(sd, 'routes'))) {
    log('acquire', `sparse checkout of standing-data @ ${STANDING_DATA_COMMIT.slice(0, 7)}`);
    rmSync(sd, { recursive: true, force: true });
    mkdirSync(sd, { recursive: true });
    git(sd, 'init', '-q');
    git(sd, 'remote', 'add', 'origin', STANDING_DATA_REPO);
    git(sd, 'sparse-checkout', 'set', 'routes', 'airlines', 'airports', 'model-type', 'aircraft');
    git(sd, 'fetch', '-q', '--depth', '1', '--filter=blob:none', 'origin', STANDING_DATA_COMMIT);
    git(sd, 'checkout', '-q', 'FETCH_HEAD');
  }
  await download(OURAIRPORTS_URL, join(SOURCES, 'ourairports.csv'));
  for (const name of ['ne_110m_ocean']) {
    await download(`${NATURAL_EARTH_BASE}/${name}.geojson`, join(SOURCES, `${name}.geojson`));
  }
}

function readCsvTree(dir: string): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  const walk = (path: string) => {
    for (const entry of readdirSync(path)) {
      const full = join(path, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry.endsWith('.csv')) out.push(...parseCsvRecords(readFileSync(full, 'utf8')));
    }
  };
  walk(dir);
  return out;
}

function sha256(path: string) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

// ─── Transform ──────────────────────────────────────────────────────────────

interface Airport {
  code: string;
  icao: string;
  iata: string;
  name: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
  elevFt: number;
  size: 0 | 1 | 2 | 3; // 3 large, 2 medium, 1 small, 0 unknown
  scheduled: boolean;
  /** OurAirports continent code: AF, AN, AS, EU, NA, OC, SA ('' when unknown). */
  continent: string;
}

const SIZE_BY_TYPE: Record<string, Airport['size']> = {
  large_airport: 3,
  medium_airport: 2,
  small_airport: 1,
  seaplane_base: 1,
  heliport: 1,
};

function buildAirports(): Map<string, Airport> {
  const sd = readCsvTree(join(SOURCES, 'standing-data/airports/schema-01'));
  const oa = parseCsvRecords(readFileSync(join(SOURCES, 'ourairports.csv'), 'utf8'));
  const oaByCode = new Map<string, Record<string, string>>();
  for (const row of oa) {
    for (const key of [row.icao_code, row.gps_code, row.ident]) {
      if (key && !oaByCode.has(key)) oaByCode.set(key, row);
    }
  }
  // Continent of each country by majority of its airports, for airports OurAirports can't match.
  const continentVotes = new Map<string, Map<string, number>>();
  for (const row of oa) {
    if (!row.iso_country || !row.continent) continue;
    const votes = continentVotes.get(row.iso_country) ?? new Map<string, number>();
    votes.set(row.continent, (votes.get(row.continent) ?? 0) + 1);
    continentVotes.set(row.iso_country, votes);
  }
  const continentOf = (country: string) =>
    [...(continentVotes.get(country) ?? new Map<string, number>())].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? '';

  const airports = new Map<string, Airport>();
  let dropped = 0;
  for (const row of sd) {
    const lat = Number(row.Latitude);
    const lon = Number(row.Longitude);
    if (!row.Code || !Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) {
      dropped++;
      continue;
    }
    const match = oaByCode.get(row.ICAO || row.Code) ?? oaByCode.get(row.Code);
    airports.set(row.Code, {
      code: row.Code,
      icao: row.ICAO || '',
      iata: row.IATA || match?.iata_code || '',
      name: row.Name || match?.name || row.Code,
      city: row.Location || match?.municipality || '',
      country: row.CountryISO2 || match?.iso_country || '',
      lat: Math.round(lat * 1e5) / 1e5,
      lon: Math.round(lon * 1e5) / 1e5,
      elevFt: Math.round(Number(row.AltitudeFeet) || Number(match?.elevation_ft) || 0),
      size: match ? (SIZE_BY_TYPE[match.type] ?? 0) : 0,
      scheduled: match?.scheduled_service === 'yes',
      continent: match?.continent || continentOf(row.CountryISO2 || match?.iso_country || ''),
    });
  }

  // OurAirports large/medium airports with scheduled service that standing-data lacks.
  let added = 0;
  for (const row of oa) {
    const size = SIZE_BY_TYPE[row.type];
    if (size < 2 || row.scheduled_service !== 'yes' || !row.iata_code) continue;
    const code = row.icao_code || row.gps_code || row.ident;
    if (!code || airports.has(code)) continue;
    airports.set(code, {
      code,
      icao: row.icao_code || '',
      iata: row.iata_code,
      name: row.name,
      city: row.municipality,
      country: row.iso_country,
      lat: Math.round(Number(row.latitude_deg) * 1e5) / 1e5,
      lon: Math.round(Number(row.longitude_deg) * 1e5) / 1e5,
      elevFt: Math.round(Number(row.elevation_ft) || 0),
      size,
      scheduled: true,
      continent: row.continent,
    });
    added++;
  }
  report.airports = { standingDataRows: sd.length, ourAirportsRows: oa.length, droppedInvalid: dropped, addedFromOurAirports: added };
  return airports;
}

interface RouteRow {
  callsign: string;
  prefix: string;
  number: string;
  legs: string[];
}

function buildRoutes(): RouteRow[] {
  const rows = readCsvTree(join(SOURCES, 'standing-data/routes/schema-01'));
  const routes: RouteRow[] = [];
  let dropped = 0;
  for (const row of rows) {
    const legs = (row.AirportCodes || '').split('-').filter(Boolean);
    if (!row.Callsign || !row.Code || legs.length < 2) {
      dropped++;
      continue;
    }
    routes.push({ callsign: row.Callsign, prefix: row.Code, number: row.Number, legs });
  }
  report.routes = { rows: rows.length, kept: routes.length, droppedMalformed: dropped };
  return routes;
}

function buildAirlines() {
  const rows = parseCsvRecords(readFileSync(join(SOURCES, 'standing-data/airlines/schema-01/airlines.csv'), 'utf8'));
  const airlines: Record<string, [name: string, iata: string]> = {};
  for (const row of rows) {
    const icao = row.ICAO;
    if (!/^[A-Z]{3}$/.test(icao) || airlines[icao]) continue;
    airlines[icao] = [row.Name, row.IATA || ''];
  }
  report.airlines = { rows: rows.length, withIcao: Object.keys(airlines).length };
  return airlines;
}

const PRIMARY_MANUFACTURERS = [
  'Airbus', 'Boeing', 'Embraer', 'Bombardier', 'ATR', 'De Havilland Canada', 'Cessna', 'Beechcraft',
  'Piper', 'Gulfstream', 'Dassault', 'Bell', 'Airbus Helicopters', 'Pilatus', 'COMAC', 'Sukhoi',
  'Mitsubishi', 'Saab', 'Fokker', 'McDonnell Douglas', 'Lockheed', 'Cirrus', 'Diamond', 'Learjet',
  'Textron Aviation', 'Leonardo', 'Sikorsky', 'Robinson', 'Antonov', 'Ilyushin', 'Tupolev',
];

function buildAircraftTypes() {
  const rows = readCsvTree(join(SOURCES, 'standing-data/model-type/schema-01'));
  const byCode = new Map<string, Record<string, string>[]>();
  for (const row of rows) {
    if (!row.ICAO || row.ICAO.startsWith('-')) continue;
    const list = byCode.get(row.ICAO) ?? [];
    list.push(row);
    byCode.set(row.ICAO, list);
  }
  // Prefer the active, mainstream variant: not a VIP/business conversion, shortest name.
  const VIP = /\b(BBJ\d?|ACJ|Prestige|VIP|Corporate|Challenger)\b/i;
  const rank = (row: Record<string, string>) => {
    const index = PRIMARY_MANUFACTURERS.findIndex((m) => row.Manufacturer.toLowerCase().startsWith(m.toLowerCase()));
    return (row.IsActive === '1' ? 0 : 1000) + (VIP.test(row.Model) ? 500 : 0) + (index === -1 ? 50 : index) * 10 + row.Model.length / 100;
  };
  const types: Record<string, [manufacturer: string, model: string, engines: string, engineType: string, species: string, wtc: string]> = {};
  for (const [code, list] of byCode) {
    const best = [...list].sort((a, b) => rank(a) - rank(b))[0];
    const model = best.Model.replace(/^A-(\d)/, 'A$1');
    types[code] = [best.Manufacturer, model, best.Engines, best.EngineTypeCode, best.SpeciesCode, best.WakeTurbulenceCode];
  }
  report.aircraftTypes = { rows: rows.length, uniqueCodes: Object.keys(types).length };
  return types;
}

function buildFleets() {
  const rows = readCsvTree(join(SOURCES, 'standing-data/aircraft/schema-01'));
  const fleets = new Map<string, Map<string, number>>();
  for (const row of rows) {
    if (!/^[A-Z]{3}$/.test(row.AirlineCode) || !row.ModelICAO) continue;
    const fleet = fleets.get(row.AirlineCode) ?? new Map<string, number>();
    fleet.set(row.ModelICAO, (fleet.get(row.ModelICAO) ?? 0) + 1);
    fleets.set(row.AirlineCode, fleet);
  }
  const out: Record<string, [type: string, count: number][]> = {};
  for (const [airline, fleet] of fleets) {
    const total = [...fleet.values()].reduce((a, b) => a + b, 0);
    if (total < 3) continue;
    out[airline] = [...fleet.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  }
  report.fleets = { aircraftRows: rows.length, airlinesWithFleet: Object.keys(out).length };
  return out;
}

/**
 * Approximate daily departures for large operators (2024–25, rounded). These calibrate the
 * simulation so the sky has a realistic shape; they are not authoritative schedule data.
 */
const DAILY_DEPARTURES: Record<string, number> = {
  AAL: 3000, DAL: 3300, UAL: 2600, SWA: 4000, SKW: 2300, RPA: 1100, ENY: 750, JIA: 650, PDT: 350,
  EDV: 550, ASH: 400, GJS: 250, JBU: 950, ASA: 700, QXE: 350, NKS: 650, FFT: 450, AAY: 400, SCX: 250,
  HAL: 250, FDX: 900, UPS: 700, GTI: 100, ABX: 100, ATN: 100, ACA: 650, JZA: 450, WJA: 550, WEN: 150,
  POE: 200, TSC: 100, AMX: 500, VOI: 500, VIV: 400, AVA: 550, LAN: 300, TAM: 750, LPE: 120, GLO: 700,
  AZU: 900, ARG: 300, CMP: 350, JAT: 80, SKU: 100, FBZ: 100, RYR: 3300, EZY: 1800, EJU: 450, EZS: 300,
  WZZ: 900, WMT: 200, DLH: 1000, CLH: 400, EWG: 500, AFR: 800, HOP: 200, KLM: 600, KLC: 250, BAW: 750,
  EFW: 150, VIR: 120, IBE: 500, IBS: 180, ANE: 300, VLG: 650, AEA: 300, TAP: 330, SWR: 400, AUA: 300,
  SAS: 750, NOZ: 400, NSZ: 150, FIN: 350, AEE: 250, LOT: 350, THY: 1400, PGT: 600, SXS: 300, TVF: 250,
  TRA: 300, EXS: 400, TOM: 200, TUI: 150, BEL: 250, EIN: 250, LOG: 150, ITY: 300, VOE: 300, AFL: 1000,
  SBI: 350, PBD: 250, UAE: 500, QTR: 650, ETD: 300, FDB: 300, SVA: 600, KNE: 300, ABY: 180, GFA: 150,
  OMA: 150, RJA: 120, MSR: 250, ETH: 500, KQA: 150, RAM: 250, CES: 2500, CSN: 2300, CCA: 1600,
  CHH: 900, CSZ: 600, CXA: 550, CSC: 400, CQH: 400, DKH: 250, CDG: 200, CPA: 300, HKE: 80, CAL: 250,
  EVA: 220, JAL: 900, ANA: 1000, APJ: 150, JJP: 120, SKY: 150, KAL: 450, AAR: 300, JNA: 200, JJA: 250,
  TWB: 150, SIA: 400, TGW: 200, AXM: 500, AIQ: 200, AWQ: 200, MAS: 300, THA: 250, CEB: 450, PAL: 300,
  GIA: 300, LNI: 600, BTK: 250, CTV: 150, VJC: 400, HVN: 400, IGO: 2100, AIC: 800, AXB: 350, AKJ: 400,
  SEJ: 300, QFA: 500, QLK: 450, JST: 350, VOZ: 400, ANZ: 450, RXA: 150,
};

function dailyTarget(prefix: string, candidates: number): number {
  const known = DAILY_DEPARTURES[prefix];
  if (known) return Math.min(known, candidates);
  // Unknown operators: the route table over-counts historic callsigns, so take a fraction.
  return Math.min(candidates, Math.max(1, Math.round(Math.min(220, candidates * 0.18))));
}

const BASE36 = (n: number) => n.toString(36);

function hash32(text: string): number {
  // FNV-1a — deterministic, fast, good enough for sampling.
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// ─── Publish ────────────────────────────────────────────────────────────────

function writeJson(relative: string, data: unknown) {
  const path = join(OUT, relative);
  mkdirSync(join(path, '..'), { recursive: true });
  const text = JSON.stringify(data);
  writeFileSync(path, text);
  return text.length;
}

function roundCoords(geometry: { coordinates: unknown }) {
  const round = (value: unknown): unknown =>
    Array.isArray(value)
      ? typeof value[0] === 'number'
        ? [Math.round(value[0] * 100) / 100, Math.round(value[1] * 100) / 100]
        : value.map(round)
      : value;
  return { ...geometry, coordinates: round(geometry.coordinates) };
}

function writeBasemap(name: string, output: string) {
  const geo = JSON.parse(readFileSync(join(SOURCES, `${name}.geojson`), 'utf8'));
  const features = geo.features.map((f: { geometry: { coordinates: unknown } }) => ({
    type: 'Feature',
    properties: {},
    geometry: roundCoords(f.geometry),
  }));
  return writeJson(output, { type: 'FeatureCollection', features });
}

async function main() {
  await acquire();

  const airports = buildAirports();
  const routes = buildRoutes();
  const airlines = buildAirlines();
  const types = buildAircraftTypes();
  const fleets = buildFleets();

  // Simulation candidates: every leg resolvable, plausible leg distances.
  const byPrefix = new Map<string, RouteRow[]>();
  const referenced = new Set<string>();
  let simRejected = 0;
  for (const route of routes) {
    referenced.add(route.legs[0]);
    route.legs.forEach((code) => referenced.add(code));
    const resolved = route.legs.map((code) => airports.get(code));
    const ok =
      route.legs.length <= 4 &&
      resolved.every(Boolean) &&
      resolved.every((airport, i) => {
        if (i === 0) return true;
        const prev = resolved[i - 1]!;
        const km = haversineKm(prev.lat, prev.lon, airport!.lat, airport!.lon);
        return km >= 60 && km <= 17_500;
      });
    if (!ok) {
      simRejected++;
      continue;
    }
    const list = byPrefix.get(route.prefix) ?? [];
    list.push(route);
    byPrefix.set(route.prefix, list);
  }

  // Choose the simulated day: a deterministic sample per operator, calibrated to real volumes.
  const simChosen: RouteRow[][] = [];
  const simAirlines: string[] = [];
  const traffic = new Map<string, number>();
  // Flagship (one- and two-digit) flight numbers are always kept, so e.g. UAL1 SFO→SIN exists.
  const flagship = (route: RouteRow) => (/^\d{1,2}$/.test(route.number) ? 0 : 1);
  for (const [prefix, list] of [...byPrefix.entries()].sort()) {
    const chosen = [...list]
      .sort((a, b) => flagship(a) - flagship(b) || hash32(a.callsign) - hash32(b.callsign))
      .slice(0, dailyTarget(prefix, list.length))
      .sort((a, b) => a.callsign.localeCompare(b.callsign, 'en', { numeric: true }));
    simAirlines.push(prefix);
    simChosen.push(chosen);
    for (const route of chosen) route.legs.forEach((code) => traffic.set(code, (traffic.get(code) ?? 0) + 1));
  }

  // Airports we publish: everything a route references plus large/medium scheduled airports,
  // ordered busiest-first so hubs get short indices and the map can label the top N cheaply.
  const published = [...airports.values()]
    .filter((a) => referenced.has(a.code) || (a.size >= 2 && a.scheduled))
    .sort(
      (a, b) =>
        (traffic.get(b.code) ?? 0) - (traffic.get(a.code) ?? 0) ||
        b.size - a.size ||
        a.code.localeCompare(b.code),
    );
  const airportIndex = new Map(published.map((a, i) => [a.code, i]));
  const encodeLeg = (code: string) => {
    const index = airportIndex.get(code);
    return index === undefined ? `!${code}` : BASE36(index);
  };

  // Simulation schedule, columnar: flights are grouped by operator (counts[i] flights for
  // airlines[i]); `numbers` and `legs` are parallel lists. Departure times are derived
  // deterministically at runtime, so they are not stored.
  const counts = simChosen.map((list) => list.length);
  const numbers = simChosen.flatMap((list) => list.map((r) => r.number)).join(',');
  const legs = simChosen.flatMap((list) => list.map((r) => r.legs.map(encodeLeg).join('.'))).join(';');

  // Callsign → route shards for live-data enrichment. Large operators are split by the first
  // character of the flight number so no lookup downloads more than ~100 KB.
  const shards = new Map<string, Map<string, string>>();
  for (const route of routes) {
    if (!/^[A-Z0-9]{2,4}$/.test(route.prefix)) continue;
    const shard = shards.get(route.prefix) ?? new Map<string, string>();
    shard.set(route.number, route.legs.map(encodeLeg).join('.'));
    shards.set(route.prefix, shard);
  }
  rmSync(join(OUT, 'routes'), { recursive: true, force: true });
  let shardBytes = 0;
  const shardIndex: Record<string, 0 | 1> = {};
  for (const [prefix, shard] of shards) {
    if (shard.size <= 4000) {
      shardIndex[prefix] = 0;
      shardBytes += writeJson(`routes/${prefix}.json`, Object.fromEntries(shard));
      continue;
    }
    shardIndex[prefix] = 1;
    const parts = new Map<string, Record<string, string>>();
    for (const [number, value] of shard) {
      const key = number[0].toUpperCase();
      const part = parts.get(key) ?? {};
      part[number] = value;
      parts.set(key, part);
    }
    for (const [key, part] of parts) shardBytes += writeJson(`routes/${prefix}/${key}.json`, part);
  }
  shardBytes += writeJson('routes/index.json', shardIndex);

  const sizes = {
    airportsBytes: writeJson('airports.json', {
      fields: ['code', 'icao', 'iata', 'name', 'city', 'country', 'lat', 'lon', 'elevFt', 'size', 'continent'],
      rows: published.map((a) => [a.code, a.icao, a.iata, a.name, a.city, a.country, a.lat, a.lon, a.elevFt, a.size, a.continent]),
    }),
    airlinesBytes: writeJson('airlines.json', airlines),
    aircraftTypesBytes: writeJson('aircraft-types.json', types),
    simFlightsBytes: writeJson('sim/flights.json', { airlines: simAirlines, counts, numbers, legs }),
    simFleetsBytes: writeJson('sim/fleets.json', fleets),
    oceanBytes: writeBasemap('ne_110m_ocean', 'basemap/ocean.json'),
    routeShardBytes: shardBytes,
  };

  report.simulation = {
    candidateRoutes: routes.length - simRejected,
    rejectedRoutes: simRejected,
    operators: simAirlines.length,
    dailyFlights: counts.reduce((a, b) => a + b, 0),
  };
  report.publish = { airports: published.length, routeOperators: shards.size, ...sizes };

  writeJson('meta.json', {
    generatedAt: new Date().toISOString(),
    lineage: {
      standingData: { repo: STANDING_DATA_REPO, commit: STANDING_DATA_COMMIT, license: 'CC0-1.0' },
      ourAirports: { url: OURAIRPORTS_URL, sha256: sha256(join(SOURCES, 'ourairports.csv')), license: 'Public domain' },
      naturalEarth: { url: NATURAL_EARTH_BASE, license: 'Public domain' },
    },
    report,
  });

  for (const [stage, values] of Object.entries(report)) {
    log(stage, Object.entries(values).map(([k, v]) => `${k}=${typeof v === 'number' ? v.toLocaleString('en-US') : v}`).join('  '));
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
