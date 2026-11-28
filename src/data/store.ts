import { create } from 'zustand';
import type { ProviderId, SnapshotMeta } from '../../shared/types.ts';
import type { IconClass } from '../domain/aircraftClass.ts';
import type { RouteMatch } from './routes.ts';
import type { TrafficSummary } from './traffic.ts';

export type Mode = 'live' | 'simulation';
export type FeedState = 'idle' | 'loading' | 'ok' | 'degraded' | 'error';
export type Projection = 'globe' | 'mercator';
export type Panel = 'filters' | 'pipeline' | 'about' | 'shortcuts' | null;

export interface FeedStatus {
  state: FeedState;
  provider: ProviderId | null;
  /** Plain-language note about the feed (warnings, degraded reasons). */
  message: string | null;
  /** Wall-clock ms when data was last applied. */
  appliedAt: number | null;
  /** Epoch seconds the newest data describes. */
  dataTime: number | null;
  nextPollAt: number | null;
  global: SnapshotMeta | null;
  region: SnapshotMeta | null;
  regionActive: boolean;
  requests: { ok: number; failed: number };
  sim: { loadMs: number; legs: number; computeMs: number } | null;
}

export interface Filters {
  altMinFt: number;
  altMaxFt: number;
  showGround: boolean;
  emergencyOnly: boolean;
  /** Show one operator only (ICAO callsign prefix). */
  airline: string | null;
  classes: Record<IconClass, boolean>;
}

export const ALL_CLASSES: Record<IconClass, boolean> = {
  narrow: true,
  wide: true,
  jumbo: true,
  regional: true,
  turboprop: true,
  bizjet: true,
  light: true,
  heli: true,
};

export const DEFAULT_FILTERS: Filters = {
  altMinFt: 0,
  altMaxFt: 50_000,
  showGround: false,
  emergencyOnly: false,
  airline: null,
  classes: ALL_CLASSES,
};

export interface SimClock {
  speed: number;
  anchorReal: number;
  anchorSim: number;
}

export interface Toast {
  id: number;
  tone: 'info' | 'warn';
  text: string;
}

interface AppState {
  mode: Mode;
  liveAvailable: boolean;
  /** Why the app is in simulation when the visitor asked for live. */
  fallbackReason: string | null;
  feed: FeedStatus;
  summary: TrafficSummary | null;
  trafficVersion: number;
  simReady: boolean;
  clock: SimClock;

  selectedId: string | null;
  /** Route for the selected aircraft: exact in simulation, a graded match for live data. */
  selectedRoute: RouteMatch | null;
  hoveredId: string | null;
  hoverPoint: [number, number] | null;
  visibleCount: number;
  follow: boolean;
  projection: Projection;
  zoom: number;
  /** Starting camera (from a shared link, or the default view). */
  initialView: { lat: number; lon: number; zoom: number; fromUrl: boolean };
  filters: Filters;
  layers: { trails: boolean; labels: boolean; airports: boolean; night: boolean };
  panel: Panel;
  searchOpen: boolean;
  bannerDismissed: boolean;
  toasts: Toast[];

  set: (partial: Partial<AppState> | ((state: AppState) => Partial<AppState>)) => void;
  select: (id: string | null) => void;
  setFilters: (patch: Partial<Filters>) => void;
  setFeed: (patch: Partial<FeedStatus>) => void;
  toggleLayer: (layer: keyof AppState['layers']) => void;
  togglePanel: (panel: Exclude<Panel, null>) => void;
  toast: (text: string, tone?: Toast['tone']) => void;
  dismissToast: (id: number) => void;
}

let toastId = 0;

export const useApp = create<AppState>((set) => ({
  mode: 'live',
  liveAvailable: true,
  fallbackReason: null,
  feed: {
    state: 'idle',
    provider: null,
    message: null,
    appliedAt: null,
    dataTime: null,
    nextPollAt: null,
    global: null,
    region: null,
    regionActive: false,
    requests: { ok: 0, failed: 0 },
    sim: null,
  },
  summary: null,
  trafficVersion: 0,
  simReady: false,
  clock: { speed: 1, anchorReal: Date.now(), anchorSim: Date.now() / 1000 },

  selectedId: null,
  selectedRoute: null,
  hoveredId: null,
  hoverPoint: null,
  visibleCount: 0,
  follow: false,
  projection: 'globe',
  zoom: 1.6,
  initialView: {
    lat: 34,
    lon: -42,
    zoom: typeof window !== 'undefined' && Math.min(window.innerWidth, window.innerHeight) < 600 ? 1.2 : 2.1,
    fromUrl: false,
  },
  filters: DEFAULT_FILTERS,
  layers: { trails: true, labels: true, airports: true, night: true },
  panel: null,
  searchOpen: false,
  bannerDismissed: false,
  toasts: [],

  set: (partial) => set(partial),
  select: (id) =>
    set((s) => (s.selectedId === id ? {} : { selectedId: id, selectedRoute: null, follow: id ? s.follow : false })),
  setFilters: (patch) => set((s) => ({ filters: { ...s.filters, ...patch } })),
  setFeed: (patch) => set((s) => ({ feed: { ...s.feed, ...patch } })),
  toggleLayer: (layer) => set((s) => ({ layers: { ...s.layers, [layer]: !s.layers[layer] } })),
  togglePanel: (panel) => set((s) => ({ panel: s.panel === panel ? null : panel })),
  toast: (text, tone = 'info') =>
    set((s) => ({ toasts: [...s.toasts.slice(-2), { id: ++toastId, tone, text }] })),
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

/** Simulated UTC time (epoch seconds) at wall-clock `nowMs`, from the UI's mirror of the worker clock. */
export function simTimeAt(clock: SimClock, nowMs: number): number {
  return clock.anchorSim + ((nowMs - clock.anchorReal) / 1000) * clock.speed;
}

/** Current simulated UTC time (epoch seconds). */
export function simNow(clock: SimClock = useApp.getState().clock): number {
  return simTimeAt(clock, Date.now());
}

/** "Now" on the clock the traffic picture runs on. */
export function trafficNow(): number {
  const { mode, clock } = useApp.getState();
  return mode === 'simulation' ? simNow(clock) : Date.now() / 1000;
}
