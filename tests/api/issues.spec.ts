import { test, expect } from '@src/fixtures';
import { assertStatus } from '@src/api/ApiClient';
import { IssuesService } from '@src/api/services/IssuesService';
import { issueCommentSchema, issueSchema, labelSchema } from '@src/api/schemas';
import { canRunWriteTests } from '@src/config/env';
import type { GitHubIssue } from '@src/types/github';
import { buildIssue, nonExistentUsername, testLabelName, uniqueId } from '@src/utils/dataFactory';
import resources from '@test-data/api-resources.json';
import data from '@test-data/issues.json';

/**
 * Issue management through the REST API – FR-ISS-01 … FR-ISS-04.
 *
 *   FR-ISS-01 Create an issue                 TC-01 … TC-03
 *   FR-ISS-02 Assign and label an issue       TC-04, TC-05
 *   FR-ISS-03 Filter, update and change state TC-06 … TC-09, TC-12 … TC-15
 *   FR-ISS-04 Comment on an issue             TC-10, TC-11 (and TC-14 for comment edits)
 *
 * Documented status codes (https://docs.github.com/en/rest/issues):
 *   POST  /repos/{o}/{r}/issues                          201 · 400, 403, 404, 410, 422, 503
 *   PATCH /repos/{o}/{r}/issues/{n}                      200 · 301, 403, 404, 410, 422, 503
 *   GET   /repos/{o}/{r}/assignees/{assignee}            204 · 404
 *   POST  /repos/{o}/{r}/issues/{n}/assignees            201
 *   POST  /repos/{o}/{r}/labels                          201 · 404, 422
 *   POST  /repos/{o}/{r}/issues/{n}/labels               200 · 301, 404, 410, 422
 *   POST  /repos/{o}/{r}/issues/{n}/comments             201 · 403, 404, 410, 422
 *   PATCH /repos/{o}/{r}/issues/comments/{id}            200 · 422
 *
 * Data and cleanup: every issue, label and comment is created inside the worker's
 * temporary test repository (TEST_REPO_PREFIX). GitHub's REST API cannot delete
 * issues, so they disappear when that repository is deleted at the end of the worker.
 * Nothing is ever written to a repository the suite did not create.
 */

const isIssue = (item: GitHubIssue) => item.pull_request === undefined;

// ===================================================================== public data
test.describe('Issue management API – public data (no token needed)', () => {
  const { owner, repo } = resources.publicRepoWithManyIssues;

  test('FR-ISS-03 [API-TC-06a] state=open returns only open issues', { tag: '@smoke' }, async ({ issuesService }) => {
    const result = await issuesService.list(owner, repo, { state: 'open', perPage: 20 });

    expect(result).toHaveStatus(200);
    expect(result).toHaveGitHubHeaders();
    expect(result.body.length).toBeGreaterThan(0);
    for (const issue of result.body) {
      expect(issue).toMatchSchema(issueSchema);
      expect(issue.state).toBe('open');
    }
  });

  test('FR-ISS-03 [API-TC-07a] state=closed returns only closed issues', async ({ issuesService }) => {
    const result = await issuesService.list(owner, repo, { state: 'closed', perPage: 20 });

    expect(result).toHaveStatus(200);
    expect(result.body.length).toBeGreaterThan(0);
    expect(result.body.every((issue) => issue.state === 'closed')).toBe(true);
  });

  test('FR-ISS-03 [API-TC-07b] an unknown state value is rejected with 422', { tag: '@negative' }, async ({ api }) => {
    const result = await api.get(`repos/${owner}/${repo}/issues`, { params: { state: data.invalidState } });

    expect(result).toBeGitHubError(422);
  });

  test('FR-ISS-03 [API-TC-14a] the service refuses every issue write outside test repositories', { tag: '@safety' }, async ({
    issuesService,
  }) => {
    // Runs offline: the guard throws before any request is sent.
    await expect(issuesService.create(owner, repo, buildIssue())).rejects.toThrow(/Refusing/);
    await expect(issuesService.update(owner, repo, 1, { title: 'x' })).rejects.toThrow(/Refusing/);
    await expect(issuesService.addAssignees(owner, repo, 1, ['octocat'])).rejects.toThrow(/Refusing/);
    await expect(issuesService.addLabels(owner, repo, 1, ['bug'])).rejects.toThrow(/Refusing/);
    await expect(issuesService.createComment(owner, repo, 1, 'x')).rejects.toThrow(/Refusing/);
    await expect(issuesService.updateComment(owner, repo, 1, 'x')).rejects.toThrow(/Refusing/);
  });
});

// ===================================================================== test repository
test.describe('Issue management API – test repository', () => {
  test.skip(!canRunWriteTests(), 'Needs GH_TOKEN and ENABLE_WRITE_TESTS=true');

  // ------------------------------------------------------------------ FR-ISS-01 Create
  test('FR-ISS-01 [API-TC-01] creates an issue with a valid title', { tag: '@smoke' }, async ({
    issuesService,
    testAccount,
    testRepository,
  }) => {
    const title = `FR-ISS-01 valid title ${uniqueId()}`;

    const created = await issuesService.create(testAccount.login, testRepository.name, { title });

    expect(created).toHaveStatus(201);
    expect(created).toHaveGitHubHeaders();
    expect(created.body).toMatchSchema(issueSchema);
    expect(created.body).toMatchObject({ title, state: 'open', user: { login: testAccount.login } });
    expect(created.body.html_url).toContain(`/${testRepository.full_name}/issues/${created.body.number}`);

    const fetched = await issuesService.get(testAccount.login, testRepository.name, created.body.number);
    expect(fetched).toHaveStatus(200);
    expect(fetched.body.title).toBe(title);
  });

  test('FR-ISS-01 [API-TC-02] rejects an issue without a title', { tag: '@negative' }, async ({
    api,
    issuesService,
    testRepository,
  }) => {
    const owner = testRepository.owner.login;
    const marker = `FR-ISS-01 TC-02 ${uniqueId()}`;

    // `title` is required: missing and empty must both be rejected. Raw calls, because
    // the typed service does not allow a payload without a title.
    const missing = await api.post(`repos/${owner}/${testRepository.name}/issues`, { data: { body: marker } });
    const empty = await api.post(`repos/${owner}/${testRepository.name}/issues`, { data: { title: '', body: marker } });

    expect(missing).toBeGitHubError(422);
    expect(empty).toBeGitHubError(422);
    // POST is not idempotent, so prove that neither attempt created anything.
    const all = await issuesService.listAll(owner, testRepository.name, { state: 'all', perPage: 100 });
    expect(all.items.filter((i) => i.body === marker)).toHaveLength(0);
  });

  test('FR-ISS-01 [API-TC-03] creates an issue with a description', async ({ issuesService, testRepository }) => {
    const owner = testRepository.owner.login;
    const payload = buildIssue({ body: data.descriptions.initial });

    const created = await issuesService.create(owner, testRepository.name, payload);

    expect(created).toHaveStatus(201);
    expect(created.body.body).toBe(data.descriptions.initial); // markdown is stored as sent
    const fetched = await issuesService.get(owner, testRepository.name, created.body.number);
    expect(fetched.body).toMatchObject({ title: payload.title, body: data.descriptions.initial });
  });

  // ------------------------------------------------------------------ FR-ISS-02 Assign + label
  test('FR-ISS-02 [API-TC-04] assigns an issue to an eligible user', async ({
    issuesService,
    seedIssue,
    testAccount,
    testRepository,
  }) => {
    const owner = testAccount.login;
    // Precondition: the repository owner can always be assigned.
    expect(await issuesService.checkAssignable(owner, testRepository.name, owner)).toHaveStatus(204);
    const issue = await seedIssue();

    const assigned = await issuesService.addAssignees(owner, testRepository.name, issue.number, [owner]);

    expect(assigned).toHaveStatus(201);
    expect(assigned.body).toMatchSchema(issueSchema);
    expect(assigned.body.assignees?.map((a) => a.login)).toEqual([owner]);
    const fetched = await issuesService.get(owner, testRepository.name, issue.number);
    expect(fetched.body.assignees?.map((a) => a.login)).toEqual([owner]);
  });

  test('FR-ISS-02 [API-TC-04b] a user who cannot be assigned is not added', { tag: '@negative' }, async ({
    issuesService,
    seedIssue,
    testRepository,
  }) => {
    const owner = testRepository.owner.login;
    const stranger = nonExistentUsername();
    const issue = await seedIssue();

    expect(await issuesService.checkAssignable(owner, testRepository.name, stranger)).toHaveStatus(404);
    // GitHub documents that ineligible assignees are silently ignored: the call
    // succeeds, so the real check is on the returned assignees.
    const result = await issuesService.addAssignees(owner, testRepository.name, issue.number, [stranger]);

    expect(result).toHaveStatus(201);
    expect(result.body.assignees ?? []).toHaveLength(0);
  });

  test('FR-ISS-02 [API-TC-05] adds labels to an issue', async ({ issuesService, seedIssue, testRepository }) => {
    const owner = testRepository.owner.login;
    const name = testLabelName('iss');
    const label = await issuesService.createLabel(owner, testRepository.name, { name, ...data.label });
    expect(label).toHaveStatus(201);
    expect(label.body).toMatchSchema(labelSchema);
    const issue = await seedIssue();

    const added = await issuesService.addLabels(owner, testRepository.name, issue.number, [name]);

    expect(added).toHaveStatus(200);
    for (const l of added.body) expect(l).toMatchSchema(labelSchema);
    expect(added.body.map((l) => l.name)).toContain(name);
    // The label filter on the list endpoint finds the issue too.
    await expect(async () => {
      const filtered = await issuesService.list(owner, testRepository.name, { state: 'all', labels: name });
      expect(filtered.body.map((i) => i.number)).toEqual([issue.number]);
    }).toPass({ timeout: 60_000, intervals: [3000, 5000, 10000] });
  });

  test('FR-ISS-02 [API-TC-05b] creating the same label twice is rejected (POST is not idempotent)', {
    tag: '@negative',
  }, async ({ issuesService, testRepository }) => {
    const owner = testRepository.owner.login;
    const name = testLabelName('dup');
    expect(await issuesService.createLabel(owner, testRepository.name, { name, ...data.label })).toHaveStatus(201);

    const second = await issuesService.createLabel(owner, testRepository.name, { name, ...data.label });

    expect(second).toBeGitHubError(422, 'Validation Failed');
  });

  // ------------------------------------------------------------------ FR-ISS-03 Filter
  test('FR-ISS-03 [API-TC-06] the open filter includes open issues and excludes closed ones', async ({
    issuesService,
    seedIssue,
    testRepository,
  }) => {
    const owner = testRepository.owner.login;
    const open = await seedIssue();
    const closed = await seedIssue();
    expect(await issuesService.close(owner, testRepository.name, closed.number)).toHaveStatus(200);

    await expect(async () => {
      const { items } = await issuesService.listAll(owner, testRepository.name, { state: 'open', perPage: 50 });

      const numbers = items.filter(isIssue).map((i) => i.number);
      expect(numbers).toContain(open.number);
      expect(numbers).not.toContain(closed.number);
      expect(items.every((i) => i.state === 'open')).toBe(true);
    }).toPass({ timeout: 60_000, intervals: [3000, 5000, 10000] });
  });

  test('FR-ISS-03 [API-TC-07] the closed filter includes closed issues and excludes open ones', async ({
    issuesService,
    seedIssue,
    testRepository,
  }) => {
    const owner = testRepository.owner.login;
    const open = await seedIssue();
    const closed = await seedIssue();
    expect(await issuesService.close(owner, testRepository.name, closed.number)).toHaveStatus(200);

    await expect(async () => {
      const { items } = await issuesService.listAll(owner, testRepository.name, { state: 'closed', perPage: 50 });

      const numbers = items.filter(isIssue).map((i) => i.number);
      expect(numbers).toContain(closed.number);
      expect(numbers).not.toContain(open.number);
      expect(items.every((i) => i.state === 'closed')).toBe(true);
    }).toPass({ timeout: 60_000, intervals: [3000, 5000, 10000] });
  });

  // ------------------------------------------------------------------ FR-ISS-03 Update
  test('FR-ISS-03 [API-TC-08] updates an issue title and keeps the description', async ({
    issuesService,
    seedIssue,
    testRepository,
  }) => {
    const owner = testRepository.owner.login;
    const issue = await seedIssue({ body: data.descriptions.initial });
    const title = `FR-ISS-03 renamed ${uniqueId()}`;

    const updated = await issuesService.update(owner, testRepository.name, issue.number, { title });

    expect(updated).toHaveStatus(200);
    expect(updated.body).toMatchSchema(issueSchema);
    expect(updated.body).toMatchObject({ number: issue.number, title, body: data.descriptions.initial });
    expect((await issuesService.get(owner, testRepository.name, issue.number)).body.title).toBe(title);
  });

  test('FR-ISS-03 [API-TC-09] updates an issue description', async ({ issuesService, seedIssue, testRepository }) => {
    const owner = testRepository.owner.login;
    const issue = await seedIssue({ body: data.descriptions.initial });

    const updated = await issuesService.update(owner, testRepository.name, issue.number, { body: data.descriptions.updated });

    expect(updated).toHaveStatus(200);
    expect(updated.body).toMatchObject({ title: issue.title, body: data.descriptions.updated });
    expect((await issuesService.get(owner, testRepository.name, issue.number)).body.body).toBe(data.descriptions.updated);
  });

  test('FR-ISS-03 [API-TC-09b] updating an issue that does not exist returns 404', { tag: '@negative' }, async ({
    issuesService,
    testRepository,
  }) => {
    const result = await issuesService.update(testRepository.owner.login, testRepository.name, resources.nonExistentNumber, {
      title: 'x',
    });

    expect(result).toBeGitHubError(404, 'Not Found');
  });

  // ------------------------------------------------------------------ FR-ISS-04 Comments
  test('FR-ISS-04 [API-TC-10] adds a comment to an issue', async ({
    issuesService,
    seedIssue,
    testAccount,
    testRepository,
  }) => {
    const owner = testAccount.login;
    const issue = await seedIssue();

    const comment = await issuesService.createComment(owner, testRepository.name, issue.number, data.comments.initial);

    expect(comment).toHaveStatus(201);
    expect(comment).toHaveGitHubHeaders();
    expect(comment.body).toMatchSchema(issueCommentSchema);
    expect(comment.body).toMatchObject({ body: data.comments.initial, user: { login: owner } });
    expect(comment.body.issue_url).toMatch(new RegExp(`/issues/${issue.number}$`));
    const listed = await issuesService.listComments(owner, testRepository.name, issue.number);
    expect(listed.body.map((c) => c.id)).toEqual([comment.body.id]);
    expect((await issuesService.get(owner, testRepository.name, issue.number)).body.comments).toBe(1);
  });

  test('FR-ISS-04 [API-TC-10b] a comment without a body is rejected', { tag: '@negative' }, async ({
    api,
    issuesService,
    seedIssue,
    testRepository,
  }) => {
    const owner = testRepository.owner.login;
    const issue = await seedIssue();

    const result = await api.post(`repos/${owner}/${testRepository.name}/issues/${issue.number}/comments`, { data: {} });

    expect(result).toBeGitHubError(422);
    expect((await issuesService.listComments(owner, testRepository.name, issue.number)).body).toHaveLength(0);
  });

  test('FR-ISS-04 [API-TC-11] the author edits their own comment', async ({ issuesService, seedIssue, testRepository }) => {
    const owner = testRepository.owner.login;
    const issue = await seedIssue();
    const comment = assertStatus(await issuesService.createComment(owner, testRepository.name, issue.number, data.comments.initial), 201).body;

    const edited = await issuesService.updateComment(owner, testRepository.name, comment.id, data.comments.edited);

    expect(edited).toHaveStatus(200);
    expect(edited.body).toMatchSchema(issueCommentSchema);
    expect(edited.body).toMatchObject({ id: comment.id, body: data.comments.edited });
    const fetched = await issuesService.getComment(owner, testRepository.name, comment.id);
    expect(fetched.body.body).toBe(data.comments.edited);
    expect(Date.parse(fetched.body.updated_at ?? '')).toBeGreaterThanOrEqual(Date.parse(comment.created_at));
  });

  test('FR-ISS-04 [API-TC-11b] editing a comment that does not exist returns 404', { tag: '@negative' }, async ({
    issuesService,
    testRepository,
  }) => {
    const result = await issuesService.updateComment(
      testRepository.owner.login,
      testRepository.name,
      resources.nonExistentNumber,
      'x',
    );

    expect(result).toBeGitHubError(404, 'Not Found');
  });

  // ------------------------------------------------------------------ FR-ISS-03 State
  test('FR-ISS-03 [API-TC-12] closes an issue', async ({ issuesService, seedIssue, testRepository }) => {
    const owner = testRepository.owner.login;
    const issue = await seedIssue();

    const closed = await issuesService.close(owner, testRepository.name, issue.number);

    expect(closed).toHaveStatus(200);
    expect(closed.body).toMatchObject({ state: 'closed', state_reason: 'completed' });
    expect((await issuesService.get(owner, testRepository.name, issue.number)).body.state).toBe('closed');
  });

  test('FR-ISS-03 [API-TC-13] reopens a closed issue', async ({ issuesService, seedIssue, testRepository }) => {
    const owner = testRepository.owner.login;
    const issue = await seedIssue();
    expect(await issuesService.close(owner, testRepository.name, issue.number)).toHaveStatus(200);

    const reopened = await issuesService.reopen(owner, testRepository.name, issue.number);

    expect(reopened).toHaveStatus(200);
    expect(reopened.body).toMatchObject({ state: 'open', state_reason: 'reopened' });
    expect((await issuesService.get(owner, testRepository.name, issue.number)).body.state).toBe('open');
  });

  test('FR-ISS-03 [API-TC-13b] an invalid state value is rejected or ignored, never applied', { tag: '@negative' }, async ({
    api,
    issuesService,
    seedIssue,
    testRepository,
  }) => {
    const owner = testRepository.owner.login;
    const issue = await seedIssue();

    const result = await api.patch(`repos/${owner}/${testRepository.name}/issues/${issue.number}`, {
      data: { state: data.invalidState },
    });

    // Docs allow only open/closed but do not state the answer for other values; CI (Dec 2026) got 200.
    expect([200, 422]).toContain(result.status);
    expect((await issuesService.get(owner, testRepository.name, issue.number)).body.state).toBe('open');
  });

  // ------------------------------------------------------------------ Unauthorized updates
  test('FR-ISS-03 FR-ISS-04 [API-TC-14] unauthorized updates are rejected and change nothing', {
    tag: ['@negative', '@security'],
  }, async ({ anonymousApi, invalidTokenApi, issuesService, seedIssue, testRepository }) => {
    const owner = testRepository.owner.login;
    const repo = testRepository.name;
    const issue = await seedIssue({ body: data.descriptions.initial });
    const comment = assertStatus(await issuesService.createComment(owner, repo, issue.number, data.comments.initial), 201).body;
    const anonymous = new IssuesService(anonymousApi);
    const badToken = new IssuesService(invalidTokenApi);

    // A wrong token is rejected before GitHub looks at the repository.
    expect(await badToken.update(owner, repo, issue.number, { title: 'hacked' })).toBeGitHubError(401, 'Bad credentials');
    expect(await badToken.close(owner, repo, issue.number)).toBeGitHubError(401, 'Bad credentials');
    expect(await badToken.updateComment(owner, repo, comment.id, 'hacked')).toBeGitHubError(401, 'Bad credentials');
    // Without a token: 401, or 404 because the test repository is private and
    // GitHub hides private repositories from anonymous callers.
    expect(await anonymous.update(owner, repo, issue.number, { title: 'hacked' })).toBeGitHubError([401, 404]);
    expect(await anonymous.updateComment(owner, repo, comment.id, 'hacked')).toBeGitHubError([401, 404]);

    const after = await issuesService.get(owner, repo, issue.number);
    expect(after.body).toMatchObject({ title: issue.title, body: data.descriptions.initial, state: 'open' });
    expect((await issuesService.getComment(owner, repo, comment.id)).body.body).toBe(data.comments.initial);
  });

  // ------------------------------------------------------------------ Consistency
  test('FR-ISS-03 [API-TC-15] single issue, state filters and PATCH response agree on the state', async ({
    issuesService,
    seedIssue,
    testRepository,
  }) => {
    const owner = testRepository.owner.login;
    const issue = await seedIssue();

    const patched = await issuesService.close(owner, testRepository.name, issue.number);
    const single = await issuesService.get(owner, testRepository.name, issue.number);
    await expect(async () => {
      const closedList = await issuesService.listAll(owner, testRepository.name, { state: 'closed', perPage: 50 });
      const openList = await issuesService.listAll(owner, testRepository.name, { state: 'open', perPage: 50 });

      expect(patched.body.state).toBe('closed');
      expect(single.body.state).toBe('closed');
      expect(closedList.items.map((i) => i.number)).toContain(issue.number);
      expect(openList.items.map((i) => i.number)).not.toContain(issue.number);
    }).toPass({ timeout: 60_000, intervals: [3000, 5000, 10000] });
  });
});
