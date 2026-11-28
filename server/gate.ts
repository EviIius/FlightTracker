import { UpstreamError } from './http.ts';

/**
 * Per-provider circuit breaker. Consecutive failures back off exponentially
 * (15 s → 15 min); an explicit Retry-After from the provider always wins. While the
 * gate is closed we never touch the upstream, which protects the shared quota.
 */
export class ProviderGate {
  lastSuccessAt: number | null = null;
  lastErrorAt: number | null = null;
  lastError: string | null = null;
  backoffUntil: number | null = null;
  private failures = 0;
  readonly name: string;
  private readonly now: () => number;

  constructor(name: string, now: () => number = Date.now) {
    this.name = name;
    this.now = now;
  }

  /** Throws if the provider is backing off. */
  assertOpen() {
    if (this.backoffUntil !== null && this.now() < this.backoffUntil) {
      const seconds = Math.ceil((this.backoffUntil - this.now()) / 1000);
      throw new UpstreamError(this.name, `${this.name} is backing off for ${seconds}s (${this.lastError ?? 'recent failures'})`, 503);
    }
  }

  success() {
    this.failures = 0;
    this.backoffUntil = null;
    this.lastSuccessAt = this.now();
  }

  failure(error: unknown) {
    this.failures++;
    this.lastErrorAt = this.now();
    this.lastError = error instanceof Error ? error.message : String(error);
    const retryAfterS = error instanceof UpstreamError ? error.retryAfterS : null;
    const backoffS = retryAfterS ?? Math.min(900, 15 * 2 ** (this.failures - 1));
    this.backoffUntil = this.now() + backoffS * 1000;
  }
}

/**
 * Token bucket that keeps us inside a provider's request-rate limit (e.g. 1 req/s).
 * Callers wait for a token, up to `maxWaitMs`, then fail fast instead of queueing forever.
 */
export class RateLimiter {
  private tokens: number;
  private last: number;
  private readonly ratePerSecond: number;
  private readonly burst: number;
  private readonly now: () => number;

  constructor(ratePerSecond: number, burst: number, now: () => number = Date.now) {
    this.ratePerSecond = ratePerSecond;
    this.burst = burst;
    this.now = now;
    this.tokens = burst;
    this.last = now();
  }

  private refill() {
    const t = this.now();
    this.tokens = Math.min(this.burst, this.tokens + ((t - this.last) / 1000) * this.ratePerSecond);
    this.last = t;
  }

  get available(): number {
    this.refill();
    return Math.floor(this.tokens);
  }

  async acquire(maxWaitMs = 2500, name = 'provider'): Promise<void> {
    const deadline = this.now() + maxWaitMs;
    for (;;) {
      this.refill();
      if (this.tokens >= 1) {
        this.tokens -= 1;
        return;
      }
      const waitMs = Math.ceil(((1 - this.tokens) / this.ratePerSecond) * 1000);
      if (this.now() + waitMs > deadline) {
        throw new UpstreamError(name, `${name} is used up for now; it refills in about ${Math.ceil(waitMs / 1000)} s`, 503, Math.ceil(waitMs / 1000));
      }
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
}
