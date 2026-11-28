import type { Feature, FeatureCollection, MultiLineString, Polygon } from 'geojson';
import { destinationPoint, unwrapLongitudes, type LonLat } from '../../shared/geo.ts';

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;
const KM_PER_DEGREE = 111.195;

/** Subsolar point (where the sun is overhead) for a UTC instant, ±0.5° accuracy. */
export function subsolarPoint(date: Date): [lat: number, lon: number] {
  const jd = date.getTime() / 86_400_000 + 2_440_587.5;
  const n = jd - 2_451_545.0;
  const L = (280.46 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * D2R;
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D2R;
  const epsilon = (23.439 - 0.0000004 * n) * D2R;
  const declination = Math.asin(Math.sin(epsilon) * Math.sin(lambda)) * R2D;
  const rightAscension = Math.atan2(Math.cos(epsilon) * Math.sin(lambda), Math.cos(lambda)) * R2D;
  const gmst = (280.46061837 + 360.98564736629 * n) % 360;
  let lon = rightAscension - gmst;
  lon = ((((lon + 180) % 360) + 360) % 360) - 180;
  return [declination, lon];
}

/** Ring of points `radiusDeg` away from a center, closed through the pole it encloses. */
function capPolygon(centerLat: number, centerLon: number, radiusDeg: number): Polygon {
  const ring: LonLat[] = [];
  for (let b = 0; b <= 360; b += 2) {
    const [lat, lon] = destinationPoint(centerLat, centerLon, b, radiusDeg * KM_PER_DEGREE);
    ring.push([lon, lat]);
  }
  const unwrapped = unwrapLongitudes(ring);
  const span = unwrapped[unwrapped.length - 1][0] - unwrapped[0][0];
  if (Math.abs(span) > 180) {
    // The cap wraps around a pole: close the outline along that pole's latitude.
    const poleLat = centerLat > 0 ? 90 : -90;
    const first = unwrapped[0];
    const last = unwrapped[unwrapped.length - 1];
    unwrapped.push([last[0], poleLat], [first[0], poleLat], first);
  }
  // geojson-vt wraps coordinates beyond ±180 into adjacent world copies, so the
  // unwrapped ring renders correctly across the antimeridian.
  return { type: 'Polygon', coordinates: [unwrapped] };
}

/** Night side of the earth as three nested caps (civil, nautical, astronomical twilight). */
export function nightBands(date = new Date()): FeatureCollection<Polygon> {
  const [sunLat, sunLon] = subsolarPoint(date);
  const antiLat = -sunLat;
  const antiLon = sunLon > 0 ? sunLon - 180 : sunLon + 180;
  const features: Feature<Polygon>[] = [90, 84, 78].map((radius, band) => ({
    type: 'Feature',
    properties: { band },
    geometry: capPolygon(antiLat, antiLon, radius),
  }));
  return { type: 'FeatureCollection', features };
}

/** Lat/lon grid every 15°, drawn faintly at low zoom like an instrument overlay. */
export function graticule(step = 15): FeatureCollection<MultiLineString> {
  const lines: LonLat[][] = [];
  for (let lon = -180; lon < 180; lon += step) {
    const line: LonLat[] = [];
    for (let lat = -80; lat <= 80; lat += 2) line.push([lon, lat]);
    lines.push(line);
  }
  for (let lat = -75; lat <= 75; lat += step) {
    const line: LonLat[] = [];
    for (let lon = -180; lon <= 180; lon += 2) line.push([lon, lat]);
    lines.push(line);
  }
  return {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: lines } }],
  };
}
