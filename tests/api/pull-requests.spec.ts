import { test, expect, expectMergeState } from '@src/fixtures';
import { PullRequestService } from '@src/api/services/PullRequestService';
import {
  branchSchema,
  fileCommitSchema,
  gitRefSchema,
  issueCommentSchema,
  mergeResultSchema,
  pullRequestFileSchema,
  pullRequestSchema,
  reviewCommentSchema,
  reviewSchema,
} from '@src/api/schemas';
import { canRunReviewerTests, canRunWriteTests } from '@src/config/env';
import { fileContent, testBranchName, testFilePath } from '@src/utils/dataFactory';
import resources from '@test-data/api-resources.json';
import data from '@test-data/pull-requests.json';

/**
 * Pull request workflow through the REST API – FR-PR-01 … FR-PR-05.
 *
 *   FR-PR-01 Feature branch and commit           API-TC-01, 02
 *   FR-PR-02 Create and inspect a pull request   API-TC-03, 04, 05
 *   FR-PR-03 Comments and reviews                API-TC-06, 07, 08, 09
 *   FR-PR-04 Merge (protection, merge, auth)     API-TC-10, 11, 12, 15
 *   FR-PR-05 Close and reopen                    API-TC-13, 14
 *
 * Rules this suite follows:
 *   - The author NEVER approves their own PR. GitHub rejects it (422), and API-TC-07b
 *     proves that. Approvals and change requests come from a SECOND account
 *     (GH_REVIEWER_TOKEN); those tests are skipped without it.
 *   - Branch protection is respected, never bypassed: protected-branch tests use a
 *     temporary PUBLIC repository whose default branch requires 1 approving review,
 *     enforced for administrators too, so the owner's token cannot sneak past it.
 *   - Isolation and cleanup: every branch is prefixed, registered with branchTracker
 *     and deleted after the test. PRs, comments and reviews live in temporary test
 *     repositories that are deleted at the end of the worker.
 *
 * Documented status codes (https://docs.github.com/en/rest/pulls):
 *   POST  /repos/{o}/{r}/git/refs                          201 · 409, 422
 *   PUT   /repos/{o}/{r}/contents/{path}                   200, 201 · 404, 409, 422
 *   POST  /repos/{o}/{r}/pulls                             201 · 403, 422
 *   GET   /repos/{o}/{r}/pulls/{n}                         200 · 304, 404, 406, 500, 503
 *   PATCH /repos/{o}/{r}/pulls/{n}                         200 · 403, 422
 *   GET   /repos/{o}/{r}/pulls/{n}/files                   200 · 422, 500, 503
 *   POST  /repos/{o}/{r}/pulls/{n}/comments                201 · 403, 422
 *   POST  /repos/{o}/{r}/pulls/{n}/reviews                 200 · 403, 422
 *   PUT   /repos/{o}/{r}/pulls/{n}/merge                   200 · 403, 404, 405, 409, 422
 *   GET   /repos/{o}/{r}/pulls/{n}/merge                   204 merged · 404 not merged
 *   PUT   /repos/{o}/{r}/branches/{b}/protection           200 · 403, 404, 422
 */

// ===================================================================== no token needed
test.describe('Pull request workflow API – safety (no token needed)', () => {
  test('FR-PR-04 [API-TC-15a] the services refuse every pull request write outside test repositories', {
    tag: '@safety',
  }, async ({ pullService, branchService }) => {
    const { owner, repo } = resources.publicRepoWithPulls;
    // Offline: the guards throw before any request is sent.
    await expect(pullService.create(owner, repo, { title: 'x', head: 'a', base: 'b' })).rejects.toThrow(/Refusing/);
    await expect(pullService.merge(owner, repo, 1)).rejects.toThrow(/Refusing/);
    await expect(pullService.close(owner, repo, 1)).rejects.toThrow(/Refusing/);
    await expect(pullService.submitReview(owner, repo, 1, 'APPROVE', 'x')).rejects.toThrow(/Refusing/);
    await expect(pullService.addConversationComment(owner, repo, 1, 'x')).rejects.toThrow(/Refusing/);
    await expect(branchService.requirePullRequestReviews(owner, repo, 'main')).rejects.toThrow(/Refusing/);
  });
});

// ===================================================================== author only (one account)
test.describe('Pull request workflow API – author account', () => {
  test.skip(!canRunWriteTests(), 'Needs GH_TOKEN and ENABLE_WRITE_TESTS=true');

  // ------------------------------------------------------------------ FR-PR-01 Branch + commit
  test('FR-PR-01 [API-TC-01] creates an isolated feature branch from the default branch', { tag: '@smoke' }, async ({
    branchService,
    branchTracker,
    testRepository,
  }) => {
    const owner = testRepository.owner.login;
    const baseSha = await branchService.getHeadSha(owner, testRepository.name, testRepository.default_branch);
    const name = testBranchName('feature');
    branchTracker.track(testRepository, name);

    const created = await branchService.createBranchRef(owner, testRepository.name, name, baseSha);

    expect(created).toHaveStatus(201);
    expect(created.body).toMatchSchema(gitRefSchema);
    expect(created.body).toMatchObject({ ref: `refs/heads/${name}`, object: { sha: baseSha } });
    const branch = await branchService.get(owner, testRepository.name, name);
    expect(branch).toHaveStatus(200);
    expect(branch.body).toMatchSchema(branchSchema);
    expect(branch.body.commit.sha).toBe(baseSha);

    // Not idempotent: creating the same branch again is rejected.
    expect(await branchService.createBranchRef(owner, testRepository.name, name, baseSha)).toBeGitHubError(
      422,
      'Reference already exists',
    );
  });

  test('FR-PR-01 [API-TC-02] commits a file to the feature branch only', async ({
    branchService,
    branchTracker,
    contentsService,
    testRepository,
  }) => {
    const owner = testRepository.owner.login;
    const repo = testRepository.name;
    const baseSha = await branchService.getHeadSha(owner, repo, testRepository.default_branch);
    const name = testBranchName('commit');
    branchTracker.track(testRepository, name);
    expect(await branchService.createBranchRef(owner, repo, name, baseSha)).toHaveStatus(201);
    const path = testFilePath('feature');

    const commit = await contentsService.createFile(owner, repo, path, {
      message: data.commitMessage,
      content: fileContent('feature'),
      branch: name,
    });

    expect(commit).toHaveStatus(201);
    expect(commit.body).toMatchSchema(fileCommitSchema);
    expect(commit.body.commit.message).toBe(data.commitMessage);
    expect(commit.body.commit.parents?.map((p) => p.sha)).toEqual([baseSha]);
    expect((await branchService.get(owner, repo, name)).body.commit.sha).toBe(commit.body.commit.sha);
    expect(await contentsService.getFile(owner, repo, path, name)).toHaveStatus(200);
    // The default branch is untouched until the pull request is merged.
    expect((await branchService.get(owner, repo, testRepository.default_branch)).body.commit.sha).toBe(baseSha);
    expect(await contentsService.getFile(owner, repo, path)).toBeGitHubError(404);
  });

  // ------------------------------------------------------------------ FR-PR-02 Create + inspect
  test('FR-PR-02 [API-TC-03] creates a pull request from the feature branch', { tag: '@smoke' }, async ({
    pullService,
    seedBranch,
    testAccount,
    testRepository,
  }) => {
    const branch = await seedBranch('pr');
    const payload = { title: `FR-PR-02 ${branch.name}`, head: branch.name, base: testRepository.default_branch, body: data.prBody };

    const created = await pullService.create(testAccount.login, testRepository.name, payload);

    expect(created).toHaveStatus(201);
    expect(created).toHaveGitHubHeaders();
    expect(created.body).toMatchSchema(pullRequestSchema);
    expect(created.body).toMatchObject({
      state: 'open',
      title: payload.title,
      body: data.prBody,
      draft: false,
      merged: false,
      user: { login: testAccount.login },
      head: { ref: branch.name, sha: branch.headSha },
      base: { ref: testRepository.default_branch, sha: branch.baseSha },
    });

    // Not idempotent: a second PR for the same head and base is rejected.
    expect(await pullService.create(testAccount.login, testRepository.name, payload)).toBeGitHubError(422);
  });

  test('FR-PR-02 [API-TC-04] pull request details match what was created', async ({ pullService, seedPullRequest, testRepository }) => {
    const { pr, branch } = await seedPullRequest({ label: 'details' });

    const details = await pullService.waitForMergeability(testRepository.owner.login, testRepository.name, pr.number);

    expect(details).toHaveStatus(200);
    expect(details.body).toMatchSchema(pullRequestSchema);
    expect(details.body).toMatchObject({
      number: pr.number,
      title: pr.title,
      state: 'open',
      merged: false,
      mergeable: true,
      mergeable_state: 'clean', // no protection on the worker repository
      commits: 1,
      changed_files: 1,
      additions: data.seededFileLines,
      deletions: 0,
      head: { ref: branch.name, sha: branch.headSha },
    });
    expect(details.body.html_url).toContain(`/${testRepository.full_name}/pull/${pr.number}`);
  });

  test('FR-PR-02 [API-TC-05] lists the changed files', async ({ pullService, seedPullRequest, testRepository }) => {
    const { pr, branch } = await seedPullRequest({ label: 'files' });

    const files = await pullService.listFiles(testRepository.owner.login, testRepository.name, pr.number);

    expect(files).toHaveStatus(200);
    expect(files.body).toHaveLength(1);
    expect(files.body[0]).toMatchSchema(pullRequestFileSchema);
    expect(files.body[0]).toMatchObject({
      filename: branch.filePath,
      status: 'added',
      additions: data.seededFileLines,
      deletions: 0,
      changes: data.seededFileLines,
    });
    expect(files.body[0].patch).toContain('Written by Playwright API automation');
  });

  test('FR-PR-02 [API-TC-05b] files of a pull request that does not exist return 404', { tag: '@negative' }, async ({
    pullService,
    testRepository,
  }) => {
    const result = await pullService.listFiles(testRepository.owner.login, testRepository.name, resources.nonExistentNumber);

    expect(result).toBeGitHubError(404, 'Not Found');
  });

  // ------------------------------------------------------------------ FR-PR-03 Comments + reviews
  test('FR-PR-03 [API-TC-06] adds a conversation comment and a line comment', async ({
    pullService,
    seedPullRequest,
    testAccount,
    testRepository,
  }) => {
    const owner = testAccount.login;
    const { pr, branch } = await seedPullRequest({ label: 'comment' });

    const conversation = await pullService.addConversationComment(owner, testRepository.name, pr.number, data.comments.conversation);
    const onLine = await pullService.addReviewComment(owner, testRepository.name, pr.number, {
      body: data.comments.line,
      commit_id: branch.headSha,
      path: branch.filePath,
      line: 1,
    });

    expect(conversation).toHaveStatus(201);
    expect(conversation.body).toMatchSchema(issueCommentSchema);
    expect(conversation.body).toMatchObject({ body: data.comments.conversation, user: { login: owner } });
    expect(onLine).toHaveStatus(201);
    expect(onLine.body).toMatchSchema(reviewCommentSchema);
    expect(onLine.body).toMatchObject({ body: data.comments.line, path: branch.filePath, commit_id: branch.headSha, line: 1 });
    expect((await pullService.listConversationComments(owner, testRepository.name, pr.number)).body.map((c) => c.id)).toEqual([
      conversation.body.id,
    ]);
    expect((await pullService.listReviewComments(owner, testRepository.name, pr.number)).body.map((c) => c.id)).toEqual([
      onLine.body.id,
    ]);
  });

  test('FR-PR-03 [API-TC-06b] a line comment on a file outside the diff is rejected', { tag: '@negative' }, async ({
    pullService,
    seedPullRequest,
    testRepository,
  }) => {
    const { pr, branch } = await seedPullRequest({ label: 'comment-bad' });

    const result = await pullService.addReviewComment(testRepository.owner.login, testRepository.name, pr.number, {
      body: 'x',
      commit_id: branch.headSha,
      path: 'no/such/file.md',
      line: 1,
    });

    expect(result).toBeGitHubError(422);
  });

  test('FR-PR-03 [API-TC-07] the author can submit a COMMENT review on their own pull request', async ({
    pullService,
    seedPullRequest,
    testAccount,
    testRepository,
  }) => {
    const { pr, branch } = await seedPullRequest({ label: 'self-comment' });

    const review = await pullService.submitReview(testAccount.login, testRepository.name, pr.number, 'COMMENT', data.reviews.comment, branch.headSha);

    expect(review).toHaveStatus(200);
    expect(review.body).toMatchSchema(reviewSchema);
    expect(review.body).toMatchObject({ state: 'COMMENTED', user: { login: testAccount.login }, commit_id: branch.headSha });
  });

  test('FR-PR-03 [API-TC-07b] the author can NOT approve or request changes on their own pull request', {
    tag: ['@negative', '@security'],
  }, async ({ pullService, seedPullRequest, testAccount, testRepository }) => {
    const owner = testAccount.login;
    const { pr } = await seedPullRequest({ label: 'self-approve' });

    const approve = await pullService.submitReview(owner, testRepository.name, pr.number, 'APPROVE', data.reviews.approve);
    const requestChanges = await pullService.submitReview(owner, testRepository.name, pr.number, 'REQUEST_CHANGES', data.reviews.changes);

    expect(approve).toBeGitHubError(422);
    expect(requestChanges).toBeGitHubError(422);
    const reviews = await pullService.listReviews(owner, testRepository.name, pr.number);
    expect(reviews.body.filter((r) => r.state === 'APPROVED' || r.state === 'CHANGES_REQUESTED')).toHaveLength(0);
  });

  // ------------------------------------------------------------------ FR-PR-04 Merge (unprotected)
  test('FR-PR-04 [API-TC-11] merges an eligible pull request (no protection on the base branch)', async ({
    branchService,
    pullService,
    seedPullRequest,
    testRepository,
  }) => {
    const owner = testRepository.owner.login;
    // Respect protection: only merge without approval when the base branch really is unprotected.
    expect(await branchService.getProtection(owner, testRepository.name, testRepository.default_branch)).toBeGitHubError([403, 404]);
    const { pr, branch } = await seedPullRequest({ label: 'merge' });
    await expectMergeState(pullService, testRepository, pr.number, 'clean');

    const merged = await pullService.merge(owner, testRepository.name, pr.number, {
      merge_method: 'squash',
      sha: branch.headSha, // fails with 409 if someone pushed in between
      commit_title: `${pr.title} (#${pr.number})`,
    });

    expect(merged).toHaveStatus(200);
    expect(merged.body).toMatchSchema(mergeResultSchema);
    expect(merged.body.merged).toBe(true);
  });

  test('FR-PR-04 [API-TC-12] a merged pull request shows the merged state everywhere', async ({
    contentsService,
    pullService,
    seedPullRequest,
    testAccount,
    testRepository,
  }) => {
    const owner = testAccount.login;
    const { pr, branch } = await seedPullRequest({ label: 'merged' });
    await expectMergeState(pullService, testRepository, pr.number, 'clean');
    const merge = await pullService.merge(owner, testRepository.name, pr.number, { sha: branch.headSha });
    expect(merge).toHaveStatus(200);

    const details = await pullService.get(owner, testRepository.name, pr.number);

    expect(details.body).toMatchObject({ state: 'closed', merged: true, merged_by: { login: testAccount.login } });
    expect(Date.parse(details.body.merged_at ?? '')).not.toBeNaN();
    expect(await pullService.checkMerged(owner, testRepository.name, pr.number)).toHaveStatus(204);
    // The change is now on the default branch.
    expect(await contentsService.getFile(owner, testRepository.name, branch.filePath)).toHaveStatus(200);
    // A merged pull request cannot be merged again or reopened. A repeated merge may answer
    // 405 or (as observed in CI, Dec 2026) 200 with the same merge commit: never a new one.
    const again = await pullService.merge(owner, testRepository.name, pr.number);
    expect([200, 405]).toContain(again.status);
    expect(again.status === 405 || again.body.sha === merge.body.sha).toBe(true);
    expect(await pullService.reopen(owner, testRepository.name, pr.number)).toBeGitHubError(422);
  });

  test('FR-PR-04 [API-TC-15] an unauthorized merge is rejected and changes nothing', { tag: ['@negative', '@security'] }, async ({
    anonymousApi,
    invalidTokenApi,
    pullService,
    seedPullRequest,
    testRepository,
  }) => {
    const owner = testRepository.owner.login;
    const { pr, branch } = await seedPullRequest({ label: 'unauth' });

    const badToken = await new PullRequestService(invalidTokenApi).merge(owner, testRepository.name, pr.number, { sha: branch.headSha });
    const anonymous = await new PullRequestService(anonymousApi).merge(owner, testRepository.name, pr.number, { sha: branch.headSha });

    expect(badToken).toBeGitHubError(401, 'Bad credentials');
    // 401, or 404 because the worker repository is private and hidden from anonymous callers.
    expect(anonymous).toBeGitHubError([401, 404]);
    expect(await pullService.checkMerged(owner, testRepository.name, pr.number)).toBeGitHubError(404);
    expect((await pullService.get(owner, testRepository.name, pr.number)).body).toMatchObject({ state: 'open', merged: false });
  });

  test('FR-PR-04 [API-TC-15c] merging with a stale head SHA is rejected (409)', { tag: '@negative' }, async ({
    pullService,
    seedPullRequest,
    testRepository,
  }) => {
    const { pr, branch } = await seedPullRequest({ label: 'stale' });

    const result = await pullService.merge(testRepository.owner.login, testRepository.name, pr.number, { sha: branch.baseSha });

    expect(result).toBeGitHubError(409);
    expect((await pullService.get(testRepository.owner.login, testRepository.name, pr.number)).body.merged).toBe(false);
  });

  // ------------------------------------------------------------------ FR-PR-05 Close + reopen
  test('FR-PR-05 [API-TC-13] closes an unmerged pull request', async ({ pullService, seedPullRequest, testRepository }) => {
    const owner = testRepository.owner.login;
    const { pr } = await seedPullRequest({ label: 'close' });

    const closed = await pullService.close(owner, testRepository.name, pr.number);

    expect(closed).toHaveStatus(200);
    expect(closed.body).toMatchSchema(pullRequestSchema);
    expect(closed.body).toMatchObject({ state: 'closed', merged: false, merged_at: null });
    expect(await pullService.checkMerged(owner, testRepository.name, pr.number)).toBeGitHubError(404);
    const closedList = await pullService.listAll(owner, testRepository.name, { state: 'closed', perPage: 50 });
    expect(closedList.items.map((p) => p.number)).toContain(pr.number);
  });

  test('FR-PR-05 [API-TC-14] reopens an eligible closed pull request', async ({ pullService, seedPullRequest, testRepository }) => {
    const owner = testRepository.owner.login;
    const { pr, branch } = await seedPullRequest({ label: 'reopen' });
    expect(await pullService.close(owner, testRepository.name, pr.number)).toHaveStatus(200);

    // Eligible = closed, not merged, and its head branch still exists.
    const reopened = await pullService.reopen(owner, testRepository.name, pr.number);

    expect(reopened).toHaveStatus(200);
    expect(reopened.body).toMatchObject({ state: 'open', merged: false, head: { ref: branch.name, sha: branch.headSha } });
    expect((await pullService.get(owner, testRepository.name, pr.number)).body.state).toBe('open');
  });

  test('FR-PR-05 [API-TC-14b] a pull request whose head branch was deleted cannot be reopened', { tag: '@negative' }, async ({
    branchService,
    pullService,
    seedPullRequest,
    testRepository,
  }) => {
    const owner = testRepository.owner.login;
    const { pr, branch } = await seedPullRequest({ label: 'reopen-gone' });
    expect(await pullService.close(owner, testRepository.name, pr.number)).toHaveStatus(200);
    expect(await branchService.deleteBranchRef(owner, testRepository.name, branch.name)).toHaveStatus(204);

    const result = await pullService.reopen(owner, testRepository.name, pr.number);

    expect(result).toBeGitHubError(422);
    expect((await pullService.get(owner, testRepository.name, pr.number)).body.state).toBe('closed');
  });
});

// ===================================================================== protected branch (one account)
test.describe('Pull request workflow API – protected branch', () => {
  test.skip(!canRunWriteTests(), 'Needs GH_TOKEN and ENABLE_WRITE_TESTS=true');

  test('FR-PR-04 [API-TC-10] branch protection blocks merging without an approving review', { tag: '@security' }, async ({
    branchService,
    protectedRepository,
    pullService,
    seedPullRequest,
  }) => {
    const owner = protectedRepository.owner.login;
    const repo = protectedRepository.name;
    const protection = await branchService.getProtection(owner, repo, protectedRepository.default_branch);
    expect(protection).toHaveStatus(200);
    expect(protection.body).toMatchObject({
      required_pull_request_reviews: { required_approving_review_count: 1 },
      enforce_admins: { enabled: true }, // the owner (an admin) is not exempt
    });
    const { pr, branch } = await seedPullRequest({ repository: protectedRepository, label: 'blocked' });
    await expectMergeState(pullService, protectedRepository, pr.number, 'blocked');

    const merge = await pullService.merge(owner, repo, pr.number, { sha: branch.headSha });

    expect(merge).toBeGitHubError(405);
    expect(merge.body.message).toMatch(/review/i);
    expect((await pullService.get(owner, repo, pr.number)).body).toMatchObject({ state: 'open', merged: false });
  });
});

// ===================================================================== author + separate reviewer
test.describe('Pull request workflow API – separate reviewer account', () => {
  test.skip(!canRunReviewerTests(), 'Needs GH_TOKEN, GH_REVIEWER_TOKEN (a different account) and ENABLE_WRITE_TESTS=true');

  test('FR-PR-03 [API-TC-08] a separate authorized reviewer approves the pull request', async ({
    pullService,
    reviewerAccount,
    reviewerPullService,
    reviewRepository,
    seedPullRequest,
    testAccount,
  }) => {
    const repo = reviewRepository.name;
    const { pr, branch } = await seedPullRequest({ repository: reviewRepository, label: 'approve' });
    const requested = await pullService.requestReviewers(testAccount.login, repo, pr.number, [reviewerAccount.login]);
    expect(requested).toHaveStatus(201);
    expect(requested.body.requested_reviewers?.map((r) => r.login)).toContain(reviewerAccount.login);

    const approval = await reviewerPullService.submitReview(testAccount.login, repo, pr.number, 'APPROVE', data.reviews.approve, branch.headSha);

    expect(approval).toHaveStatus(200);
    expect(approval.body).toMatchSchema(reviewSchema);
    expect(approval.body).toMatchObject({ state: 'APPROVED', user: { login: reviewerAccount.login }, commit_id: branch.headSha });
    const reviews = await pullService.listReviews(testAccount.login, repo, pr.number);
    expect(reviews.body.map((r) => [r.user.login, r.state])).toContainEqual([reviewerAccount.login, 'APPROVED']);
    // The approval satisfies the protection rule.
    await expectMergeState(pullService, reviewRepository, pr.number, 'clean');
  });

  test('FR-PR-03 [API-TC-09] the reviewer requests changes, which keeps the pull request blocked', async ({
    pullService,
    reviewerAccount,
    reviewerPullService,
    reviewRepository,
    seedPullRequest,
    testAccount,
  }) => {
    const repo = reviewRepository.name;
    const { pr, branch } = await seedPullRequest({ repository: reviewRepository, label: 'changes' });

    const review = await reviewerPullService.submitReview(
      testAccount.login,
      repo,
      pr.number,
      'REQUEST_CHANGES',
      data.reviews.changes,
      branch.headSha,
    );

    expect(review).toHaveStatus(200);
    expect(review.body).toMatchObject({ state: 'CHANGES_REQUESTED', user: { login: reviewerAccount.login }, body: data.reviews.changes });
    await expectMergeState(pullService, reviewRepository, pr.number, 'blocked');
    expect(await pullService.merge(testAccount.login, repo, pr.number, { sha: branch.headSha })).toBeGitHubError(405);
  });

  test('FR-PR-03 [API-TC-09b] request changes without a body is rejected', { tag: '@negative' }, async ({
    reviewerApi,
    reviewRepository,
    seedPullRequest,
  }) => {
    const { pr } = await seedPullRequest({ repository: reviewRepository, label: 'changes-empty' });

    // GitHub requires a body for REQUEST_CHANGES (and COMMENT) reviews.
    const result = await reviewerApi.post(`repos/${reviewRepository.full_name}/pulls/${pr.number}/reviews`, {
      data: { event: 'REQUEST_CHANGES' },
    });

    expect(result).toBeGitHubError(422);
  });

  test('FR-PR-04 [API-TC-11b] after approval, the author merges the protected pull request', { tag: '@smoke' }, async ({
    pullService,
    reviewerPullService,
    reviewRepository,
    seedPullRequest,
    testAccount,
  }) => {
    const repo = reviewRepository.name;
    const { pr, branch } = await seedPullRequest({ repository: reviewRepository, label: 'approved-merge' });
    expect(await reviewerPullService.submitReview(testAccount.login, repo, pr.number, 'APPROVE', data.reviews.approve, branch.headSha)).toHaveStatus(200);
    await expectMergeState(pullService, reviewRepository, pr.number, 'clean');

    const merged = await pullService.merge(testAccount.login, repo, pr.number, { sha: branch.headSha, merge_method: 'merge' });

    expect(merged).toHaveStatus(200);
    expect(merged.body).toMatchSchema(mergeResultSchema);
    expect(await pullService.checkMerged(testAccount.login, repo, pr.number)).toHaveStatus(204);
  });

  test('FR-PR-04 [API-TC-15b] a signed-in user without access cannot merge', { tag: ['@negative', '@security'] }, async ({
    pullService,
    reviewerPullService,
    seedPullRequest,
    testRepository,
  }) => {
    // The reviewer is NOT a collaborator on the private worker repository.
    const owner = testRepository.owner.login;
    const { pr, branch } = await seedPullRequest({ label: 'no-access' });

    const result = await reviewerPullService.merge(owner, testRepository.name, pr.number, { sha: branch.headSha });

    // 404: GitHub hides private repositories from users without access (403 is also documented).
    expect(result).toBeGitHubError([403, 404]);
    expect((await pullService.get(owner, testRepository.name, pr.number)).body.merged).toBe(false);
  });
});
