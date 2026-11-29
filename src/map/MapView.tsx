import { MapLibreOverlay } from '@deck.gl/maplibre';
import { AttributionControl, Map as MapLibreMap, setWorkerUrl, type FilterSpecification, type GeoJSONSource } from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef } from 'react';
import { live } from '../data/feed.ts';
import { loadReference } from '../data/reference.ts';
import { trafficNow, useApp } from '../data/store.ts';
import { DAYLIGHT_LAYERS, DaylightLayer } from './daylight.ts';
import { graticule } from './overlays.ts';
import { TrafficRenderer } from './renderer.ts';
import { BASEMAP, buildStyle } from './style.ts';
import { mapControl } from './mapControl.ts';

setWorkerUrl(maplibreWorkerUrl);

const SPIN_DEG_PER_SECOND = 2.2;

export function MapView() {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const initial = useApp.getState();
    const view = initial.initialView;

    const map = new MapLibreMap({
      container,
      style: buildStyle(initial.projection),
      center: [view.lon, view.lat],
      zoom: view.zoom,
      minZoom: 0.8,
      maxZoom: 15.5,
      maxPitch: 60,
      attributionControl: false,
      renderWorldCopies: true,
      fadeDuration: 150,
      canvasContextAttributes: { antialias: true },
    });
    map.addControl(new AttributionControl({ compact: true }), 'bottom-right');
    map.keyboard.disableRotation();

    const overlay = new MapLibreOverlay({ interleaved: true, layers: [] });
    const renderer = new TrafficRenderer(map, overlay);
    overlay.setProps({
      onHover: renderer.onHover,
      onClick: renderer.onClick,
      getCursor: ({ isHovering, isDragging }) => (isDragging ? 'grabbing' : isHovering ? 'pointer' : 'grab'),
    });
    map.addControl(overlay);
    mapControl.attach(map);

    // A slow spin of the globe until the visitor takes the controls.
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let spinning = !reducedMotion && !view.fromUrl && initial.projection === 'globe';
    let lastSpin = performance.now();
    let spinRaf = 0;
    const stopSpin = () => {
      spinning = false;
      cancelAnimationFrame(spinRaf);
    };
    const spin = () => {
      if (!spinning) return;
      const now = performance.now();
      const dt = Math.min(0.1, (now - lastSpin) / 1000);
      lastSpin = now;
      if (map.getZoom() < 3 && useApp.getState().selectedId === null) {
        const center = map.getCenter();
        map.jumpTo({ center: [center.lng + SPIN_DEG_PER_SECOND * dt, center.lat] });
      }
      spinRaf = requestAnimationFrame(spin);
    };
    mapControl.onIntent = stopSpin;
    for (const event of ['mousedown', 'touchstart', 'wheel', 'keydown'] as const) {
      container.addEventListener(event, stopSpin, { once: true, passive: true });
    }

    const reportView = () => {
      const center = map.getCenter();
      const zoom = map.getZoom();
      const bounds = map.getBounds();
      const halfDiagonalKm = map.getCenter().distanceTo(bounds.getNorthEast()) / 1000;
      useApp.getState().set({ zoom });
      live.setView({ lat: center.lat, lon: center.lng, zoom, radiusNm: halfDiagonalKm / 1.852 });
    };

    // Day and night follow the clock the traffic runs on, so at 600× the terminator sweeps
    // around the globe; check often when the clock runs fast, rarely in real time.
    const daylight = new DaylightLayer(map);
    let daylightTimer = 0;
    const scheduleDaylight = () => {
      window.clearInterval(daylightTimer);
      daylight.update(trafficNow(), true);
      const fast = useApp.getState().clock.speed > 1 && useApp.getState().mode === 'simulation';
      daylightTimer = window.setInterval(() => daylight.update(trafficNow()), fast ? 250 : 10_000);
    };

    map.on('load', () => {
      (map.getSource('graticule') as GeoJSONSource | undefined)?.setData(graticule());
      daylight.attach('country-labels');
      applyLayerVisibility();
      scheduleDaylight();
      if (spinning) spinRaf = requestAnimationFrame(spin);
      reportView();
      void loadReference().then((ref) => {
        renderer.setReference(ref);
        const airports = ref.airports.slice(0, 4000).map((a, rank) => ({
          type: 'Feature' as const,
          properties: { rank, label: a.iata || a.code, name: a.name },
          geometry: { type: 'Point' as const, coordinates: [a.lon, a.lat] },
        }));
        (map.getSource('airports') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: airports });
      });
    });
    map.on('moveend', reportView);
    map.on('dragstart', () => {
      if (useApp.getState().follow) useApp.getState().set({ follow: false });
    });

    const applyLayerVisibility = () => {
      const { layers } = useApp.getState();
      const set = (ids: string[], visible: boolean) =>
        ids.forEach((id) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none'));
      set(DAYLIGHT_LAYERS, layers.night);
      set(['airport-dots', 'airport-codes'], layers.airports);
    };
    map.on('style.load', applyLayerVisibility);

    // Keep the camera's center in the part of the map that isn't covered by panels.
    const applyPadding = () => {
      if (!mapControl.flying) map.easeTo({ padding: mapControl.padding(), duration: 350 });
    };
    window.addEventListener('resize', applyPadding);

    const unsubscribe = useApp.subscribe((state, prev) => {
      if (state.selectedId !== prev.selectedId || state.panel !== prev.panel) applyPadding();
      if (state.projection !== prev.projection) {
        map.setProjection({ type: state.projection });
        stopSpin();
      }
      if (state.layers !== prev.layers) {
        applyLayerVisibility();
        if (state.layers.night && !prev.layers.night) daylight.update(trafficNow(), true);
      }
      if (state.clock !== prev.clock || state.mode !== prev.mode) scheduleDaylight();
      if (state.selectedId && state.selectedId !== prev.selectedId) stopSpin();
      if (state.selectedRoute !== prev.selectedRoute && map.getLayer('airport-codes')) {
        // The selected route draws its own endpoint labels; don't repeat them underneath.
        const codes = (state.selectedRoute?.airports ?? []).map((a) => ('unresolved' in a ? a.code : a.iata || a.code));
        const rank = ['<', ['get', 'rank'], ['interpolate', ['linear'], ['zoom'], 3.5, 60, 5, 300, 7, 1500, 9, 99999]];
        const filter = codes.length ? ['all', rank, ['!', ['in', ['get', 'label'], ['literal', codes]]]] : rank;
        map.setFilter('airport-codes', filter as FilterSpecification);
      }
    });

    container.style.background = `radial-gradient(ellipse at 50% 45%, #0b1a31 0%, ${BASEMAP.space} 62%)`;

    return () => {
      window.removeEventListener('resize', applyPadding);
      unsubscribe();
      stopSpin();
      window.clearInterval(daylightTimer);
      daylight.destroy();
      mapControl.detach();
      renderer.destroy();
      map.remove();
    };
  }, []);

  return <div ref={containerRef} className="map" role="application" aria-label="Flight map" />;
}
