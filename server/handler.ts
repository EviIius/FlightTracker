import type { ApiErrorBody, HealthResponse, ProviderHealth, SnapshotMeta, SnapshotScope, WireSnapshot } from '../shared/types.ts';
import { encodeSnapshot } from '../shared/wire.ts';
import { SwrCache, type CacheResult } from './cache.ts';
import type { ServerConfig } from './config.ts';
import { UpstreamError } from './http.ts';
import { AdsbxProvider } from './providers/adsbx.ts';
import { OpenSkyProvider, type ProviderBatch } from './providers/opensky.ts';

export const API_VERSION = '3.0.0';

interface CachedBatch extends ProviderBatch {
  fetchedAt: number;
  provider: SnapshotMeta['provider'];
}

export interface ApiDependencies {
  config: ServerConfig;
  opensky?: OpenSkyProvider;
  adsbx?: AdsbxProvider;
  now?: () => number;
  log?: (message: string) => void;
}

const RADIUS_BUCKETS_NM = [25, 50, 100, 150, 200, 250];
/** Regional and per-aircraft data is metered per day, so it is cached longer than it is fresh. */
const REGION_TTL_S = 15;
const AIRCRAFT_TTL_S = 10;

const formatInterval = (seconds: number) => (seconds < 120 ? `${Math.round(seconds)} s` : `${Math.round(seconds / 60)} min`);

/** Snaps region queries to a 0.25° grid and fixed radii so nearby viewers share cache entries. */
export function quantizeRegion(lat: number, lon: number, radiusNm: number) {
  const q = (v: number) => Math.round(v * 4) / 4;
  const radius = RADIUS_BUCKETS_NM.find((r) => r >= radiusNm) ?? 250;
  return { lat: q(lat), lon: q(((((lon + 180) % 360) + 360) % 360) - 180), radius };
}

function json(body: unknown, status: number, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

function errorResponse(status: number, code: string, message: string) {
  const body: ApiErrorBody = { error: { code, message } };
  return json(body, status, { 'Cache-Control': 'no-store' });
}

/**
 * Framework-free request handler (Web Fetch API in, Web Fetch API out). The same function
 * runs under the bundled Node server, `vite dev` and serverless platforms.
 */
export function createApiHandler(deps: ApiDependencies) {
  const { config } = deps;
  const now = deps.now ?? Date.now;
  const log = deps.log ?? ((message: string) => console.log(message));
  const startedAt = now();

  const opensky =
    deps.opensky ??
    (config.opensky.enabled
      ? new OpenSkyProvider({
          baseUrl: config.opensky.baseUrl,
          tokenUrl: config.opensky.tokenUrl,
          clientId: config.opensky.clientId,
          clientSecret: config.opensky.clientSecret,
          timeoutMs: config.timeoutMs,
          now,
        })
      : undefined);

  const adsbx =
    deps.adsbx ??
    (config.adsbx.enabled
      ? new AdsbxProvider({
          id: config.adsbx.id,
          baseUrl: config.adsbx.baseUrl,
          apiKey: config.adsbx.apiKey,
          ratePerSecond: config.adsbx.ratePerSecond,
          dailyBudget: config.adsbx.dailyBudget,
          timeoutMs: config.timeoutMs,
          now,
        })
      : undefined);

  const onBackgroundError = (key: string, error: unknown) =>
    log(`[cache] background refresh failed for ${key}: ${error instanceof Error ? error.message : String(error)}`);

  const globalCache = new SwrCache<CachedBatch>({
    ttlMs: config.opensky.minIntervalS * 1000,
    maxStaleMs: 30 * 60 * 1000,
    now,
    onBackgroundError,
  });
  const regionCache = new SwrCache<CachedBatch>({ ttlMs: REGION_TTL_S * 1000, maxStaleMs: 120_000, maxEntries: 400, now, onBackgroundError });
  const aircraftCache = new SwrCache<CachedBatch>({ ttlMs: AIRCRAFT_TTL_S * 1000, maxStaleMs: 60_000, maxEntries: 400, now, onBackgroundError });

  const corsHeaders = (request: Request): Record<string, string> => {
    const origin = request.headers.get('origin');
    const allowed = config.allowedOrigins === '*' ? '*' : origin && config.allowedOrigins.includes(origin) ? origin : null;
    return allowed
      ? {
          'Access-Control-Allow-Origin': allowed,
          'Access-Control-Allow-Methods': 'GET, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
          'Access-Control-Expose-Headers': 'X-Cache',
          Vary: 'Origin',
        }
      : {};
  };

  const snapshotResponse = (
    result: CacheResult<CachedBatch>,
    scope: SnapshotScope,
    intervalS: number,
    cacheControl: string,
    extraWarnings: string[] = [],
  ) => {
    const { value } = result;
    const warnings = [...extraWarnings];
    if (result.refreshError) warnings.push(`Serving cached data: ${result.refreshError}`);
    const meta: SnapshotMeta = {
      provider: value.provider,
      scope,
      dataTime: value.dataTime,
      fetchedAt: value.fetchedAt,
      servedAt: Math.floor(now() / 1000),
      cache: result.status,
      upstreamMs: value.upstreamMs,
      refreshInS: Math.ceil(result.freshForMs / 1000),
      intervalS,
      ...(result.refreshError ? { upstreamError: result.refreshError } : {}),
      quotaRemaining: value.quotaRemaining,
      rejected: value.rejected,
      warnings,
    };
    const body: WireSnapshot = encodeSnapshot(meta, value.aircraft);
    return json(body, 200, { 'Cache-Control': cacheControl, 'X-Cache': result.status.toUpperCase() });
  };

  const load = (provider: CachedBatch['provider'], run: () => Promise<ProviderBatch>) => async () => {
    const batch = await run();
    return { ...batch, provider, fetchedAt: Math.floor(now() / 1000) };
  };

  const upstreamFailure = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    log(`[upstream] ${message}`);
    const status = error instanceof UpstreamError && error.status === 503 ? 503 : 502;
    return errorResponse(status, 'upstream_unavailable', message);
  };

  async function global(): Promise<Response> {
    if (!opensky) return errorResponse(503, 'provider_disabled', 'Global feed is disabled on this server');
    try {
      const result = await globalCache.get('global', load('opensky', () => opensky.fetchGlobal()));
      const freshS = Math.ceil(result.freshForMs / 1000);
      const warnings = opensky.authenticated
        ? []
        : [`Anonymous OpenSky access: worldwide positions refresh about every ${formatInterval(config.opensky.minIntervalS)}`];
      return snapshotResponse(
        result,
        'global',
        config.opensky.minIntervalS,
        `public, max-age=${Math.min(30, Math.max(5, freshS))}, s-maxage=${Math.max(5, freshS)}, stale-while-revalidate=600`,
        warnings,
      );
    } catch (error) {
      return upstreamFailure(error);
    }
  }

  async function region(url: URL): Promise<Response> {
    if (!adsbx) return errorResponse(503, 'provider_disabled', 'Regional feed is disabled on this server');
    const lat = Number(url.searchParams.get('lat'));
    const lon = Number(url.searchParams.get('lon'));
    const radius = Number(url.searchParams.get('radius') ?? 100);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || !(radius > 0)) {
      return errorResponse(400, 'bad_request', 'lat, lon and radius (nm) are required');
    }
    const q = quantizeRegion(lat, lon, radius);
    try {
      const result = await regionCache.get(
        `${q.lat}|${q.lon}|${q.radius}`,
        load(adsbx.id, () => adsbx.fetchPoint(q.lat, q.lon, q.radius)),
      );
      return snapshotResponse(result, 'region', REGION_TTL_S, 'public, max-age=10, s-maxage=15, stale-while-revalidate=60');
    } catch (error) {
      return upstreamFailure(error);
    }
  }

  async function aircraft(hex: string): Promise<Response> {
    if (!adsbx) return errorResponse(503, 'provider_disabled', 'Aircraft lookups are disabled on this server');
    if (!/^[0-9a-f]{6}$/.test(hex)) return errorResponse(400, 'bad_request', 'Expected a 6-digit ICAO hex address');
    try {
      const result = await aircraftCache.get(hex, load(adsbx.id, () => adsbx.fetchHex(hex)));
      return snapshotResponse(result, 'aircraft', AIRCRAFT_TTL_S, 'public, max-age=5, s-maxage=10, stale-while-revalidate=30');
    } catch (error) {
      return upstreamFailure(error);
    }
  }

  function health(): Response {
    const providers: ProviderHealth[] = [];
    if (opensky) {
      providers.push({
        id: 'opensky',
        configured: true,
        authenticated: opensky.authenticated,
        lastSuccessAt: opensky.gate.lastSuccessAt,
        lastErrorAt: opensky.gate.lastErrorAt,
        lastError: opensky.gate.lastError,
        backoffUntil: opensky.gate.backoffUntil,
        minIntervalS: config.opensky.minIntervalS,
      });
    }
    if (adsbx) {
      providers.push({
        id: adsbx.id,
        configured: true,
        authenticated: adsbx.authenticated,
        lastSuccessAt: adsbx.gate.lastSuccessAt,
        lastErrorAt: adsbx.gate.lastErrorAt,
        lastError: adsbx.gate.lastError,
        backoffUntil: adsbx.gate.backoffUntil,
        minIntervalS: 1 / config.adsbx.ratePerSecond,
        budgetRemaining: adsbx.budgetRemaining,
      });
    }
    const body: HealthResponse = {
      ok: true,
      version: API_VERSION,
      uptimeS: Math.round((now() - startedAt) / 1000),
      providers,
    };
    return json(body, 200, { 'Cache-Control': 'no-store' });
  }

  return async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const cors = corsHeaders(request);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    let response: Response;
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response = errorResponse(405, 'method_not_allowed', 'Only GET is supported');
    } else {
      const path = url.pathname.replace(/\/+$/, '');
      const hexMatch = path.match(/^\/api\/aircraft\/([0-9a-fA-F]{6})$/);
      if (path === '/api/health') response = health();
      else if (path === '/api/aircraft') response = await global();
      else if (path === '/api/region') response = await region(url);
      else if (hexMatch) response = await aircraft(hexMatch[1].toLowerCase());
      else response = errorResponse(404, 'not_found', `No route for ${path}`);
    }
    for (const [key, value] of Object.entries(cors)) response.headers.set(key, value);
    return response;
  };
}
