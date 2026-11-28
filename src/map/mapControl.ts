import type { LngLatBoundsLike, Map as MapLibreMap, PaddingOptions } from 'maplibre-gl';
import { useApp } from '../data/store.ts';

/** Small imperative bridge so UI components can move the camera without owning the map. */
class MapControl {
  private map: MapLibreMap | null = null;
  /** True while a fly-to animation runs, so follow mode doesn't fight it. */
  flying = false;
  /** Called whenever the camera is moved on purpose (stops the idle globe spin). */
  onIntent: (() => void) | null = null;

  attach(map: MapLibreMap) {
    this.map = map;
  }

  detach() {
    this.map = null;
    this.onIntent = null;
  }

  get ready() {
    return this.map !== null;
  }

  /** Map padding that keeps the camera's center clear of open panels. */
  padding(): PaddingOptions {
    const { selectedId, panel } = useApp.getState();
    if (window.innerWidth <= 760) {
      return { top: 0, left: 0, right: 0, bottom: selectedId || panel ? Math.round(window.innerHeight * 0.55) : 0 };
    }
    return { top: 0, bottom: 0, left: selectedId ? 404 : 0, right: panel ? 384 : 0 };
  }

  flyTo(lon: number, lat: number, zoom?: number) {
    const map = this.map;
    if (!map) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.onIntent?.();
    this.flying = true;
    map.once('moveend', () => (this.flying = false));
    map.flyTo({
      center: [lon, lat],
      padding: this.padding(),
      zoom: zoom ?? Math.max(map.getZoom(), 5.5),
      speed: 1.6,
      curve: 1.4,
      essential: true,
      animate: !reduced,
    });
  }

  fitBounds(bounds: LngLatBoundsLike, maxZoom = 7) {
    this.onIntent?.();
    this.map?.fitBounds(bounds, { padding: { top: 120, bottom: 120, left: 80, right: 460 }, maxZoom, duration: 1200 });
  }

  zoomBy(delta: number) {
    this.onIntent?.();
    const map = this.map;
    if (map) map.easeTo({ zoom: map.getZoom() + delta, duration: 250 });
  }

  resetNorth() {
    this.onIntent?.();
    this.map?.easeTo({ bearing: 0, pitch: 0, duration: 400 });
  }

  view() {
    const map = this.map;
    if (!map) return null;
    const c = map.getCenter();
    return { lat: c.lat, lon: c.lng, zoom: map.getZoom(), bearing: map.getBearing() };
  }
}

export const mapControl = new MapControl();
