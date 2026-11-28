import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalizeAdsbxResponse, AdsbxProvider } from '../server/providers/adsbx.ts';
import { normalizeOpenSkyResponse, OpenSkyProvider } from '../server/providers/opensky.ts';
import { UpstreamError } from '../server/http.ts';

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const opensky = fixture('opensky-switzerland.json');
const adsblol = fixture('adsblol-zurich.json');

describe('OpenSky normalizer (real response)', () => {
  const { aircraft, rejected, dataTime } = normalizeOpenSkyResponse(opensky);

  it('drops positions older than two minutes', () => {
    expect(rejected).toBe(1);
    expect(aircraft.map((a) => a.callsign)).not.toContain('EJU49NG');
    expect(aircraft).toHaveLength(13);
    expect(dataTime).toBe(1795852367);
  });

  it('converts units and trims callsigns', () => {
    const a = aircraft.find((x) => x.callsign === 'NSZ92DC')!;
    expect(a.hex).toBe('4aca06');
    expect(a.altFt).toBe(39000); // 11,887.2 m
    expect(a.gsKt).toBe(468); // 240.62 m/s
    expect(a.trackDeg).toBeCloseTo(188.98);
    expect(a.vrateFpm).toBe(0);
    expect(a.country).toBe('Sweden');
    expect(a.positionSource).toBe('adsb');
  });

  it('keeps aircraft on the ground with no altitude', () => {
    const a = aircraft.find((x) => x.callsign === 'VLG51V')!;
    expect(a.onGround).toBe(true);
    expect(a.altFt).toBeNull();
    expect(a.posTime).toBe(1795852260); // time_position, not last_contact
  });

  it('tolerates empty and malformed payloads', () => {
    expect(normalizeOpenSkyResponse({ time: 1, states: null }).aircraft).toEqual([]);
    expect(normalizeOpenSkyResponse({ time: 1, states: [['zz'] as never] }).rejected).toBe(1);
  });
});

describe('ADSBx v2 normalizer (real adsb.lol response)', () => {
  const { aircraft, rejected } = normalizeAdsbxResponse(adsblol);

  it('maps identity fields', () => {
    expect(rejected).toBe(0);
    const dal = aircraft.find((a) => a.callsign === 'DAL184')!;
    expect(dal).toMatchObject({ hex: 'ab4489', reg: 'N825MH', type: 'B764', category: 'A5', altFt: 33550, vrateFpm: -2240 });
    expect(dal.posTime).toBe(Math.round(1795852393.007 - 0.309));
  });

  it('understands "ground" as an altitude', () => {
    const swr = aircraft.find((a) => a.callsign === 'SWR96E')!;
    expect(swr.onGround).toBe(true);
    expect(swr.altFt).toBe(0);
  });
});

function fakeFetch(responses: (Response | Error)[]) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const impl = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const next = responses.shift();
    if (!next) throw new Error('no more responses');
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return { impl, calls };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

describe('OpenSkyProvider', () => {
  it('uses OAuth client credentials and reports remaining credits', async () => {
    const { impl, calls } = fakeFetch([
      json({ access_token: 'tok', expires_in: 1800 }),
      json(opensky, 200, { 'X-Rate-Limit-Remaining': '3992' }),
    ]);
    const provider = new OpenSkyProvider({ baseUrl: 'https://os', tokenUrl: 'https://auth', clientId: 'id', clientSecret: 's', timeoutMs: 1000, fetchImpl: impl });
    const batch = await provider.fetchGlobal();
    expect(batch.aircraft).toHaveLength(13);
    expect(batch.quotaRemaining).toBe(3992);
    expect(calls[0].url).toBe('https://auth');
    expect(String(calls[0].init?.body)).toContain('grant_type=client_credentials');
    expect((calls[1].init?.headers as Record<string, string>).Authorization).toBe('Bearer tok');
  });

  it('refreshes the token once on 401', async () => {
    const { impl, calls } = fakeFetch([
      json({ access_token: 'old' }),
      json({}, 401),
      json({ access_token: 'new' }),
      json(opensky),
    ]);
    const provider = new OpenSkyProvider({ baseUrl: 'https://os', tokenUrl: 'https://auth', clientId: 'id', clientSecret: 's', timeoutMs: 1000, fetchImpl: impl });
    await provider.fetchGlobal();
    expect((calls[3].init?.headers as Record<string, string>).Authorization).toBe('Bearer new');
  });

  it('backs off for as long as a 429 says', async () => {
    let now = 1_000_000;
    const { impl } = fakeFetch([json({}, 429, { 'X-Rate-Limit-Retry-After-Seconds': '600' })]);
    const provider = new OpenSkyProvider({ baseUrl: 'https://os', tokenUrl: 'https://auth', timeoutMs: 1000, fetchImpl: impl, now: () => now });
    await expect(provider.fetchGlobal()).rejects.toBeInstanceOf(UpstreamError);
    expect(provider.gate.backoffUntil).toBe(now + 600_000);
    await expect(provider.fetchGlobal()).rejects.toThrow(/backing off/);
    now += 601_000;
    expect(() => provider.gate.assertOpen()).not.toThrow();
  });
});

describe('AdsbxProvider', () => {
  it('sends the API key and stops when the daily budget is spent', async () => {
    const { impl, calls } = fakeFetch(Array.from({ length: 12 }, () => json(adsblol)));
    const provider = new AdsbxProvider({ id: 'adsb.lol', baseUrl: 'https://lol/v2', apiKey: 'k', timeoutMs: 1000, ratePerSecond: 1000, dailyBudget: 24, fetchImpl: impl });
    const batch = await provider.fetchPoint(47.45, 8.56, 30);
    expect(batch.aircraft).toHaveLength(5);
    expect(calls[0].url).toBe('https://lol/v2/point/47.450/8.560/30');
    expect((calls[0].init?.headers as Record<string, string>)['x-api-key']).toBe('k');
    // Burst is max(10, budget/24) = 10 requests; the 11th is refused without calling upstream.
    for (let i = 0; i < 9; i++) await provider.fetchHex('ab4489');
    await expect(provider.fetchHex('ab4489')).rejects.toThrow(/used up/);
    expect(calls).toHaveLength(10);
  });
});
