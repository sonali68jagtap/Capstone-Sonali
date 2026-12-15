import type { APIRequestContext, APIResponse } from '@playwright/test';
import { ApiError } from './ApiError';
import { env } from '@src/config/env';
import { createLogger } from '@src/utils/logger';

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export interface RequestOptions {
  params?: Record<string, string | number | boolean>;
  data?: unknown;
  /**
   * Extra headers for this request; they override the context's headers of the same name.
   * Note: anonymous GETs can be answered from GitHub's cache (Cache-Control: public,
   * max-age=60), which ignores most request headers. Add a unique query parameter
   * when a test depends on a header reaching GitHub.
   */
  headers?: Record<string, string>;
}

/** What every service method returns: the request, status, headers and a parsed body. */
export interface ApiResult<T> {
  method: HttpMethod;
  url: string;
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  body: T;
  durationMs: number;
}

const RETRYABLE = new Set([502, 503, 504]);
/**
 * Only GET is retried after a network error or a 5xx: the first attempt may already
 * have been applied, and POST/PATCH/PUT/DELETE are not safe to repeat (a POST could
 * create a second issue or pull request). Rate-limit rejections (403/429 with
 * rate-limit headers) are retried for every method, because GitHub rejected those
 * requests before doing anything.
 */
const SAFE_TO_RETRY: ReadonlySet<HttpMethod> = new Set(['GET']);
const MAX_ATTEMPTS = 3;
/** Wait for a rate-limit reset only if it is this close; otherwise fail fast. */
const MAX_RATE_LIMIT_WAIT_MS = 65_000;
const log = createLogger('ApiClient');
// Shared by author and reviewer clients in a worker. Write suites use one worker.
// The gap (env.writeIntervalMs) keeps runs under GitHub's hourly content-creation limit.
let lastWrite = 0;
let writeQueue: Promise<void> = Promise.resolve();
async function paceWrite(): Promise<void> {
  const turn = writeQueue.then(async () => {
    await sleep(Math.max(0, env.writeIntervalMs - (Date.now() - lastWrite)));
    lastWrite = Date.now();
  });
  writeQueue = turn;
  await turn;
}

/**
 * Thin wrapper over Playwright's APIRequestContext.
 * Adds: logging, timing, JSON parsing, pagination, and retries (see SAFE_TO_RETRY).
 * It never throws for an HTTP status: tests assert on it, or code calls `assertStatus()`.
 * The context itself (base URL, auth headers) comes from `createApiContext()`.
 */
export class ApiClient {
  constructor(private readonly request: APIRequestContext) {}

  get<T>(url: string, options: RequestOptions = {}) {
    return this.send<T>('GET', url, options);
  }
  post<T>(url: string, options: RequestOptions = {}) {
    return this.send<T>('POST', url, options);
  }
  patch<T>(url: string, options: RequestOptions = {}) {
    return this.send<T>('PATCH', url, options);
  }
  put<T>(url: string, options: RequestOptions = {}) {
    return this.send<T>('PUT', url, options);
  }
  delete<T>(url: string, options: RequestOptions = {}) {
    return this.send<T>('DELETE', url, options);
  }

  /**
   * Follows the `Link: <…>; rel="next"` header until the last page (or `maxPages`).
   * Every page must return 200, otherwise an ApiError is thrown.
   * https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api
   */
  async getAllPages<T>(url: string, options: RequestOptions = {}, maxPages = 10): Promise<{ items: T[]; pages: number }> {
    const items: T[] = [];
    let next: string | undefined = url;
    let pages = 0;
    let pageOptions = options;
    while (next && pages < maxPages) {
      const page: ApiResult<T[]> = assertStatus(await this.get<T[]>(next, pageOptions), 200);
      items.push(...page.body);
      pages += 1;
      next = parseLinkHeader(page.headers.link).next;
      pageOptions = { headers: options.headers }; // the "next" URL already carries every query parameter
    }
    return { items, pages };
  }

  private async send<T>(method: HttpMethod, url: string, options: RequestOptions): Promise<ApiResult<T>> {
    let response: APIResponse | undefined;
    let durationMs = 0;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      if (env.enableWriteTests && method !== 'GET') await paceWrite();
      const started = Date.now();
      try {
        response = await this.request.fetch(url, {
          method,
          params: options.params,
          data: options.data,
          headers: options.headers,
          failOnStatusCode: false,
        });
      } catch (error) {
        // Network-level failure (DNS, connection reset). Retry safe methods, then give up.
        log.warn(`${method} ${url} network error (attempt ${attempt}/${MAX_ATTEMPTS})`, String(error));
        if (!SAFE_TO_RETRY.has(method) || attempt === MAX_ATTEMPTS) throw error;
        await sleep(attempt * 1000);
        continue;
      }
      durationMs = Date.now() - started;
      log.info(`${method} ${url} -> ${response.status()} (${durationMs} ms)`);

      if (attempt === MAX_ATTEMPTS) break;

      const rateLimitWait = rateLimitWaitMs(response);
      if (rateLimitWait !== undefined && rateLimitWait <= MAX_RATE_LIMIT_WAIT_MS) {
        log.warn(`Rate limited (HTTP ${response.status()}), waiting ${Math.ceil(rateLimitWait / 1000)} s before retrying`);
        await sleep(rateLimitWait);
        continue;
      }
      if (!RETRYABLE.has(response.status()) || !SAFE_TO_RETRY.has(method)) break;
      log.warn(`Transient ${response.status()}, retrying (attempt ${attempt}/${MAX_ATTEMPTS})`);
      await sleep(attempt * 1000);
    }

    const res = response as APIResponse;
    return {
      method,
      url,
      status: res.status(),
      ok: res.ok(),
      headers: res.headers(),
      body: await parseBody<T>(res),
      durationMs,
    };
  }
}

/**
 * Use in setup/cleanup code (not in assertions) when a call must succeed.
 * Throws an ApiError with method, URL, status and body if the status is not expected.
 */
export function assertStatus<T>(result: ApiResult<T>, expected: number | number[]): ApiResult<T> {
  const allowed = Array.isArray(expected) ? expected : [expected];
  if (!allowed.includes(result.status)) {
    log.error(`${result.method} ${result.url} expected ${allowed.join('/')} but got ${result.status}`, result.body);
    throw new ApiError(result.method, result.url, result.status, result.body);
  }
  return result;
}

/** Parses GitHub's `Link` header into { next, prev, first, last } URLs. */
export function parseLinkHeader(header: string | undefined): Partial<Record<'next' | 'prev' | 'first' | 'last', string>> {
  const links: Partial<Record<'next' | 'prev' | 'first' | 'last', string>> = {};
  for (const [, url, rel] of (header ?? '').matchAll(/<([^>]+)>;\s*rel="([^"]+)"/g)) {
    if (rel === 'next' || rel === 'prev' || rel === 'first' || rel === 'last') links[rel] = url;
  }
  return links;
}

async function parseBody<T>(response: APIResponse): Promise<T> {
  const text = await response.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as T;
  }
}

/**
 * GitHub signals rate limiting with 403 or 429 plus headers:
 * `retry-after` (seconds) for secondary limits, or `x-ratelimit-remaining: 0`
 * with `x-ratelimit-reset` (epoch seconds) for primary limits.
 * https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
 */
function rateLimitWaitMs(response: APIResponse): number | undefined {
  if (response.status() !== 403 && response.status() !== 429) return undefined;
  const headers = response.headers();
  // Retry-After is a number of seconds here; ignore any other form instead of waiting NaN ms.
  const retryAfter = Number(headers['retry-after']);
  if (headers['retry-after'] && Number.isFinite(retryAfter)) return retryAfter * 1000;
  if (headers['x-ratelimit-remaining'] === '0' && headers['x-ratelimit-reset']) {
    return Math.max(0, Number(headers['x-ratelimit-reset']) * 1000 - Date.now()) + 1000;
  }
  return undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
