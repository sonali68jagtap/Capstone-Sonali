import { test, expect } from '@src/fixtures';
import { rateLimitSchema, userSchema } from '@src/api/schemas';
import { hasToken } from '@src/config/env';
import { nonExistentUsername, uniqueId } from '@src/utils/dataFactory';
import users from '@test-data/users.json';

test.describe('Users API', () => {
  for (const { username, type } of users.validUsers) {
    test(`REQ-API-001: returns the public profile of "${username}"`, { tag: '@smoke' }, async ({ userService }) => {
      const result = await userService.getUser(username);

      expect(result).toHaveStatus(200);
      expect(result.body).toMatchSchema(userSchema);
      expect(result.body.login.toLowerCase()).toBe(username.toLowerCase());
      expect(result.body.type).toBe(type);
      expect(result.headers['content-type']).toContain('application/json');
    });
  }

  test('REQ-API-002: returns 404 for a user that does not exist', { tag: '@negative' }, async ({ userService }) => {
    const result = await userService.getUser(nonExistentUsername());

    expect(result).toBeGitHubError(404, 'Not Found');
  });

  test('REQ-API-003: returns the authenticated user for a valid token', async ({ userService }) => {
    test.skip(!hasToken(), 'GH_TOKEN not set');
    const result = await userService.getAuthenticatedUser();

    expect(result).toHaveStatus(200);
    expect(result.body).toMatchSchema(userSchema);
  });

  test('REQ-API-004: rejects GET /user without authentication', { tag: '@negative' }, async ({ anonymousApi }) => {
    const result = await anonymousApi.get('user');

    expect(result).toBeGitHubError(401, 'Requires authentication');
  });

  test('REQ-API-005: rejects an invalid token', { tag: ['@negative', '@security'] }, async ({ invalidTokenApi }) => {
    const result = await invalidTokenApi.get('user');

    expect(result).toBeGitHubError(401, 'Bad credentials');
  });

  test('REQ-API-007: rejects an unsupported API version header', { tag: '@negative' }, async ({ api }) => {
    // https://docs.github.com/en/rest/about-the-rest-api/api-versions – an unsupported version returns 400.
    // The unique query parameter bypasses GitHub's response cache, which ignores this header.
    const result = await api.get('users/octocat', {
      params: { nocache: uniqueId() },
      headers: { 'X-GitHub-Api-Version': '1999-01-01' },
    });

    expect(result).toBeGitHubError(400, 'Bad Request');
    expect(JSON.stringify(result.body)).toContain('1999-01-01');
  });

  test('REQ-API-008: answers a conditional request with 304 Not Modified', async ({ api }) => {
    // https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests-if-appropriate
    const first = await api.get('users/octocat');
    expect(first).toHaveStatus(200);
    const etag = first.headers.etag;
    expect(etag, 'GitHub sends an ETag for cacheable resources').toBeTruthy();

    const again = await api.get('users/octocat', { headers: { 'If-None-Match': etag! } });

    expect(again).toHaveStatus(304);
    expect(again.body).toBeUndefined();
  });

  test('REQ-API-006: exposes rate-limit information', async ({ userService }) => {
    const result = await userService.getRateLimit();

    expect(result).toHaveStatus(200);
    expect(result.body).toMatchSchema(rateLimitSchema);
    expect(result.body.rate.remaining).toBeLessThanOrEqual(result.body.rate.limit);
    expect(Number(result.headers['x-ratelimit-limit'])).toBeGreaterThan(0);
  });
});
