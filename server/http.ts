/** Error raised for any non-2xx upstream response, timeout or network failure. */
export class UpstreamError extends Error {
  readonly status: number | null;
  readonly retryAfterS: number | null;
  readonly provider: string;

  constructor(provider: string, message: string, status: number | null = null, retryAfterS: number | null = null) {
    super(message);
    this.name = 'UpstreamError';
    this.provider = provider;
    this.status = status;
    this.retryAfterS = retryAfterS;
  }
}

export interface JsonResult<T> {
  body: T;
  headers: Headers;
  ms: number;
}

/** fetch() + JSON with a hard timeout and uniform error reporting. */
export async function fetchJson<T>(
  provider: string,
  url: string | URL,
  init: RequestInit & { timeoutMs: number },
  fetchImpl: typeof fetch = fetch,
): Promise<JsonResult<T>> {
  const { timeoutMs, ...rest } = init;
  const started = performance.now();
  let response: Response;
  try {
    response = await fetchImpl(url, { ...rest, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    const reason = error instanceof Error && error.name === 'TimeoutError' ? `timed out after ${timeoutMs} ms` : String(error);
    throw new UpstreamError(provider, `${provider} unreachable: ${reason}`);
  }
  if (!response.ok) {
    const retryHeader =
      response.headers.get('x-rate-limit-retry-after-seconds') ?? response.headers.get('retry-after');
    const retryAfterS = retryHeader !== null && Number.isFinite(Number(retryHeader)) ? Number(retryHeader) : null;
    const detail = (await response.text().catch(() => '')).slice(0, 200).replace(/\s+/g, ' ').trim();
    throw new UpstreamError(
      provider,
      `${provider} responded ${response.status}${detail ? `: ${detail}` : ''}`,
      response.status,
      retryAfterS,
    );
  }
  try {
    const body = (await response.json()) as T;
    return { body, headers: response.headers, ms: Math.round(performance.now() - started) };
  } catch {
    throw new UpstreamError(provider, `${provider} returned malformed JSON`, response.status);
  }
}
