import { isValidLatLon } from '../../shared/geo.ts';
import type { AircraftState, PositionSource } from '../../shared/types.ts';
import { metersToFeet, mpsToFpm, mpsToKnots, openSkyCategory } from '../../shared/units.ts';
import { ProviderGate } from '../gate.ts';
import { fetchJson, UpstreamError } from '../http.ts';

/** Raw OpenSky state vector (positional array, see https://openskynetwork.github.io/opensky-api/rest.html). */
export type OpenSkyStateVector = [
  icao24: string,
  callsign: string | null,
  originCountry: string,
  timePosition: number | null,
  lastContact: number,
  longitude: number | null,
  latitude: number | null,
  baroAltitude: number | null,
  onGround: boolean,
  velocity: number | null,
  trueTrack: number | null,
  verticalRate: number | null,
  sensors: number[] | null,
  geoAltitude: number | null,
  squawk: string | null,
  spi: boolean,
  positionSource: number,
  category?: number,
];

export interface OpenSkyResponse {
  time: number;
  states: OpenSkyStateVector[] | null;
}

export interface ProviderBatch {
  aircraft: AircraftState[];
  rejected: number;
  dataTime: number;
  upstreamMs: number;
  quotaRemaining: number | null;
}

const POSITION_SOURCES: Record<number, PositionSource> = { 0: 'adsb', 1: 'asterix', 2: 'mlat', 3: 'flarm' };

/** Positions older than this (relative to the snapshot time) are dropped as unusable. */
export const MAX_POSITION_AGE_S = 120;

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** Normalizes one OpenSky state vector; returns null when the record has no usable position. */
export function normalizeOpenSkyState(state: OpenSkyStateVector, snapshotTime: number): AircraftState | null {
  if (!Array.isArray(state) || typeof state[0] !== 'string') return null;
  const lat = num(state[6]);
  const lon = num(state[5]);
  if (!isValidLatLon(lat, lon)) return null;
  const posTime = num(state[3]) ?? num(state[4]) ?? snapshotTime;
  if (snapshotTime - posTime > MAX_POSITION_AGE_S) return null;

  const hex = state[0].trim().toLowerCase();
  if (!/^[0-9a-f]{6}$/.test(hex)) return null;
  const baro = num(state[7]);
  const geo = num(state[13]);
  const altM = baro ?? geo;
  const velocity = num(state[9]);
  const vrate = num(state[11]);
  const callsign = typeof state[1] === 'string' && state[1].trim() !== '' ? state[1].trim().toUpperCase() : null;
  const squawk = typeof state[14] === 'string' && /^[0-7]{4}$/.test(state[14]) ? state[14] : null;

  return {
    id: hex,
    hex,
    callsign,
    lat,
    lon: lon as number,
    altFt: altM === null ? null : Math.round(metersToFeet(altM)),
    gsKt: velocity === null ? null : Math.round(mpsToKnots(velocity)),
    trackDeg: num(state[10]),
    vrateFpm: vrate === null ? null : Math.round(mpsToFpm(vrate)),
    onGround: state[8] === true,
    squawk,
    category: openSkyCategory(state[17]),
    posTime,
    reg: null,
    type: null,
    operator: null,
    country: typeof state[2] === 'string' && state[2] !== '' ? state[2] : null,
    positionSource: POSITION_SOURCES[state[16]] ?? 'other',
  };
}

export function normalizeOpenSkyResponse(body: OpenSkyResponse) {
  const time = num(body?.time) ?? Math.floor(Date.now() / 1000);
  const states = Array.isArray(body?.states) ? body.states : [];
  const seen = new Set<string>();
  const aircraft: AircraftState[] = [];
  let rejected = 0;
  for (const state of states) {
    const record = normalizeOpenSkyState(state, time);
    if (!record || seen.has(record.id)) {
      rejected++;
      continue;
    }
    seen.add(record.id);
    aircraft.push(record);
  }
  return { aircraft, rejected, dataTime: time };
}

export interface OpenSkyOptions {
  baseUrl: string;
  tokenUrl: string;
  clientId?: string;
  clientSecret?: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

/**
 * OpenSky Network adapter. Uses the OAuth2 client-credentials flow when credentials are
 * configured (4,000 credits/day) and falls back to anonymous access (400 credits/day).
 * A global /states/all call costs 4 credits regardless of how many aircraft it returns.
 */
export class OpenSkyProvider {
  readonly gate: ProviderGate;
  private token: { value: string; expiresAt: number } | null = null;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly options: OpenSkyOptions;

  constructor(options: OpenSkyOptions) {
    this.options = options;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
    this.gate = new ProviderGate('OpenSky', this.now);
  }

  get authenticated() {
    return Boolean(this.options.clientId && this.options.clientSecret);
  }

  private async authHeaders(forceRefresh = false): Promise<Record<string, string>> {
    if (!this.authenticated) return {};
    if (!forceRefresh && this.token && this.token.expiresAt - 60_000 > this.now()) {
      return { Authorization: `Bearer ${this.token.value}` };
    }
    const { body } = await fetchJson<{ access_token: string; expires_in?: number }>(
      'OpenSky auth',
      this.options.tokenUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: this.options.clientId!,
          client_secret: this.options.clientSecret!,
        }),
        timeoutMs: this.options.timeoutMs,
      },
      this.fetchImpl,
    );
    if (!body?.access_token) throw new UpstreamError('OpenSky auth', 'OpenSky auth returned no access token');
    this.token = { value: body.access_token, expiresAt: this.now() + (body.expires_in ?? 1800) * 1000 };
    return { Authorization: `Bearer ${this.token.value}` };
  }

  async fetchGlobal(): Promise<ProviderBatch> {
    this.gate.assertOpen();
    const url = new URL(`${this.options.baseUrl}/states/all`);
    url.searchParams.set('extended', '1');
    try {
      let result;
      try {
        result = await fetchJson<OpenSkyResponse>('OpenSky', url, { headers: await this.authHeaders(), timeoutMs: this.options.timeoutMs }, this.fetchImpl);
      } catch (error) {
        if (!(error instanceof UpstreamError) || error.status !== 401 || !this.authenticated) throw error;
        result = await fetchJson<OpenSkyResponse>('OpenSky', url, { headers: await this.authHeaders(true), timeoutMs: this.options.timeoutMs }, this.fetchImpl);
      }
      const normalized = normalizeOpenSkyResponse(result.body);
      const remaining = result.headers.get('x-rate-limit-remaining');
      this.gate.success();
      return {
        ...normalized,
        upstreamMs: result.ms,
        quotaRemaining: remaining === null || !Number.isFinite(Number(remaining)) ? null : Number(remaining),
      };
    } catch (error) {
      this.gate.failure(error);
      throw error;
    }
  }
}
