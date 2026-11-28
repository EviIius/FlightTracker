/**
 * Server configuration from environment variables (or a local .env file; see .env.example).
 * Every value has a safe default so `npm run dev` works with zero setup: anonymous OpenSky
 * for the worldwide picture and adsb.lol for regional detail.
 */
export interface ServerConfig {
  port: number;
  host: string;
  /** Directory with the built frontend (dist/). Null disables static serving. */
  staticDir: string | null;
  /** Origins allowed to call the API cross-site. "*" allows any. */
  allowedOrigins: '*' | string[];
  timeoutMs: number;
  opensky: {
    enabled: boolean;
    baseUrl: string;
    tokenUrl: string;
    clientId?: string;
    clientSecret?: string;
    /** Daily credit allowance: 400 anonymous, 4,000 with an account, 8,000 for active feeders. */
    dailyCredits: number;
    /** Seconds between global refreshes. Derived from the credit budget unless overridden. */
    minIntervalS: number;
  };
  adsbx: {
    enabled: boolean;
    id: 'airplanes.live' | 'adsb.lol';
    baseUrl: string;
    apiKey?: string;
    ratePerSecond: number;
    /** Requests per day we allow ourselves (adsb.lol: 500/day per IP without a key). */
    dailyBudget: number;
  };
}

const GLOBAL_CALL_CREDITS = 4;
const SECONDS_PER_DAY = 86_400;

/** Smallest refresh interval that keeps a full day of global polling inside the credit budget. */
export function budgetIntervalS(dailyCredits: number, safety = 1.05): number {
  const callsPerDay = Math.max(1, Math.floor(dailyCredits / GLOBAL_CALL_CREDITS));
  return Math.ceil((SECONDS_PER_DAY / callsPerDay) * safety);
}

const ADSBX_PRESETS = {
  'airplanes.live': { baseUrl: 'https://api.airplanes.live/v2', ratePerSecond: 1 },
  'adsb.lol': { baseUrl: 'https://api.adsb.lol/v2', ratePerSecond: 1 },
} as const;

export function loadConfig(env: Record<string, string | undefined> = process.env): ServerConfig {
  const clientId = env.OPENSKY_CLIENT_ID || undefined;
  const clientSecret = env.OPENSKY_CLIENT_SECRET || undefined;
  const authenticated = Boolean(clientId && clientSecret);
  const dailyCredits = Number(env.OPENSKY_DAILY_CREDITS) || (authenticated ? 4000 : 400);
  const override = Number(env.OPENSKY_MIN_INTERVAL_S);
  // adsb.lol works without registration (500 requests/day per IP); airplanes.live now asks
  // projects to contact them before using the API.
  const adsbxId = env.ADSBX_PROVIDER === 'airplanes.live' ? 'airplanes.live' : 'adsb.lol';
  const adsbxKey = env.ADSBX_API_KEY || undefined;
  const preset = ADSBX_PRESETS[adsbxId];
  const origins = (env.ALLOWED_ORIGINS ?? '*').trim();

  return {
    port: Number(env.PORT) || 8787,
    host: env.HOST || '0.0.0.0',
    staticDir: env.STATIC_DIR === '' ? null : (env.STATIC_DIR ?? 'dist'),
    allowedOrigins: origins === '*' ? '*' : origins.split(',').map((o) => o.trim()).filter(Boolean),
    timeoutMs: Number(env.UPSTREAM_TIMEOUT_MS) || 15_000,
    opensky: {
      enabled: env.OPENSKY_ENABLED !== 'false',
      baseUrl: (env.OPENSKY_BASE_URL || 'https://opensky-network.org/api').replace(/\/$/, ''),
      tokenUrl:
        env.OPENSKY_TOKEN_URL ||
        'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token',
      clientId,
      clientSecret,
      dailyCredits,
      minIntervalS: Number.isFinite(override) && override > 0 ? override : budgetIntervalS(dailyCredits),
    },
    adsbx: {
      enabled: env.ADSBX_ENABLED !== 'false',
      id: adsbxId,
      baseUrl: (env.ADSBX_BASE_URL || preset.baseUrl).replace(/\/$/, ''),
      apiKey: adsbxKey,
      ratePerSecond: Number(env.ADSBX_RATE_PER_SECOND) || preset.ratePerSecond,
      dailyBudget: Number(env.ADSBX_DAILY_BUDGET) || (adsbxKey ? 900 : 450),
    },
  };
}
