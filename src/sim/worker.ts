/// <reference lib="webworker" />
/**
 * Simulation worker. Loads the schedule, then emits the state of every airborne (and
 * taxiing) simulated aircraft once per tick. The sky is a pure function of UTC time, so
 * every visitor sees the same flights in the same places, with no server involved.
 */
import { legProfile, legStateAt, secondsIntoLeg, type LegState } from './engine.ts';
import type { Profile } from './profile.ts';
import type { FromSimWorker, SimTick, ToSimWorker } from './protocol.ts';
import { buildLegTable, type AirportColumns, type FleetsFile, type LegTable, type SimFlightsFile } from './schedule.ts';

declare const self: DedicatedWorkerGlobalScope;

let table: LegTable | null = null;
let airports: AirportColumns | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let paused = false;
const profiles = new Map<number, Profile>();

const clock = { speed: 1, anchorReal: Date.now(), anchorSim: Date.now() / 1000 };

function simNow(): number {
  return clock.anchorSim + ((Date.now() - clock.anchorReal) / 1000) * clock.speed;
}

/** Re-anchors the clock so a speed change never makes simulated time jump (unless asked to). */
function setClock(speed: number, simTime: number | null) {
  clock.anchorSim = simTime ?? simNow();
  clock.anchorReal = Date.now();
  clock.speed = speed;
}

function post(message: FromSimWorker, transfer: Transferable[] = []) {
  self.postMessage(message, transfer);
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} → HTTP ${response.status}`);
  return (await response.json()) as T;
}

async function init(baseUrl: string) {
  const started = performance.now();
  const [airportFile, flights, fleets] = await Promise.all([
    fetchJson<{ rows: [string, string, string, string, string, string, number, number, number, number][] }>(`${baseUrl}data/airports.json`),
    fetchJson<SimFlightsFile>(`${baseUrl}data/sim/flights.json`),
    fetchJson<FleetsFile>(`${baseUrl}data/sim/fleets.json`),
  ]);
  const rows = airportFile.rows;
  airports = {
    code: rows.map((r) => r[0]),
    lat: Float64Array.from(rows, (r) => r[6]),
    lon: Float64Array.from(rows, (r) => r[7]),
    elevFt: Float32Array.from(rows, (r) => r[8]),
    size: Uint8Array.from(rows, (r) => r[9]),
  };
  table = buildLegTable(flights, airports, fleets);
  post({ type: 'ready', table, loadMs: Math.round(performance.now() - started) });
  schedule();
}

const state: LegState = { lat: 0, lon: 0, altFt: 0, gsKt: 0, trackDeg: 0, vrateFpm: 0, onGround: false, phase: 0, flownKm: 0 };

function tick() {
  if (!table || !airports) return;
  const started = performance.now();
  const t = simNow();
  const n = table.count;

  // Pass 1: which legs are active right now.
  const active: number[] = [];
  const taus: number[] = [];
  for (let i = 0; i < n; i++) {
    const tau = secondsIntoLeg(table, i, t);
    if (tau >= 0) {
      active.push(i);
      taus.push(tau);
    }
  }

  // Drop cached profiles for legs that finished.
  if (profiles.size > active.length * 1.5) {
    const keep = new Set(active);
    for (const key of profiles.keys()) if (!keep.has(key)) profiles.delete(key);
  }

  const count = active.length;
  const out: SimTick = {
    type: 'tick',
    simTime: t,
    speed: clock.speed,
    count,
    leg: new Int32Array(count),
    lat: new Float64Array(count),
    lon: new Float64Array(count),
    alt: new Float32Array(count),
    gs: new Float32Array(count),
    trk: new Float32Array(count),
    vr: new Float32Array(count),
    phase: new Uint8Array(count),
    computeMs: 0,
  };

  // Pass 2: state of each active leg.
  for (let k = 0; k < count; k++) {
    const leg = active[k];
    let profile = profiles.get(leg);
    if (!profile) {
      profile = legProfile(table, leg);
      profiles.set(leg, profile);
    }
    legStateAt(table, airports, leg, taus[k], profile, state);
    out.leg[k] = leg;
    out.lat[k] = state.lat;
    out.lon[k] = state.lon;
    out.alt[k] = state.altFt;
    out.gs[k] = state.gsKt;
    out.trk[k] = state.trackDeg;
    out.vr[k] = state.vrateFpm;
    out.phase[k] = state.phase;
  }
  out.computeMs = Math.round((performance.now() - started) * 10) / 10;
  post(out, [out.leg.buffer, out.lat.buffer, out.lon.buffer, out.alt.buffer, out.gs.buffer, out.trk.buffer, out.vr.buffer, out.phase.buffer]);
}

function schedule() {
  if (timer) clearTimeout(timer);
  if (paused || !table) return;
  tick();
  // Faster ticks when time-lapsing so motion stays smooth.
  timer = setTimeout(schedule, clock.speed > 1 ? 250 : 1000);
}

self.onmessage = (event: MessageEvent<ToSimWorker>) => {
  const message = event.data;
  try {
    switch (message.type) {
      case 'init':
        setClock(message.speed, message.simTime);
        void init(message.baseUrl).catch((error: unknown) => post({ type: 'error', message: String(error) }));
        break;
      case 'clock':
        setClock(message.speed, message.simTime);
        schedule();
        break;
      case 'pause':
        paused = true;
        if (timer) clearTimeout(timer);
        break;
      case 'resume':
        paused = false;
        schedule();
        break;
    }
  } catch (error) {
    post({ type: 'error', message: String(error) });
  }
};
