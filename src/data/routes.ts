import { alongTrackKm, crossTrackKm, haversineKm } from '../../shared/geo.ts';
import { dataUrl, type Airport, type ReferenceData } from './reference.ts';

/**
 * Callsign → route enrichment for live aircraft.
 *
 * Route databases map a callsign to the airports it *usually* serves; airlines reuse
 * callsigns, so a match is only a hypothesis. We test it against the aircraft's actual
 * position (cross-track distance from the great circle) and label the result, rather
 * than presenting a guess as fact.
 */

export type RouteConfidence = 'confirmed' | 'plausible' | 'unlikely';

export interface RouteMatch {
  callsign: string;
  airports: (Airport | { code: string; unresolved: true })[];
  /** Index of the leg the aircraft is most likely flying (0-based). */
  legIndex: number;
  confidence: RouteConfidence;
  /** Distance of the aircraft from that leg's great circle, km. */
  offTrackKm: number | null;
  source: 'route database' | 'simulation';
}

const shardCache = new Map<string, Promise<Record<string, string> | null>>();
let indexPromise: Promise<Record<string, 0 | 1>> | null = null;

function fetchShard(path: string) {
  let pending = shardCache.get(path);
  if (!pending) {
    pending = fetch(dataUrl(path))
      .then((r) => (r.ok ? (r.json() as Promise<Record<string, string>>) : null))
      .catch(() => null);
    shardCache.set(path, pending);
  }
  return pending;
}

export function parseCallsign(callsign: string | null): { prefix: string; number: string } | null {
  const match = callsign?.trim().toUpperCase().match(/^([A-Z]{3})([0-9][0-9A-Z]{0,4})$/);
  return match ? { prefix: match[1], number: match[2] } : null;
}

export async function lookupRouteCodes(callsign: string): Promise<string[] | null> {
  const parsed = parseCallsign(callsign);
  if (!parsed) return null;
  indexPromise ??= fetch(dataUrl('routes/index.json'))
    .then((r) => (r.ok ? (r.json() as Promise<Record<string, 0 | 1>>) : {}))
    .catch(() => ({}));
  const index = await indexPromise;
  if (!(parsed.prefix in index)) return null;
  const path =
    index[parsed.prefix] === 1 ? `routes/${parsed.prefix}/${parsed.number[0]}.json` : `routes/${parsed.prefix}.json`;
  const shard = await fetchShard(path);
  const encoded = shard?.[parsed.number];
  return encoded ? encoded.split('.') : null;
}

export function decodeLegs(ref: ReferenceData, tokens: string[]): RouteMatch['airports'] {
  return tokens.map((token) => {
    if (token.startsWith('!')) return { code: token.slice(1), unresolved: true as const };
    return ref.airports[parseInt(token, 36)] ?? { code: token, unresolved: true as const };
  });
}

const isAirport = (a: RouteMatch['airports'][number]): a is Airport => !('unresolved' in a);

/** Picks the leg that best explains the aircraft's position and grades the match. */
export function assessRoute(
  airports: RouteMatch['airports'],
  lat: number,
  lon: number,
): Pick<RouteMatch, 'legIndex' | 'confidence' | 'offTrackKm'> {
  let best = { legIndex: 0, offTrackKm: Infinity, inside: false };
  for (let i = 0; i < airports.length - 1; i++) {
    const a = airports[i];
    const b = airports[i + 1];
    if (!isAirport(a) || !isAirport(b)) continue;
    const length = haversineKm(a.lat, a.lon, b.lat, b.lon);
    const along = alongTrackKm(lat, lon, a.lat, a.lon, b.lat, b.lon);
    const off = Math.abs(crossTrackKm(lat, lon, a.lat, a.lon, b.lat, b.lon));
    const inside = along > -80 && along < length + 80;
    if ((inside && !best.inside) || (inside === best.inside && off < best.offTrackKm)) {
      best = { legIndex: i, offTrackKm: off, inside };
    }
  }
  if (!Number.isFinite(best.offTrackKm)) return { legIndex: 0, confidence: 'unlikely', offTrackKm: null };
  const a = airports[best.legIndex] as Airport;
  const b = airports[best.legIndex + 1] as Airport;
  const length = haversineKm(a.lat, a.lon, b.lat, b.lon);
  const tolerance = Math.max(60, length * 0.08);
  const confidence: RouteConfidence = best.inside && best.offTrackKm <= tolerance ? 'plausible' : 'unlikely';
  return { legIndex: best.legIndex, confidence, offTrackKm: Math.round(best.offTrackKm) };
}

export async function matchRoute(
  ref: ReferenceData,
  callsign: string | null,
  lat: number,
  lon: number,
): Promise<RouteMatch | null> {
  if (!callsign) return null;
  const tokens = await lookupRouteCodes(callsign);
  if (!tokens || tokens.length < 2) return null;
  const airports = decodeLegs(ref, tokens);
  return { callsign, airports, source: 'route database', ...assessRoute(airports, lat, lon) };
}
