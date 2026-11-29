import type { CanvasSource, GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import { shadeAt, sunPosition, type SunPosition } from '../domain/sun.ts';

/**
 * Day and night on the map. The sunlit side gets a faint lift that is strongest where the
 * sun is high, the night side darkens through twilight, a warm band marks sunrise and
 * sunset, and a marker shows where the sun is overhead. Shading is computed per pixel into a Web Mercator canvas that MapLibre
 * drapes over the globe or flat map, so the twilight gradient is smooth at any zoom.
 */

const SIZE = 512;
const MAX_LAT = 85.051129;
const LUT_SIZE = 4096;
/** Sunlit side: a pale blue lift, strongest where the sun is high. */
const LIFT_RGB = [169, 200, 240] as const;
const LIFT_MAX = 0.16;
/** Night side: deep blue rather than black, so coastlines still read. */
const DARK_RGB = [2, 8, 24] as const;
const DARK_MAX = 0.46;
/** A warm band where the sun is on the horizon: sunrise on one edge, sunset on the other. */
const GLOW_RGB = [255, 168, 84] as const;
const GLOW_MAX = 0.1;
/** Redraw once the clock has moved this far: 30 s of time turns the earth 0.125°. */
const MIN_STEP_S = 30;

export const DAYLIGHT_LAYERS = ['daylight', 'sun-glow', 'sun-core'];

/** Colour and alpha (0–255, unrounded) for every sine of the sun's elevation. */
function shadingTable() {
  const rgb = new Uint8Array(LUT_SIZE * 3);
  const alpha = new Float32Array(LUT_SIZE);
  for (let i = 0; i < LUT_SIZE; i++) {
    const s = -1 + (2 * i) / (LUT_SIZE - 1);
    const h = (Math.asin(s) * 180) / Math.PI;
    const [lift, dark] = shadeAt(h);
    // The lit side and the dark side meet at the terminator; take whichever is stronger.
    const useLift = lift * LIFT_MAX >= dark * DARK_MAX;
    const base = useLift ? LIFT_RGB : DARK_RGB;
    const a = useLift ? lift * LIFT_MAX : dark * DARK_MAX;
    // Then lay the horizon glow over it (premultiplied "over").
    const g = GLOW_MAX * Math.exp(-((h / 1.6) ** 2));
    const outA = g + a * (1 - g);
    for (let c = 0; c < 3; c++) {
      const premultiplied = GLOW_RGB[c] * g + base[c] * a * (1 - g);
      rgb[i * 3 + c] = outA > 0 ? Math.round(premultiplied / outA) : 0;
    }
    alpha[i] = outA * 255;
  }
  return { rgb, alpha };
}

export class DaylightLayer {
  private readonly canvas = document.createElement('canvas');
  private readonly context: CanvasRenderingContext2D;
  private readonly image: ImageData;
  private readonly sinLat = new Float64Array(SIZE);
  private readonly cosLat = new Float64Array(SIZE);
  private readonly lon = new Float64Array(SIZE);
  private readonly cosHour = new Float64Array(SIZE);
  /** Fixed per-pixel offsets that break 8-bit alpha into noise instead of visible bands. */
  private readonly dither = new Float32Array(SIZE * SIZE);
  private readonly table = shadingTable();
  private lastTime = Number.NaN;
  private pauseRaf = 0;
  private attached = false;
  private readonly map: MapLibreMap;

  constructor(map: MapLibreMap) {
    this.map = map;
    this.canvas.width = SIZE;
    this.canvas.height = SIZE;
    this.context = this.canvas.getContext('2d')!;
    this.image = this.context.createImageData(SIZE, SIZE);
    for (let y = 0; y < SIZE; y++) {
      const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / SIZE)));
      this.sinLat[y] = Math.sin(lat);
      this.cosLat[y] = Math.cos(lat);
    }
    for (let x = 0; x < SIZE; x++) this.lon[x] = ((x + 0.5) / SIZE) * 2 * Math.PI - Math.PI;
    let seed = 0x9e3779b9;
    for (let k = 0; k < this.dither.length; k++) {
      seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) | 0;
      this.dither[k] = ((seed >>> 8) & 0xffff) / 0x10000;
    }
  }

  /** Add the sources and layers, below `beforeId` so labels stay readable. */
  attach(beforeId: string) {
    const map = this.map;
    map.addSource('daylight', {
      type: 'canvas',
      canvas: this.canvas,
      animate: false,
      coordinates: [
        [-180, MAX_LAT],
        [180, MAX_LAT],
        [180, -MAX_LAT],
        [-180, -MAX_LAT],
      ],
    });
    map.addSource('sun', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer(
      { id: 'daylight', type: 'raster', source: 'daylight', paint: { 'raster-resampling': 'linear', 'raster-fade-duration': 0 } },
      beforeId,
    );
    map.addLayer(
      {
        id: 'sun-glow',
        type: 'circle',
        source: 'sun',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 13, 6, 24],
          'circle-color': '#ffc95c',
          'circle-opacity': 0.22,
          'circle-blur': 1,
          'circle-pitch-alignment': 'map',
        },
      },
      beforeId,
    );
    map.addLayer(
      {
        id: 'sun-core',
        type: 'circle',
        source: 'sun',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 3.5, 6, 5.5],
          'circle-color': '#ffd98a',
          'circle-stroke-color': '#ffc95c',
          'circle-stroke-width': 1,
          'circle-stroke-opacity': 0.5,
          'circle-pitch-alignment': 'map',
        },
      },
      beforeId,
    );
    this.attached = true;
  }

  /** Shade the map for `epochS` (seconds), unless it barely differs from the last draw. */
  update(epochS: number, force = false) {
    if (!this.attached) return;
    if (!force && Math.abs(epochS - this.lastTime) < MIN_STEP_S) return;
    this.lastTime = epochS;
    const sun = sunPosition(epochS * 1000);
    this.draw(sun);
    (this.map.getSource('sun') as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [sun.lon, sun.lat] } }],
    });
    // A static canvas source uploads only while "playing": play for a couple of frames.
    const source = this.map.getSource('daylight') as CanvasSource | undefined;
    if (!source) return;
    source.play();
    cancelAnimationFrame(this.pauseRaf);
    this.pauseRaf = requestAnimationFrame(() => {
      this.pauseRaf = requestAnimationFrame(() => source.pause());
    });
  }

  destroy() {
    cancelAnimationFrame(this.pauseRaf);
    this.attached = false;
  }

  private draw(sun: SunPosition) {
    const decl = (sun.lat * Math.PI) / 180;
    const sunLon = (sun.lon * Math.PI) / 180;
    const sinDecl = Math.sin(decl);
    const cosDecl = Math.cos(decl);
    for (let x = 0; x < SIZE; x++) this.cosHour[x] = Math.cos(this.lon[x] - sunLon) * cosDecl;
    const { rgb, alpha } = this.table;
    const data = this.image.data;
    const scale = (LUT_SIZE - 1) / 2;
    for (let y = 0; y < SIZE; y++) {
      const a = this.sinLat[y] * sinDecl;
      const b = this.cosLat[y];
      let k = y * SIZE;
      for (let x = 0; x < SIZE; x++, k++) {
        const s = a + b * this.cosHour[x];
        const i = Math.round((s + 1) * scale);
        const p = k * 4;
        const c = i * 3;
        data[p] = rgb[c];
        data[p + 1] = rgb[c + 1];
        data[p + 2] = rgb[c + 2];
        // The typed array rounds to nearest, so centre the dither on zero.
        data[p + 3] = alpha[i] + this.dither[k] - 0.5;
      }
    }
    this.context.putImageData(this.image, 0, 0);
  }
}
