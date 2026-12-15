import { test, expect, expectMergeState } from '@src/fixtures';
import { parseLinkHeader } from '@src/api/ApiClient';
import { mergeResultSchema, pullRequestSchema } from '@src/api/schemas';
import type { PullRequestService } from '@src/api/services/PullRequestService';
import { canRunWriteTests } from '@src/config/env';
import type { GitHubRepository } from '@src/types/github';
import { testBranchName } from '@src/utils/dataFactory';
import data from '@test-data/api-resources.json';

/**
 * Pull request APIs – https://docs.github.com/en/rest/pulls/pulls
 *   GET  /repos/{owner}/{repo}/pulls                          200, 304, 422
 *   POST /repos/{owner}/{repo}/pulls                          201, 403, 422
 *   GET  /repos/{owner}/{repo}/pulls/{pull_number}            200, 304, 404, 406, 500, 503
 *   PUT  /repos/{owner}/{repo}/pulls/{pull_number}/merge      200, 403, 404, 405, 409, 422
 */
test.describe('Pull Request API – public data (no token needed)', () => {
  const { owner, repo } = data.publicRepoWithPulls;

  test('API-PR-01: GET lists pull requests with Link pagination headers', { tag: '@smoke' }, async ({ pullService }) => {
    const first = await pullService.list(owner, repo, { state: 'closed', perPage: 2 });

    expect(first).toHaveStatus(200);
    expect(first).toHaveGitHubHeaders();
    expect(first.body).toHaveLength(2);
    for (const pr of first.body) expect(pr).toMatchSchema(pullRequestSchema);
    expect(first.body.every((pr) => pr.state === 'closed')).toBe(true);
    expect(parseLinkHeader(first.headers.link).next).toContain('page=2');
  });

  test('API-PR-02: GET returns the details of one pull request', async ({ pullService }) => {
    const [listed] = (await pullService.list(owner, repo, { state: 'closed', perPage: 1 })).body;

    const result = await pullService.get(owner, repo, listed.number);

    expect(result).toHaveStatus(200);
    expect(result.body).toMatchSchema(pullRequestSchema);
    expect(result.body).toMatchObject({ number: listed.number, state: 'closed' });
    // Detail-only fields, absent from the list response.
    expect(typeof result.body.merged).toBe('boolean');
    expect(result.body.commits).toBeGreaterThanOrEqual(1);
    expect(result.body.changed_files).toBeGreaterThanOrEqual(0);
  });

  test('API-PR-03: GET returns 404 for a pull request that does not exist', { tag: '@negative' }, async ({ pullService }) => {
    expect(await pullService.get(owner, repo, data.nonExistentNumber)).toBeGitHubError(404, 'Not Found');
  });

  test('API-PR-04: POST without authentication returns 401', { tag: ['@negative', '@security'] }, async ({ anonymousApi }) => {
    const result = await anonymousApi.post(`repos/${data.publicFile.owner}/${data.publicFile.repo}/pulls`, {
      data: { title: 'x', head: 'test', base: 'master' },
    });

    expect(result).toBeGitHubError(401, 'Requires authentication');
  });

  test('API-PR-05: PUT merge without authentication returns 401', { tag: ['@negative', '@security'] }, async ({ anonymousApi }) => {
    const result = await anonymousApi.put(`repos/${data.publicFile.owner}/${data.publicFile.repo}/pulls/1/merge`, { data: {} });

    expect(result).toBeGitHubError(401, 'Requires authentication');
  });
});

test.describe('Pull Request API – test repository', () => {
  test.skip(!canRunWriteTests(), 'Needs GH_TOKEN and ENABLE_WRITE_TESTS=true');

  /** Opens a PR from a freshly seeded branch into the default branch. */
  async function openPullRequest(pullService: PullRequestService, repo: GitHubRepository, head: string, title: string) {
    const result = await pullService.create(repo.owner.login, repo.name, { title, head, base: repo.default_branch, body: title });
    expect(result).toHaveStatus(201);
    return result.body;
  }

  // ---------------------------------------------------------------- POST create
  test('API-PR-06: POST creates a pull request', { tag: '@smoke' }, async ({ pullService, seedBranch, testAccount, testRepository }) => {
    const branch = await seedBranch('pr-create');

    const result = await pullService.create(testRepository.owner.login, testRepository.name, {
      title: 'API-PR-06',
      head: branch.name,
      base: testRepository.default_branch,
      body: 'Created by API-PR-06',
    });

    expect(result).toHaveStatus(201);
    expect(result).toHaveGitHubHeaders();
    expect(result.body).toMatchSchema(pullRequestSchema);
    expect(result.body).toMatchObject({ state: 'open', title: 'API-PR-06', body: 'Created by API-PR-06', merged: false });
    expect(result.body.head).toMatchObject({ ref: branch.name, sha: branch.headSha });
    expect(result.body.base.ref).toBe(testRepository.default_branch);
    expect(result.body.user.login).toBe(testAccount.login);
  });

  test('API-PR-07: POST a second PR for the same branches returns 422', { tag: '@negative' }, async ({
    pullService,
    seedBranch,
    testRepository,
  }) => {
    const branch = await seedBranch('pr-dup');
    await openPullRequest(pullService, testRepository, branch.name, 'API-PR-07 first');

    // Not idempotent: the repeat is rejected rather than returning the existing PR.
    const again = await pullService.create(testRepository.owner.login, testRepository.name, {
      title: 'API-PR-07 second',
      head: branch.name,
      base: testRepository.default_branch,
    });

    expect(again).toBeGitHubError(422);
  });

  test('API-PR-08: POST with no commits between head and base returns 422', { tag: '@negative' }, async ({
    pullService,
    testRepository,
  }) => {
    const result = await pullService.create(testRepository.owner.login, testRepository.name, {
      title: 'API-PR-08',
      head: testRepository.default_branch,
      base: testRepository.default_branch,
    });

    expect(result).toBeGitHubError(422);
  });

  test('API-PR-09: POST with a head branch that does not exist returns 422', { tag: '@negative' }, async ({
    pullService,
    testRepository,
  }) => {
    const result = await pullService.create(testRepository.owner.login, testRepository.name, {
      title: 'API-PR-09',
      head: testBranchName('no-such-branch'), // valid prefixed name that was never created
      base: testRepository.default_branch,
    });

    expect(result).toBeGitHubError(422);
  });

  // ---------------------------------------------------------------- GET list + details
  test('API-PR-10: GET lists open pull requests across pages', async ({ pullService, seedBranch, testRepository }) => {
    const prs = [
      await openPullRequest(pullService, testRepository, (await seedBranch('pr-list-a')).name, 'API-PR-10 a'),
      await openPullRequest(pullService, testRepository, (await seedBranch('pr-list-b')).name, 'API-PR-10 b'),
    ];

    const { items, pages } = await pullService.listAll(testRepository.owner.login, testRepository.name, { state: 'open', perPage: 1 });

    expect(pages).toBeGreaterThanOrEqual(2);
    expect(items.map((pr) => pr.number)).toEqual(expect.arrayContaining(prs.map((pr) => pr.number)));
    expect(items.every((pr) => pr.state === 'open')).toBe(true);
  });

  test('API-PR-11: GET returns details including commits and changed files', async ({ pullService, seedBranch, testRepository }) => {
    const branch = await seedBranch('pr-details');
    const pr = await openPullRequest(pullService, testRepository, branch.name, 'API-PR-11');

    const result = await pullService.get(testRepository.owner.login, testRepository.name, pr.number);

    expect(result).toHaveStatus(200);
    expect(result.body).toMatchSchema(pullRequestSchema);
    expect(result.body).toMatchObject({ number: pr.number, commits: 1, changed_files: 1, merged: false });
    expect(result.body.head.sha).toBe(branch.headSha);
  });

  test('API-PR-12: GET returns 404 for a pull request number that does not exist', { tag: '@negative' }, async ({
    pullService,
    testRepository,
  }) => {
    const result = await pullService.get(testRepository.owner.login, testRepository.name, data.nonExistentNumber);

    expect(result).toBeGitHubError(404, 'Not Found');
  });

  // ---------------------------------------------------------------- PUT merge
  test('API-PR-13: PUT merges a mergeable pull request', { tag: '@smoke' }, async ({
    contentsService,
    pullService,
    seedBranch,
    testRepository,
  }) => {
    const branch = await seedBranch('pr-merge');
    const pr = await openPullRequest(pullService, testRepository, branch.name, 'API-PR-13');
    await expectMergeState(pullService, testRepository, pr.number, 'clean');

    const result = await pullService.merge(testRepository.owner.login, testRepository.name, pr.number, {
      merge_method: 'squash',
      sha: branch.headSha,
      commit_title: 'API-PR-13 squash merge',
    });

    expect(result).toHaveStatus(200);
    expect(result.body).toMatchSchema(mergeResultSchema);
    const after = await pullService.get(testRepository.owner.login, testRepository.name, pr.number);
    expect(after.body).toMatchObject({ state: 'closed', merged: true });
    // The branch's file is now on the default branch.
    expect(await contentsService.getFile(testRepository.owner.login, testRepository.name, branch.filePath)).toHaveStatus(200);
  });

  test('API-PR-14: PUT merge of an already merged pull request does not merge again', { tag: '@negative' }, async ({
    pullService,
    seedBranch,
    testRepository,
  }) => {
    const branch = await seedBranch('pr-remerge');
    const pr = await openPullRequest(pullService, testRepository, branch.name, 'API-PR-14');
    await expectMergeState(pullService, testRepository, pr.number, 'clean');
    const first = await pullService.merge(testRepository.owner.login, testRepository.name, pr.number);
    expect(first).toHaveStatus(200);

    // The docs list 405 when a merge cannot be performed, but in CI (Dec 2026) GitHub
    // answered 200 for an already merged pull request. Either way, no second merge
    // commit may be created: the reported commit stays the first merge commit.
    const again = await pullService.merge(testRepository.owner.login, testRepository.name, pr.number);

    expect([200, 405]).toContain(again.status);
    expect(again.status === 405 || again.body.sha === first.body.sha).toBe(true);
    const after = await pullService.get(testRepository.owner.login, testRepository.name, pr.number);
    expect(after.body).toMatchObject({ merged: true, merge_commit_sha: first.body.sha });
  });

  test('API-PR-15: PUT merge with an outdated head sha returns 409', { tag: '@negative' }, async ({
    pullService,
    seedBranch,
    testRepository,
  }) => {
    const branch = await seedBranch('pr-stale');
    const pr = await openPullRequest(pullService, testRepository, branch.name, 'API-PR-15');

    // baseSha is a real commit, but not the PR's head, so GitHub must refuse.
    const result = await pullService.merge(testRepository.owner.login, testRepository.name, pr.number, { sha: branch.baseSha });

    expect(result).toBeGitHubError(409);
    expect((await pullService.get(testRepository.owner.login, testRepository.name, pr.number)).body.merged).toBe(false);
  });

  test('API-PR-16: PUT merge with an invalid merge method returns 422', { tag: '@negative' }, async ({
    api,
    pullService,
    seedBranch,
    testRepository,
  }) => {
    const pr = await openPullRequest(pullService, testRepository, (await seedBranch('pr-method')).name, 'API-PR-16');

    const result = await api.put(`repos/${testRepository.full_name}/pulls/${pr.number}/merge`, { data: { merge_method: 'octopus' } });

    expect(result).toBeGitHubError(422);
  });

  test('API-PR-17: PUT merge with an invalid token returns 401', { tag: ['@negative', '@security'] }, async ({
    invalidTokenApi,
    pullService,
    seedBranch,
    testRepository,
  }) => {
    const pr = await openPullRequest(pullService, testRepository, (await seedBranch('pr-token')).name, 'API-PR-17');

    const result = await invalidTokenApi.put(`repos/${testRepository.full_name}/pulls/${pr.number}/merge`, { data: {} });

    expect(result).toBeGitHubError(401, 'Bad credentials');
    expect((await pullService.get(testRepository.owner.login, testRepository.name, pr.number)).body.merged).toBe(false);
  });
});
