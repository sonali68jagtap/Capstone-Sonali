import { test, expect } from '@src/fixtures';
import { parseLinkHeader } from '@src/api/ApiClient';
import { branchSchema, gitRefSchema } from '@src/api/schemas';
import { canRunWriteTests } from '@src/config/env';
import { testBranchName, testRepoName } from '@src/utils/dataFactory';
import data from '@test-data/api-resources.json';

/**
 * Branch APIs – https://docs.github.com/en/rest/branches/branches
 *   GET    /repos/{owner}/{repo}/branches                 200, 404
 *   GET    /repos/{owner}/{repo}/branches/{branch}        200, 301, 404
 * Git references – https://docs.github.com/en/rest/git/refs
 *   POST   /repos/{owner}/{repo}/git/refs                 201, 409, 422
 *   DELETE /repos/{owner}/{repo}/git/refs/{ref}           204, 409, 422
 */
test.describe('Branch API – public data (no token needed)', () => {
  const { owner, repo } = data.publicRepoWithManyBranches;

  test('API-BR-01: GET lists branches with Link pagination headers', { tag: '@smoke' }, async ({ branchService }) => {
    const first = await branchService.list(owner, repo, 2);

    expect(first).toHaveStatus(200);
    expect(first).toHaveGitHubHeaders();
    expect(first.body).toHaveLength(2);
    for (const branch of first.body) expect(branch).toMatchSchema(branchSchema);
    const links = parseLinkHeader(first.headers.link);
    expect(links.next).toContain('page=2');
    expect(links.last).toBeDefined();
  });

  test('API-BR-02: pagination walks several pages without duplicates', async ({ branchService }) => {
    const { items, pages } = await branchService.listAll(owner, repo, 2, 3);

    expect(pages).toBe(3);
    expect(items).toHaveLength(6);
    expect(new Set(items.map((b) => b.name)).size).toBe(6);
  });

  test('API-BR-03: GET returns 404 for a repository that does not exist', { tag: '@negative' }, async ({ branchService }) => {
    expect(await branchService.list('octocat', 'pw-no-such-repo-9x7q')).toBeGitHubError(404, 'Not Found');
  });

  test('API-BR-04: POST git/refs without authentication returns 401', { tag: ['@negative', '@security'] }, async ({
    anonymousApi,
  }) => {
    const result = await anonymousApi.post(`repos/${data.publicFile.owner}/${data.publicFile.repo}/git/refs`, {
      data: { ref: `refs/heads/${testBranchName('anon')}`, sha: '0'.repeat(40) },
    });

    expect(result).toBeGitHubError(401, 'Requires authentication');
  });

  test('API-BR-05: the service never deletes non-test or default branches', { tag: '@safety' }, async ({ branchService }) => {
    await expect(branchService.deleteBranchRef(owner, repo, 'main')).rejects.toThrow(/Refusing/);
    await expect(branchService.deleteBranchRef('me', testRepoName('guard'), 'main')).rejects.toThrow(/Refusing to delete branch/);
  });
});

test.describe('Branch API – test repository', () => {
  test.skip(!canRunWriteTests(), 'Needs GH_TOKEN and ENABLE_WRITE_TESTS=true');

  test('API-BR-06: GET lists the default branch of a new repository', async ({ branchService, testRepository }) => {
    const result = await branchService.list(testRepository.owner.login, testRepository.name);

    expect(result).toHaveStatus(200);
    const main = result.body.find((b) => b.name === testRepository.default_branch);
    expect(main).toBeDefined();
    expect(main).toMatchSchema(branchSchema);
    expect(main?.protected).toBe(false);
  });

  // ---------------------------------------------------------------- POST git/refs
  test('API-BR-07: POST creates a branch reference', { tag: '@smoke' }, async ({ branchService, testRepository }) => {
    const { login: owner } = testRepository.owner;
    const baseSha = await branchService.getHeadSha(owner, testRepository.name, testRepository.default_branch);
    const name = testBranchName('create');

    const created = await branchService.createBranchRef(owner, testRepository.name, name, baseSha);

    expect(created).toHaveStatus(201);
    expect(created).toHaveGitHubHeaders();
    expect(created.body).toMatchSchema(gitRefSchema);
    expect(created.body.ref).toBe(`refs/heads/${name}`);
    expect(created.body.object).toEqual({ sha: baseSha, type: 'commit', url: expect.any(String) });
    expect((await branchService.get(owner, testRepository.name, name)).body.commit.sha).toBe(baseSha);
  });

  test('API-BR-08: POST of an existing reference returns 422', { tag: '@negative' }, async ({ branchService, seedBranch, testRepository }) => {
    const branch = await seedBranch('dup');

    // Not idempotent: repeating the create fails instead of returning the existing ref.
    const again = await branchService.createBranchRef(testRepository.owner.login, testRepository.name, branch.name, branch.baseSha);

    expect(again).toBeGitHubError(422, 'Reference already exists');
  });

  test('API-BR-09: POST with a sha that does not exist returns 422', { tag: '@negative' }, async ({ branchService, testRepository }) => {
    const result = await branchService.createBranchRef(testRepository.owner.login, testRepository.name, testBranchName('badsha'), 'f'.repeat(40));

    expect(result).toBeGitHubError(422);
  });

  test('API-BR-10: POST with a ref not starting with "refs/" returns 422', { tag: '@negative' }, async ({ api, branchService, testRepository }) => {
    const sha = await branchService.getHeadSha(testRepository.owner.login, testRepository.name, testRepository.default_branch);

    const result = await api.post(`repos/${testRepository.full_name}/git/refs`, { data: { ref: testBranchName('noprefix'), sha } });

    expect(result).toBeGitHubError(422);
  });

  test('API-BR-11: POST is refused on a repository without push access', { tag: ['@negative', '@security'] }, async ({ api }) => {
    // Valid token and a real commit of that repository, but no push rights: rejected, nothing is created.
    const result = await api.post(`repos/${data.publicFile.owner}/${data.publicFile.repo}/git/refs`, {
      data: { ref: `refs/heads/${testBranchName('forbidden')}`, sha: data.publicFile.branchHeadSha },
    });

    expect(result).toBeGitHubError([403, 404]);
  });

  test('API-BR-12: pagination returns every branch of the test repository', async ({ branchService, seedBranch, testRepository }) => {
    const created = [await seedBranch('page-a'), await seedBranch('page-b')];

    const { items, pages } = await branchService.listAll(testRepository.owner.login, testRepository.name, 1);

    expect(pages).toBeGreaterThanOrEqual(3);
    expect(items.map((b) => b.name)).toEqual(expect.arrayContaining([testRepository.default_branch, ...created.map((b) => b.name)]));
  });

  // ---------------------------------------------------------------- DELETE git/refs
  test('API-BR-13: DELETE removes an eligible branch reference', async ({ branchService, seedBranch, testRepository }) => {
    const branch = await seedBranch('delete');

    const result = await branchService.deleteBranchRef(testRepository.owner.login, testRepository.name, branch.name);

    expect(result).toHaveStatus(204);
    expect(await branchService.get(testRepository.owner.login, testRepository.name, branch.name)).toBeGitHubError(404);
    // The default branch is untouched.
    expect(await branchService.get(testRepository.owner.login, testRepository.name, testRepository.default_branch)).toHaveStatus(200);
  });

  test('API-BR-14: DELETE of a reference that does not exist returns 422', { tag: '@negative' }, async ({ branchService, testRepository }) => {
    const result = await branchService.deleteBranchRef(testRepository.owner.login, testRepository.name, testBranchName('missing'));

    expect(result).toBeGitHubError(422, 'Reference does not exist');
  });
});
