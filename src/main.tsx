import '@fontsource/b612/400.css';
import '@fontsource/b612/700.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App.tsx';
import { readUrlState } from './app/urlState.ts';
import { useApp } from './data/store.ts';
import { traffic } from './data/traffic.ts';
import { mapControl } from './map/mapControl.ts';
import './styles/global.css';

// Apply shared-link state before the map mounts, so it starts in the right place.
const url = readUrlState();
useApp.getState().set({
  projection: url.projection ?? 'globe',
  ...(url.view ? { initialView: { ...url.view, fromUrl: true } } : {}),
});

// Test hook for end-to-end tests and debugging (`?debug` in production builds).
if (import.meta.env.DEV || url.debug) {
  (window as unknown as Record<string, unknown>).__flighttracker = { useApp, traffic, mapControl };
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App initialUrl={url} />
  </StrictMode>,
);
