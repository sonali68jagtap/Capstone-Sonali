import { test, expect } from '@src/fixtures';
import { assertStatus } from '@src/api/ApiClient';
import { canRunUiWriteTests, canRunWriteTests, env } from '@src/config/env';
import type { GitHubIssue } from '@src/types/github';
import { testLabelName, uniqueId } from '@src/utils/dataFactory';
import data from '@test-data/issues.json';

/**
 * Issue management through the GitHub UI – FR-ISS-01 … FR-ISS-04.
 *
 *   FR-ISS-01 Create an issue                 UI-TC-01 … UI-TC-03
 *   FR-ISS-02 Assign and label an issue       UI-TC-04, UI-TC-05
 *   FR-ISS-03 Filter, update and change state UI-TC-06 … UI-TC-09, UI-TC-12 … UI-TC-15
 *   FR-ISS-04 Comment on an issue             UI-TC-10, UI-TC-11
 *
 * ACCOUNT CONFIGURATION REQUIRED (@requires-auth) – skipped unless:
 *   - GH_USERNAME / GH_PASSWORD (+ GH_TOTP_SECRET if 2FA) log in a DEDICATED test account
 *   - GH_TOKEN belongs to the SAME account (repo scope)
 *   - ENABLE_WRITE_TESTS=true
 * UI-TC-14 (logged out) only needs GH_TOKEN + ENABLE_WRITE_TESTS=true.
 *
 * Pattern: arrange through the API, act in the browser, verify in the browser AND
 * through the API. Issues live in the worker's temporary test repository, which is
 * deleted when the worker finishes (GitHub's REST API cannot delete issues).
 */

const closedNames = data.uiStateLabels.closed;

test.describe('Issue management (logged-in test account)', () => {
  test.skip(!canRunUiWriteTests(), 'Needs GH_USERNAME, GH_PASSWORD, GH_TOKEN and ENABLE_WRITE_TESTS=true');
  // Writing real issues once is enough; repeating it on 3 browsers only adds load on GitHub.
  test.skip(({ browserName }) => browserName !== 'chromium', 'Issue write scenarios run on Chromium only');
  test.use({ storageState: env.authStatePath });

  // ------------------------------------------------------------------ FR-ISS-01 Create
  test('FR-ISS-01 [UI-TC-01] creates an issue with a valid title', { tag: ['@smoke', '@requires-auth'] }, async ({
    issuesPage,
    issuesService,
    testRepository,
  }) => {
    const title = `FR-ISS-01 UI ${uniqueId()}`;

    await issuesPage.gotoNew(testRepository.full_name);
    const number = await issuesPage.createIssue(testRepository.full_name, { title });

    await expect(issuesPage.title).toHaveText(title);
    await expect(issuesPage.closeIssueButton).toBeVisible(); // new issues are open
    const api = await issuesService.get(testRepository.owner.login, testRepository.name, number);
    expect(api).toHaveStatus(200);
    expect(api.body).toMatchObject({ title, state: 'open' });
  });

  test('FR-ISS-01 [UI-TC-02] does not create an issue without a title', { tag: ['@negative', '@requires-auth'] }, async ({
    issuesPage,
    issuesService,
    testRepository,
  }) => {
    const marker = `FR-ISS-01 UI-TC-02 ${uniqueId()}`;
    await issuesPage.gotoNew(testRepository.full_name);
    await issuesPage.descriptionInput.fill(marker);

    // GitHub either disables "Create" or shows a validation message; both must keep us on the form.
    if (await issuesPage.createButton.isEnabled()) await issuesPage.createButton.click();

    await expect(issuesPage.page).toHaveURL(/\/issues\/new/);
    await expect(issuesPage.titleInput).toHaveValue('');
    const all = await issuesService.listAll(testRepository.owner.login, testRepository.name, { state: 'all', perPage: 100 });
    expect(all.items.filter((i) => i.body === marker)).toHaveLength(0);
  });

  test('FR-ISS-01 [UI-TC-03] creates an issue with a description', { tag: '@requires-auth' }, async ({
    issuesPage,
    issuesService,
    testRepository,
  }) => {
    const title = `FR-ISS-01 UI description ${uniqueId()}`;
    const description = `${data.descriptions.updated} ${uniqueId()}`;

    await issuesPage.gotoNew(testRepository.full_name);
    const number = await issuesPage.createIssue(testRepository.full_name, { title, description });

    await expect(issuesPage.body).toContainText(description);
    const api = await issuesService.get(testRepository.owner.login, testRepository.name, number);
    expect(api.body.body).toBe(description);
  });

  // ------------------------------------------------------------------ FR-ISS-02 Assign + label
  test('FR-ISS-02 [UI-TC-04] assigns an issue to an eligible user', { tag: '@requires-auth' }, async ({
    issuesPage,
    issuesService,
    seedIssue,
    testAccount,
    testRepository,
  }) => {
    // Eligible user = the logged-in repository owner (confirmed through the API first).
    expect(await issuesService.checkAssignable(testAccount.login, testRepository.name, testAccount.login)).toHaveStatus(204);
    const issue = await seedIssue();

    await issuesPage.gotoIssue(testRepository.full_name, issue.number);
    await issuesPage.assignYourself();

    await expect(issuesPage.assigneesSection).toContainText(testAccount.login);
    await expect
      .poll(async () => (await issuesService.get(testAccount.login, testRepository.name, issue.number)).body.assignees?.map((a) => a.login))
      .toEqual([testAccount.login]);
  });

  test('FR-ISS-02 [UI-TC-05] adds a label to an issue', { tag: '@requires-auth' }, async ({
    issuesPage,
    issuesService,
    seedIssue,
    testRepository,
  }) => {
    const owner = testRepository.owner.login;
    // A unique label created for this test, so the test never depends on GitHub's default labels.
    const name = testLabelName('ui');
    expect(await issuesService.createLabel(owner, testRepository.name, { name, ...data.label })).toHaveStatus(201);
    const issue = await seedIssue();

    await issuesPage.gotoIssue(testRepository.full_name, issue.number);
    await issuesPage.addLabels([name]);

    await expect(issuesPage.labelsSection).toContainText(name);
    await expect
      .poll(async () => (await issuesService.listLabels(owner, testRepository.name, issue.number)).body.map((l) => l.name))
      .toContain(name);
  });

  // ------------------------------------------------------------------ FR-ISS-03 Filter
  /** Seeds one open and one closed issue, with unique titles. */
  async function seedOpenAndClosed(seedIssue: () => Promise<GitHubIssue>, close: (n: number) => Promise<unknown>) {
    const open = await seedIssue();
    const closed = await seedIssue();
    await close(closed.number);
    return { open, closed };
  }

  test('FR-ISS-03 [UI-TC-06] the Open filter lists open issues only', { tag: '@requires-auth' }, async ({
    issuesPage,
    issuesService,
    seedIssue,
    testRepository,
  }) => {
    const { open, closed } = await seedOpenAndClosed(seedIssue, (n) =>
      issuesService.close(testRepository.owner.login, testRepository.name, n),
    );

    // The list is backed by GitHub search, which can lag a few seconds behind writes.
    await expect(async () => {
      await issuesPage.gotoList(testRepository.full_name, 'is:issue state:closed');
      await issuesPage.openFilter.click();
      await expect(issuesPage.issueSearch).toHaveValue(/state:open/);
      await expect(issuesPage.issueLink(open.title)).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 60_000 });
    await expect(issuesPage.issueLink(closed.title)).toHaveCount(0);
  });

  test('FR-ISS-03 [UI-TC-07] the Closed filter lists closed issues only', { tag: '@requires-auth' }, async ({
    issuesPage,
    issuesService,
    seedIssue,
    testRepository,
  }) => {
    const { open, closed } = await seedOpenAndClosed(seedIssue, (n) =>
      issuesService.close(testRepository.owner.login, testRepository.name, n),
    );

    await expect(async () => {
      await issuesPage.gotoList(testRepository.full_name);
      await issuesPage.closedFilter.click();
      await expect(issuesPage.page).toHaveURL(/state%3Aclosed|state:closed/);
      await expect(issuesPage.issueLink(closed.title)).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 60_000 });
    await expect(issuesPage.issueLink(open.title)).toHaveCount(0);
  });

  // ------------------------------------------------------------------ FR-ISS-03 Update
  test('FR-ISS-03 [UI-TC-08] updates an issue title', { tag: '@requires-auth' }, async ({
    issuesPage,
    issuesService,
    seedIssue,
    testRepository,
  }) => {
    const issue = await seedIssue();
    const title = `FR-ISS-03 UI renamed ${uniqueId()}`;

    await issuesPage.gotoIssue(testRepository.full_name, issue.number);
    await issuesPage.updateTitle(title);

    await expect(issuesPage.title).toHaveText(title);
    await expect
      .poll(async () => (await issuesService.get(testRepository.owner.login, testRepository.name, issue.number)).body.title)
      .toBe(title);
  });

  test('FR-ISS-03 [UI-TC-09] updates an issue description', { tag: '@requires-auth' }, async ({
    issuesPage,
    issuesService,
    seedIssue,
    testRepository,
  }) => {
    const issue = await seedIssue({ body: data.descriptions.initial });
    const description = `${data.descriptions.updated} ${uniqueId()}`;

    await issuesPage.gotoIssue(testRepository.full_name, issue.number);
    await issuesPage.updateDescription(description);

    await expect(issuesPage.body).toContainText(description);
    await expect
      .poll(async () => (await issuesService.get(testRepository.owner.login, testRepository.name, issue.number)).body.body)
      .toBe(description);
  });

  // ------------------------------------------------------------------ FR-ISS-04 Comments
  test('FR-ISS-04 [UI-TC-10] adds a comment', { tag: '@requires-auth' }, async ({
    issuesPage,
    issuesService,
    seedIssue,
    testAccount,
    testRepository,
  }) => {
    const issue = await seedIssue();
    const text = `${data.comments.initial} ${uniqueId()}`;

    await issuesPage.gotoIssue(testRepository.full_name, issue.number);
    await issuesPage.addComment(text);

    await expect(issuesPage.renderedText(text)).toBeVisible();
    await expect
      .poll(async () => (await issuesService.listComments(testAccount.login, testRepository.name, issue.number)).body)
      .toEqual([expect.objectContaining({ body: text, user: expect.objectContaining({ login: testAccount.login }) })]);
  });

  test('FR-ISS-04 [UI-TC-11] the author edits their own comment', { tag: '@requires-auth' }, async ({
    issuesPage,
    issuesService,
    seedIssue,
    testRepository,
  }) => {
    // Permission: the comment is written through the API by the token owner, who is
    // also the logged-in user, so the UI must offer "Edit" for it.
    const owner = testRepository.owner.login;
    const issue = await seedIssue();
    const original = `${data.comments.initial} ${uniqueId()}`;
    const edited = `${data.comments.edited} ${uniqueId()}`;
    const comment = assertStatus(await issuesService.createComment(owner, testRepository.name, issue.number, original), 201).body;

    await issuesPage.gotoIssue(testRepository.full_name, issue.number);
    await issuesPage.editComment(original, edited);

    await expect(issuesPage.renderedText(edited)).toBeVisible();
    await expect(issuesPage.renderedText(original)).toHaveCount(0);
    await expect.poll(async () => (await issuesService.getComment(owner, testRepository.name, comment.id)).body.body).toBe(edited);
  });

  // ------------------------------------------------------------------ FR-ISS-03 State
  test('FR-ISS-03 [UI-TC-12] closes an issue', { tag: '@requires-auth' }, async ({
    issuesPage,
    issuesService,
    seedIssue,
    testRepository,
  }) => {
    const issue = await seedIssue();

    await issuesPage.gotoIssue(testRepository.full_name, issue.number);
    await issuesPage.closeIssue();

    await issuesPage.expectClosedBadge(closedNames);
    await expect(issuesPage.reopenIssueButton).toBeVisible();
    await expect
      .poll(async () => (await issuesService.get(testRepository.owner.login, testRepository.name, issue.number)).body.state)
      .toBe('closed');
  });

  test('FR-ISS-03 [UI-TC-13] reopens a closed issue', { tag: '@requires-auth' }, async ({
    issuesPage,
    issuesService,
    seedIssue,
    testRepository,
  }) => {
    const owner = testRepository.owner.login;
    const issue = await seedIssue();
    expect(await issuesService.close(owner, testRepository.name, issue.number)).toHaveStatus(200);

    await issuesPage.gotoIssue(testRepository.full_name, issue.number);
    await issuesPage.reopenIssue();

    await issuesPage.expectOpenBadge(closedNames);
    await expect.poll(async () => (await issuesService.get(owner, testRepository.name, issue.number)).body.state).toBe('open');
  });

  // ------------------------------------------------------------------ Consistency
  test('FR-ISS-03 [UI-TC-15] UI and API show the same issue state in both directions', { tag: '@requires-auth' }, async ({
    issuesPage,
    issuesService,
    seedIssue,
    testRepository,
  }) => {
    const owner = testRepository.owner.login;
    const issue = await seedIssue();

    // API → UI: an issue closed through the API shows as closed in the browser.
    expect(await issuesService.close(owner, testRepository.name, issue.number)).toHaveStatus(200);
    await issuesPage.gotoIssue(testRepository.full_name, issue.number);
    await issuesPage.expectClosedBadge(closedNames);
    await expect(issuesPage.reopenIssueButton).toBeVisible();

    // UI → API: reopening in the browser is what the API returns afterwards.
    await issuesPage.reopenIssue();
    await expect.poll(async () => (await issuesService.get(owner, testRepository.name, issue.number)).body.state).toBe('open');

    // And the browser agrees after a fresh load.
    await issuesPage.gotoIssue(testRepository.full_name, issue.number);
    await issuesPage.expectOpenBadge(closedNames);
    await expect(issuesPage.closeIssueButton).toBeVisible();
  });
});

// A logged-out browser (no storageState). The issue lives in a PUBLIC test
// repository so a visitor can see it but must not be able to change it.
test.describe('Issue management (logged out)', () => {
  test.skip(!canRunWriteTests(), 'Needs GH_TOKEN and ENABLE_WRITE_TESTS=true to seed a public test repository');
  test.skip(({ browserName }) => browserName !== 'chromium', 'Seeds a repository; runs on Chromium only');

  test('FR-ISS-03 FR-ISS-04 [UI-TC-14] a visitor cannot update an issue', { tag: ['@negative', '@security'] }, async ({
    issuesPage,
    issuesService,
    seedRepository,
  }) => {
    const repo = await seedRepository({ private: false });
    const owner = repo.owner.login;
    const issue = assertStatus(await issuesService.create(owner, repo.name, { title: `FR-ISS UI-TC-14 ${uniqueId()}` }), 201).body;

    await issuesPage.gotoIssue(repo.full_name, issue.number);

    await expect(issuesPage.title).toHaveText(issue.title);
    await expect(issuesPage.signInToComment).toBeVisible();
    await expect(issuesPage.closeIssueButton).toHaveCount(0);
    await expect(issuesPage.editTitleButton).toHaveCount(0);
    await expect(issuesPage.commentButton).toHaveCount(0);
    // Opening the new-issue form directly sends a visitor to the login page.
    await issuesPage.gotoNew(repo.full_name);
    await expect(issuesPage.page).toHaveURL(/\/login/);
    // Nothing changed on the server.
    const after = await issuesService.get(owner, repo.name, issue.number);
    expect(after.body).toMatchObject({ title: issue.title, state: 'open', comments: 0 });
  });
});
