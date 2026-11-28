import type { LegTable } from './schedule.ts';

/** Messages from the UI thread to the simulation worker. */
export type ToSimWorker =
  | { type: 'init'; baseUrl: string; speed: number; simTime: number | null }
  /** Change playback speed; `simTime` jumps the clock (null keeps it continuous). */
  | { type: 'clock'; speed: number; simTime: number | null }
  | { type: 'pause' }
  | { type: 'resume' };

/** One simulation step: every active leg's state, as transferable typed arrays. */
export interface SimTick {
  type: 'tick';
  /** Simulated UTC time of this tick, epoch seconds. */
  simTime: number;
  speed: number;
  count: number;
  leg: Int32Array;
  lat: Float64Array;
  lon: Float64Array;
  alt: Float32Array;
  gs: Float32Array;
  trk: Float32Array;
  vr: Float32Array;
  phase: Uint8Array;
  computeMs: number;
}

export type FromSimWorker =
  | { type: 'ready'; table: LegTable; loadMs: number }
  | SimTick
  | { type: 'error'; message: string };
