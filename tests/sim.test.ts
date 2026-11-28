import { describe, expect, it } from 'vitest';
import { PERFORMANCE } from '../src/domain/aircraftClass.ts';
import { DAY_S, legProfile, legStateAt, Phase, secondsIntoLeg, type LegState } from '../src/sim/engine.ts';
import { buildProfile, sampleProfile, type ProfileSample } from '../src/sim/profile.ts';
import { hash32, rand } from '../src/sim/random.ts';
import { buildLegTable, chooseCruiseFt, legCallsign, type AirportColumns } from '../src/sim/schedule.ts';

const airports: AirportColumns = {
  code: ['KJFK', 'EGLL', 'KBOS', 'KLAX'],
  lat: Float64Array.from([40.6413, 51.47, 42.3656, 33.9425]),
  lon: Float64Array.from([-73.7781, -0.4543, -71.0096, -118.4081]),
  elevFt: Float32Array.from([13, 83, 20, 128]),
  size: Uint8Array.from([3, 3, 3, 3]),
};
const flights = { airlines: ['BAW', 'DAL'], counts: [2, 1], numbers: '117,178,9', legs: '0.1;1.0;2.0.3' };
const fleets = { BAW: [['B77W', 10] as [string, number], ['A320', 30] as [string, number]] };
const sample = (): ProfileSample => ({ altFt: 0, speedKt: 0, vrateFpm: 0, distanceKm: 0, phase: 0 });

describe('flight profile', () => {
  it('flies exactly the leg distance, from ground to ground', () => {
    const p = buildProfile(5540, 37_000, 490, 2400, 2200);
    const s = sample();
    expect(sampleProfile(p, 0, s).altFt).toBe(0);
    expect(sampleProfile(p, p.airborneSec, s).distanceKm).toBeCloseTo(5540, 3);
    expect(s.altFt).toBeCloseTo(0, 6);
    expect(p.airborneSec / 3600).toBeGreaterThan(6);
    expect(p.airborneSec / 3600).toBeLessThan(7.5);
  });

  it('never flies backwards', () => {
    const p = buildProfile(800, 35_000, 450, 2400, 2200);
    const s = sample();
    let last = -1;
    for (let t = 0; t <= p.airborneSec; t += 30) {
      const d = sampleProfile(p, t, s).distanceKm;
      expect(d).toBeGreaterThanOrEqual(last);
      last = d;
    }
  });

  it('lowers the cruise level when the hop is too short to reach it', () => {
    expect(buildProfile(120, 37_000, 450, 2400, 2200).cruiseFt).toBeLessThan(20_000);
  });

  it('follows the semicircular rule', () => {
    const perf = PERFORMANCE.B738;
    expect((chooseCruiseFt(2000, 90, perf, 0.5) / 1000) % 2).toBe(1); // eastbound: odd
    expect((chooseCruiseFt(2000, 270, perf, 0.5) / 1000) % 2).toBe(0); // westbound: even
  });
});

describe('schedule', () => {
  it('is deterministic', () => {
    const a = buildLegTable(flights, airports, fleets);
    const b = buildLegTable(flights, airports, fleets);
    expect(Array.from(a.startSec)).toEqual(Array.from(b.startSec));
    expect(a.types).toEqual(b.types);
  });

  it('expands multi-stop flights into consecutive legs', () => {
    const table = buildLegTable(flights, airports, fleets);
    expect(table.count).toBe(4);
    expect(legCallsign(table, 3)).toBe('DAL9');
    expect(table.legNo[3]).toBe(1);
    expect(table.startSec[3]).toBeGreaterThan(table.startSec[2] + table.totalSec[2]);
  });

  it('picks a long-haul type for a transatlantic leg', () => {
    const table = buildLegTable(flights, airports, fleets);
    expect(table.types[table.type[0]]).toBe('B77W');
  });

  it('wraps legs across midnight', () => {
    const table = buildLegTable(flights, airports, fleets);
    const start = table.startSec[0];
    const midFlight = start + table.totalSec[0] / 2;
    expect(secondsIntoLeg(table, 0, midFlight)).toBeCloseTo(table.totalSec[0] / 2, 6);
    expect(secondsIntoLeg(table, 0, midFlight + DAY_S)).toBeCloseTo(table.totalSec[0] / 2, 6);
    expect(secondsIntoLeg(table, 0, start + table.totalSec[0] + 1)).toBe(-1);
  });

  it('puts aircraft at the right airports before and after the flight', () => {
    const table = buildLegTable(flights, airports, fleets);
    const p = legProfile(table, 0);
    const s: LegState = { lat: 0, lon: 0, altFt: 0, gsKt: 0, trackDeg: 0, vrateFpm: 0, onGround: false, phase: 0, flownKm: 0 };
    legStateAt(table, airports, 0, 1, p, s);
    expect(s.onGround).toBe(true);
    expect(s.phase).toBe(Phase.Taxi);
    expect(Math.abs(s.lat - airports.lat[0])).toBeLessThan(0.05);
    legStateAt(table, airports, 0, table.taxiOutSec[0] + p.airborneSec / 2, p, s);
    expect(s.onGround).toBe(false);
    expect(s.altFt).toBeGreaterThan(30_000);
    expect(s.phase).toBe(Phase.Cruise);
    legStateAt(table, airports, 0, table.totalSec[0] - 1, p, s);
    expect(s.onGround).toBe(true);
    expect(Math.abs(s.lat - airports.lat[1])).toBeLessThan(0.05);
  });
});

describe('random', () => {
  it('is deterministic and uniform-ish', () => {
    expect(hash32('UAL1')).toBe(hash32('UAL1'));
    let sum = 0;
    for (let i = 0; i < 10_000; i++) {
      const u = rand(12345, i);
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThan(1);
      sum += u;
    }
    expect(sum / 10_000).toBeCloseTo(0.5, 1);
  });
});
