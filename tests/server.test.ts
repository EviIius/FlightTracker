import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { SwrCache } from '../server/cache.ts';
import { budgetIntervalS, loadConfig } from '../server/config.ts';
import { ProviderGate } from '../server/gate.ts';
import { createApiHandler, quantizeRegion } from '../server/handler.ts';
import { UpstreamError } from '../server/http.ts';
import { AdsbxProvider } from '../server/providers/adsbx.ts';
import { OpenSkyProvider } from '../server/providers/opensky.ts';
import { decodeSnapshot } from '../shared/wire.ts';
import type { WireSnapshot } from '../shared/types.ts';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

describe('SwrCache', () => {
  it('serves fresh, then stale-while-revalidating, then refreshed', async () => {
    let now = 0;
    let n = 0;
    const cache = new SwrCache<number>({ ttlMs: 1000, maxStaleMs: 5000, now: () => now });
    const load = vi.fn(async () => ++n);
    expect(await cache.get('k', load)).toMatchObject({ value: 1, status: 'miss' });
    expect(await cache.get('k', load)).toMatchObject({ value: 1, status: 'hit' });
    now = 1500;
    expect(await cache.get('k', load)).toMatchObject({ value: 1, status: 'stale' });
    await Promise.resolve();
    await Promise.resolve();
    expect(await cache.get('k', load)).toMatchObject({ value: 2, status: 'hit' });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('collapses concurrent misses into one upstream call', async () => {
    const cache = new SwrCache<string>({ ttlMs: 1000, maxStaleMs: 0 });
    let resolve!: (v: string) => void;
    const load = vi.fn(() => new Promise<string>((r) => (resolve = r)));
    const all = Promise.all([cache.get('k', load), cache.get('k', load), cache.get('k', load)]);
    resolve('x');
    expect((await all).map((r) => r.value)).toEqual(['x', 'x', 'x']);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('falls back to the last good value when a refresh fails', async () => {
    let now = 0;
    const cache = new SwrCache<string>({ ttlMs: 1000, maxStaleMs: 1000, now: () => now });
    await cache.get('k', async () => 'good');
    now = 2500; // past ttl + maxStale: a blocking reload
    const result = await cache.get('k', async () => {
      throw new Error('upstream down');
    });
    expect(result).toMatchObject({ value: 'good', status: 'stale', refreshError: 'upstream down' });
  });

  it('says why a background refresh failed until one succeeds', async () => {
    let now = 0;
    let fail = true;
    const cache = new SwrCache<string>({ ttlMs: 1000, maxStaleMs: 10_000, now: () => now, onBackgroundError: () => undefined });
    const load = async () => {
      if (fail) throw new Error('429 Too Many Requests');
      return 'fresh';
    };
    await cache.get('k', async () => 'old');
    now = 1500;
    expect(await cache.get('k', load)).not.toHaveProperty('refreshError'); // revalidating, no verdict yet
    await new Promise((r) => setTimeout(r, 0));
    expect(await cache.get('k', load)).toMatchObject({ value: 'old', status: 'stale', refreshError: '429 Too Many Requests' });
    fail = false;
    await new Promise((r) => setTimeout(r, 0));
    await cache.get('k', load);
    await new Promise((r) => setTimeout(r, 0));
    expect(await cache.get('k', load)).toMatchObject({ value: 'fresh', status: 'hit' });
    expect(await cache.get('k', load)).not.toHaveProperty('refreshError');
  });
});

describe('ProviderGate', () => {
  it('backs off exponentially and resets on success', () => {
    const now = 0;
    const gate = new ProviderGate('p', () => now);
    gate.failure(new Error('x'));
    expect(gate.backoffUntil).toBe(15_000);
    gate.failure(new Error('x'));
    expect(gate.backoffUntil).toBe(30_000);
    gate.failure(new UpstreamError('p', 'rate limited', 429, 5));
    expect(gate.backoffUntil).toBe(5_000);
    gate.success();
    expect(gate.backoffUntil).toBeNull();
    expect(() => gate.assertOpen()).not.toThrow();
  });
});

describe('config', () => {
  it('derives the refresh interval from the credit budget', () => {
    expect(budgetIntervalS(400)).toBe(908);
    expect(budgetIntervalS(4000)).toBe(91);
    expect(budgetIntervalS(8000)).toBe(46);
    expect(loadConfig({}).opensky.minIntervalS).toBe(908);
    expect(loadConfig({ OPENSKY_CLIENT_ID: 'a', OPENSKY_CLIENT_SECRET: 'b' }).opensky.minIntervalS).toBe(91);
    expect(loadConfig({}).adsbx.id).toBe('adsb.lol');
  });

  it('quantizes regions so nearby viewers share cache entries', () => {
    expect(quantizeRegion(47.46, 8.57, 30)).toEqual({ lat: 47.5, lon: 8.5, radius: 50 });
    expect(quantizeRegion(10, 181, 900)).toEqual({ lat: 10, lon: -179, radius: 250 });
  });
});

function handler(responses: { opensky?: () => Response; adsbx?: () => Response }) {
  const config = loadConfig({ OPENSKY_MIN_INTERVAL_S: '60' });
  const openskyFetch = vi.fn(async () => responses.opensky!());
  const adsbxFetch = vi.fn(async () => responses.adsbx!());
  const handle = createApiHandler({
    config,
    log: () => undefined,
    opensky: new OpenSkyProvider({ baseUrl: 'https://os', tokenUrl: 'https://auth', timeoutMs: 1000, fetchImpl: openskyFetch as never }),
    adsbx: new AdsbxProvider({ id: 'adsb.lol', baseUrl: 'https://lol/v2', timeoutMs: 1000, ratePerSecond: 100, dailyBudget: 1000, fetchImpl: adsbxFetch as never }),
  });
  return { handle, openskyFetch, adsbxFetch };
}

const get = (handle: (r: Request) => Promise<Response>, path: string, init?: RequestInit) => handle(new Request(`http://test${path}`, init));

describe('API handler', () => {
  it('serves the global snapshot and caches it', async () => {
    const { handle, openskyFetch } = handler({ opensky: () => new Response(fixture('opensky-switzerland.json')) });
    const first = await get(handle, '/api/aircraft');
    expect(first.status).toBe(200);
    expect(first.headers.get('x-cache')).toBe('MISS');
    const body = (await first.json()) as WireSnapshot;
    expect(body.meta).toMatchObject({ provider: 'opensky', scope: 'global', rejected: 1, intervalS: 60 });
    expect(body.meta).not.toHaveProperty('upstreamError');
    expect(decodeSnapshot(body)).toHaveLength(13);
    const second = await get(handle, '/api/aircraft');
    expect(second.headers.get('x-cache')).toBe('HIT');
    expect(openskyFetch).toHaveBeenCalledTimes(1);
  });

  it('serves regional and single-aircraft data', async () => {
    const { handle } = handler({ adsbx: () => new Response(fixture('adsblol-zurich.json')) });
    const region = await get(handle, '/api/region?lat=47.45&lon=8.56&radius=30');
    const regional = (await region.json()) as WireSnapshot;
    expect(regional.count).toBe(5);
    expect(regional.meta.intervalS).toBe(15);
    const one = await get(handle, '/api/aircraft/AB4489');
    expect(one.status).toBe(200);
  });

  it('validates input', async () => {
    const { handle } = handler({});
    expect((await get(handle, '/api/region?lat=95&lon=0')).status).toBe(400);
    expect((await get(handle, '/api/nope')).status).toBe(404);
    expect((await get(handle, '/api/aircraft', { method: 'POST' })).status).toBe(405);
  });

  it('reports upstream failures and then backs off', async () => {
    const { handle, openskyFetch } = handler({ opensky: () => new Response('oops', { status: 500 }) });
    const first = await get(handle, '/api/aircraft');
    expect(first.status).toBe(502);
    expect(((await first.json()) as { error: { code: string } }).error.code).toBe('upstream_unavailable');
    expect((await get(handle, '/api/aircraft')).status).toBe(503);
    expect(openskyFetch).toHaveBeenCalledTimes(1);
  });

  it('answers CORS preflight and health checks', async () => {
    const { handle } = handler({});
    const preflight = await get(handle, '/api/aircraft', { method: 'OPTIONS', headers: { Origin: 'https://example.com' } });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('*');
    const health = await (await get(handle, '/api/health')).json();
    expect(health.providers.map((p: { id: string }) => p.id)).toEqual(['opensky', 'adsb.lol']);
  });
});
