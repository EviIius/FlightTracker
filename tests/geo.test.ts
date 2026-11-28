import { describe, expect, it } from 'vitest';
import {
  alignPath,
  alongTrackKm,
  crossTrackKm,
  destinationPoint,
  greatCirclePath,
  haversineKm,
  initialBearingDeg,
  intermediatePoint,
  normalizeLon,
  unwrapLongitudes,
} from '../shared/geo.ts';

const JFK = [40.6413, -73.7781] as const;
const LHR = [51.47, -0.4543] as const;

describe('geo', () => {
  it('measures great-circle distance', () => {
    expect(haversineKm(...JFK, ...LHR)).toBeCloseTo(5540, -1);
    expect(haversineKm(0, 0, 0, 0)).toBe(0);
  });

  it('computes initial bearing', () => {
    expect(initialBearingDeg(...JFK, ...LHR)).toBeCloseTo(51.4, 0);
    expect(initialBearingDeg(0, 0, 1, 0)).toBeCloseTo(0, 5);
    expect(initialBearingDeg(0, 0, 0, -1)).toBeCloseTo(270, 5);
  });

  it('round-trips destinationPoint with haversine', () => {
    const [lat, lon] = destinationPoint(...JFK, 51.4, 1000);
    expect(haversineKm(...JFK, lat, lon)).toBeCloseTo(1000, 3);
  });

  it('interpolates along the great circle', () => {
    expect(intermediatePoint(...JFK, ...LHR, 0)).toEqual([JFK[0], expect.closeTo(JFK[1], 9)]);
    const [lat, lon] = intermediatePoint(...JFK, ...LHR, 0.5);
    expect(haversineKm(...JFK, lat, lon)).toBeCloseTo(haversineKm(lat, lon, ...LHR), 3);
  });

  it('reports signed cross-track and along-track distance', () => {
    const [midLat, midLon] = intermediatePoint(...JFK, ...LHR, 0.3);
    expect(Math.abs(crossTrackKm(midLat, midLon, ...JFK, ...LHR))).toBeLessThan(0.01);
    expect(alongTrackKm(midLat, midLon, ...JFK, ...LHR)).toBeCloseTo(haversineKm(...JFK, ...LHR) * 0.3, 0);
    // Equator eastbound: a point to the south is on the right.
    expect(crossTrackKm(-1, 5, 0, 0, 0, 10)).toBeGreaterThan(0);
    expect(alongTrackKm(0, -5, 0, 0, 0, 10)).toBeLessThan(0);
  });

  it('keeps paths continuous across the antimeridian', () => {
    const path = greatCirclePath(37.62, -122.38, 35.55, 139.78); // SFO → HND
    for (let i = 1; i < path.length; i++) expect(Math.abs(path[i][0] - path[i - 1][0])).toBeLessThan(180);
    expect(unwrapLongitudes([[179, 0], [-179, 0]])).toEqual([[179, 0], [181, 0]]);
    expect(normalizeLon(190)).toBe(-170);
  });

  it('aligns an unwrapped path with the aircraft flying it', () => {
    // Dallas → Brisbane unwrapped from Dallas ends at -207°; the aircraft near Brisbane is drawn at 155.7°.
    const path: [number, number][] = [[-97, 33], [-180, 0], [-207, -27]];
    expect(alignPath(path, 2, 155.7)).toEqual([[263, 33], [180, 0], [153, -27]]);
    expect(alignPath(path, 0, -97)).toBe(path);
    expect(alignPath([], 0, 10)).toEqual([]);
  });
});
