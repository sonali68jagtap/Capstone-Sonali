import { expect as baseExpect } from '@playwright/test';
import type { ApiResult } from '@src/api/ApiClient';
import { errorSchema } from '@src/api/schemas';
import { env } from '@src/config/env';
import { validateSchema } from '@src/utils/schemaValidator';

const preview = (body: unknown) => JSON.stringify(body, null, 2)?.slice(0, 1000);
const describe = (result: ApiResult<unknown>) => `${result.method} ${result.url}`;

/**
 * Reusable response validations, used like any other assertion:
 *
 *   expect(result).toHaveStatus(200);
 *   expect(result.body).toMatchSchema(userSchema);
 *   expect(result).toBeGitHubError(404, 'Not Found');
 *   expect(result).toBeGitHubError([403, 404]);   // either is documented
 *   expect(result).toHaveGitHubHeaders();
 */
export const expect = baseExpect.extend({
  /** HTTP status equals `expected`. On failure, shows the request and the response body. */
  toHaveStatus(result: ApiResult<unknown>, expected: number) {
    const pass = result.status === expected;
    return {
      pass,
      name: 'toHaveStatus',
      expected,
      actual: result.status,
      message: () =>
        `${describe(result)}: expected HTTP ${this.isNot ? 'not ' : ''}${expected} but received ${result.status}.\n` +
        `Body: ${preview(result.body)}`,
    };
  },

  /** Value matches a JSON Schema (see src/api/schemas). */
  toMatchSchema(received: unknown, schema: object) {
    const { valid, errors } = validateSchema(received, schema);
    return {
      pass: valid,
      name: 'toMatchSchema',
      message: () =>
        valid ? 'Expected value not to match the schema, but it did.' : `Schema validation failed:\n  - ${errors.join('\n  - ')}`,
    };
  },

  /**
   * A GitHub error response: one of the given statuses, a body shaped like
   * `{ message, documentation_url }`, and (optionally) an exact message.
   */
  toBeGitHubError(result: ApiResult<unknown>, status: number | number[], message?: string) {
    const allowed = Array.isArray(status) ? status : [status];
    const problems: string[] = [];
    if (!allowed.includes(result.status)) problems.push(`status was ${result.status}, expected ${allowed.join(' or ')}`);
    const schema = validateSchema(result.body, errorSchema);
    if (!schema.valid) problems.push(`body is not a GitHub error: ${schema.errors.join('; ')}`);
    const actualMessage = (result.body as { message?: unknown } | undefined)?.message;
    if (message !== undefined && actualMessage !== message) {
      problems.push(`message was ${JSON.stringify(actualMessage)}, expected ${JSON.stringify(message)}`);
    }
    return {
      pass: problems.length === 0,
      name: 'toBeGitHubError',
      message: () =>
        this.isNot
          ? `${describe(result)}: expected not to be a ${allowed.join('/')} GitHub error, but it was.`
          : `${describe(result)}: ${problems.join('; ')}.\nBody: ${preview(result.body)}`,
    };
  },

  /**
   * Standard GitHub REST response headers: JSON content type, a request ID,
   * the API version we asked for, and numeric rate-limit counters.
   */
  toHaveGitHubHeaders(result: ApiResult<unknown>) {
    const h = result.headers;
    const problems: string[] = [];
    if (!h['content-type']?.startsWith('application/json')) problems.push(`content-type is ${h['content-type']}`);
    if (!h['x-github-request-id']) problems.push('x-github-request-id is missing');
    if (h['x-github-api-version-selected'] !== env.apiVersion) {
      problems.push(`x-github-api-version-selected is ${h['x-github-api-version-selected']}, expected ${env.apiVersion}`);
    }
    for (const name of ['x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset']) {
      if (!/^\d+$/.test(h[name] ?? '')) problems.push(`${name} is not a number: ${h[name]}`);
    }
    return {
      pass: problems.length === 0,
      name: 'toHaveGitHubHeaders',
      message: () => (this.isNot ? 'Expected non-standard headers.' : `${describe(result)}: ${problems.join('; ')}`),
    };
  },
});
