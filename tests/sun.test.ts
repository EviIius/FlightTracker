import { describe, expect, it } from 'vitest';
import { daylightAt, describeSun, shadeAt, sunElevation, sunPosition } from '../src/domain/sun.ts';

const at = (iso: string) => sunPosition(Date.parse(iso));

describe('sun position', () => {
  it('puts the sun over the equator at the 2026 equinoxes', () => {
    expect(at('2026-03-20T14:46:00Z').lat).toBeCloseTo(0, 1);
    expect(Math.abs(at('2026-03-20T14:46:00Z').lat)).toBeLessThan(0.02);
    expect(Math.abs(at('2026-09-23T00:05:00Z').lat)).toBeLessThan(0.02);
  });

  it('puts the sun over the tropics at the 2026 solstices', () => {
    expect(Math.abs(at('2026-06-21T08:24:00Z').lat - 23.436)).toBeLessThan(0.01);
    expect(Math.abs(at('2026-12-21T20:50:00Z').lat + 23.436)).toBeLessThan(0.01);
  });

  it('reproduces the extremes of the equation of time', () => {
    expect(Math.abs(at('2026-11-03T12:00:00Z').equationOfTimeMin - 16.43)).toBeLessThan(0.15);
    expect(Math.abs(at('2026-02-11T12:00:00Z').equationOfTimeMin + 14.22)).toBeLessThan(0.15);
  });

  it('puts the sun just east of Greenwich at 12:00 UTC on the June solstice', () => {
    const sun = at('2026-06-21T12:00:00Z');
    // The sun is a minute or two "slow" in late June, so it hasn't reached Greenwich yet.
    expect(sun.lon).toBeGreaterThan(0);
    expect(sun.lon).toBeLessThan(1);
  });

  it('keeps the subsolar longitude in range', () => {
    for (let h = 0; h < 48; h++) {
      const { lon } = sunPosition(Date.parse('2026-01-01T00:00:00Z') + h * 3_600_000);
      expect(lon).toBeGreaterThanOrEqual(-180);
      expect(lon).toBeLessThan(180);
    }
  });
});

describe('sun elevation', () => {
  it('is 90° under the sun and -90° on the far side', () => {
    const sun = at('2026-06-21T12:00:00Z');
    expect(sunElevation(sun.lat, sun.lon, sun)).toBeCloseTo(90, 5);
    expect(sunElevation(-sun.lat, sun.lon - 180, sun)).toBeCloseTo(-90, 5);
  });

  it('matches published sunrise and sunset times in New York on the June solstice', () => {
    // 5:25 am and 8:31 pm EDT; sunrise and sunset are when the sun is 0.833° below the horizon.
    const nyc = [40.7128, -74.006] as const;
    const rise = sunElevation(...nyc, at('2026-06-21T09:25:00Z'));
    const set = sunElevation(...nyc, at('2026-06-22T00:31:00Z'));
    expect(Math.abs(rise + 0.833)).toBeLessThan(0.3);
    expect(Math.abs(set + 0.833)).toBeLessThan(0.3);
  });
});

describe('daylight', () => {
  it('names the standard divisions of the day', () => {
    expect(daylightAt(12)).toBe('day');
    expect(daylightAt(-0.5)).toBe('day');
    expect(daylightAt(-3)).toBe('civil twilight');
    expect(daylightAt(-9)).toBe('nautical twilight');
    expect(daylightAt(-15)).toBe('astronomical twilight');
    expect(daylightAt(-30)).toBe('night');
  });

  it('describes the sun for the flight panel', () => {
    expect(describeSun(34.2)).toBe('Day, sun 34° up');
    expect(describeSun(-21.4)).toBe('Night, sun 21° down');
    expect(describeSun(-3)).toBe('Civil twilight, sun 3° down');
    expect(describeSun(0.2)).toBe('Day, sun on the horizon');
  });

  it('shades from a lift under a high sun to full darkness past twilight', () => {
    expect(shadeAt(60)).toEqual([1, 0]);
    expect(shadeAt(-20)).toEqual([0, 1]);
    let previous = shadeAt(90);
    for (let h = 89; h >= -20; h--) {
      const current = shadeAt(h);
      expect(current[0]).toBeLessThanOrEqual(previous[0]);
      expect(current[1]).toBeGreaterThanOrEqual(previous[1]);
      previous = current;
    }
  });
});
