/**
 * Canonical data model shared by the API server, the simulation worker and the UI.
 * Every provider is normalized into these shapes at the edge of the system, so nothing
 * downstream knows (or cares) which upstream produced a record.
 *
 * Units: degrees, feet, knots, feet/minute, seconds since the Unix epoch.
 */

export type ProviderId = 'opensky' | 'airplanes.live' | 'adsb.lol' | 'simulation';

export type PositionSource = 'adsb' | 'mlat' | 'mode-s' | 'asterix' | 'flarm' | 'tis-b' | 'other' | 'sim';

export interface AircraftState {
  /** Stable key: lowercase ICAO 24-bit address for real aircraft, synthetic for simulated ones. */
  id: string;
  hex: string | null;
  callsign: string | null;
  lat: number;
  lon: number;
  /** Barometric altitude, falling back to geometric. Null when unknown. */
  altFt: number | null;
  gsKt: number | null;
  trackDeg: number | null;
  vrateFpm: number | null;
  onGround: boolean;
  squawk: string | null;
  /** ADS-B emitter category, e.g. "A3" (large) or "A7" (rotorcraft). */
  category: string | null;
  /** When the position was valid (not when we received it). */
  posTime: number;
  reg: string | null;
  /** ICAO 8643 type designator, e.g. "B789". */
  type: string | null;
  operator: string | null;
  /** Country of registration (OpenSky's origin_country). */
  country: string | null;
  positionSource: PositionSource | null;
}

export type SnapshotScope = 'global' | 'region' | 'aircraft';
export type CacheStatus = 'hit' | 'miss' | 'stale';

export interface SnapshotMeta {
  provider: ProviderId;
  scope: SnapshotScope;
  /** Epoch seconds the upstream data describes. */
  dataTime: number;
  /** Epoch seconds the server fetched it from upstream. */
  fetchedAt: number;
  /** Epoch seconds this response was produced. */
  servedAt: number;
  cache: CacheStatus;
  upstreamMs: number | null;
  /** Seconds until the server is willing to refresh from upstream again. */
  refreshInS: number | null;
  /** Seconds between upstream refreshes for this scope, i.e. how old data normally gets. */
  intervalS?: number;
  /** Set when cached data is served because the latest upstream refresh failed. */
  upstreamError?: string;
  /** Upstream quota left, when the provider reports one. */
  quotaRemaining: number | null;
  /** Records the normalizer dropped (no position, too old, malformed). */
  rejected: number;
  warnings: string[];
}

/** Snapshot as sent over the wire: column-oriented to keep payloads small. */
export interface WireSnapshot {
  v: 1;
  meta: SnapshotMeta;
  count: number;
  cols: WireColumns;
}

export interface WireColumns {
  id: string[];
  hex: (string | null)[];
  cs: (string | null)[];
  lat: number[];
  lon: number[];
  alt: (number | null)[];
  gs: (number | null)[];
  trk: (number | null)[];
  vr: (number | null)[];
  gnd: (0 | 1)[];
  sqk: (string | null)[];
  cat: (string | null)[];
  t: number[];
  reg: (string | null)[];
  type: (string | null)[];
  op: (string | null)[];
  cty: (string | null)[];
  src: (PositionSource | null)[];
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}

export interface ProviderHealth {
  id: ProviderId;
  configured: boolean;
  authenticated: boolean;
  lastSuccessAt: number | null;
  lastErrorAt: number | null;
  lastError: string | null;
  backoffUntil: number | null;
  minIntervalS: number;
  /** Metered providers: requests left in the current budget window. */
  budgetRemaining?: number;
}

export interface HealthResponse {
  ok: boolean;
  version: string;
  uptimeS: number;
  providers: ProviderHealth[];
}
