/**
 * Where the sun is. NOAA's solar position algorithm (after Meeus, "Astronomical
 * Algorithms"): about 0.01° in declination and a few seconds in the equation of time
 * between 1900 and 2100, far finer than anything the map can show.
 */

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

const mod = (x: number, m: number) => ((x % m) + m) % m;
const wrap180 = (lon: number) => mod(lon + 180, 360) - 180;

export interface SunPosition {
  /** Latitude where the sun is directly overhead: the solar declination, in degrees. */
  lat: number;
  /** Longitude where the sun is directly overhead, in degrees east. */
  lon: number;
  /** Equation of time in minutes: apparent minus mean solar time. */
  equationOfTimeMin: number;
}

/** The subsolar point at a UTC instant (milliseconds since the epoch). */
export function sunPosition(epochMs: number): SunPosition {
  const julianDay = epochMs / 86_400_000 + 2_440_587.5;
  const T = (julianDay - 2_451_545) / 36_525; // Julian centuries since J2000.0

  const meanLongitude = mod(280.46646 + T * (36_000.76983 + T * 0.0003032), 360);
  const meanAnomaly = (357.52911 + T * (35_999.05029 - 0.0001537 * T)) * D2R;
  const eccentricity = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const center =
    Math.sin(meanAnomaly) * (1.914602 - T * (0.004817 + 0.000014 * T)) +
    Math.sin(2 * meanAnomaly) * (0.019993 - 0.000101 * T) +
    Math.sin(3 * meanAnomaly) * 0.000289;
  const omega = (125.04 - 1934.136 * T) * D2R;
  const apparentLongitude = (meanLongitude + center - 0.00569 - 0.00478 * Math.sin(omega)) * D2R;
  const meanObliquity = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const obliquity = (meanObliquity + 0.00256 * Math.cos(omega)) * D2R;

  const declination = Math.asin(Math.sin(obliquity) * Math.sin(apparentLongitude)) * R2D;

  const y = Math.tan(obliquity / 2) ** 2;
  const L = meanLongitude * D2R;
  const equationOfTimeMin =
    4 *
    R2D *
    (y * Math.sin(2 * L) -
      2 * eccentricity * Math.sin(meanAnomaly) +
      4 * eccentricity * y * Math.sin(meanAnomaly) * Math.cos(2 * L) -
      0.5 * y * y * Math.sin(4 * L) -
      1.25 * eccentricity * eccentricity * Math.sin(2 * meanAnomaly));

  // The sun is overhead where local apparent solar time is noon.
  const utcMinutes = mod(epochMs / 60_000, 1440);
  const lon = wrap180((720 - utcMinutes - equationOfTimeMin) / 4);
  return { lat: declination, lon, equationOfTimeMin };
}

/** Sine of the sun's elevation above the horizon at a point (no refraction). */
export function sinSunElevation(lat: number, lon: number, sun: SunPosition): number {
  const phi = lat * D2R;
  const delta = sun.lat * D2R;
  return Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.cos((lon - sun.lon) * D2R);
}

/** The sun's elevation above the horizon at a point, in degrees (negative below it). */
export function sunElevation(lat: number, lon: number, sun: SunPosition): number {
  return Math.asin(Math.max(-1, Math.min(1, sinSunElevation(lat, lon, sun)))) * R2D;
}

export type Daylight = 'day' | 'civil twilight' | 'nautical twilight' | 'astronomical twilight' | 'night';

/**
 * Standard divisions of the day by the sun's elevation. Sunrise and sunset are when the
 * top of the sun's disc meets the horizon, 0.833° below it allowing for refraction.
 */
export function daylightAt(elevationDeg: number): Daylight {
  if (elevationDeg >= -0.833) return 'day';
  if (elevationDeg >= -6) return 'civil twilight';
  if (elevationDeg >= -12) return 'nautical twilight';
  if (elevationDeg >= -18) return 'astronomical twilight';
  return 'night';
}

/** "Day, sun 34° up" or "Night, sun 21° down", for the flight panel. */
export function describeSun(elevationDeg: number): string {
  const phase = daylightAt(elevationDeg);
  const degrees = Math.round(Math.abs(elevationDeg));
  const where = degrees === 0 ? 'on the horizon' : `${degrees}° ${elevationDeg > 0 ? 'up' : 'down'}`;
  return `${phase[0].toUpperCase()}${phase.slice(1)}, sun ${where}`;
}

/**
 * How the map shades a point, by the sun's elevation in degrees: a lift on the sunlit side
 * that grows where the sun is high, and darkness that deepens through twilight to full
 * night about 14° below the horizon. Returns [lift, dark], each 0–1.
 */
export function shadeAt(elevationDeg: number): [lift: number, dark: number] {
  const lift = 0.3 * smoothstep(-1, 1.5, elevationDeg) + 0.7 * smoothstep(0, 60, elevationDeg);
  const dark = smoothstep(0.5, -14, elevationDeg);
  return [lift, dark];
}

/** 0 at `edge0`, 1 at `edge1`, smooth in between; edges may run in either direction. */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}
