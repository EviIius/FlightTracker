import { normalizeLon } from '../../shared/geo.ts';
import type { AircraftState } from '../../shared/types.ts';
import { isEmergencySquawk } from '../../shared/units.ts';
import { iconClassFor, PERFORMANCE, type IconClass } from '../domain/aircraftClass.ts';
import { Phase } from '../sim/engine.ts';
import type { SimTick } from '../sim/protocol.ts';
import { legCallsign, type LegTable } from '../sim/schedule.ts';
import type { ReferenceData } from './reference.ts';

export const FLAG_GROUND = 1;
export const FLAG_EMERGENCY = 2;

export const ICON_CLASSES: IconClass[] = ['narrow', 'wide', 'jumbo', 'regional', 'turboprop', 'bizjet', 'light', 'heli'];
const ICON_INDEX = new Map(ICON_CLASSES.map((c, i) => [c, i]));

const D2R = Math.PI / 180;
/** How long a position correction is blended in after a fresh report, ms. */
const CORRECTION_MS = 1600;
/**
 * Aircraft known only from the regional or per-aircraft feeds are removed after this long
 * without a report. Aircraft in the latest worldwide snapshot stay until the next one
 * replaces it, however long that takes (about 15 min with anonymous OpenSky access).
 */
const LIVE_EXPIRY_S = 300;
/** Above this altitude aircraft are en route, where a straight-line guess holds up for minutes. */
const EN_ROUTE_FLOOR_FT = 15_000;
const TRAIL_MAX_POINTS = 64;
const TRAIL_MIN_SPACING_S = 20;

interface Kinematics {
  id: string;
  lat: number;
  lon: number;
  alt: number;
  gs: number;
  trk: number;
  vr: number;
  time: number;
  flags: number;
  phase: number;
  icon: number;
  leg: number;
  callsign: string | null;
  hex: string | null;
  reg: string | null;
  type: string | null;
  squawk: string | null;
  category: string | null;
  operator: string | null;
  country: string | null;
  source: string | null;
}

const nan = (v: number | null) => (v === null || !Number.isFinite(v) ? NaN : v);

/** Phase from live telemetry (the simulation knows its phase exactly). */
export function classifyPhase(onGround: boolean, altFt: number, vrateFpm: number): Phase {
  if (onGround) return Phase.Taxi;
  if (!Number.isFinite(altFt)) return Phase.Cruise;
  const vr = Number.isFinite(vrateFpm) ? vrateFpm : 0;
  if (altFt < 3000 && vr > 300) return Phase.Takeoff;
  if (altFt < 4000 && vr < -300) return Phase.Approach;
  if (vr > 500) return Phase.Climb;
  if (vr < -500) return Phase.Descent;
  return Phase.Cruise;
}

export interface TrafficSummary {
  total: number;
  airborne: number;
  ground: number;
  emergencies: number;
  /** Count per 5,000 ft band, 0–45,000+. */
  altitudeBands: number[];
  /** Median position age in seconds (live data only). */
  medianAgeS: number | null;
  fieldCoverage: { callsign: number; altitude: number; speed: number; track: number; type: number };
}

/**
 * The traffic picture as a struct of typed arrays. Kept outside React: tens of thousands
 * of aircraft are updated every second and dead-reckoned every animation frame, which
 * would be far too much churn for component state.
 */
export class Traffic {
  count = 0;
  version = 0;
  ids: string[] = [];
  index = new Map<string, number>();

  lat = new Float64Array(0);
  lon = new Float64Array(0);
  alt = new Float32Array(0);
  gs = new Float32Array(0);
  trk = new Float32Array(0);
  vr = new Float32Array(0);
  /** Epoch seconds the position was valid (simulated clock in simulation mode). */
  time = new Float64Array(0);
  flags = new Uint8Array(0);
  phase = new Uint8Array(0);
  icon = new Uint8Array(0);
  /** Simulation leg index, -1 for live aircraft. */
  leg = new Int32Array(0);

  callsign: (string | null)[] = [];
  hex: (string | null)[] = [];
  reg: (string | null)[] = [];
  type: (string | null)[] = [];
  squawk: (string | null)[] = [];
  category: (string | null)[] = [];
  operator: (string | null)[] = [];
  country: (string | null)[] = [];
  source: (string | null)[] = [];

  /** Dead-reckoned render positions, refreshed by {@link predict}. */
  dispLat = new Float64Array(0);
  dispLon = new Float64Array(0);
  private corrLat = new Float32Array(0);
  private corrLon = new Float32Array(0);
  private corrStart = new Float64Array(0);

  /** Observed positions per live aircraft: flat [lat, lon, alt, time, ...]. */
  readonly trails = new Map<string, number[]>();

  private simCallsigns = new Map<number, string>();

  /** Dead-reckoning horizon: how far past the last report we keep extrapolating. */
  maxExtrapolationS = 60;
  /**
   * Longer horizon for en-route traffic (above FL150), so sparse worldwide updates don't
   * leave the sky frozen between refreshes. 0 means "same as maxExtrapolationS".
   */
  cruiseExtrapolationS = 0;
  /** Ids in the most recent worldwide snapshot. */
  private globalIds = new Set<string>();

  clear() {
    this.globalIds.clear();
    this.rebuild([], new Map());
    this.trails.clear();
    this.simCallsigns.clear();
  }

  get(id: string): number {
    return this.index.get(id) ?? -1;
  }

  private snapshotDisplay(): Map<string, [number, number]> {
    const map = new Map<string, [number, number]>();
    for (let i = 0; i < this.count; i++) map.set(this.ids[i], [this.dispLat[i], this.dispLon[i]]);
    return map;
  }

  private record(i: number): Kinematics {
    return {
      id: this.ids[i], lat: this.lat[i], lon: this.lon[i], alt: this.alt[i], gs: this.gs[i], trk: this.trk[i],
      vr: this.vr[i], time: this.time[i], flags: this.flags[i], phase: this.phase[i], icon: this.icon[i],
      leg: this.leg[i], callsign: this.callsign[i], hex: this.hex[i], reg: this.reg[i], type: this.type[i],
      squawk: this.squawk[i], category: this.category[i], operator: this.operator[i], country: this.country[i],
      source: this.source[i],
    };
  }

  /** Rewrites all columns from records, carrying display continuity across the update. */
  private rebuild(records: Kinematics[], previous: Map<string, [number, number]>, predictAt?: number) {
    const n = records.length;
    this.count = n;
    this.ids = new Array(n);
    this.index = new Map();
    this.lat = new Float64Array(n);
    this.lon = new Float64Array(n);
    this.alt = new Float32Array(n);
    this.gs = new Float32Array(n);
    this.trk = new Float32Array(n);
    this.vr = new Float32Array(n);
    this.time = new Float64Array(n);
    this.flags = new Uint8Array(n);
    this.phase = new Uint8Array(n);
    this.icon = new Uint8Array(n);
    this.leg = new Int32Array(n);
    this.dispLat = new Float64Array(n);
    this.dispLon = new Float64Array(n);
    this.corrLat = new Float32Array(n);
    this.corrLon = new Float32Array(n);
    this.corrStart = new Float64Array(n);
    for (const key of ['callsign', 'hex', 'reg', 'type', 'squawk', 'category', 'operator', 'country', 'source'] as const) {
      this[key] = new Array(n);
    }

    for (let i = 0; i < n; i++) {
      const r = records[i];
      this.ids[i] = r.id;
      this.index.set(r.id, i);
      this.lat[i] = r.lat;
      this.lon[i] = r.lon;
      this.alt[i] = r.alt;
      this.gs[i] = r.gs;
      this.trk[i] = r.trk;
      this.vr[i] = r.vr;
      this.time[i] = r.time;
      this.flags[i] = r.flags;
      this.phase[i] = r.phase;
      this.icon[i] = r.icon;
      this.leg[i] = r.leg;
      this.callsign[i] = r.callsign;
      this.hex[i] = r.hex;
      this.reg[i] = r.reg;
      this.type[i] = r.type;
      this.squawk[i] = r.squawk;
      this.category[i] = r.category;
      this.operator[i] = r.operator;
      this.country[i] = r.country;
      this.source[i] = r.source;
    }

    // Blend from where each aircraft was drawn to where the new data puts it.
    if (predictAt !== undefined && previous.size > 0) {
      this.predict(predictAt, true);
      const wall = performance.now();
      for (let i = 0; i < n; i++) {
        const before = previous.get(this.ids[i]);
        if (!before) continue;
        let dLon = before[1] - this.dispLon[i];
        if (dLon > 180) dLon -= 360;
        else if (dLon < -180) dLon += 360;
        const dLat = before[0] - this.dispLat[i];
        // Large jumps (a new data source, a teleport) snap instead of sliding across the map.
        if (Math.abs(dLat) < 0.5 && Math.abs(dLon) < 0.5) {
          this.corrLat[i] = dLat;
          this.corrLon[i] = dLon;
          this.corrStart[i] = wall;
        }
      }
    }
    this.version++;
  }

  /** Replaces the picture with one simulation step. `now` is the UI's current simulated time. */
  applySimTick(tick: SimTick, table: LegTable, now: number) {
    const previous = this.snapshotDisplay();
    const records: Kinematics[] = new Array(tick.count);
    for (let k = 0; k < tick.count; k++) {
      const leg = tick.leg[k];
      let callsign = this.simCallsigns.get(leg);
      if (!callsign) {
        callsign = legCallsign(table, leg);
        this.simCallsigns.set(leg, callsign);
      }
      const type = table.types[table.type[leg]];
      const perf = PERFORMANCE[type];
      const phase = tick.phase[k];
      records[k] = {
        id: `sim-${leg}`,
        lat: tick.lat[k],
        lon: tick.lon[k],
        alt: tick.alt[k],
        gs: tick.gs[k],
        trk: tick.trk[k],
        vr: tick.vr[k],
        time: tick.simTime,
        flags: phase === Phase.Taxi ? FLAG_GROUND : 0,
        phase,
        icon: ICON_INDEX.get(perf?.icon ?? 'narrow') ?? 0,
        leg,
        callsign,
        hex: null,
        reg: null,
        type,
        squawk: null,
        category: perf?.category ?? null,
        operator: null,
        country: null,
        source: 'sim',
      };
    }
    this.rebuild(records, previous, now);
  }

  /**
   * Applies live aircraft. `replace` treats the batch as the complete global picture
   * (but keeps fresher aircraft learned from a regional feed); `merge` upserts.
   */
  applyLive(states: AircraftState[], mode: 'replace' | 'merge', ref: ReferenceData | null, nowS: number) {
    const previous = this.snapshotDisplay();
    const byId = new Map<string, Kinematics>();
    if (mode === 'merge' || this.count > 0) {
      for (let i = 0; i < this.count; i++) {
        if (this.leg[i] >= 0) continue;
        const keep = mode === 'merge' || nowS - this.time[i] < 90;
        if (keep) byId.set(this.ids[i], this.record(i));
      }
    }
    if (mode === 'replace') {
      // Aircraft absent from a complete snapshot are kept only if a fresher feed saw them.
      for (const [id, r] of byId) if (nowS - r.time >= 90) byId.delete(id);
    }

    if (mode === 'replace') this.globalIds = new Set(states.map((s) => s.id));
    for (const s of states) {
      const existing = byId.get(s.id);
      if (existing && existing.time > s.posTime) {
        // Keep the fresher kinematics; still learn identity fields we didn't have.
        existing.reg ??= s.reg;
        existing.type ??= s.type;
        existing.operator ??= s.operator;
        existing.country ??= s.country;
        existing.callsign ??= s.callsign;
        continue;
      }
      const alt = nan(s.altFt);
      const vr = nan(s.vrateFpm);
      const type = s.type ?? existing?.type ?? null;
      const category = s.category ?? existing?.category ?? null;
      const typeInfo = type && ref ? ref.types.get(type) : undefined;
      byId.set(s.id, {
        id: s.id,
        lat: s.lat,
        lon: s.lon,
        alt,
        gs: nan(s.gsKt),
        trk: nan(s.trackDeg),
        vr,
        time: s.posTime,
        flags: (s.onGround ? FLAG_GROUND : 0) | (isEmergencySquawk(s.squawk) ? FLAG_EMERGENCY : 0),
        phase: classifyPhase(s.onGround, alt, vr),
        icon: ICON_INDEX.get(iconClassFor(type, category, typeInfo)) ?? 0,
        leg: -1,
        callsign: s.callsign ?? existing?.callsign ?? null,
        hex: s.hex,
        reg: s.reg ?? existing?.reg ?? null,
        type,
        squawk: s.squawk,
        category,
        operator: s.operator ?? existing?.operator ?? null,
        country: s.country ?? existing?.country ?? null,
        source: s.positionSource,
      });
      this.recordTrail(s.id, s.lat, s.lon, alt, s.posTime);
    }

    const records = [...byId.values()].filter((r) => this.globalIds.has(r.id) || nowS - r.time < LIVE_EXPIRY_S);
    // Draw low traffic first so cruising aircraft sit on top.
    records.sort((a, b) => (Number.isNaN(a.alt) ? -1 : a.alt) - (Number.isNaN(b.alt) ? -1 : b.alt));
    for (const id of this.trails.keys()) if (!byId.has(id)) this.trails.delete(id);
    this.rebuild(records, previous, nowS);
  }

  private recordTrail(id: string, lat: number, lon: number, alt: number, time: number) {
    let trail = this.trails.get(id);
    if (!trail) {
      trail = [];
      this.trails.set(id, trail);
    }
    const n = trail.length;
    if (n >= 4 && time - trail[n - 1] < TRAIL_MIN_SPACING_S) return;
    if (n >= 4 && trail[n - 4] === lat && trail[n - 3] === lon) return;
    trail.push(lat, lon, alt, time);
    if (trail.length > TRAIL_MAX_POINTS * 4) trail.splice(0, trail.length - TRAIL_MAX_POINTS * 4);
  }

  /**
   * Dead-reckons every aircraft to time `now` (epoch seconds, same clock as `time`) along
   * its last reported track and ground speed, capped at `maxExtrapolationS`.
   */
  predict(now: number, skipCorrection = false) {
    const wall = performance.now();
    const maxExtrapolationS = this.maxExtrapolationS;
    const enRouteS = Math.max(maxExtrapolationS, this.cruiseExtrapolationS);
    for (let i = 0; i < this.count; i++) {
      let la = this.lat[i];
      let lo = this.lon[i];
      const g = this.gs[i];
      const t = this.trk[i];
      if ((this.flags[i] & FLAG_GROUND) === 0 && g > 0 && t === t) {
        const cap = this.alt[i] >= EN_ROUTE_FLOOR_FT ? enRouteS : maxExtrapolationS;
        const dt = Math.min(Math.max(now - this.time[i], 0), cap);
        const nm = (g * dt) / 3600;
        const r = t * D2R;
        la = Math.max(-89.9, Math.min(89.9, la + (nm * Math.cos(r)) / 60));
        lo += (nm * Math.sin(r)) / (60 * Math.max(0.05, Math.cos(la * D2R)));
      }
      if (!skipCorrection) {
        const start = this.corrStart[i];
        if (start > 0) {
          const k = 1 - (wall - start) / CORRECTION_MS;
          if (k > 0) {
            const e = k * k * (3 - 2 * k);
            la += this.corrLat[i] * e;
            lo += this.corrLon[i] * e;
          } else {
            this.corrStart[i] = 0;
          }
        }
      }
      this.dispLat[i] = la;
      this.dispLon[i] = lo > 180 || lo < -180 ? normalizeLon(lo) : lo;
    }
  }

  summarize(nowS: number, live: boolean): TrafficSummary {
    const bands = new Array(10).fill(0);
    let ground = 0;
    let emergencies = 0;
    let withCallsign = 0;
    let withAlt = 0;
    let withSpeed = 0;
    let withTrack = 0;
    let withType = 0;
    const ages: number[] = [];
    for (let i = 0; i < this.count; i++) {
      const f = this.flags[i];
      if (f & FLAG_GROUND) ground++;
      else {
        const a = this.alt[i];
        if (a === a) bands[Math.min(9, Math.max(0, Math.floor(a / 5000)))]++;
      }
      if (f & FLAG_EMERGENCY) emergencies++;
      if (this.callsign[i]) withCallsign++;
      if (this.alt[i] === this.alt[i]) withAlt++;
      if (this.gs[i] === this.gs[i]) withSpeed++;
      if (this.trk[i] === this.trk[i]) withTrack++;
      if (this.type[i]) withType++;
      if (live) ages.push(nowS - this.time[i]);
    }
    ages.sort((a, b) => a - b);
    const pct = (v: number) => (this.count ? v / this.count : 0);
    return {
      total: this.count,
      airborne: this.count - ground,
      ground,
      emergencies,
      altitudeBands: bands,
      medianAgeS: live && ages.length ? Math.round(ages[Math.floor(ages.length / 2)]) : null,
      fieldCoverage: {
        callsign: pct(withCallsign),
        altitude: pct(withAlt),
        speed: pct(withSpeed),
        track: pct(withTrack),
        type: pct(withType),
      },
    };
  }
}

export const traffic = new Traffic();
