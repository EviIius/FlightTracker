/**
 * Spherical-earth geodesy helpers. Accurate to ~0.3% versus WGS-84, which is far
 * below the error of ADS-B positions extrapolated over a few seconds.
 * Conventions: degrees in/out, bearings clockwise from true north, distances in km.
 */

export const EARTH_RADIUS_KM = 6371.0088;
export const KM_PER_NM = 1.852;

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

export type LatLon = readonly [lat: number, lon: number];
/** GeoJSON / deck.gl ordering. */
export type LonLat = [lon: number, lat: number];

export function normalizeLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

export function normalizeBearing(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

export function isValidLatLon(lat: unknown, lon: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * D2R;
  const dLon = (lon2 - lon1) * D2R;
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * D2R) * Math.cos(lat2 * D2R) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

export function initialBearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = lat1 * D2R;
  const p2 = lat2 * D2R;
  const dl = (lon2 - lon1) * D2R;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return normalizeBearing(Math.atan2(y, x) * R2D);
}

/** Point reached travelling `distanceKm` from a start point on a constant initial bearing (great circle). */
export function destinationPoint(
  lat: number,
  lon: number,
  bearingDeg: number,
  distanceKm: number,
): [lat: number, lon: number] {
  const d = distanceKm / EARTH_RADIUS_KM;
  const b = bearingDeg * D2R;
  const p1 = lat * D2R;
  const l1 = lon * D2R;
  const sinP2 = Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b);
  const p2 = Math.asin(Math.max(-1, Math.min(1, sinP2)));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * sinP2);
  return [p2 * R2D, normalizeLon(l2 * R2D)];
}

/** Point at `fraction` (0..1) of the way along the great circle between two points (spherical slerp). */
export function intermediatePoint(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
  fraction: number,
): [lat: number, lon: number] {
  const p1 = lat1 * D2R;
  const l1 = lon1 * D2R;
  const p2 = lat2 * D2R;
  const l2 = lon2 * D2R;
  const delta = haversineKm(lat1, lon1, lat2, lon2) / EARTH_RADIUS_KM;
  if (delta < 1e-9) return [lat1, lon1];
  const sinDelta = Math.sin(delta);
  const a = Math.sin((1 - fraction) * delta) / sinDelta;
  const b = Math.sin(fraction * delta) / sinDelta;
  const x = a * Math.cos(p1) * Math.cos(l1) + b * Math.cos(p2) * Math.cos(l2);
  const y = a * Math.cos(p1) * Math.sin(l1) + b * Math.cos(p2) * Math.sin(l2);
  const z = a * Math.sin(p1) + b * Math.sin(p2);
  return [Math.atan2(z, Math.sqrt(x * x + y * y)) * R2D, Math.atan2(y, x) * R2D];
}

/**
 * Signed cross-track distance (km) of a point from the great circle through start→end.
 * Positive means right of the path when travelling from start to end.
 */
export function crossTrackKm(
  lat: number,
  lon: number,
  startLat: number,
  startLon: number,
  endLat: number,
  endLon: number,
): number {
  const d13 = haversineKm(startLat, startLon, lat, lon) / EARTH_RADIUS_KM;
  const t13 = initialBearingDeg(startLat, startLon, lat, lon) * D2R;
  const t12 = initialBearingDeg(startLat, startLon, endLat, endLon) * D2R;
  return Math.asin(Math.max(-1, Math.min(1, Math.sin(d13) * Math.sin(t13 - t12)))) * EARTH_RADIUS_KM;
}

/** Distance (km) along the great circle start→end to the point closest to `lat/lon`. */
export function alongTrackKm(
  lat: number,
  lon: number,
  startLat: number,
  startLon: number,
  endLat: number,
  endLon: number,
): number {
  const d13 = haversineKm(startLat, startLon, lat, lon) / EARTH_RADIUS_KM;
  const dxt = crossTrackKm(lat, lon, startLat, startLon, endLat, endLon) / EARTH_RADIUS_KM;
  const cos = Math.cos(d13) / Math.max(1e-12, Math.cos(dxt));
  const along = Math.acos(Math.max(-1, Math.min(1, cos))) * EARTH_RADIUS_KM;
  // acos loses the sign: a point "behind" the start projects onto a negative distance.
  const t13 = initialBearingDeg(startLat, startLon, lat, lon);
  const t12 = initialBearingDeg(startLat, startLon, endLat, endLon);
  const diff = Math.abs(((t13 - t12 + 540) % 360) - 180);
  return diff > 90 ? -along : along;
}

/**
 * Makes a coordinate sequence continuous across the antimeridian by shifting longitudes
 * by ±360 so consecutive points never jump more than 180°. MapLibre/deck.gl draw such
 * lines correctly on both the globe and the flat map.
 */
export function unwrapLongitudes(coords: LonLat[]): LonLat[] {
  if (coords.length === 0) return coords;
  const out: LonLat[] = [[coords[0][0], coords[0][1]]];
  let offset = 0;
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1][0];
    const cur = coords[i][0];
    const delta = cur - prev;
    if (delta > 180) offset -= 360;
    else if (delta < -180) offset += 360;
    out.push([cur + offset, coords[i][1]]);
  }
  return out;
}

/** Densified great-circle polyline between two points, as continuous [lon, lat] pairs. */
export function greatCirclePath(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
  maxSegmentKm = 60,
): LonLat[] {
  const distance = haversineKm(lat1, lon1, lat2, lon2);
  const steps = Math.max(1, Math.ceil(distance / maxSegmentKm));
  const points: LonLat[] = [];
  for (let i = 0; i <= steps; i++) {
    const [lat, lon] = intermediatePoint(lat1, lon1, lat2, lon2, i / steps);
    points.push([lon, lat]);
  }
  return unwrapLongitudes(points);
}

/** Total length (km) of a lat/lon polyline. */
export function pathLengthKm(points: readonly LatLon[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineKm(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]);
  }
  return total;
}

/**
 * Shifts a continuous (unwrapped) path by whole turns so vertex `index` sits within 180° of
 * `lon`. On the flat map, deck.gl repeats layers per world copy only for coordinates inside
 * [-180, 180], so a path unwrapped from a far-away origin (Dallas → Brisbane continues to
 * -207° instead of 153°) would otherwise be drawn a whole world away from its aircraft.
 */
export function alignPath<T extends [number, number, ...number[]]>(path: T[], index: number, lon: number): T[] {
  if (!path.length) return path;
  const shift = Math.round((lon - path[Math.min(Math.max(index, 0), path.length - 1)][0]) / 360) * 360;
  return shift === 0 ? path : path.map((p) => [p[0] + shift, ...p.slice(1)] as T);
}
