import type { APIRequest, APIRequestContext } from '@playwright/test';
import { env } from '@src/config/env';

/**
 * The single place where API authentication is configured.
 * Fixtures and scripts call this instead of building headers themselves.
 *
 * - `token` omitted  -> anonymous request context
 * - `token` provided -> `Authorization: Bearer <token>` on every request
 */
export function createApiContext(request: APIRequest, token?: string): Promise<APIRequestContext> {
  return request.newContext({
    // Trailing slash so service paths like "repos/x/y" resolve correctly (also on GitHub Enterprise /api/v3)
    baseURL: `${env.apiBaseUrl}/`,
    extraHTTPHeaders: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': env.apiVersion,
      'User-Agent': 'playwright-api-tests',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
}
