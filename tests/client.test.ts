import { describe, expect, it } from 'vitest';
import type { AircraftState } from '../shared/types.ts';
import { decodeSnapshot, encodeSnapshot } from '../shared/wire.ts';
import { altitudeColor } from '../src/domain/altitudeColor.ts';
import { formatAltitude, formatDuration, formatTrack, formatVrate } from '../src/domain/format.ts';
import { callsignCandidates } from '../src/domain/search.ts';
import type { Airport, ReferenceData } from '../src/data/reference.ts';
import { assessRoute, parseCallsign } from '../src/data/routes.ts';
import { classifyPhase, Traffic, FLAG_GROUND } from '../src/data/traffic.ts';
import { Phase } from '../src/sim/engine.ts';

const state = (patch: Partial<AircraftState>): AircraftState => ({
  id: 'abc123', hex: 'abc123', callsign: 'TST1', lat: 0, lon: 0, altFt: 35000, gsKt: 480, trackDeg: 90,
  vrateFpm: 0, onGround: false, squawk: '1000', category: 'A3', posTime: 1000, reg: null, type: null,
  operator: null, country: null, positionSource: 'adsb', ...patch,
});

describe('wire format', () => {
  it('round-trips aircraft', () => {
    const aircraft = [state({}), state({ id: 'def456', hex: 'def456', callsign: null, altFt: null, onGround: true })];
    const meta = { provider: 'opensky', scope: 'global', dataTime: 1, fetchedAt: 1, servedAt: 1, cache: 'miss', upstreamMs: 10, refreshInS: 60, quotaRemaining: null, rejected: 0, warnings: [] } as const;
    expect(decodeSnapshot(encodeSnapshot({ ...meta, warnings: [] }, aircraft))).toEqual(aircraft);
  });

  it('rejects truncated payloads', () => {
    const wire = encodeSnapshot({ provider: 'opensky', scope: 'global', dataTime: 1, fetchedAt: 1, servedAt: 1, cache: 'miss', upstreamMs: null, refreshInS: null, quotaRemaining: null, rejected: 0, warnings: [] }, [state({})]);
    wire.cols.lat = [];
    expect(() => decodeSnapshot(wire)).toThrow(/Column lat/);
  });
});

describe('Traffic', () => {
  it('dead-reckons along the reported track', () => {
    const t = new Traffic();
    t.applyLive([state({ posTime: 1000, gsKt: 360, trackDeg: 90 })], 'replace', null, 1000);
    t.predict(1060);
    // 360 kt for 60 s = 6 nm = 0.1° of longitude at the equator.
    expect(t.dispLon[0]).toBeCloseTo(0.1, 3);
    expect(t.dispLat[0]).toBeCloseTo(0, 6);
  });

  it('caps extrapolation and leaves ground traffic in place', () => {
    const t = new Traffic();
    t.maxExtrapolationS = 30;
    t.applyLive([state({ posTime: 1000, gsKt: 360, trackDeg: 0 }), state({ id: 'g', hex: 'aaaaaa', onGround: true, gsKt: 15 })], 'replace', null, 1000);
    t.predict(5000);
    expect(t.dispLat[t.get('abc123')]).toBeCloseTo(0.05, 3);
    expect(t.flags[t.get('g')] & FLAG_GROUND).toBeTruthy();
    expect(t.dispLat[t.get('g')]).toBe(0);
  });

  it('keeps fresher regional positions when a slower global snapshot arrives', () => {
    const t = new Traffic();
    t.applyLive([state({ posTime: 1100, lat: 5, reg: 'N1' })], 'merge', null, 1100);
    t.applyLive([state({ posTime: 1000, lat: 4, country: 'United States' })], 'replace', null, 1100);
    const i = t.get('abc123');
    expect(t.lat[i]).toBe(5);
    expect(t.reg[i]).toBe('N1');
    expect(t.country[i]).toBe('United States');
  });

  it('drops aircraft that stop reporting', () => {
    const t = new Traffic();
    // Seen only by the regional feed: gone after five minutes of silence.
    t.applyLive([state({ posTime: 1000 })], 'merge', null, 1000);
    t.applyLive([], 'merge', null, 1400);
    expect(t.count).toBe(0);
    // Missing from a newer worldwide snapshot: gone.
    t.applyLive([state({ posTime: 2000 })], 'replace', null, 2000);
    t.applyLive([state({ id: 'other', hex: 'bbbbbb', posTime: 2900 })], 'replace', null, 2900);
    expect(t.get('abc123')).toBe(-1);
    expect(t.count).toBe(1);
  });

  it('keeps the latest worldwide snapshot however old it is', () => {
    // Anonymous OpenSky access refreshes about every 15 minutes; the sky must not empty out in between.
    const t = new Traffic();
    t.applyLive([state({ posTime: 1000 })], 'replace', null, 1600);
    expect(t.count).toBe(1);
    t.applyLive([state({ id: 'near', hex: 'dddddd', posTime: 1890 })], 'merge', null, 1900);
    expect(t.get('abc123')).toBeGreaterThanOrEqual(0);
  });

  it('extrapolates en-route traffic further when worldwide updates are sparse', () => {
    const t = new Traffic();
    t.maxExtrapolationS = 150;
    t.cruiseExtrapolationS = 900;
    t.applyLive(
      [state({ posTime: 1000, gsKt: 360, trackDeg: 90 }), state({ id: 'low', hex: 'cccccc', altFt: 5000, gsKt: 360, trackDeg: 90, lat: 10 })],
      'replace', null, 1000,
    );
    t.predict(1600);
    // 600 s at 360 kt = 60 nm = 1° of longitude at the equator.
    expect(t.dispLon[t.get('abc123')]).toBeCloseTo(1, 3);
    // Low traffic is still capped at 150 s: 15 nm at 10°N.
    expect(t.dispLon[t.get('low')]).toBeCloseTo(15 / 60 / Math.cos((10 * Math.PI) / 180), 3);
  });

  it('classifies flight phase from telemetry', () => {
    expect(classifyPhase(true, 0, 0)).toBe(Phase.Taxi);
    expect(classifyPhase(false, 1500, 1800)).toBe(Phase.Takeoff);
    expect(classifyPhase(false, 20000, 2000)).toBe(Phase.Climb);
    expect(classifyPhase(false, 37000, 0)).toBe(Phase.Cruise);
    expect(classifyPhase(false, 2500, -700)).toBe(Phase.Approach);
  });
});

const airport = (index: number, code: string, lat: number, lon: number): Airport => ({
  index, code, icao: code, iata: code.slice(1), name: code, city: code, country: 'XX', lat, lon, elevFt: 0, size: 3,
});

describe('route plausibility', () => {
  const jfk = airport(0, 'KJFK', 40.64, -73.78);
  const lhr = airport(1, 'EGLL', 51.47, -0.45);
  const dxb = airport(2, 'OMDB', 25.25, 55.36);

  it('accepts an aircraft near the expected path', () => {
    expect(assessRoute([jfk, lhr], 50.5, -30, )).toMatchObject({ legIndex: 0, confidence: 'plausible' });
  });

  it('flags an aircraft far from it', () => {
    expect(assessRoute([jfk, lhr], 20, -40).confidence).toBe('unlikely');
  });

  it('picks the right leg of a multi-stop flight', () => {
    expect(assessRoute([jfk, lhr, dxb], 42, 25).legIndex).toBe(1);
  });

  it('parses ICAO callsigns only', () => {
    expect(parseCallsign('UAL1')).toEqual({ prefix: 'UAL', number: '1' });
    expect(parseCallsign('EJU49NG')).toEqual({ prefix: 'EJU', number: '49NG' });
    expect(parseCallsign('N123AB')).toBeNull();
  });
});

describe('search', () => {
  it('expands IATA flight numbers into callsigns', () => {
    const ref = { airlinesByIata: new Map([['UA', ['UAL']], ['BA', ['BAW']]]) } as unknown as ReferenceData;
    expect(callsignCandidates('UA1', ref)).toEqual(['UA1', 'UAL1']);
    expect(callsignCandidates('ba 117', ref)).toContain('BAW117');
  });
});

describe('formatting', () => {
  it('speaks like a pilot', () => {
    expect(formatAltitude(37000)).toBe('FL370');
    expect(formatAltitude(12510)).toBe('12,500 ft');
    expect(formatAltitude(0, true)).toBe('On ground');
    expect(formatVrate(80)).toBe('Level');
    expect(formatVrate(-1830)).toBe('−1,850 ft/min');
    expect(formatTrack(0)).toBe('360° N');
    expect(formatTrack(271)).toBe('271° W');
    expect(formatDuration(3 * 3600 + 5 * 60)).toBe('3h 05m');
  });

  it('colors altitude from warm to cool', () => {
    const [r0, , b0] = altitudeColor(0);
    const [r1, , b1] = altitudeColor(38000);
    expect(r0).toBeGreaterThan(b0);
    expect(b1).toBeGreaterThan(r1);
  });
});
