import { useEffect, useState } from 'react';
import { AboutPanel } from '../components/AboutPanel.tsx';
import { DataPanel } from '../components/DataPanel.tsx';
import { FlightPanel } from '../components/FlightPanel.tsx';
import {
  EmptyState,
  FallbackBanner,
  HoverCard,
  Legend,
  MapControls,
  ProjectionToggle,
  TimeControls,
  Toasts,
} from '../components/MapChrome.tsx';
import { TopBar } from '../components/TopBar.tsx';
import { ViewPanel } from '../components/ViewPanel.tsx';
import { initFeed } from '../data/feed.ts';
import { loadReference, type ReferenceData } from '../data/reference.ts';
import { findByCallsign, useSelectedRoute } from '../data/selection.ts';
import { useApp } from '../data/store.ts';
import { traffic } from '../data/traffic.ts';
import { MapView } from '../map/MapView.tsx';
import { mapControl } from '../map/mapControl.ts';
import { useShortcuts } from './useShortcuts.ts';
import { writeUrlState, type UrlState } from './urlState.ts';

let started = false;

export function App({ initialUrl }: { initialUrl: UrlState }) {
  const [reference, setReference] = useState<ReferenceData | null>(null);
  const panel = useApp((s) => s.panel);
  const selectedId = useApp((s) => s.selectedId);

  useShortcuts();
  useSelectedRoute(reference);

  useEffect(() => {
    loadReference()
      .then(setReference)
      .catch(() => useApp.getState().toast('Airport and airline names couldn’t be loaded. Refresh to try again.', 'warn'));
    if (started) return; // StrictMode runs effects twice in development
    started = true;
    initFeed(initialUrl.mode);
  }, [initialUrl.mode]);

  // Resolve a shared link (?flight=UAL1) once the aircraft shows up in the feed.
  useEffect(() => {
    const target = initialUrl.flight ?? initialUrl.hex;
    if (!target) return;
    const deadline = Date.now() + 25_000;
    const unsubscribe = useApp.subscribe((state, prev) => {
      if (state.trafficVersion === prev.trafficVersion || traffic.count === 0) return;
      const id = initialUrl.flight ? findByCallsign(initialUrl.flight) : traffic.get(initialUrl.hex!) >= 0 ? initialUrl.hex : null;
      if (id) {
        unsubscribe();
        state.select(id);
        const i = traffic.get(id);
        if (!initialUrl.view) mapControl.flyTo(traffic.dispLon[i], traffic.dispLat[i], 5.5);
      } else if (Date.now() > deadline) {
        unsubscribe();
        state.toast(`${target.toUpperCase()} isn’t in the air right now.`, 'warn');
      }
    });
    return unsubscribe;
  }, [initialUrl]);

  // Keep the address bar shareable.
  useEffect(
    () =>
      useApp.subscribe((state, prev) => {
        if (state.selectedId === prev.selectedId && state.mode === prev.mode && state.projection === prev.projection) return;
        const i = state.selectedId ? traffic.get(state.selectedId) : -1;
        writeUrlState({
          flight: i >= 0 ? traffic.callsign[i] : null,
          hex: i >= 0 ? traffic.hex[i] : null,
          mode: state.mode,
          projection: state.projection,
        });
      }),
    [],
  );

  return (
    <div className={`app ${selectedId ? 'has-selection' : ''} ${panel ? 'has-panel' : ''}`}>
      <MapView />
      <TopBar reference={reference} />
      <FallbackBanner />
      <FlightPanel reference={reference} />
      {panel === 'filters' && <ViewPanel reference={reference} />}
      {panel === 'pipeline' && <DataPanel reference={reference} />}
      {panel === 'about' && <AboutPanel />}
      <div className="dock">
        <TimeControls />
        <ProjectionToggle />
        <Legend />
      </div>
      <MapControls />
      <HoverCard />
      <EmptyState />
      <Toasts />
    </div>
  );
}
