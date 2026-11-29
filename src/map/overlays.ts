import type { FeatureCollection, MultiLineString } from 'geojson';
import type { LonLat } from '../../shared/geo.ts';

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
