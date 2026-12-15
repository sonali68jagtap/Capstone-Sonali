import { test, expect } from '@src/fixtures';
import { canRunReviewerTests, canRunUiWriteTests, canRunWriteTests, env, hasUiCredentials } from '@src/config/env';
import { uniqueId } from '@src/utils/dataFactory';
import data from '@test-data/pull-requests.json';

/**
 * Pull request workflow through the GitHub UI – FR-PR-01 … FR-PR-05.
 *
 *   FR-PR-01 Feature branch and commit           UI-TC-01, 02
 *   FR-PR-02 Create and inspect a pull request   UI-TC-03, 04, 05
 *   FR-PR-03 Comments and reviews                UI-TC-06, 07, 08, 09
 *   FR-PR-04 Merge (protection, merge, auth)     UI-TC-10, 11, 12, 15
 *   FR-PR-05 Close and reopen                    UI-TC-13, 14
 *
 * ACCOUNT CONFIGURATION REQUIRED (@requires-auth):
 *   - GH_USERNAME / GH_PASSWORD (+ GH_TOTP_SECRET) log in the AUTHOR test account
 *   - GH_TOKEN belongs to the SAME account; ENABLE_WRITE_TESTS=true
 *   - UI-TC-08 and UI-TC-09 (@requires-reviewer) also need GH_REVIEWER_TOKEN for a
 *     SECOND account. The browser stays logged in as the author: GitHub never lets an
 *     author approve their own pull request, so the reviewer's decision is submitted
 *     through the API with the reviewer's token, and the UI is checked for the result.
 *   - UI-TC-15 is logged out and only needs GH_TOKEN + ENABLE_WRITE_TESTS=true.
 *
 * Branches and commits are arranged through the API (seedBranch / seedPullRequest),
 * each on an isolated prefixed branch deleted after the test. Pull requests live in
 * temporary repositories deleted at the end of the worker.
 */

test.describe('Pull requests (logged-in author)', () => {
  test.skip(!canRunUiWriteTests(), 'Needs GH_USERNAME, GH_PASSWORD, GH_TOKEN and ENABLE_WRITE_TESTS=true');
  test.skip(({ browserName }) => browserName !== 'chromium', 'Pull request write scenarios run on Chromium only');
  test.use({ storageState: env.authStatePath });

  // ------------------------------------------------------------------ FR-PR-01
  test('FR-PR-01 [UI-TC-01] [UI-TC-02] the feature branch shows the commit; the default branch does not', {
    tag: '@requires-auth',
  }, async ({ pullRequestPage, seedBranch, testRepository }) => {
    // UI-TC-01 creates the branch and UI-TC-02 commits to it (through the API);
    // the browser checks where the file is visible.
    const branch = await seedBranch('ui-branch');

    const onBranch = await pullRequestPage.gotoBlob(testRepository.full_name, branch.name, branch.filePath);
    expect(onBranch?.status()).toBe(200);
    await expect(pullRequestPage.page.getByText('Written by Playwright API automation').first()).toBeVisible();

    const onDefault = await pullRequestPage.gotoBlob(testRepository.full_name, testRepository.default_branch, branch.filePath);
    expect(onDefault?.status()).toBe(404);
  });

  // ------------------------------------------------------------------ FR-PR-02
  test('FR-PR-02 [UI-TC-03] creates a pull request from the compare page', { tag: ['@smoke', '@requires-auth'] }, async ({
    pullRequestPage,
    pullService,
    seedBranch,
    testAccount,
    testRepository,
  }) => {
    const branch = await seedBranch('ui-pr');
    const title = `FR-PR-02 UI ${uniqueId()}`;

    const number = await pullRequestPage.createPullRequest(testRepository.full_name, testRepository.default_branch, branch.name, {
      title,
      body: data.prBody,
    });

    await expect(pullRequestPage.stateBadge).toHaveText(data.uiStates.open);
    const api = await pullService.get(testAccount.login, testRepository.name, number);
    expect(api).toHaveStatus(200);
    expect(api.body).toMatchObject({ title, body: data.prBody, state: 'open', head: { ref: branch.name }, user: { login: testAccount.login } });
  });

  test('FR-PR-02 [UI-TC-04] shows the pull request details', { tag: '@requires-auth' }, async ({
    pullRequestPage,
    seedPullRequest,
    testRepository,
  }) => {
    const { pr, branch } = await seedPullRequest({ label: 'ui-details' });

    await pullRequestPage.goto(testRepository.full_name, pr.number);

    await expect(pullRequestPage.title).toContainText(pr.title);
    await expect(pullRequestPage.title).toContainText(`#${pr.number}`);
    await expect(pullRequestPage.stateBadge).toHaveText(data.uiStates.open);
    await expect(pullRequestPage.summary).toContainText('wants to merge 1 commit into');
    await expect(pullRequestPage.branchLink(branch.name)).toBeVisible();
    await expect(pullRequestPage.branchLink(testRepository.default_branch)).toBeVisible();
    await expect(pullRequestPage.page.getByText(data.prBody.split('.')[0]).first()).toBeVisible();
  });

  test('FR-PR-02 [UI-TC-05] the Files changed tab lists the committed file', { tag: '@requires-auth' }, async ({
    pullRequestPage,
    seedPullRequest,
    testRepository,
  }) => {
    const { pr, branch } = await seedPullRequest({ label: 'ui-files' });
    const fileName = branch.filePath.split('/').pop() ?? branch.filePath;

    await pullRequestPage.goto(testRepository.full_name, pr.number);
    await expect(pullRequestPage.filesTab).toContainText('1');
    await pullRequestPage.filesTab.click();

    await expect(pullRequestPage.page).toHaveURL(new RegExp(`/pull/${pr.number}/files`));
    await expect(pullRequestPage.changedFile(fileName)).toBeVisible();
  });

  // ------------------------------------------------------------------ FR-PR-03
  test('FR-PR-03 [UI-TC-06] adds a pull request comment', { tag: '@requires-auth' }, async ({
    pullRequestPage,
    pullService,
    seedPullRequest,
    testAccount,
    testRepository,
  }) => {
    const { pr } = await seedPullRequest({ label: 'ui-comment' });
    const text = `${data.comments.conversation} ${uniqueId()}`;

    await pullRequestPage.goto(testRepository.full_name, pr.number);
    await pullRequestPage.addComment(text);

    await expect
      .poll(async () => (await pullService.listConversationComments(testAccount.login, testRepository.name, pr.number)).body.map((c) => c.body))
      .toEqual([text]);
  });

  test('FR-PR-03 [UI-TC-07] the author can submit a comment review but not approve', { tag: '@requires-auth' }, async ({
    pullRequestPage,
    pullService,
    seedPullRequest,
    testAccount,
    testRepository,
  }) => {
    const { pr } = await seedPullRequest({ label: 'ui-review' });
    const body = `${data.reviews.comment} ${uniqueId()}`;

    await pullRequestPage.gotoFiles(testRepository.full_name, pr.number);
    await pullRequestPage.openReviewDialog();
    // GitHub disables Approve / Request changes for the pull request's own author.
    await expect(pullRequestPage.reviewOption('Approve')).toBeDisabled();
    await expect(pullRequestPage.reviewOption('Request changes')).toBeDisabled();
    await pullRequestPage.page.keyboard.press('Escape');
    await pullRequestPage.submitReview('Comment', body);

    await expect
      .poll(async () => (await pullService.listReviews(testAccount.login, testRepository.name, pr.number)).body.map((r) => [r.state, r.body]))
      .toContainEqual(['COMMENTED', body]);
  });

  // ------------------------------------------------------------------ FR-PR-04
  test('FR-PR-04 [UI-TC-10] branch protection blocks merging without an approving review', {
    tag: ['@requires-auth', '@security'],
  }, async ({ protectedRepository, pullRequestPage, pullService, seedPullRequest }) => {
    const { pr } = await seedPullRequest({ repository: protectedRepository, label: 'ui-blocked' });

    await pullRequestPage.goto(protectedRepository.full_name, pr.number);

    await expect(pullRequestPage.mergeBlockedMessage).toBeVisible({ timeout: 30_000 });
    await expect(pullRequestPage.mergeButton).toBeDisabled();
    const api = await pullService.get(protectedRepository.owner.login, protectedRepository.name, pr.number);
    expect(api.body).toMatchObject({ state: 'open', merged: false });
  });

  test('FR-PR-04 [UI-TC-11] merges an eligible pull request', { tag: '@requires-auth' }, async ({
    branchService,
    pullRequestPage,
    pullService,
    seedPullRequest,
    testRepository,
  }) => {
    const owner = testRepository.owner.login;
    // Eligible: the worker repository's default branch is not protected.
    expect(await branchService.getProtection(owner, testRepository.name, testRepository.default_branch)).toBeGitHubError([403, 404]);
    const { pr } = await seedPullRequest({ label: 'ui-merge' });

    await pullRequestPage.goto(testRepository.full_name, pr.number);
    await pullRequestPage.merge();

    await expect(pullRequestPage.stateBadge).toHaveText(data.uiStates.merged);
    await expect.poll(async () => (await pullService.checkMerged(owner, testRepository.name, pr.number)).status).toBe(204);
  });

  test('FR-PR-04 [UI-TC-12] a pull request merged through the API shows as merged in the UI', { tag: '@requires-auth' }, async ({
    pullRequestPage,
    pullService,
    seedPullRequest,
    testRepository,
  }) => {
    const owner = testRepository.owner.login;
    const { pr, branch } = await seedPullRequest({ label: 'ui-merged' });
    await pullService.waitForMergeability(owner, testRepository.name, pr.number);
    expect(await pullService.merge(owner, testRepository.name, pr.number, { sha: branch.headSha })).toHaveStatus(200);

    await pullRequestPage.goto(testRepository.full_name, pr.number);

    await expect(pullRequestPage.stateBadge).toHaveText(data.uiStates.merged);
    await expect(pullRequestPage.summary).toContainText('merged 1 commit into');
    await expect(pullRequestPage.mergeButton).toHaveCount(0);
    await expect(pullRequestPage.reopenButton).toHaveCount(0); // merged PRs cannot be reopened
  });

  // ------------------------------------------------------------------ FR-PR-05
  test('FR-PR-05 [UI-TC-13] closes an unmerged pull request', { tag: '@requires-auth' }, async ({
    pullRequestPage,
    pullService,
    seedPullRequest,
    testRepository,
  }) => {
    const { pr } = await seedPullRequest({ label: 'ui-close' });

    await pullRequestPage.goto(testRepository.full_name, pr.number);
    await pullRequestPage.close();

    await expect(pullRequestPage.stateBadge).toHaveText(data.uiStates.closed);
    await expect(pullRequestPage.reopenButton).toBeVisible();
    await expect
      .poll(async () => (await pullService.get(testRepository.owner.login, testRepository.name, pr.number)).body)
      .toMatchObject({ state: 'closed', merged: false });
  });

  test('FR-PR-05 [UI-TC-14] reopens an eligible closed pull request', { tag: '@requires-auth' }, async ({
    pullRequestPage,
    pullService,
    seedPullRequest,
    testRepository,
  }) => {
    const owner = testRepository.owner.login;
    const { pr } = await seedPullRequest({ label: 'ui-reopen' });
    expect(await pullService.close(owner, testRepository.name, pr.number)).toHaveStatus(200);

    await pullRequestPage.goto(testRepository.full_name, pr.number);
    await pullRequestPage.reopen();

    await expect(pullRequestPage.stateBadge).toHaveText(data.uiStates.open);
    await expect(pullRequestPage.closeButton).toBeVisible();
    await expect.poll(async () => (await pullService.get(owner, testRepository.name, pr.number)).body.state).toBe('open');
  });
});

// ===================================================================== separate reviewer
test.describe('Pull requests (logged-in author + separate reviewer account)', () => {
  test.skip(!(hasUiCredentials() && canRunReviewerTests()), 'Also needs GH_REVIEWER_TOKEN for a second account');
  test.skip(({ browserName }) => browserName !== 'chromium', 'Pull request write scenarios run on Chromium only');
  test.use({ storageState: env.authStatePath });

  test('FR-PR-03 [UI-TC-08] an approval by a separate reviewer unblocks the protected pull request', {
    tag: ['@requires-auth', '@requires-reviewer'],
  }, async ({ pullRequestPage, reviewerAccount, reviewerPullService, reviewRepository, seedPullRequest }) => {
    const { pr, branch } = await seedPullRequest({ repository: reviewRepository, label: 'ui-approve' });
    await pullRequestPage.goto(reviewRepository.full_name, pr.number);
    await expect(pullRequestPage.mergeBlockedMessage).toBeVisible({ timeout: 30_000 });

    const approval = await reviewerPullService.submitReview(
      reviewRepository.owner.login,
      reviewRepository.name,
      pr.number,
      'APPROVE',
      data.reviews.approve,
      branch.headSha,
    );
    expect(approval).toHaveStatus(200);
    await pullRequestPage.goto(reviewRepository.full_name, pr.number);

    await expect(pullRequestPage.reviewEvent(reviewerAccount.login, 'approved')).toBeVisible();
    await expect(pullRequestPage.mergeButton).toBeEnabled({ timeout: 60_000 });
  });

  test('FR-PR-03 [UI-TC-09] a change request by the reviewer is shown and keeps merging blocked', {
    tag: ['@requires-auth', '@requires-reviewer'],
  }, async ({ pullRequestPage, reviewerAccount, reviewerPullService, reviewRepository, seedPullRequest }) => {
    const { pr, branch } = await seedPullRequest({ repository: reviewRepository, label: 'ui-changes' });
    const review = await reviewerPullService.submitReview(
      reviewRepository.owner.login,
      reviewRepository.name,
      pr.number,
      'REQUEST_CHANGES',
      data.reviews.changes,
      branch.headSha,
    );
    expect(review).toHaveStatus(200);

    await pullRequestPage.goto(reviewRepository.full_name, pr.number);

    await expect(pullRequestPage.reviewEvent(reviewerAccount.login, 'requested changes')).toBeVisible();
    await expect(pullRequestPage.page.getByText(data.reviews.changes).first()).toBeVisible();
    await expect(pullRequestPage.mergeButton).toBeDisabled();
  });
});

// ===================================================================== logged out
test.describe('Pull requests (logged out)', () => {
  test.skip(!canRunWriteTests(), 'Needs GH_TOKEN and ENABLE_WRITE_TESTS=true to seed a public test repository');
  test.skip(({ browserName }) => browserName !== 'chromium', 'Seeds a repository; runs on Chromium only');

  test('FR-PR-04 [UI-TC-15] a visitor cannot merge, close or review a pull request', { tag: ['@negative', '@security'] }, async ({
    protectedRepository,
    pullRequestPage,
    pullService,
    seedPullRequest,
  }) => {
    const { pr } = await seedPullRequest({ repository: protectedRepository, label: 'ui-visitor' });

    await pullRequestPage.goto(protectedRepository.full_name, pr.number);

    await expect(pullRequestPage.stateBadge).toHaveText(data.uiStates.open);
    for (const control of [pullRequestPage.mergeButton, pullRequestPage.closeButton, pullRequestPage.commentButton]) {
      await expect(control).toHaveCount(0);
    }
    await pullRequestPage.gotoFiles(protectedRepository.full_name, pr.number);
    await expect(pullRequestPage.reviewButton).toHaveCount(0);
    const api = await pullService.get(protectedRepository.owner.login, protectedRepository.name, pr.number);
    expect(api.body).toMatchObject({ state: 'open', merged: false });
  });
});
