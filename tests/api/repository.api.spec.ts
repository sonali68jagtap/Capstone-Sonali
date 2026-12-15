import { test, expect } from '@src/fixtures';
import { parseLinkHeader } from '@src/api/ApiClient';
import { repositorySchema } from '@src/api/schemas';
import { canRunWriteTests } from '@src/config/env';
import { buildRepository, testRepoName } from '@src/utils/dataFactory';
import repos from '@test-data/repositories.json';

/**
 * Repository APIs – https://docs.github.com/en/rest/repos/repos
 *   GET    /repos/{owner}/{repo}          200, 301, 403, 404
 *   POST   /user/repos                    201, 304, 400, 401, 403, 422
 *   PATCH  /repos/{owner}/{repo}          200, 307, 403, 404, 422
 *   DELETE /repos/{owner}/{repo}          204, 307, 403, 404
 */
test.describe('Repository API – public data (no token needed)', () => {
  for (const repo of repos.publicRepositories) {
    test(`API-REPO-01: GET returns details and standard headers for ${repo.fullName}`, { tag: '@smoke' }, async ({
      repoService,
    }) => {
      const result = await repoService.get(repo.owner, repo.name);

      expect(result).toHaveStatus(200);
      expect(result).toHaveGitHubHeaders();
      expect(result.body).toMatchSchema(repositorySchema);
      expect(result.body.full_name.toLowerCase()).toBe(repo.fullName.toLowerCase());
      expect(result.body.private).toBe(false);
    });
  }

  test('API-REPO-02: GET returns 404 for a repository that does not exist', { tag: '@negative' }, async ({
    repoService,
  }) => {
    const { owner, name } = repos.nonExistentRepository;

    expect(await repoService.get(owner, name)).toBeGitHubError(404, 'Not Found');
  });

  test('API-REPO-03: POST without authentication returns 401', { tag: ['@negative', '@security'] }, async ({
    anonymousApi,
  }) => {
    const result = await anonymousApi.post('user/repos', { data: buildRepository() });

    expect(result).toBeGitHubError(401, 'Requires authentication');
  });

  test('API-REPO-04: POST with an invalid token returns 401', { tag: ['@negative', '@security'] }, async ({
    invalidTokenApi,
  }) => {
    const result = await invalidTokenApi.post('user/repos', { data: buildRepository() });

    expect(result).toBeGitHubError(401, 'Bad credentials');
  });

  test('API-REPO-05: PATCH without authentication returns 401', { tag: ['@negative', '@security'] }, async ({
    anonymousApi,
  }) => {
    // Rejected before anything is changed: no token, and not our repository.
    const result = await anonymousApi.patch(`repos/${repos.publicRepositories[1].fullName}`, { data: { description: 'x' } });

    expect(result).toBeGitHubError(401, 'Requires authentication');
  });

  test('API-REPO-06: the service refuses to change or delete a non-test repository', { tag: '@safety' }, async ({
    repoService,
  }) => {
    // No HTTP request is sent: the guard throws first.
    await expect(repoService.deleteTestRepository('octocat', 'Hello-World', 'octocat')).rejects.toThrow(/Refusing/);
    await expect(repoService.update('octocat', 'Hello-World', { description: 'x' })).rejects.toThrow(/Refusing/);
  });
});

test.describe('Repository API – test account', () => {
  test.skip(!canRunWriteTests(), 'Needs GH_TOKEN and ENABLE_WRITE_TESTS=true');

  // ---------------------------------------------------------------- GET
  test('API-REPO-07: GET hides a private repository from anonymous callers', { tag: ['@negative', '@security'] }, async ({
    anonymousApi,
    repoService,
    testRepository,
  }) => {
    expect(await repoService.get(testRepository.owner.login, testRepository.name)).toHaveStatus(200);

    // GitHub answers 404 (not 403) so the repository's existence is not revealed.
    expect(await anonymousApi.get(`repos/${testRepository.full_name}`)).toBeGitHubError(404, 'Not Found');
  });

  test('API-REPO-08: GET /user/repos paginates with Link headers', async ({ repoService, seedRepository, testRepository }) => {
    await seedRepository(); // guarantees at least two owned repositories

    const firstPage = await repoService.listOwned(1, 1);
    expect(firstPage).toHaveStatus(200);
    expect(firstPage.body).toHaveLength(1);
    expect(parseLinkHeader(firstPage.headers.link).next).toContain('page=2');

    const all = await repoService.listAllOwned(1, 3);
    expect(all.pages).toBeGreaterThanOrEqual(2);
    expect(new Set(all.items.map((r) => r.id)).size).toBe(all.items.length); // no duplicates across pages
    const { items: everything } = await repoService.listAllOwned(100);
    expect(everything.map((r) => r.name)).toContain(testRepository.name);
  });

  // ---------------------------------------------------------------- POST
  test('API-REPO-09: POST creates a private repository', { tag: '@smoke' }, async ({
    repoService,
    repoTracker,
    testAccount,
  }) => {
    const payload = buildRepository({ description: 'API-REPO-09' });
    repoTracker.track(testAccount.login, payload.name); // registered first: cleaned up even if asserts fail

    const created = await repoService.create(payload);

    expect(created).toHaveStatus(201);
    expect(created).toHaveGitHubHeaders();
    expect(created.body).toMatchSchema(repositorySchema);
    expect(created.body).toMatchObject({ name: payload.name, private: true, description: 'API-REPO-09', fork: false });
    expect(created.body.owner.login).toBe(testAccount.login);
    expect(await repoService.get(testAccount.login, payload.name)).toHaveStatus(200);
  });

  test('API-REPO-10: POST rejects a duplicate name and creates nothing new', { tag: '@negative' }, async ({
    repoService,
    testRepository,
  }) => {
    // Not idempotent: a second POST with the same name must fail, not return the existing repository.
    const result = await repoService.create(buildRepository({ name: testRepository.name }));

    expect(result).toBeGitHubError(422);
    const unchanged = await repoService.get(testRepository.owner.login, testRepository.name);
    expect(unchanged.body.id).toBe(testRepository.id);
  });

  test('API-REPO-11: POST rejects an empty name', { tag: '@negative' }, async ({ repoService }) => {
    expect(await repoService.create(buildRepository({ name: '' }))).toBeGitHubError(422);
  });

  // ---------------------------------------------------------------- PATCH
  test('API-REPO-12: PATCH updates description and settings', async ({ repoService, seedRepository }) => {
    const repo = await seedRepository();
    const description = `API-REPO-12 ${Date.now()}`;

    const result = await repoService.update(repo.owner.login, repo.name, { description, has_issues: false });

    expect(result).toHaveStatus(200);
    expect(result.body).toMatchObject({ description, has_issues: false });
    const reread = await repoService.get(repo.owner.login, repo.name);
    expect(reread.body).toMatchObject({ description, has_issues: false });
  });

  test('API-REPO-13: PATCH returns 404 for a repository that does not exist', { tag: '@negative' }, async ({
    repoService,
    testAccount,
  }) => {
    const result = await repoService.update(testAccount.login, testRepoName('missing'), { description: 'x' });

    expect(result).toBeGitHubError(404, 'Not Found');
  });

  test('API-REPO-14: PATCH is refused on a repository without admin rights', { tag: ['@negative', '@security'] }, async ({
    api,
  }) => {
    // The token is valid but has no admin rights on octocat/Hello-World, so GitHub rejects
    // the request before changing anything (403 or 404, depending on the token type).
    const result = await api.patch(`repos/${repos.publicRepositories[1].fullName}`, { data: { description: 'x' } });

    expect(result).toBeGitHubError([403, 404]);
  });

  // ---------------------------------------------------------------- DELETE
  test('API-REPO-15: DELETE removes a dedicated test repository', async ({ repoService, seedRepository, testAccount }) => {
    const repo = await seedRepository();

    const result = await repoService.deleteTestRepository(repo.owner.login, repo.name, testAccount.login);

    expect(result).toHaveStatus(204);
    expect(result.body).toBeUndefined();
    expect(await repoService.get(repo.owner.login, repo.name)).toBeGitHubError(404, 'Not Found');
  });

  test('API-REPO-16: DELETE of an already deleted repository returns 404', { tag: '@negative' }, async ({
    repoService,
    seedRepository,
    testAccount,
  }) => {
    const repo = await seedRepository();
    await repoService.deleteTestRepository(repo.owner.login, repo.name, testAccount.login);

    const again = await repoService.deleteTestRepository(repo.owner.login, repo.name, testAccount.login);

    expect(again).toBeGitHubError(404, 'Not Found');
  });

  test('API-REPO-17: DELETE with an invalid token returns 401', { tag: ['@negative', '@security'] }, async ({
    invalidTokenApi,
    testRepository,
    repoService,
  }) => {
    const result = await invalidTokenApi.delete(`repos/${testRepository.full_name}`);

    expect(result).toBeGitHubError(401, 'Bad credentials');
    expect(await repoService.get(testRepository.owner.login, testRepository.name)).toHaveStatus(200); // still there
  });
});
