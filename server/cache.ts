export type CacheOutcome = 'hit' | 'miss' | 'stale';

export interface CacheResult<T> {
  value: T;
  status: CacheOutcome;
  /** Milliseconds since the value was produced. */
  ageMs: number;
  /** Milliseconds until the value stops being fresh (0 when stale). */
  freshForMs: number;
  /** Set when a stale value is served because the refresh failed. */
  refreshError?: string;
}

export interface SwrCacheOptions {
  ttlMs: number | ((key: string) => number);
  /** How long past freshness a value may still be served while revalidating. */
  maxStaleMs: number;
  maxEntries?: number;
  now?: () => number;
  onBackgroundError?: (key: string, error: unknown) => void;
}

interface Entry<T> {
  value: T;
  storedAt: number;
}

/**
 * Stale-while-revalidate cache with single-flight loading.
 *
 * - fresh entry       → served immediately ("hit")
 * - stale but usable  → served immediately, one background refresh is started ("stale")
 * - missing/expired   → callers share one in-flight load ("miss")
 * - load fails        → the newest usable entry is served with `refreshError`, else it throws
 *
 * This is what decouples visitor traffic from upstream quotas: N concurrent visitors
 * cost exactly one upstream request per TTL window.
 */
export class SwrCache<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private readonly inflight = new Map<string, Promise<T>>();
  /** Why the most recent load for a key failed; cleared by the next success. */
  private readonly errors = new Map<string, string>();

  private readonly options: SwrCacheOptions;

  constructor(options: SwrCacheOptions) {
    this.options = options;
  }

  private get now() {
    return this.options.now?.() ?? Date.now();
  }

  private ttl(key: string) {
    const { ttlMs } = this.options;
    return typeof ttlMs === 'function' ? ttlMs(key) : ttlMs;
  }

  peek(key: string): Entry<T> | undefined {
    return this.entries.get(key);
  }

  async get(key: string, load: () => Promise<T>): Promise<CacheResult<T>> {
    const entry = this.entries.get(key);
    const ttl = this.ttl(key);
    const now = this.now;
    const age = entry ? now - entry.storedAt : Infinity;

    if (entry && age < ttl) {
      return { value: entry.value, status: 'hit', ageMs: age, freshForMs: ttl - age };
    }

    if (entry && age < ttl + this.options.maxStaleMs) {
      if (!this.inflight.has(key)) {
        this.load(key, load).catch((error) => this.options.onBackgroundError?.(key, error));
      }
      const refreshError = this.errors.get(key);
      return { value: entry.value, status: 'stale', ageMs: age, freshForMs: 0, ...(refreshError ? { refreshError } : {}) };
    }

    try {
      const value = await this.load(key, load);
      return { value, status: 'miss', ageMs: 0, freshForMs: ttl };
    } catch (error) {
      if (entry) {
        return {
          value: entry.value,
          status: 'stale',
          ageMs: age,
          freshForMs: 0,
          refreshError: error instanceof Error ? error.message : String(error),
        };
      }
      throw error;
    }
  }

  private load(key: string, load: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key);
    if (existing) return existing;
    const promise = load()
      .then((value) => {
        this.entries.set(key, { value, storedAt: this.now });
        this.errors.delete(key);
        this.evict();
        return value;
      })
      .catch((error: unknown) => {
        this.errors.set(key, error instanceof Error ? error.message : String(error));
        if (this.errors.size > (this.options.maxEntries ?? 500)) this.errors.delete(this.errors.keys().next().value!);
        throw error;
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, promise);
    return promise;
  }

  private evict() {
    const max = this.options.maxEntries ?? 500;
    while (this.entries.size > max) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}
