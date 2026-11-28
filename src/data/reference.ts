import { TYPE_NAMES } from '../domain/aircraftClass.ts';
import type { AirportColumns } from '../sim/schedule.ts';

/** Static reference data built by scripts/build-data.ts and served from /data. */

export interface Airport {
  index: number;
  code: string;
  icao: string;
  iata: string;
  name: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
  elevFt: number;
  /** 3 large, 2 medium, 1 small, 0 unknown. */
  size: number;
}

export interface Airline {
  icao: string;
  name: string;
  iata: string;
}

export interface AircraftType {
  code: string;
  manufacturer: string;
  model: string;
  engines: string;
  engineType: string;
  species: string;
  wtc: string;
}

export interface ReferenceData {
  airports: Airport[];
  airportByCode: Map<string, Airport>;
  airportByIata: Map<string, Airport>;
  airportColumns: AirportColumns;
  airlines: Map<string, Airline>;
  /** IATA designator → ICAO codes (several airlines can share an IATA code over time). */
  airlinesByIata: Map<string, string[]>;
  types: Map<string, AircraftType>;
  meta: DataMeta;
}

export interface DataMeta {
  generatedAt: string;
  lineage: Record<string, { license: string; repo?: string; commit?: string; url?: string }>;
  report: Record<string, Record<string, number | string>>;
}

/**
 * Absolute URL of a published data file. Absolute because some readers (MapLibre's and
 * our own workers) resolve relative URLs against their script, not the page, which
 * matters when the site is built with a relative base (BASE_PATH=./).
 */
export const dataBase = () =>
  new URL(import.meta.env.BASE_URL, typeof document === 'undefined' ? self.location.href : document.baseURI).href;
export const dataUrl = (path: string) => `${dataBase()}data/${path}`;

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(dataUrl(path));
  if (!response.ok) throw new Error(`Failed to load ${path} (HTTP ${response.status})`);
  return (await response.json()) as T;
}

type AirportRow = [string, string, string, string, string, string, number, number, number, number];

let pending: Promise<ReferenceData> | null = null;

export function loadReference(): Promise<ReferenceData> {
  pending ??= (async () => {
    const [airportFile, airlineFile, typeFile, meta] = await Promise.all([
      getJson<{ rows: AirportRow[] }>('airports.json'),
      getJson<Record<string, [string, string]>>('airlines.json'),
      getJson<Record<string, [string, string, string, string, string, string]>>('aircraft-types.json'),
      getJson<DataMeta>('meta.json'),
    ]);

    const airports: Airport[] = airportFile.rows.map((r, index) => ({
      index,
      code: r[0],
      icao: r[1],
      iata: r[2],
      name: r[3],
      city: r[4],
      country: r[5],
      lat: r[6],
      lon: r[7],
      elevFt: r[8],
      size: r[9],
    }));
    const airportByCode = new Map(airports.map((a) => [a.code, a]));
    const airportByIata = new Map<string, Airport>();
    for (const a of airports) if (a.iata && !airportByIata.has(a.iata)) airportByIata.set(a.iata, a);

    const airlines = new Map<string, Airline>();
    const airlinesByIata = new Map<string, string[]>();
    for (const [icao, [name, iata]] of Object.entries(airlineFile)) {
      airlines.set(icao, { icao, name, iata });
      if (iata) airlinesByIata.set(iata, [...(airlinesByIata.get(iata) ?? []), icao]);
    }

    const types = new Map<string, AircraftType>();
    for (const [code, [manufacturer, model, engines, engineType, species, wtc]] of Object.entries(typeFile)) {
      types.set(code, { code, manufacturer, model, engines, engineType, species, wtc });
    }

    return {
      airports,
      airportByCode,
      airportByIata,
      airportColumns: {
        code: airports.map((a) => a.code),
        lat: Float64Array.from(airports, (a) => a.lat),
        lon: Float64Array.from(airports, (a) => a.lon),
        elevFt: Float32Array.from(airports, (a) => a.elevFt),
        size: Uint8Array.from(airports, (a) => a.size),
      },
      airlines,
      airlinesByIata,
      types,
      meta,
    };
  })();
  pending.catch(() => {
    pending = null;
  });
  return pending;
}

/** Airline for an ICAO-style callsign ("BAW123" → British Airways), if the prefix is known. */
export function airlineForCallsign(ref: ReferenceData, callsign: string | null): Airline | null {
  const prefix = callsign?.match(/^([A-Z]{3})\d/)?.[1];
  return prefix ? (ref.airlines.get(prefix) ?? null) : null;
}

/** Marketing flight number ("UAL123" → "UA 123") when the airline has an IATA code and a numeric flight. */
export function flightNumberFor(ref: ReferenceData, callsign: string | null): string | null {
  const match = callsign?.match(/^([A-Z]{3})(\d{1,4})$/);
  if (!match) return null;
  const iata = ref.airlines.get(match[1])?.iata;
  return iata ? `${iata} ${match[2]}` : null;
}

/** Human-readable aircraft model, e.g. "Boeing 787-9". */
export function describeType(ref: ReferenceData, code: string | null): string | null {
  if (!code) return null;
  if (TYPE_NAMES[code]) return TYPE_NAMES[code];
  const type = ref.types.get(code);
  if (!type) return code;
  const model = type.model.replace(new RegExp(`^${type.manufacturer}\\s+`, 'i'), '');
  return `${type.manufacturer} ${model}`.replace(/\s+/g, ' ').trim();
}
