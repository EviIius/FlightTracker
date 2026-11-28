import { destinationPoint, initialBearingDeg, intermediatePoint, normalizeBearing } from '../../shared/geo.ts';
import { buildProfile, sampleProfile, type Profile, type ProfileSample } from './profile.ts';
import type { AirportColumns, LegTable } from './schedule.ts';
import { rand } from './random.ts';

export const DAY_S = 86_400;

/** Flight phase codes shared by the simulation and the live-data phase classifier. */
export const Phase = { Taxi: 0, Takeoff: 1, Climb: 2, Cruise: 3, Descent: 4, Approach: 5 } as const;
export type Phase = (typeof Phase)[keyof typeof Phase];

export const PHASE_LABELS: Record<Phase, string> = {
  0: 'On ground',
  1: 'Takeoff',
  2: 'Climbing',
  3: 'Cruising',
  4: 'Descending',
  5: 'Approach',
};

export interface LegState {
  lat: number;
  lon: number;
  altFt: number;
  gsKt: number;
  trackDeg: number;
  vrateFpm: number;
  onGround: boolean;
  phase: Phase;
  /** Distance flown along the route, km. */
  flownKm: number;
}

/** Seconds since pushback for a leg at UTC time `t` (epoch seconds), or -1 when not active. */
export function secondsIntoLeg(table: LegTable, leg: number, t: number): number {
  const daySec = ((t % DAY_S) + DAY_S) % DAY_S;
  let rel = (daySec - table.startSec[leg]) % DAY_S;
  if (rel < 0) rel += DAY_S;
  return rel < table.totalSec[leg] ? rel : -1;
}

export function legProfile(table: LegTable, leg: number): Profile {
  return buildProfile(table.distanceKm[leg], table.cruiseFt[leg], table.cruiseKt[leg], table.climbFpm[leg], table.descentFpm[leg]);
}

const PROFILE_PHASE: Phase[] = [Phase.Takeoff, Phase.Climb, Phase.Cruise, Phase.Descent, Phase.Approach];
const scratch: ProfileSample = { altFt: 0, speedKt: 0, vrateFpm: 0, distanceKm: 0, phase: 0 };

/** Parked/taxiing position: a deterministic spot within ~1 km of the airport reference point. */
function groundPosition(airports: AirportColumns, airport: number, seed: number, salt: number) {
  const bearing = rand(seed, salt) * 360;
  const km = 0.25 + rand(seed, salt + 1) * 0.9;
  return { position: destinationPoint(airports.lat[airport], airports.lon[airport], bearing, km), heading: rand(seed, salt + 2) * 360 };
}

/**
 * Full state of a leg `tau` seconds after pushback. Positions follow the great circle with
 * a smooth, per-flight lateral offset (peaking mid-route) so parallel flights on the same
 * city pair don't render as a single line.
 */
export function legStateAt(
  table: LegTable,
  airports: AirportColumns,
  leg: number,
  tau: number,
  profile: Profile,
  out: LegState,
): LegState {
  const from = table.from[leg];
  const to = table.to[leg];
  const taxiOut = table.taxiOutSec[leg];
  const airborne = tau - taxiOut;

  if (airborne < 0 || airborne > profile.airborneSec) {
    const atOrigin = airborne < 0;
    const { position, heading } = groundPosition(airports, atOrigin ? from : to, table.seed[leg], atOrigin ? 11 : 21);
    out.lat = position[0];
    out.lon = position[1];
    out.altFt = airports.elevFt[atOrigin ? from : to];
    out.gsKt = 0;
    out.trackDeg = heading;
    out.vrateFpm = 0;
    out.onGround = true;
    out.phase = Phase.Taxi;
    out.flownKm = atOrigin ? 0 : table.distanceKm[leg];
    return out;
  }

  const s = sampleProfile(profile, airborne, scratch);
  const total = table.distanceKm[leg];
  const f = total > 0 ? Math.min(1, s.distanceKm / total) : 1;
  const fromLat = airports.lat[from];
  const fromLon = airports.lon[from];
  const toLat = airports.lat[to];
  const toLon = airports.lon[to];
  const [baseLat, baseLon] = intermediatePoint(fromLat, fromLon, toLat, toLon, f);
  const ahead = Math.min(1, f + 0.002);
  const [aheadLat, aheadLon] = intermediatePoint(fromLat, fromLon, toLat, toLon, ahead);
  const course = f < 0.999 ? initialBearingDeg(baseLat, baseLon, aheadLat, aheadLon) : initialBearingDeg(fromLat, fromLon, toLat, toLon);

  const peak = table.offsetKm[leg];
  const offset = peak * Math.sin(Math.PI * f);
  const [lat, lon] = Math.abs(offset) > 0.01 ? destinationPoint(baseLat, baseLon, course + 90, offset) : [baseLat, baseLon];
  const slope = total > 0 ? ((peak * Math.PI) / total) * Math.cos(Math.PI * f) : 0;
  const elevation = airports.elevFt[from] * (1 - f) + airports.elevFt[to] * f;

  out.lat = lat;
  out.lon = lon;
  out.altFt = Math.round(s.altFt + elevation * Math.max(0, 1 - s.altFt / 10_000));
  out.gsKt = s.speedKt;
  out.trackDeg = normalizeBearing(course + (Math.atan(slope) * 180) / Math.PI);
  out.vrateFpm = s.vrateFpm;
  out.onGround = false;
  out.phase = PROFILE_PHASE[s.phase];
  out.flownKm = s.distanceKm;
  return out;
}

/** Wheels-up and touchdown, in epoch seconds, for the occurrence of a leg active at `t`. */
export function legTimes(table: LegTable, leg: number, t: number, profile: Profile) {
  const tau = secondsIntoLeg(table, leg, t);
  const pushback = t - Math.max(0, tau);
  const takeoff = pushback + table.taxiOutSec[leg];
  const landing = takeoff + profile.airborneSec;
  return { pushback, takeoff, landing, onBlocks: landing + table.taxiInSec[leg] };
}

/**
 * Samples the whole leg for the flight panel: positions for the route line and an
 * altitude/speed series for the profile chart.
 */
export function sampleLeg(table: LegTable, airports: AirportColumns, leg: number, profile: Profile, samples = 160) {
  const state: LegState = { lat: 0, lon: 0, altFt: 0, gsKt: 0, trackDeg: 0, vrateFpm: 0, onGround: false, phase: Phase.Taxi, flownKm: 0 };
  const taxiOut = table.taxiOutSec[leg];
  const points: { t: number; lat: number; lon: number; altFt: number; gsKt: number }[] = [];
  for (let i = 0; i <= samples; i++) {
    const airborne = (profile.airborneSec * i) / samples;
    legStateAt(table, airports, leg, taxiOut + airborne, profile, state);
    points.push({ t: airborne, lat: state.lat, lon: state.lon, altFt: state.altFt, gsKt: state.gsKt });
  }
  return points;
}
