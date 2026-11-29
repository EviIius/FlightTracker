import { greatCirclePath } from '../../shared/geo.ts';

/**
 * Equal Earth projection (Šavrič, Patterson & Jenny 2018): equal-area, so dense regions
 * look as dense as they are. Output is in projection units, y pointing down for SVG;
 * maps use VIEWBOX so they scale to any width without recomputing paths.
 */
const A1 = 1.340264;
const A2 = -0.081106;
const A3 = 0.000893;
const A4 = 0.003796;
const M = Math.sqrt(3) / 2;
const D2R = Math.PI / 180;

export function equalEarth(lon: number, lat: number): [number, number] {
  const l = lon * D2R;
  const t = Math.asin(M * Math.sin(lat * D2R));
  const t2 = t * t;
  const t6 = t2 * t2 * t2;
  const x = (l * Math.cos(t)) / (M * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2)));
  const y = t * (A1 + A2 * t2 + t6 * (A3 + A4 * t2));
  return [x, -y];
}

/** Bounds of the projected world: x ±2.7064, y ±1.3173. */
const HALF_W = 2.7064;
const HALF_H = 1.3173;
export const VIEWBOX = `${-HALF_W - 0.01} ${-HALF_H - 0.01} ${2 * HALF_W + 0.02} ${2 * HALF_H + 0.02}`;
export const ASPECT = HALF_W / HALF_H;

const fmt = (n: number) => n.toFixed(4);

/** The outline of the projected globe (the map's edge), as an SVG path. */
export const SPHERE = (() => {
  const points: string[] = [];
  for (let lat = -90; lat <= 90; lat += 2) points.push(equalEarth(180, lat).map(fmt).join(','));
  for (let lat = 90; lat >= -90; lat -= 2) points.push(equalEarth(-180, lat).map(fmt).join(','));
  return `M${points.join('L')}Z`;
})();

type Ring = [number, number][];
interface Geometry {
  type: 'Polygon' | 'MultiPolygon';
  coordinates: Ring[] | Ring[][];
}

/** SVG path of GeoJSON polygons (the bundled Natural Earth ocean layer). */
export function polygonsToPath(features: { geometry: Geometry }[]): string {
  const parts: string[] = [];
  for (const { geometry } of features) {
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates as Ring[]] : (geometry.coordinates as Ring[][]);
    for (const rings of polygons) {
      for (const ring of rings) {
        parts.push(`M${ring.map(([lon, lat]) => equalEarth(lon, lat).map(fmt).join(',')).join('L')}Z`);
      }
    }
  }
  return parts.join('');
}

/** A great-circle arc as an SVG path, split where it crosses the antimeridian. */
export function arcPath(lon1: number, lat1: number, lon2: number, lat2: number): string {
  const points = greatCirclePath(lat1, lon1, lat2, lon2, 250);
  let d = '';
  let prev: number | null = null;
  for (const [rawLon, lat] of points) {
    const lon = ((((rawLon + 180) % 360) + 360) % 360) - 180;
    const [x, y] = equalEarth(lon, lat);
    d += `${prev === null || Math.abs(lon - prev) > 180 ? 'M' : 'L'}${fmt(x)},${fmt(y)}`;
    prev = lon;
  }
  return d;
}

/** Many points drawn as one path of round-capped zero-length strokes (cheap dots). */
export function dotsPath(points: Iterable<[lon: number, lat: number]>): string {
  let d = '';
  for (const [lon, lat] of points) {
    const [x, y] = equalEarth(lon, lat);
    d += `M${fmt(x)},${fmt(y)}h0`;
  }
  return d;
}
