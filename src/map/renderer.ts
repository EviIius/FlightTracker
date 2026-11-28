import { PathStyleExtension } from '@deck.gl/extensions';
import type { Layer, PickingInfo } from '@deck.gl/core';
import { IconLayer, PathLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import type { MapLibreOverlay } from '@deck.gl/maplibre';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { alignPath, greatCirclePath, unwrapLongitudes, type LonLat } from '../../shared/geo.ts';
import type { IconClass } from '../domain/aircraftClass.ts';
import { altitudeColor, writeAltitudeColor } from '../domain/altitudeColor.ts';
import { simulation } from '../data/feed.ts';
import type { ReferenceData } from '../data/reference.ts';
import { simNow, useApp, trafficNow, type Filters } from '../data/store.ts';
import { FLAG_EMERGENCY, FLAG_GROUND, ICON_CLASSES, traffic } from '../data/traffic.ts';
import { legProfile, sampleLeg, secondsIntoLeg } from '../sim/engine.ts';
import { getIconAtlas, ICON_SCALE } from './icons.ts';
import { mapControl } from './mapControl.ts';

/** Per-icon-class instance buffers, double-buffered so deck.gl sees a new array each update. */
interface ClassBuffer {
  cls: IconClass;
  n: number;
  idx: Int32Array;
  pos: [Float32Array, Float32Array];
  flip: 0 | 1;
  angle: Float32Array;
  color: Uint8Array;
}

const HALO_COLOR: [number, number, number, number] = [2, 8, 18, 215];
const SELECT_RING: [number, number, number, number] = [79, 214, 245, 255];
const ROUTE_COLOR: [number, number, number, number] = [244, 95, 216, 235];
const ROUTE_FADED: [number, number, number, number] = [244, 95, 216, 110];
const LABEL_MIN_ZOOM = 7.5;
const MAX_LABELS = 350;
const EARTH_CIRCUMFERENCE_M = 40_075_016.686;
const MAX_SPEED_MPS = 280;

/**
 * Aircraft are drawn at their real altitude (plus a floor). Besides being truthful when
 * the map is pitched, it keeps flat icons off the globe's surface, where they'd z-fight.
 */
function heightMeters(altFt: number) {
  return (altFt === altFt ? Math.max(0, altFt) : 0) * 0.3048 + 1500;
}

/**
 * deck.gl angles are counter-clockwise from the icon's up. Icons lie flat on the map
 * (`billboard: false`) so they stay aligned with true north anywhere on the globe; deck's
 * globe view orients flat textures upside down relative to its mercator view, hence the
 * extra 180° there.
 */
export function iconAngle(trackDeg: number, globe: boolean) {
  if (!(trackDeg === trackDeg)) return 0;
  return globe ? 180 - trackDeg : -trackDeg;
}

function iconSizeForZoom(zoom: number) {
  // ~8 px on the globe, ~26 px over an airport.
  return Math.min(30, Math.max(7, 4.5 + zoom * 2.2));
}

type P3 = [lon: number, lat: number, z: number];

interface SelectionGeometry {
  id: string;
  /** Path already flown (altitude-colored, drawn at altitude). */
  flown: { path: P3[]; colors: [number, number, number, number][] } | null;
  /** Remaining planned or projected route (magenta, dashed). */
  remaining: P3[] | null;
  /** Other legs of a multi-stop flight / origin→aircraft guide (faded). */
  context: P3[][];
  endpoints: { position: P3; label: string; role: 'origin' | 'destination' }[];
  builtAt: number;
  version: number;
}

const GROUND_Z = 1500;

/**
 * Overlays test against the globe's depth (so the far side stays hidden) but never write
 * depth themselves: draw order decides overlap, which avoids z-fighting between an icon,
 * its halo and neighbours flying at the same level.
 */
const OVERLAY_PARAMETERS = { depthWriteEnabled: false, depthCompare: 'less-equal' } as const;
const lift = (path: LonLat[], z = GROUND_Z): P3[] => path.map(([lon, lat]) => [lon, lat, z]);

export class TrafficRenderer {
  private readonly buffers: ClassBuffer[];
  private readonly atlas = getIconAtlas();
  private raf = 0;
  private visibleVersion = -1;
  private filterKey = '';
  private lastPositionUpdate = 0;
  private needsLayers = true;
  private selection: SelectionGeometry | null = null;
  private labelFontReady = false;
  private unsubscribe: () => void;
  private reference: ReferenceData | null = null;
  private hoverThrottle = 0;

  private readonly map: MapLibreMap;
  private readonly overlay: MapLibreOverlay;

  constructor(map: MapLibreMap, overlay: MapLibreOverlay) {
    this.map = map;
    this.overlay = overlay;
    this.buffers = ICON_CLASSES.map((cls) => ({
      cls,
      n: 0,
      idx: new Int32Array(0),
      pos: [new Float32Array(0), new Float32Array(0)],
      flip: 0,
      angle: new Float32Array(0),
      color: new Uint8Array(0),
    }));
    this.unsubscribe = useApp.subscribe((state, prev) => {
      if (state.filters !== prev.filters || state.selectedId !== prev.selectedId || state.selectedRoute !== prev.selectedRoute) {
        this.filterKey = '';
        if (state.selectedId !== prev.selectedId || state.selectedRoute !== prev.selectedRoute) this.selection = null;
        this.needsLayers = true;
      }
      if (state.layers !== prev.layers || state.hoveredId !== prev.hoveredId) this.needsLayers = true;
      if (state.projection !== prev.projection) {
        this.filterKey = '';
        this.needsLayers = true;
      }
    });
    void document.fonts?.load('600 12px "B612"').then(() => {
      this.labelFontReady = true;
      this.needsLayers = true;
    });
    this.map.on('move', () => (this.needsLayers = true));
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  setReference(ref: ReferenceData) {
    this.reference = ref;
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.unsubscribe();
  }

  private loop() {
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const state = useApp.getState();
    const zoom = this.map.getZoom();
    const center = this.map.getCenter();

    // Only re-extrapolate positions when motion would be visible at this zoom level.
    const metersPerPixel = (EARTH_CIRCUMFERENCE_M * Math.cos((center.lat * Math.PI) / 180)) / (512 * 2 ** zoom);
    const pixelsPerSecond = (MAX_SPEED_MPS * Math.max(1, state.clock.speed)) / metersPerPixel;
    const due = (now - this.lastPositionUpdate) / 1000 >= 0.35 / Math.max(1e-3, pixelsPerSecond);
    const dataChanged = traffic.version !== this.visibleVersion;
    const following = state.follow && state.selectedId !== null;

    if (dataChanged || due || following || this.needsLayers) {
      traffic.predict(trafficNow());
      if (dataChanged || this.filterKey === '') this.rebuildVisibility(state.filters, state.selectedId);
      this.writePositions();
      this.lastPositionUpdate = now;
      if (following) this.follow(state.selectedId!);
      this.overlay.setProps({ layers: this.layers(zoom) });
      this.needsLayers = false;
    }
  }

  private follow(id: string) {
    const i = traffic.get(id);
    // Don't fight a camera animation (fly-to) that is already in progress.
    if (i < 0 || mapControl.flying) return;
    this.map.jumpTo({ center: [traffic.dispLon[i], traffic.dispLat[i]] });
  }

  private rebuildVisibility(filters: Filters, selectedId: string | null) {
    this.visibleVersion = traffic.version;
    this.filterKey = 'built';
    const counts = new Array(ICON_CLASSES.length).fill(0);
    const assign = new Int8Array(traffic.count).fill(-1);
    const maxAlt = filters.altMaxFt >= 50_000 ? Infinity : filters.altMaxFt;
    const globe = useApp.getState().projection === 'globe';
    const selectedIndex = selectedId ? traffic.get(selectedId) : -1;

    for (let i = 0; i < traffic.count; i++) {
      if (i === selectedIndex) continue; // drawn by the selection layer
      const flags = traffic.flags[i];
      const ground = (flags & FLAG_GROUND) !== 0;
      if (ground && !filters.showGround) continue;
      if (filters.emergencyOnly && (flags & FLAG_EMERGENCY) === 0) continue;
      const alt = traffic.alt[i];
      if (!ground && alt === alt && (alt < filters.altMinFt || alt > maxAlt)) continue;
      const cls = traffic.icon[i];
      if (!filters.classes[ICON_CLASSES[cls]]) continue;
      if (filters.airline && !traffic.callsign[i]?.startsWith(filters.airline)) continue;
      assign[i] = cls;
      counts[cls]++;
    }

    this.buffers.forEach((b, c) => {
      const n = counts[c];
      if (b.idx.length < n) {
        const cap = Math.ceil(n * 1.25) + 16;
        b.idx = new Int32Array(cap);
        b.pos = [new Float32Array(cap * 3), new Float32Array(cap * 3)];
        b.angle = new Float32Array(cap);
        b.color = new Uint8Array(cap * 4);
      }
      b.n = 0;
    });
    for (let i = 0; i < traffic.count; i++) {
      const c = assign[i];
      if (c < 0) continue;
      const b = this.buffers[c];
      const k = b.n++;
      b.idx[k] = i;
      const trk = traffic.trk[i];
      b.angle[k] = iconAngle(trk, globe);
      writeAltitudeColor(traffic.alt[i], (traffic.flags[i] & FLAG_GROUND) !== 0, b.color, k * 4);
    }
    const app = useApp.getState();
    const visible = counts.reduce((a, b) => a + b, 0);
    if (app.visibleCount !== visible) app.set({ visibleCount: visible });
  }

  private writePositions() {
    for (const b of this.buffers) {
      b.flip = b.flip === 0 ? 1 : 0;
      const pos = b.pos[b.flip];
      for (let k = 0; k < b.n; k++) {
        const i = b.idx[k];
        pos[k * 3] = traffic.dispLon[i];
        pos[k * 3 + 1] = traffic.dispLat[i];
        pos[k * 3 + 2] = heightMeters(traffic.alt[i]);
      }
    }
  }

  private pickIndex(info: PickingInfo): number {
    const layerId = info.layer?.id ?? '';
    if (layerId.startsWith('selected')) {
      const id = useApp.getState().selectedId;
      return id ? traffic.get(id) : -1;
    }
    const cls = layerId.replace(/^ac-/, '').replace(/-halo$/, '');
    const b = this.buffers.find((buffer) => buffer.cls === cls);
    if (!b || info.index < 0 || info.index >= b.n) return -1;
    return b.idx[info.index];
  }

  onHover = (info: PickingInfo) => {
    const now = performance.now();
    if (now - this.hoverThrottle < 30) return;
    this.hoverThrottle = now;
    const i = info.picked ? this.pickIndex(info) : -1;
    const id = i >= 0 ? traffic.ids[i] : null;
    const app = useApp.getState();
    if (app.hoveredId !== id || (id && (app.hoverPoint?.[0] !== info.x || app.hoverPoint?.[1] !== info.y))) {
      app.set({ hoveredId: id, hoverPoint: id ? [info.x, info.y] : null });
    }
  };

  onClick = (info: PickingInfo) => {
    const i = info.picked ? this.pickIndex(info) : -1;
    useApp.getState().select(i >= 0 ? traffic.ids[i] : null);
    return i >= 0;
  };

  private buildSelection(id: string): SelectionGeometry | null {
    const i = traffic.get(id);
    if (i < 0) return null;
    const app = useApp.getState();
    const route = app.selectedRoute;
    const current: P3 = [traffic.dispLon[i], traffic.dispLat[i], heightMeters(traffic.alt[i])];
    const geometry: SelectionGeometry = {
      id,
      flown: null,
      remaining: null,
      context: [],
      endpoints: [],
      builtAt: performance.now(),
      version: traffic.version,
    };

    const leg = traffic.leg[i];
    const table = simulation.table;
    if (leg >= 0 && table && this.reference) {
      // Simulation: the whole planned leg is known exactly.
      const points = sampleLeg(table, this.reference.airportColumns, leg, legProfile(table, leg), 200);
      // Split the planned path where the aircraft is now (by time flown, not by proximity,
      // so the line never overshoots the aircraft when samples are far apart).
      const airborne = secondsIntoLeg(table, leg, simNow()) - table.taxiOutSec[leg];
      let split = 0;
      while (split < points.length - 1 && points[split + 1].t <= airborne) split++;
      const path: P3[] = alignPath(
        unwrapLongitudes(points.map((p) => [p.lon, p.lat] as LonLat)).map(([lon, lat], k): P3 => [lon, lat, heightMeters(points[k].altFt)]),
        split,
        current[0],
      );
      const here: P3 = [nearLon(current[0], path[split][0]), current[1], current[2]];
      geometry.flown = {
        path: [...path.slice(0, split + 1), here],
        colors: [...points.slice(0, split + 1).map((p) => altitudeColor(p.altFt)), altitudeColor(traffic.alt[i])],
      };
      geometry.remaining = [here, ...path.slice(split + 1)];
    } else {
      // Live: draw what was actually observed, then the projected route if one matched.
      const trail = traffic.trails.get(id) ?? [];
      const flat: LonLat[] = [];
      const heights: number[] = [];
      const colors: [number, number, number, number][] = [];
      for (let k = 0; k + 3 < trail.length; k += 4) {
        flat.push([trail[k + 1], trail[k]]);
        heights.push(heightMeters(trail[k + 2]));
        colors.push(altitudeColor(trail[k + 2]));
      }
      flat.push([current[0], current[1]]);
      heights.push(current[2]);
      colors.push(altitudeColor(traffic.alt[i], (traffic.flags[i] & FLAG_GROUND) !== 0));
      if (flat.length > 1) {
        const path = unwrapLongitudes(flat).map(([lon, lat], k): P3 => [lon, lat, heights[k]]);
        geometry.flown = { path: alignPath(path, path.length - 1, current[0]), colors };
      }
    }

    if (route) {
      const stops = route.airports.filter((a): a is Exclude<typeof a, { unresolved: true }> => !('unresolved' in a));
      const legIndex = Math.min(route.legIndex, stops.length - 2);
      const origin = stops[legIndex];
      const destination = stops[legIndex + 1];
      if (origin && destination) {
        geometry.endpoints.push(
          { position: [origin.lon, origin.lat, GROUND_Z], label: origin.iata || origin.code, role: 'origin' },
          { position: [destination.lon, destination.lat, GROUND_Z], label: destination.iata || destination.code, role: 'destination' },
        );
        if (leg < 0 && route.confidence !== 'unlikely') {
          // Projected remainder: from the aircraft's height down to the destination.
          const ahead = greatCircleFrom([current[0], current[1]], [destination.lon, destination.lat]);
          geometry.remaining = ahead.map(([lon, lat], k) => [lon, lat, current[2] + (GROUND_Z - current[2]) * (k / (ahead.length - 1))]);
          if (!geometry.flown || geometry.flown.path.length < 3) {
            const behind = greatCircleFrom([origin.lon, origin.lat], [current[0], current[1]]);
            geometry.context.push(lift(alignPath(behind, behind.length - 1, current[0])));
          }
        }
        for (let k = 0; k < stops.length - 1; k++) {
          if (k === legIndex) continue;
          const other = greatCircleFrom([stops[k].lon, stops[k].lat], [stops[k + 1].lon, stops[k + 1].lat]);
          geometry.context.push(lift(alignPath(other, 0, current[0])));
        }
      }
    }
    return geometry;
  }

  private selectionLayers(zoom: number): Layer[] {
    const { selectedId, layers } = useApp.getState();
    if (!selectedId) return [];
    const i = traffic.get(selectedId);
    if (i < 0) return [];
    if (!this.selection || this.selection.id !== selectedId || performance.now() - this.selection.builtAt > 2000) {
      this.selection = this.buildSelection(selectedId);
    }
    const sel = this.selection;
    if (!sel) return [];
    const current: P3 = [traffic.dispLon[i], traffic.dispLat[i], heightMeters(traffic.alt[i])];
    // Keep the line glued to the moving aircraft between rebuilds.
    if (sel.flown) {
      const path = sel.flown.path;
      path[path.length - 1] = [nearLon(current[0], path[Math.max(0, path.length - 2)][0]), current[1], current[2]];
    }
    if (sel.remaining) {
      const next = sel.remaining[Math.min(1, sel.remaining.length - 1)];
      sel.remaining[0] = [nearLon(current[0], next[0]), current[1], current[2]];
    }

    const out: Layer[] = [];
    if (sel.context.length) {
      out.push(
        new PathLayer({
          id: 'selected-context',
          parameters: OVERLAY_PARAMETERS,
          data: sel.context,
          getPath: (d: P3[]) => d,
          getColor: ROUTE_FADED,
          getWidth: 1.5,
          widthUnits: 'pixels',
          getDashArray: [4, 4],
          dashJustified: true,
          extensions: [new PathStyleExtension({ dash: true })],
        } as never),
      );
    }
    if (sel.remaining && sel.remaining.length > 1) {
      out.push(
        new PathLayer({
          id: 'selected-remaining',
          parameters: OVERLAY_PARAMETERS,
          data: [sel.remaining],
          getPath: (d: P3[]) => d,
          getColor: ROUTE_COLOR,
          getWidth: 2,
          widthUnits: 'pixels',
          getDashArray: [6, 5],
          dashJustified: true,
          extensions: [new PathStyleExtension({ dash: true })],
          updateTriggers: { getPath: [sel.builtAt, current[0], current[1]] },
        } as never),
      );
    }
    if (layers.trails && sel.flown && sel.flown.path.length > 1) {
      // One short path per segment with a single color: per-vertex colors don't survive
      // deck.gl's globe tessellation, so the altitude gradient is built from pieces.
      const { path, colors } = sel.flown;
      const segments: { path: [P3, P3]; color: [number, number, number, number] }[] = [];
      for (let k = 1; k < path.length; k++) segments.push({ path: [path[k - 1], path[k]], color: colors[k] });
      out.push(
        new PathLayer({
          id: 'selected-trail',
          parameters: OVERLAY_PARAMETERS,
          data: segments,
          getPath: (d: (typeof segments)[number]) => d.path,
          getColor: (d: (typeof segments)[number]) => d.color,
          getWidth: 3,
          widthUnits: 'pixels',
          capRounded: true,
          jointRounded: true,
          updateTriggers: { getPath: [sel.builtAt, current[0], current[1]] },
        }),
      );
    }
    if (sel.endpoints.length) {
      out.push(
        new ScatterplotLayer({
          id: 'selected-endpoints',
          parameters: OVERLAY_PARAMETERS,
          data: sel.endpoints,
          getPosition: (d: SelectionGeometry['endpoints'][number]) => d.position,
          getRadius: 5,
          radiusUnits: 'pixels',
          stroked: true,
          filled: true,
          getFillColor: [8, 22, 39, 255],
          getLineColor: ROUTE_COLOR,
          lineWidthUnits: 'pixels',
          getLineWidth: 2,
        }),
      );
      if (this.labelFontReady) {
        out.push(
          new TextLayer({
            id: 'selected-endpoint-labels',
            parameters: OVERLAY_PARAMETERS,
            data: sel.endpoints,
            getPosition: (d: SelectionGeometry['endpoints'][number]) => d.position,
            getText: (d: SelectionGeometry['endpoints'][number]) => d.label,
            getSize: 13,
            getColor: [244, 214, 240, 255],
            getPixelOffset: [0, -16],
            fontFamily: 'B612, sans-serif',
            fontWeight: 700,
            outlineWidth: 3,
            outlineColor: [8, 22, 39, 255],
            fontSettings: { sdf: true },
          }),
        );
      }
    }

    const size = iconSizeForZoom(zoom) * 1.35 * ICON_SCALE[ICON_CLASSES[traffic.icon[i]]];
    const trk = traffic.trk[i];
    const cls = ICON_CLASSES[traffic.icon[i]];
    out.push(
      new ScatterplotLayer({
        id: 'selected-ring',
        parameters: OVERLAY_PARAMETERS,
        data: [current],
        getPosition: (d: P3) => d,
        getRadius: size * 0.72,
        radiusUnits: 'pixels',
        stroked: true,
        filled: true,
        getFillColor: [79, 214, 245, 40],
        getLineColor: SELECT_RING,
        lineWidthUnits: 'pixels',
        getLineWidth: 1.5,
        updateTriggers: { getPosition: [current[0], current[1]] },
      }),
      new IconLayer({
        id: 'selected-icon',
        parameters: OVERLAY_PARAMETERS,
        data: [current],
        iconAtlas: this.atlas.url,
        iconMapping: this.atlas.mapping,
        getIcon: () => cls,
        getPosition: (d: P3) => d,
        getAngle: iconAngle(trk, useApp.getState().projection === 'globe'),
        getSize: size,
        sizeUnits: 'pixels',
        billboard: false,
        getColor: [255, 255, 255, 255],
        pickable: true,
        updateTriggers: { getPosition: [current[0], current[1]], getIcon: cls, getAngle: trk },
      }),
    );
    return out;
  }

  private labelLayer(zoom: number): Layer[] {
    const { layers } = useApp.getState();
    if (!layers.labels || zoom < LABEL_MIN_ZOOM || !this.labelFontReady) return [];
    const bounds = this.map.getBounds();
    const labels: { position: P3; text: string }[] = [];
    for (const b of this.buffers) {
      for (let k = 0; k < b.n && labels.length < MAX_LABELS; k++) {
        const i = b.idx[k];
        const lon = traffic.dispLon[i];
        const lat = traffic.dispLat[i];
        if (!bounds.contains([lon, lat])) continue;
        const text = traffic.callsign[i] ?? traffic.hex[i]?.toUpperCase();
        if (text) labels.push({ position: [lon, lat, heightMeters(traffic.alt[i])], text });
      }
    }
    return [
      new TextLayer({
        id: 'aircraft-labels',
        parameters: OVERLAY_PARAMETERS,
        data: labels,
        getPosition: (d: { position: P3 }) => d.position,
        getText: (d: { text: string }) => d.text,
        getSize: 11,
        getColor: [214, 226, 242, 235],
        getPixelOffset: [0, iconSizeForZoom(zoom) * 0.85],
        fontFamily: 'B612, sans-serif',
        fontWeight: 600,
        outlineWidth: 3,
        outlineColor: [6, 15, 28, 255],
        fontSettings: { sdf: true },
        characterSet: 'auto',
      }),
    ];
  }

  private layers(zoom: number): Layer[] {
    const base = iconSizeForZoom(zoom);
    const { hoveredId } = useApp.getState();
    const out: Layer[] = [];
    for (const b of this.buffers) {
      if (b.n === 0) continue;
      const data = {
        length: b.n,
        attributes: {
          getPosition: { value: b.pos[b.flip], size: 3 },
          getAngle: { value: b.angle, size: 1 },
        },
      };
      const common = {
        data,
        parameters: OVERLAY_PARAMETERS,
        iconAtlas: this.atlas.url,
        iconMapping: this.atlas.mapping,
        sizeUnits: 'pixels' as const,
        billboard: false,
        getSize: base * ICON_SCALE[b.cls],
      };
      out.push(
        new IconLayer({ ...common, id: `ac-${b.cls}-halo`, getIcon: `${b.cls}-halo` as never, getColor: HALO_COLOR }),
        new IconLayer({
          ...common,
          id: `ac-${b.cls}`,
          getIcon: b.cls as never,
          data: { ...data, attributes: { ...data.attributes, getColor: { value: b.color, size: 4, normalized: true } } },
          pickable: true,
          autoHighlight: false,
        }),
      );
    }
    if (hoveredId) {
      const i = traffic.get(hoveredId);
      if (i >= 0 && hoveredId !== useApp.getState().selectedId) {
        out.push(
          new ScatterplotLayer({
            id: 'hover-ring',
            parameters: OVERLAY_PARAMETERS,
            data: [[traffic.dispLon[i], traffic.dispLat[i], heightMeters(traffic.alt[i])]],
            getPosition: (d: P3) => d,
            getRadius: base * 0.75,
            radiusUnits: 'pixels',
            stroked: true,
            filled: false,
            getLineColor: [230, 238, 248, 200],
            lineWidthUnits: 'pixels',
            getLineWidth: 1.2,
          }),
        );
      }
    }
    out.push(...this.labelLayer(zoom), ...this.selectionLayers(zoom));
    return out;
  }
}

/** `lon` shifted by whole turns to sit within 180° of `reference` (keeps lines continuous). */
function nearLon(lon: number, reference: number) {
  return lon + Math.round((reference - lon) / 360) * 360;
}


function greatCircleFrom(a: LonLat, b: LonLat): LonLat[] {
  const path = greatCirclePath(a[1], a[0], b[1], b[0], 80);
  // Keep the path continuous with the aircraft's own (possibly unwrapped) longitude.
  const shift = Math.round((a[0] - path[0][0]) / 360) * 360;
  return shift === 0 ? path : path.map(([lon, lat]) => [lon + shift, lat] as LonLat);
}
