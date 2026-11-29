import { useMemo } from 'react';
import type { Insights } from '../../shared/insights.ts';
import { C } from './charts.tsx';
import { arcPath, ASPECT, dotsPath, equalEarth, SPHERE, VIEWBOX } from './projection.ts';

const [VX, VY, VW, VH] = VIEWBOX.split(' ').map(Number);
/** Position of a lon/lat as a percentage of the map box, for HTML labels over the SVG. */
const percent = (lon: number, lat: number) => {
  const [x, y] = equalEarth(lon, lat);
  return { left: `${((x - VX) / VW) * 100}%`, top: `${((y - VY) / VH) * 100}%` };
};

function Basemap({ ocean }: { ocean: string }) {
  return (
    <>
      <path d={SPHERE} className="map-land" />
      <path d={ocean} className="map-ocean" />
      <path d={SPHERE} className="map-edge" vectorEffect="non-scaling-stroke" />
    </>
  );
}

/** The hero: the busiest direct connections as great-circle arcs. */
export function RouteMap({ data, ocean, labels = 12 }: { data: Insights; ocean: string; labels?: number }) {
  const { airports, connections } = data;
  const layers = useMemo(() => {
    // Three weights by quantile of how many callsign routes fly the connection.
    const sorted = connections.map((c) => c[2]).sort((a, b) => a - b);
    const q = (p: number) => sorted[Math.floor(p * (sorted.length - 1))];
    const cuts = [q(0.6), q(0.9)];
    const paths = ['', '', ''];
    for (const [a, b, w] of connections) {
      const k = w > cuts[1] ? 2 : w > cuts[0] ? 1 : 0;
      paths[k] += arcPath(airports.lon[a], airports.lat[a], airports.lon[b], airports.lat[b]);
    }
    return paths;
  }, [airports, connections]);
  const dots = useMemo(() => dotsPath(airports.lon.map((lon, i) => [lon, airports.lat[i]] as [number, number])), [airports]);
  // Label the busiest airports: two per region first, so every continent gets labels, then
  // the busiest of the rest, always skipping any too close to one already labelled.
  const labelled = useMemo(() => {
    const chosen: { i: number; x: number; y: number }[] = [];
    const perRegion = new Map<string, number>();
    for (const quota of [2, Infinity]) {
      for (let i = 0; i < airports.code.length && chosen.length < labels; i++) {
        const region = airports.region[i];
        if ((perRegion.get(region) ?? 0) >= quota || chosen.some((c) => c.i === i)) continue;
        const [x, y] = equalEarth(airports.lon[i], airports.lat[i]);
        if (chosen.some((c) => Math.abs(c.x - x) < 0.36 && Math.abs(c.y - y) < 0.12)) continue;
        chosen.push({ i, x, y });
        perRegion.set(region, (perRegion.get(region) ?? 0) + 1);
      }
    }
    return chosen.map((c) => c.i);
  }, [airports, labels]);

  return (
    <div className="map-wrap" style={{ aspectRatio: `${ASPECT}` }}>
      <svg viewBox={VIEWBOX} className="map" role="img" aria-label={`World map of the ${connections.length.toLocaleString('en-US')} busiest direct connections between airports.`}>
        <Basemap ocean={ocean} />
        <path d={dots} className="map-airports" vectorEffect="non-scaling-stroke" />
        <g className="map-arcs">
          {layers.map((d, k) => (
            <path
              key={k}
              d={d}
              fill="none"
              stroke={C.series1}
              strokeOpacity={[0.16, 0.32, 0.6][k]}
              strokeWidth={[0.6, 0.9, 1.3][k]}
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </g>
      </svg>
      {labelled.map((i) => (
        <span key={airports.code[i]} className="map-label" style={percent(airports.lon[i], airports.lat[i])} aria-hidden>
          {airports.code[i]}
        </span>
      ))}
    </div>
  );
}

/** One small multiple: every airport faint, this bloc's airports in the series colour. */
export function BlocMap({ data, ocean, bloc }: { data: Insights; ocean: string; bloc: number }) {
  const { airports } = data;
  const [members, others] = useMemo(() => {
    const inside: [number, number][] = [];
    const outside: [number, number][] = [];
    airports.community.forEach((c, i) => (c === bloc ? inside : outside).push([airports.lon[i], airports.lat[i]]));
    return [dotsPath(inside), dotsPath(outside)];
  }, [airports, bloc]);
  return (
    <div className="map-wrap" style={{ aspectRatio: `${ASPECT}` }}>
      <svg viewBox={VIEWBOX} className="map" aria-hidden>
        <Basemap ocean={ocean} />
        <path d={others} className="map-context" vectorEffect="non-scaling-stroke" />
        <path d={members} className="map-members" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}
