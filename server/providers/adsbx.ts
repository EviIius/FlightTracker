import { isValidLatLon } from '../../shared/geo.ts';
import type { AircraftState, PositionSource, ProviderId } from '../../shared/types.ts';
import { ProviderGate, RateLimiter } from '../gate.ts';
import { fetchJson } from '../http.ts';
import type { ProviderBatch } from './opensky.ts';

/** One aircraft in the ADSBExchange v2 schema (shared by airplanes.live, adsb.lol, adsb.fi). */
export interface AdsbxAircraft {
  hex: string;
  type?: string;
  flight?: string;
  r?: string;
  t?: string;
  desc?: string;
  ownOp?: string;
  alt_baro?: number | 'ground';
  alt_geom?: number;
  gs?: number;
  track?: number;
  true_heading?: number;
  baro_rate?: number;
  geom_rate?: number;
  squawk?: string;
  category?: string;
  lat?: number;
  lon?: number;
  seen_pos?: number;
  seen?: number;
  lastPosition?: { lat: number; lon: number; seen_pos: number };
}

export interface AdsbxResponse {
  ac?: AdsbxAircraft[] | null;
  aircraft?: AdsbxAircraft[] | null;
  now?: number;
  msg?: string;
  total?: number;
}

const SOURCE_BY_TYPE: Record<string, PositionSource> = {
  adsb_icao: 'adsb',
  adsb_icao_nt: 'adsb',
  adsr_icao: 'adsb',
  adsb_other: 'adsb',
  adsr_other: 'adsb',
  mlat: 'mlat',
  mode_s: 'mode-s',
  tisb_icao: 'tis-b',
  tisb_other: 'tis-b',
  tisb_trackfile: 'tis-b',
};

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

/** Normalizes one ADSBx-v2 aircraft. `nowS` is the response's own clock in epoch seconds. */
export function normalizeAdsbxAircraft(ac: AdsbxAircraft, nowS: number): AircraftState | null {
  if (!ac || typeof ac.hex !== 'string') return null;
  // Use the last known position when the current one is missing (e.g. a brief signal gap).
  const lat = num(ac.lat) ?? num(ac.lastPosition?.lat);
  const lon = num(ac.lon) ?? num(ac.lastPosition?.lon);
  if (!isValidLatLon(lat, lon)) return null;
  const seenPos = num(ac.seen_pos) ?? num(ac.lastPosition?.seen_pos) ?? num(ac.seen) ?? 0;
  if (seenPos > 120) return null;

  const rawHex = ac.hex.trim().toLowerCase();
  const isIcao = /^[0-9a-f]{6}$/.test(rawHex);
  const onGround = ac.alt_baro === 'ground';
  const alt = onGround ? 0 : (num(ac.alt_baro) ?? num(ac.alt_geom));
  const squawk = str(ac.squawk);

  return {
    id: rawHex,
    hex: isIcao ? rawHex : null,
    callsign: str(ac.flight)?.toUpperCase() ?? null,
    lat,
    lon: lon as number,
    altFt: alt === null ? null : Math.round(alt),
    gsKt: num(ac.gs) === null ? null : Math.round(num(ac.gs)!),
    trackDeg: num(ac.track) ?? num(ac.true_heading),
    vrateFpm: num(ac.baro_rate) ?? num(ac.geom_rate),
    onGround,
    squawk: squawk && /^[0-7]{4}$/.test(squawk) ? squawk : null,
    category: str(ac.category),
    posTime: Math.round(nowS - seenPos),
    reg: str(ac.r),
    type: str(ac.t),
    operator: str(ac.ownOp),
    country: null,
    positionSource: SOURCE_BY_TYPE[ac.type ?? ''] ?? 'other',
  };
}

export function normalizeAdsbxResponse(body: AdsbxResponse, fallbackNowMs = Date.now()) {
  const nowS = (num(body?.now) ?? fallbackNowMs) / 1000;
  const list = body?.ac ?? body?.aircraft ?? [];
  const seen = new Set<string>();
  const aircraft: AircraftState[] = [];
  let rejected = 0;
  for (const ac of Array.isArray(list) ? list : []) {
    const record = normalizeAdsbxAircraft(ac, nowS);
    if (!record || seen.has(record.id)) {
      rejected++;
      continue;
    }
    seen.add(record.id);
    aircraft.push(record);
  }
  return { aircraft, rejected, dataTime: Math.round(nowS) };
}

export interface AdsbxOptions {
  id: Exclude<ProviderId, 'opensky' | 'simulation'>;
  baseUrl: string;
  apiKey?: string;
  timeoutMs: number;
  ratePerSecond: number;
  /** Requests per day; spent from a bucket that holds about an hour's worth. */
  dailyBudget: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

/**
 * Adapter for ADSBExchange-v2-compatible community APIs. Used for zoomed-in regional
 * queries (≤250 nm) and single-aircraft lookups, which carry registration and type.
 */
export class AdsbxProvider {
  readonly gate: ProviderGate;
  private readonly limiter: RateLimiter;
  private readonly budget: RateLimiter;
  private readonly fetchImpl: typeof fetch;
  private readonly options: AdsbxOptions;

  constructor(options: AdsbxOptions) {
    this.options = options;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.gate = new ProviderGate(options.id, options.now);
    this.limiter = new RateLimiter(options.ratePerSecond, 2, options.now);
    this.budget = new RateLimiter(options.dailyBudget / 86_400, Math.max(10, Math.round(options.dailyBudget / 24)), options.now);
  }

  /** Requests left in the current budget window (approximate). */
  get budgetRemaining() {
    return this.budget.available;
  }

  get id() {
    return this.options.id;
  }

  get authenticated() {
    return Boolean(this.options.apiKey);
  }

  private async request(path: string): Promise<ProviderBatch> {
    this.gate.assertOpen();
    // Budget first (never wait for it: an empty bucket means "come back later").
    await this.budget.acquire(0, `${this.options.id} daily budget`);
    await this.limiter.acquire(2500, this.options.id);
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (this.options.apiKey) headers['x-api-key'] = this.options.apiKey;
      const result = await fetchJson<AdsbxResponse>(
        this.options.id,
        `${this.options.baseUrl}${path}`,
        { headers, timeoutMs: this.options.timeoutMs },
        this.fetchImpl,
      );
      this.gate.success();
      return { ...normalizeAdsbxResponse(result.body), upstreamMs: result.ms, quotaRemaining: null };
    } catch (error) {
      this.gate.failure(error);
      throw error;
    }
  }

  fetchPoint(lat: number, lon: number, radiusNm: number) {
    return this.request(`/point/${lat.toFixed(3)}/${lon.toFixed(3)}/${Math.round(radiusNm)}`);
  }

  fetchHex(hex: string) {
    return this.request(`/hex/${hex}`);
  }
}
