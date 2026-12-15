import { test, expect } from '@src/fixtures';
import { assertStatus, parseLinkHeader } from '@src/api/ApiClient';
import { issueCommentSchema, issueSchema } from '@src/api/schemas';
import { canRunWriteTests } from '@src/config/env';
import type { GitHubIssue } from '@src/types/github';
import { buildIssue } from '@src/utils/dataFactory';
import data from '@test-data/api-resources.json';

/**
 * Issues APIs – https://docs.github.com/en/rest/issues
 *   GET   /repos/{owner}/{repo}/issues                               200, 301, 404, 422
 *   POST  /repos/{owner}/{repo}/issues                               201, 400, 403, 404, 410, 422, 503
 *   PATCH /repos/{owner}/{repo}/issues/{issue_number}                200, 301, 403, 404, 410, 422, 503
 *   POST  /repos/{owner}/{repo}/issues/{issue_number}/comments       201, 403, 404, 410, 422
 */
test.describe('Issues API – public data (no token needed)', () => {
  const { owner, repo } = data.publicRepoWithManyIssues;

  test('API-ISS-01: GET lists issues, one page at a time with Link headers', { tag: '@smoke' }, async ({ api, issuesService }) => {
    const first = await issuesService.list(owner, repo, { state: 'all', perPage: 2 });

    expect(first).toHaveStatus(200);
    expect(first).toHaveGitHubHeaders();
    expect(first.body).toHaveLength(2);
    for (const issue of first.body) expect(issue).toMatchSchema(issueSchema);
    // Large issue lists use cursor pagination: GitHub sends rel="next" (with an `after` cursor)
    // but no rel="last", so only follow "next" instead of computing page numbers.
    const links = parseLinkHeader(first.headers.link);
    expect(links.next).toContain('page=2');

    const second = await api.get<GitHubIssue[]>(links.next ?? '');
    expect(second).toHaveStatus(200);
    const firstIds = first.body.map((i) => i.id);
    expect(second.body.every((i) => !firstIds.includes(i.id))).toBe(true); // pages do not overlap
  });

  test('API-ISS-02: GET returns 404 for a repository that does not exist', { tag: '@negative' }, async ({ issuesService }) => {
    expect(await issuesService.list('octocat', 'pw-no-such-repo-9x7q')).toBeGitHubError(404, 'Not Found');
  });

  test('API-ISS-03: POST comment without authentication returns 401', { tag: ['@negative', '@security'] }, async ({
    anonymousApi,
  }) => {
    const result = await anonymousApi.post(`repos/${owner}/${repo}/issues/1/comments`, { data: { body: 'x' } });

    expect(result).toBeGitHubError(401, 'Requires authentication');
  });

  test('API-ISS-04: the service refuses to write issues outside test repositories', { tag: '@safety' }, async ({
    issuesService,
  }) => {
    // Anyone may open issues on public repositories, so this guard prevents posting to real projects.
    await expect(issuesService.create(owner, repo, buildIssue())).rejects.toThrow(/Refusing/);
    await expect(issuesService.createComment(owner, repo, 1, 'x')).rejects.toThrow(/Refusing/);
  });
});

test.describe('Issues API – test repository', () => {
  test.skip(!canRunWriteTests(), 'Needs GH_TOKEN and ENABLE_WRITE_TESTS=true');

  // ---------------------------------------------------------------- POST create
  test('API-ISS-05: POST creates an issue', { tag: '@smoke' }, async ({ issuesService, testRepository }) => {
    const payload = buildIssue({ body: 'API-ISS-05' });

    const created = await issuesService.create(testRepository.owner.login, testRepository.name, payload);

    expect(created).toHaveStatus(201);
    expect(created).toHaveGitHubHeaders();
    expect(created.body).toMatchSchema(issueSchema);
    expect(created.body).toMatchObject({ title: payload.title, body: payload.body, state: 'open' });
    expect(created.body.html_url).toContain(`/${testRepository.full_name}/issues/${created.body.number}`);
    expect((await issuesService.get(testRepository.owner.login, testRepository.name, created.body.number)).body.title).toBe(
      payload.title,
    );
  });

  test('API-ISS-06: POST twice creates two different issues (not idempotent)', async ({ issuesService, testRepository }) => {
    const payload = buildIssue({ body: 'API-ISS-06' });

    const first = await issuesService.create(testRepository.owner.login, testRepository.name, payload);
    const second = await issuesService.create(testRepository.owner.login, testRepository.name, payload);

    expect(first).toHaveStatus(201);
    expect(second).toHaveStatus(201);
    expect(second.body.number).not.toBe(first.body.number);
  });

  test('API-ISS-07: POST without a title returns 422', { tag: '@negative' }, async ({ api, testRepository }) => {
    const result = await api.post(`repos/${testRepository.full_name}/issues`, { data: { body: 'no title' } });

    expect(result).toBeGitHubError(422);
  });

  test('API-ISS-08: POST on a repository with issues disabled returns 410', { tag: '@negative' }, async ({
    issuesService,
    seedRepository,
  }) => {
    const repo = await seedRepository({ has_issues: false });

    const result = await issuesService.create(repo.owner.login, repo.name, buildIssue());

    expect(result).toBeGitHubError(410);
  });

  test('API-ISS-09: POST with an invalid token returns 401', { tag: ['@negative', '@security'] }, async ({
    invalidTokenApi,
    testRepository,
  }) => {
    const result = await invalidTokenApi.post(`repos/${testRepository.full_name}/issues`, { data: buildIssue() });

    expect(result).toBeGitHubError(401, 'Bad credentials');
  });

  // ---------------------------------------------------------------- GET list + pagination
  test('API-ISS-10: GET follows pagination and returns every created issue', async ({ issuesService, testRepository }) => {
    const { login: owner } = testRepository.owner;
    const created: number[] = [];
    for (let i = 0; i < 3; i++) {
      created.push(assertStatus(await issuesService.create(owner, testRepository.name, buildIssue({ body: `API-ISS-10 #${i}` })), 201).body.number);
    }

    await expect(async () => {
      const { items, pages } = await issuesService.listAll(owner, testRepository.name, { state: 'all', perPage: 2 });

      expect(pages).toBeGreaterThanOrEqual(2);
      expect(items.map((i) => i.number)).toEqual(expect.arrayContaining(created));
      expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
    }).toPass({ timeout: 60_000, intervals: [3000, 5000, 10000] });
  });

  // ---------------------------------------------------------------- PATCH
  test('API-ISS-11: PATCH updates title, body and state', async ({ issuesService, testRepository }) => {
    const { login: owner } = testRepository.owner;
    const issue = assertStatus(await issuesService.create(owner, testRepository.name, buildIssue()), 201).body;

    const updated = await issuesService.update(owner, testRepository.name, issue.number, {
      title: `${issue.title} (edited)`,
      body: 'API-ISS-11 edited',
      state: 'closed',
      state_reason: 'not_planned',
    });

    expect(updated).toHaveStatus(200);
    expect(updated.body).toMatchObject({ title: `${issue.title} (edited)`, body: 'API-ISS-11 edited', state: 'closed' });
    expect(updated.body.state_reason).toBe('not_planned');
  });

  // The docs allow only `open` or `closed` but do not promise a 422 for other values.
  // In CI (Dec 2026) GitHub answered 200, so the test accepts either answer and
  // checks the part that matters: the invalid value is never stored.
  test('API-ISS-12: PATCH with an invalid state is rejected or ignored, never applied', { tag: '@negative' }, async ({
    api,
    issuesService,
    testRepository,
  }) => {
    const owner = testRepository.owner.login;
    const issue = assertStatus(await issuesService.create(owner, testRepository.name, buildIssue()), 201).body;

    const result = await api.patch(`repos/${testRepository.full_name}/issues/${issue.number}`, { data: { state: 'archived' } });

    expect([200, 422]).toContain(result.status);
    const after = assertStatus(await issuesService.get(owner, testRepository.name, issue.number), 200).body;
    expect(after.state).toBe('open');
  });

  test('API-ISS-13: PATCH returns 404 for an issue that does not exist', { tag: '@negative' }, async ({
    issuesService,
    testRepository,
  }) => {
    const result = await issuesService.update(testRepository.owner.login, testRepository.name, data.nonExistentNumber, { title: 'x' });

    expect(result).toBeGitHubError(404, 'Not Found');
  });

  // ---------------------------------------------------------------- POST comment
  test('API-ISS-14: POST adds a comment to an issue', async ({ issuesService, testAccount, testRepository }) => {
    const { login: owner } = testRepository.owner;
    const issue = assertStatus(await issuesService.create(owner, testRepository.name, buildIssue()), 201).body;

    const comment = await issuesService.createComment(owner, testRepository.name, issue.number, 'API-ISS-14 comment');

    expect(comment).toHaveStatus(201);
    expect(comment.body).toMatchSchema(issueCommentSchema);
    expect(comment.body.body).toBe('API-ISS-14 comment');
    expect(comment.body.user.login).toBe(testAccount.login);
    expect(comment.body.issue_url).toMatch(new RegExp(`/issues/${issue.number}$`));
  });

  test('API-ISS-15: POST comment without a body returns 422', { tag: '@negative' }, async ({ api, issuesService, testRepository }) => {
    const issue = assertStatus(await issuesService.create(testRepository.owner.login, testRepository.name, buildIssue()), 201).body;

    const result = await api.post(`repos/${testRepository.full_name}/issues/${issue.number}/comments`, { data: {} });

    expect(result).toBeGitHubError(422);
  });

  test('API-ISS-16: POST comment on an issue that does not exist returns 404', { tag: '@negative' }, async ({
    issuesService,
    testRepository,
  }) => {
    const result = await issuesService.createComment(testRepository.owner.login, testRepository.name, data.nonExistentNumber, 'x');

    expect(result).toBeGitHubError(404, 'Not Found');
  });
});
