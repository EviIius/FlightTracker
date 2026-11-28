import type { ApiErrorBody, WireSnapshot } from '../../shared/types.ts';
import { decodeSnapshot } from '../../shared/wire.ts';
import type { FromSimWorker, ToSimWorker } from '../sim/protocol.ts';
import type { LegTable } from '../sim/schedule.ts';
import { loadReference, type ReferenceData } from './reference.ts';
import { simNow, trafficNow, useApp, type Mode } from './store.ts';
import { traffic } from './traffic.ts';

/**
 * Orchestrates the two data sources. Exactly one is active at a time and the UI always
 * says which; if live data fails, we switch to simulation once, explain why, and stay
 * there until the visitor asks to retry. That is the fix for the old app's silent
 * live → cache → demo flapping.
 */

const LIVE_API = (import.meta.env.VITE_LIVE_API ?? '').trim();
export const liveConfigured = LIVE_API.toLowerCase() !== 'off';
const apiUrl = (path: string) => `${LIVE_API.replace(/\/$/, '')}${path}`;

const REGION_MIN_ZOOM = 6;
// The regional and per-aircraft feeds are metered per day, so poll them gently.
const REGION_INTERVAL_MS = 15_000;
const SELECTED_INTERVAL_MS = 12_000;
/** If live data hasn't refreshed for this long, it's no longer worth showing. */
const LIVE_GIVE_UP_MS = 6 * 60_000;
/** Worldwide data counts as on schedule until this long past the server's refresh interval. */
const ON_SCHEDULE_SLACK_S = 180;
/** Upper bound on dead reckoning between worldwide refreshes. */
const MAX_EN_ROUTE_GUESS_S = 20 * 60;

let reference: ReferenceData | null = null;
void loadReference().then((ref) => (reference = ref)).catch(() => undefined);

class ApiError extends Error {
  readonly status: number | null;

  constructor(message: string, status: number | null) {
    super(message);
    this.status = status;
  }
}

async function getSnapshot(path: string, signal?: AbortSignal): Promise<WireSnapshot> {
  let response: Response;
  try {
    response = await fetch(apiUrl(path), { signal, headers: { Accept: 'application/json' } });
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error;
    throw new ApiError('The live data server could not be reached', null);
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as ApiErrorBody | null;
    const detail = body?.error?.message;
    throw new ApiError(
      response.status === 404 && !detail ? 'This deployment has no live data server' : (detail ?? `Live data server returned ${response.status}`),
      response.status,
    );
  }
  const body = (await response.json()) as WireSnapshot;
  if (body?.v !== 1 || !body.cols) throw new ApiError('Live data server sent an unexpected response', response.status);
  return body;
}

// ─── Simulation ─────────────────────────────────────────────────────────────

class Simulation {
  table: LegTable | null = null;
  private worker: Worker | null = null;
  private running = false;

  start() {
    this.running = true;
    if (!this.worker) {
      this.worker = new Worker(new URL('../sim/worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (event: MessageEvent<FromSimWorker>) => this.onMessage(event.data);
      this.worker.onerror = (event) => this.fail(event.message || 'Simulation worker crashed');
      const { clock } = useApp.getState();
      this.send({ type: 'init', baseUrl: import.meta.env.BASE_URL, speed: clock.speed, simTime: simNow(clock) });
      useApp.getState().setFeed({ state: 'loading', provider: 'simulation', message: 'Building today’s schedule…' });
    } else {
      this.send({ type: 'resume' });
    }
  }

  pause() {
    this.running = false;
    this.send({ type: 'pause' });
  }

  setClock(speed: number, simTime: number | null) {
    const clock = { speed, anchorReal: Date.now(), anchorSim: simTime ?? simNow() };
    useApp.getState().set({ clock });
    this.send({ type: 'clock', speed, simTime: clock.anchorSim });
  }

  private send(message: ToSimWorker) {
    this.worker?.postMessage(message);
  }

  private fail(message: string) {
    useApp.getState().setFeed({ state: 'error', message: `Simulation failed: ${message}` });
  }

  private onMessage(message: FromSimWorker) {
    const app = useApp.getState();
    if (message.type === 'error') return this.fail(message.message);
    if (message.type === 'ready') {
      this.table = message.table;
      app.set({ simReady: true });
      app.setFeed({ sim: { loadMs: message.loadMs, legs: message.table.count, computeMs: 0 } });
      return;
    }
    if (!this.running || !this.table || app.mode !== 'simulation') return;
    traffic.maxExtrapolationS = 3 * Math.max(1, message.speed);
    traffic.cruiseExtrapolationS = 0;
    traffic.applySimTick(message, this.table, simNow());
    publish(true);
    app.setFeed({
      state: 'ok',
      provider: 'simulation',
      message: null,
      appliedAt: Date.now(),
      dataTime: message.simTime,
      sim: { loadMs: app.feed.sim?.loadMs ?? 0, legs: this.table.count, computeMs: message.computeMs },
    });
  }
}

export const simulation = new Simulation();

// ─── Live ───────────────────────────────────────────────────────────────────

interface View {
  lat: number;
  lon: number;
  zoom: number;
  radiusNm: number;
}

class LiveFeed {
  private running = false;
  private globalTimer: ReturnType<typeof setTimeout> | null = null;
  private regionTimer: ReturnType<typeof setTimeout> | null = null;
  private selectedTimer: ReturnType<typeof setTimeout> | null = null;
  private controller: AbortController | null = null;
  private view: View | null = null;
  private lastGlobalOk = 0;
  private everSucceeded = false;
  private startedAt = 0;
  private revalidateWaits = 0;

  start() {
    if (this.running) return;
    this.running = true;
    this.everSucceeded = false;
    this.lastGlobalOk = 0;
    this.startedAt = Date.now();
    this.revalidateWaits = 0;
    this.controller = new AbortController();
    // Beyond ~2.5 min a straight-line guess is worse than standing still for climbing,
    // descending and terminal traffic. En-route traffic gets a longer horizon once we know
    // how often the worldwide picture refreshes (see pollGlobal).
    traffic.maxExtrapolationS = 150;
    traffic.cruiseExtrapolationS = 150;
    useApp.getState().setFeed({ state: 'loading', provider: 'opensky', message: 'Connecting to the live feed…', region: null, global: null });
    void this.pollGlobal(true);
    this.scheduleRegion(500);
    this.scheduleSelected(0);
  }

  stop() {
    this.running = false;
    this.controller?.abort();
    for (const timer of [this.globalTimer, this.regionTimer, this.selectedTimer]) if (timer) clearTimeout(timer);
    useApp.getState().setFeed({ regionActive: false });
  }

  setView(view: View) {
    const wasRegional = (this.view?.zoom ?? 0) >= REGION_MIN_ZOOM;
    this.view = view;
    if (this.running && !wasRegional && view.zoom >= REGION_MIN_ZOOM) this.scheduleRegion(400);
  }

  refreshSelected() {
    if (this.running) this.scheduleSelected(0);
  }

  private hidden() {
    return typeof document !== 'undefined' && document.visibilityState === 'hidden';
  }

  private async pollGlobal(first = false, attempt = 0): Promise<void> {
    if (!this.running) return;
    const app = useApp.getState();
    try {
      const wire = await getSnapshot('/api/aircraft', this.controller?.signal);
      if (!this.running) return;
      const { meta } = wire;
      // How old worldwide data normally gets: ~90 s with an OpenSky account, ~15 min without.
      const intervalS = meta.intervalS ?? 90;
      const ageS = Date.now() / 1000 - meta.dataTime;
      const onSchedule = ageS <= intervalS + ON_SCHEDULE_SLACK_S && !meta.upstreamError;
      if (!onSchedule && meta.cache === 'stale' && !meta.upstreamError && this.revalidateWaits < 5) {
        // The server is fetching a fresh picture right now (nobody asked for a while).
        // Ask again shortly rather than draw an old one.
        this.revalidateWaits++;
        this.scheduleGlobal(3_000);
        return;
      }
      this.revalidateWaits = 0;
      traffic.cruiseExtrapolationS = Math.min(MAX_EN_ROUTE_GUESS_S, Math.max(150, intervalS + ON_SCHEDULE_SLACK_S));
      traffic.applyLive(decodeSnapshot(wire), 'replace', reference, Date.now() / 1000);
      if (onSchedule) this.lastGlobalOk = Date.now();
      this.everSucceeded = true;
      publish(true);
      const minutes = Math.max(1, Math.round(ageS / 60));
      app.setFeed({
        state: onSchedule ? 'ok' : 'degraded',
        provider: meta.provider,
        global: meta,
        appliedAt: Date.now(),
        dataTime: meta.dataTime,
        message: onSchedule
          ? (meta.warnings[0] ?? null)
          : meta.upstreamError
            ? `The worldwide feed isn't answering (${meta.upstreamError}), so these positions are ${minutes} min old. Zoom in for fresher regional data.`
            : `Worldwide positions are ${minutes} min old. Zoom in for fresher regional data.`,
        requests: { ...app.feed.requests, ok: app.feed.requests.ok + 1 },
      });
      if (!onSchedule && Date.now() - (this.lastGlobalOk || this.startedAt) > LIVE_GIVE_UP_MS) {
        fallBackToSimulation(`Worldwide positions have been out of date for over ${Math.round(LIVE_GIVE_UP_MS / 60_000)} minutes`);
        return;
      }
      // Poll a little after the server's cache turns over; cheap, it's served from cache.
      const nextS = Math.min(60, Math.max(10, (meta.refreshInS ?? 30) + 2));
      this.scheduleGlobal(nextS * 1000);
    } catch (error) {
      if ((error as Error).name === 'AbortError' || !this.running) return;
      const message = error instanceof Error ? error.message : String(error);
      app.setFeed({ requests: { ...app.feed.requests, failed: app.feed.requests.failed + 1 } });
      if (first && attempt === 0 && (error as ApiError).status !== 404) {
        // One quick retry absorbs a cold start on serverless hosts.
        setTimeout(() => void this.pollGlobal(true, 1), 1500);
        return;
      }
      if (!this.everSucceeded || Date.now() - (this.lastGlobalOk || this.startedAt) > LIVE_GIVE_UP_MS) {
        fallBackToSimulation(message);
        return;
      }
      app.setFeed({ state: 'degraded', message: `Live refresh failed: ${message}. Retrying…` });
      this.scheduleGlobal(Math.min(120_000, 15_000 * 2 ** attempt), attempt + 1);
    }
  }

  private scheduleGlobal(ms: number, attempt = 0) {
    if (this.globalTimer) clearTimeout(this.globalTimer);
    this.globalTimer = setTimeout(() => {
      if (this.hidden()) return this.scheduleGlobal(5_000, attempt);
      void this.pollGlobal(false, attempt);
    }, ms);
    useApp.getState().setFeed({ nextPollAt: Date.now() + ms });
  }

  private scheduleRegion(ms: number) {
    if (this.regionTimer) clearTimeout(this.regionTimer);
    this.regionTimer = setTimeout(() => void this.pollRegion(), ms);
  }

  private async pollRegion() {
    if (!this.running) return;
    const view = this.view;
    if (!view || view.zoom < REGION_MIN_ZOOM || this.hidden()) {
      useApp.getState().setFeed({ regionActive: false });
      this.scheduleRegion(2_000);
      return;
    }
    try {
      const radius = Math.min(250, Math.max(25, Math.round(view.radiusNm)));
      const wire = await getSnapshot(
        `/api/region?lat=${view.lat.toFixed(3)}&lon=${view.lon.toFixed(3)}&radius=${radius}`,
        this.controller?.signal,
      );
      if (!this.running) return;
      traffic.applyLive(decodeSnapshot(wire), 'merge', reference, Date.now() / 1000);
      publish(true);
      useApp.getState().setFeed({ region: wire.meta, regionActive: true, appliedAt: Date.now() });
      this.scheduleRegion(REGION_INTERVAL_MS);
    } catch (error) {
      if ((error as Error).name === 'AbortError' || !this.running) return;
      useApp.getState().setFeed({ regionActive: false });
      this.scheduleRegion(REGION_INTERVAL_MS * 3);
    }
  }

  private scheduleSelected(ms: number) {
    if (this.selectedTimer) clearTimeout(this.selectedTimer);
    this.selectedTimer = setTimeout(() => void this.pollSelected(), ms);
  }

  private async pollSelected() {
    if (!this.running) return;
    const { selectedId, feed } = useApp.getState();
    const i = selectedId ? traffic.get(selectedId) : -1;
    const hex = i >= 0 ? traffic.hex[i] : null;
    // The regional feed already carries type and registration; don't spend quota twice.
    const covered = i >= 0 && feed.regionActive && traffic.type[i] !== null;
    if (!hex || covered || this.hidden()) {
      this.scheduleSelected(covered ? SELECTED_INTERVAL_MS : 1_000);
      return;
    }
    try {
      const wire = await getSnapshot(`/api/aircraft/${hex}`, this.controller?.signal);
      if (!this.running) return;
      if (wire.count > 0) {
        traffic.applyLive(decodeSnapshot(wire), 'merge', reference, Date.now() / 1000);
        publish(true);
      }
    } catch {
      // Detail lookups are best-effort; the global feed still covers the aircraft.
    }
    this.scheduleSelected(SELECTED_INTERVAL_MS);
  }
}

export const live = new LiveFeed();

// ─── Mode control ───────────────────────────────────────────────────────────

let lastSummaryAt = 0;

/** Pushes a traffic change to React subscribers (summary at most once per second). */
export function publish(force = false) {
  const now = Date.now();
  const app = useApp.getState();
  const patch: Parameters<typeof app.set>[0] = { trafficVersion: traffic.version };
  if (force || now - lastSummaryAt > 1000) {
    lastSummaryAt = now;
    (patch as { summary: unknown }).summary = traffic.summarize(trafficNow(), app.mode === 'live');
  }
  app.set(patch);
}

function fallBackToSimulation(reason: string) {
  const app = useApp.getState();
  app.toast('Live data is unavailable right now, so you’re seeing simulated traffic.', 'warn');
  setMode('simulation', reason);
}

export function setMode(mode: Mode, fallbackReason: string | null = null) {
  const app = useApp.getState();
  if (mode === 'live' && !app.liveAvailable) mode = 'simulation';
  const changed = app.mode !== mode;
  app.set({
    mode,
    fallbackReason: mode === 'simulation' ? fallbackReason : null,
    selectedId: changed ? null : app.selectedId,
    follow: changed ? false : app.follow,
  });
  if (changed || traffic.count === 0) traffic.clear();
  publish(true);

  if (mode === 'live') {
    simulation.pause();
    live.start();
  } else {
    live.stop();
    simulation.start();
  }
}

export function initFeed(requested: Mode | null) {
  useApp.getState().set({ liveAvailable: liveConfigured });
  const mode: Mode = requested ?? (liveConfigured ? 'live' : 'simulation');
  useApp.getState().set({ mode: mode === 'live' && !liveConfigured ? 'simulation' : mode });
  if (useApp.getState().mode === 'live') live.start();
  else simulation.start();

  document.addEventListener('visibilitychange', () => {
    const app = useApp.getState();
    if (app.mode !== 'simulation') return;
    if (document.visibilityState === 'hidden') simulation.pause();
    else simulation.start();
  });
}
