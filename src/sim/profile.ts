/**
 * Vertical/speed profile of one simulated leg, from wheels-up to touchdown.
 *
 * The profile is a handful of segments in which altitude changes linearly with time and
 * true airspeed changes linearly with time, so distance flown has a closed form
 * (quadratic in time). That makes `sampleProfile` O(segments) with no integration loop.
 */

const KM_PER_KT_SECOND = 1.852 / 3600;
const SEG = 7; // stride: t0, t1, alt0, alt1, v0, v1, d0

export interface Profile {
  /** Packed segments, `SEG` numbers each. */
  segs: Float64Array;
  airborneSec: number;
  distanceKm: number;
  cruiseFt: number;
  /** Distance scale used for very short hops where climb+descent can't fit unscaled. */
  scale: number;
}

export interface ProfileSample {
  altFt: number;
  speedKt: number;
  vrateFpm: number;
  distanceKm: number;
  /** 0 = initial climb, 1 = climb, 2 = cruise, 3 = descent, 4 = approach. */
  phase: number;
}

interface Step {
  toFt: number;
  fpm: number;
  toKt: number;
}

function climbSteps(cruiseFt: number, cruiseKt: number, climbFpm: number): Step[] {
  const below10k = Math.min(250, cruiseKt);
  return [
    { toFt: Math.min(10_000, cruiseFt), fpm: climbFpm * 1.25, toKt: below10k },
    { toFt: Math.min(24_000, cruiseFt), fpm: climbFpm, toKt: below10k + (cruiseKt - below10k) * 0.65 },
    { toFt: cruiseFt, fpm: climbFpm * 0.6, toKt: cruiseKt },
  ];
}

function descentSteps(cruiseFt: number, cruiseKt: number, descentFpm: number, approachKt: number): Step[] {
  const below10k = Math.min(250, cruiseKt);
  return [
    { toFt: Math.min(24_000, cruiseFt), fpm: descentFpm, toKt: cruiseKt * 0.93 },
    { toFt: Math.min(10_000, cruiseFt), fpm: descentFpm * 1.1, toKt: below10k },
    { toFt: 0, fpm: descentFpm * 0.65, toKt: approachKt },
  ];
}

function runSteps(startFt: number, startKt: number, steps: Step[]) {
  const out: number[][] = [];
  let alt = startFt;
  let v = startKt;
  let t = 0;
  let d = 0;
  for (const step of steps) {
    if (Math.abs(step.toFt - alt) < 1) continue;
    const dt = (Math.abs(step.toFt - alt) / step.fpm) * 60;
    out.push([t, t + dt, alt, step.toFt, v, step.toKt, d]);
    d += ((v + step.toKt) / 2) * dt * KM_PER_KT_SECOND;
    t += dt;
    alt = step.toFt;
    v = step.toKt;
  }
  return { segs: out, seconds: t, km: d, endKt: v };
}

export function buildProfile(
  distanceKm: number,
  requestedCruiseFt: number,
  cruiseKt: number,
  climbFpm: number,
  descentFpm: number,
): Profile {
  const slow = cruiseKt < 330;
  const liftoffKt = slow ? 110 : 150;
  const approachKt = slow ? 115 : 140;

  // Step the cruise level down until climb + descent fit inside 92% of the leg.
  let cruiseFt = requestedCruiseFt;
  let climb = runSteps(0, liftoffKt, climbSteps(cruiseFt, cruiseKt, climbFpm));
  let descent = runSteps(cruiseFt, climb.endKt, descentSteps(cruiseFt, cruiseKt, descentFpm, approachKt));
  while (climb.km + descent.km > distanceKm * 0.92 && cruiseFt > 6000) {
    cruiseFt = Math.max(6000, cruiseFt - 2000);
    climb = runSteps(0, liftoffKt, climbSteps(cruiseFt, cruiseKt, climbFpm));
    descent = runSteps(cruiseFt, climb.endKt, descentSteps(cruiseFt, cruiseKt, descentFpm, approachKt));
  }

  const cruiseKm = Math.max(0, distanceKm - climb.km - descent.km);
  const scale = cruiseKm > 0 ? 1 : distanceKm / (climb.km + descent.km);
  const cruiseSec = cruiseKm / (cruiseKt * KM_PER_KT_SECOND);

  const rows: number[][] = [...climb.segs];
  const cruiseStartT = climb.seconds;
  const cruiseStartD = climb.km;
  if (cruiseSec > 0) rows.push([cruiseStartT, cruiseStartT + cruiseSec, cruiseFt, cruiseFt, cruiseKt, cruiseKt, cruiseStartD]);
  const descentT0 = cruiseStartT + cruiseSec;
  const descentD0 = cruiseStartD + cruiseKm;
  for (const [t0, t1, a0, a1, v0, v1, d0] of descent.segs) {
    rows.push([t0 + descentT0, t1 + descentT0, a0, a1, v0, v1, d0 + descentD0]);
  }

  const segs = new Float64Array(rows.length * SEG);
  rows.forEach((row, i) => segs.set(row, i * SEG));
  return { segs, airborneSec: descentT0 + descent.seconds, distanceKm, cruiseFt, scale };
}

/** Altitude, speed and distance flown `t` seconds after wheels-up. */
export function sampleProfile(profile: Profile, t: number, out: ProfileSample): ProfileSample {
  const { segs } = profile;
  const n = segs.length / SEG;
  let i = 0;
  while (i < n - 1 && t > segs[i * SEG + 1]) i++;
  const o = i * SEG;
  const t0 = segs[o];
  const t1 = segs[o + 1];
  const span = Math.max(1e-6, t1 - t0);
  const tau = Math.min(Math.max(0, t - t0), span);
  const a0 = segs[o + 2];
  const a1 = segs[o + 3];
  const v0 = segs[o + 4];
  const v1 = segs[o + 5];
  const frac = tau / span;

  out.altFt = a0 + (a1 - a0) * frac;
  out.speedKt = (v0 + (v1 - v0) * frac) * profile.scale;
  out.vrateFpm = ((a1 - a0) / span) * 60;
  out.distanceKm = Math.min(
    profile.distanceKm,
    (segs[o + 6] + (v0 * tau + (0.5 * (v1 - v0) * tau * tau) / span) * KM_PER_KT_SECOND) * profile.scale,
  );
  if (a1 > a0) out.phase = out.altFt < 3000 ? 0 : 1;
  else if (a1 < a0) out.phase = out.altFt < 3000 ? 4 : 3;
  else out.phase = 2;
  return out;
}
