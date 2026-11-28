export const FT_PER_M = 3.28084;
export const KT_PER_MPS = 1.943844;
export const FPM_PER_MPS = 196.850394;
export const KM_PER_NM = 1.852;
export const MI_PER_KM = 0.621371;

export const metersToFeet = (m: number) => m * FT_PER_M;
export const mpsToKnots = (mps: number) => mps * KT_PER_MPS;
export const mpsToFpm = (mps: number) => mps * FPM_PER_MPS;
export const knotsToKmh = (kt: number) => kt * KM_PER_NM;

/** Squawk codes with a defined emergency meaning. */
export const EMERGENCY_SQUAWKS: Readonly<Record<string, string>> = {
  '7500': 'Unlawful interference',
  '7600': 'Radio failure',
  '7700': 'General emergency',
};

export const isEmergencySquawk = (squawk: string | null | undefined) => !!squawk && squawk in EMERGENCY_SQUAWKS;

/** OpenSky's numeric emitter categories mapped to ADS-B DO-260 category codes. */
const OPENSKY_CATEGORY: Readonly<Record<number, string>> = {
  2: 'A1', 3: 'A2', 4: 'A3', 5: 'A4', 6: 'A5', 7: 'A6', 8: 'A7',
  9: 'B1', 10: 'B2', 11: 'B3', 12: 'B4', 14: 'B6', 15: 'B7',
  16: 'C1', 17: 'C2', 18: 'C3', 19: 'C4', 20: 'C5',
};

export function openSkyCategory(code: unknown): string | null {
  return typeof code === 'number' ? (OPENSKY_CATEGORY[code] ?? null) : null;
}

export const CATEGORY_LABELS: Readonly<Record<string, string>> = {
  A1: 'Light aircraft',
  A2: 'Small aircraft',
  A3: 'Large aircraft',
  A4: 'High-vortex large',
  A5: 'Heavy aircraft',
  A6: 'High performance',
  A7: 'Rotorcraft',
  B1: 'Glider',
  B2: 'Lighter than air',
  B3: 'Parachutist',
  B4: 'Ultralight',
  B6: 'Drone',
  B7: 'Space vehicle',
  C1: 'Emergency vehicle',
  C2: 'Service vehicle',
  C3: 'Obstacle',
};
