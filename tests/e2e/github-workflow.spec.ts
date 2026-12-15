import { test, expect, expectMergeState } from '@src/fixtures';
import { decodeContent } from '@src/api/services/ContentsService';
import { issueSchema, pullRequestSchema, repositorySchema, reviewSchema } from '@src/api/schemas';
import { canRunReviewerTests } from '@src/config/env';
import { buildRepository, testBranchName, uniqueId } from '@src/utils/dataFactory';
import issueData from '@test-data/issues.json';
import prData from '@test-data/pull-requests.json';
import data from '@test-data/workflow.json';

/**
 * WF-E2E-01 – GitHub delivery workflow, end to end.
 *
 *   Step         Requirement   Action                                              Channel
 *   WF-E2E-01-S01  FR-REP-01   Create a dedicated test repository (+ protection,   API
 *                              + reviewer write access)
 *   WF-E2E-01-S02  FR-REP-02   Verify the repository                               API
 *   WF-E2E-01-S03  FR-PR-01    Create a feature branch                             API
 *   WF-E2E-01-S04  FR-PR-01    Create a file on the feature branch (blob + tree)   API
 *   WF-E2E-01-S05  FR-PR-01    Commit the changes and move the branch              API
 *   WF-E2E-01-S06  FR-PR-02    Create a pull request                               API
 *   WF-E2E-01-S07  FR-PR-02    Verify pull request details (merge still blocked)   API
 *   WF-E2E-01-S08  FR-PR-03    Review with a separate, eligible reviewer account   API (reviewer token)
 *   WF-E2E-01-S09  FR-PR-04    Merge once GitHub allows it                         API
 *   WF-E2E-01-S10  FR-PR-04    Verify the merged state                             API + UI
 *   WF-E2E-01-S11  FR-ISS-01   Create an issue                                     API
 *   WF-E2E-01-S12  FR-ISS-01   Verify the issue in the GitHub UI                   UI
 *   WF-E2E-01-S13  FR-ISS-03   Close the issue                                     API (+ UI check)
 *   WF-E2E-01-S14  FR-ISS-03   Verify the final issue state                        API
 *   WF-E2E-01-S15  FR-REP-04   Clean up automation-created resources               API
 *
 * Permission and protection rules are never bypassed:
 *   - The default branch requires 1 approving review and the rule applies to
 *     administrators too (enforce_admins), so the owner's token cannot merge alone.
 *   - The author never approves their own pull request: the approval comes from the
 *     GH_REVIEWER_TOKEN account, which first gets ordinary write access by invitation.
 *   - The merge is only attempted after GitHub itself reports the PR as mergeable
 *     ("clean"); before the approval the test asserts that merging is blocked.
 *
 * The repository is PUBLIC because GitHub Free supports branch protection on public
 * repositories only. That also lets the UI checks run logged out, so this workflow
 * needs no browser login: GH_TOKEN + ENABLE_WRITE_TESTS=true + GH_REVIEWER_TOKEN.
 *
 * Screenshots and traces are kept on failure (playwright.config.ts), and the
 * `workflow-summary.json` attachment lists every resource the run created.
 */

const WF = 'WF-E2E-01';

/** Runs one workflow step, named "<workflow>-<step> [<requirement>] <title>" in every report. */
function step<T>(id: string, requirement: string, title: string, body: () => Promise<T>): Promise<T> {
  return test.step(`${WF}-${id} [${requirement}] ${title}`, body);
}

test.describe(`${WF} GitHub delivery workflow`, () => {
  test.skip(!canRunReviewerTests(), 'Needs GH_TOKEN, ENABLE_WRITE_TESTS=true and GH_REVIEWER_TOKEN (a second account)');

  test(`${WF} repository → branch → commit → reviewed pull request → merge → issue → cleanup`, {
    tag: ['@e2e', '@workflow', '@requires-reviewer'],
    annotation: [
      { type: 'workflow', description: WF },
      { type: 'requirements', description: 'FR-REP-01, FR-REP-02, FR-PR-01, FR-PR-02, FR-PR-03, FR-PR-04, FR-ISS-01, FR-ISS-03, FR-REP-04' },
    ],
  }, async ({
    testAccount,
    reviewerAccount,
    repoService,
    branchService,
    gitDataService,
    contentsService,
    pullService,
    reviewerPullService,
    issuesService,
    grantReviewerAccess,
    issuesPage,
    pullRequestPage,
    workflow,
  }) => {
    const owner = testAccount.login;
    const feature = data.feature;
    const featureLines = feature.content.split('\n').length - 1;

    // ---------------------------------------------------------------- FR-REP
    const repository = await step('S01', 'FR-REP-01', 'Create a dedicated test repository', async () => {
      const payload = buildRepository({ private: false, description: data.repository.description });
      workflow.trackRepository(owner, payload.name); // registered before it exists
      const created = await repoService.create(payload);
      expect(created).toHaveStatus(201);
      expect(created.body).toMatchObject({ name: payload.name, private: false, owner: { login: owner } });
      workflow.note('repository', created.body.full_name);
      const repo = created.body;

      await test.step('Protect the default branch: 1 approving review, enforced for admins', async () => {
        const protection = await branchService.requirePullRequestReviews(owner, repo.name, repo.default_branch, 1);
        expect(protection).toHaveStatus(200);
        expect(protection.body.required_pull_request_reviews?.required_approving_review_count).toBe(1);
        expect(protection.body.enforce_admins.enabled).toBe(true);
      });

      await test.step('Give the separate reviewer account write access', async () => {
        expect(reviewerAccount.login.toLowerCase(), 'the reviewer must not be the author').not.toBe(owner.toLowerCase());
        expect(['write', 'maintain', 'admin']).toContain(await grantReviewerAccess(repo));
        workflow.note('reviewer', reviewerAccount.login);
      });

      return repo;
    });
    const repo = repository.name;
    const defaultBranch = repository.default_branch;

    await step('S02', 'FR-REP-02', 'Verify repository creation through the REST API', async () => {
      const fetched = await repoService.get(owner, repo);
      expect(fetched).toHaveStatus(200);
      expect(fetched).toHaveGitHubHeaders();
      expect(fetched.body).toMatchSchema(repositorySchema);
      expect(fetched.body).toMatchObject({
        id: repository.id,
        full_name: `${owner}/${repo}`,
        private: false,
        visibility: 'public',
        has_issues: true,
        description: data.repository.description,
        default_branch: defaultBranch,
      });

      const branch = await branchService.get(owner, repo, defaultBranch);
      expect(branch).toHaveStatus(200);
      expect(branch.body.protected).toBe(true);
    });

    // ---------------------------------------------------------------- FR-PR-01
    const featureBranch = await step('S03', 'FR-PR-01', 'Create a feature branch', async () => {
      const baseSha = await branchService.getHeadSha(owner, repo, defaultBranch);
      const name = testBranchName(feature.branchLabel);
      workflow.trackBranch(repository, name);
      const created = await branchService.createBranchRef(owner, repo, name, baseSha);
      expect(created).toHaveStatus(201);
      expect(created.body).toMatchObject({ ref: `refs/heads/${name}`, object: { sha: baseSha } });

      const fetched = await branchService.get(owner, repo, name);
      expect(fetched).toHaveStatus(200);
      expect(fetched.body).toMatchObject({ name, commit: { sha: baseSha }, protected: false });
      workflow.note('featureBranch', name);
      return { name, baseSha };
    });

    const staged = await step('S04', 'FR-PR-01', 'Create a file on the feature branch', async () => {
      const blob = await gitDataService.createBlob(owner, repo, feature.content);
      expect(blob).toHaveStatus(201);
      expect(blob.body.sha).toMatch(/^[0-9a-f]{40}$/);

      const baseCommit = await gitDataService.getCommit(owner, repo, featureBranch.baseSha);
      expect(baseCommit).toHaveStatus(200);
      const tree = await gitDataService.createTree(owner, repo, baseCommit.body.tree.sha, [
        { path: feature.filePath, mode: '100644', type: 'blob', sha: blob.body.sha },
      ]);
      expect(tree).toHaveStatus(201);
      expect(tree.body.sha).not.toBe(baseCommit.body.tree.sha);

      // Staged, not committed: the branch does not contain the file yet.
      const notYet = await contentsService.getFile(owner, repo, feature.filePath, featureBranch.name);
      expect(notYet).toBeGitHubError(404);
      return { treeSha: tree.body.sha };
    });

    const commit = await step('S05', 'FR-PR-01', 'Commit the changes to the feature branch', async () => {
      const created = await gitDataService.createCommit(owner, repo, {
        message: feature.commitMessage,
        tree: staged.treeSha,
        parents: [featureBranch.baseSha],
      });
      expect(created).toHaveStatus(201);
      expect(created.body).toMatchObject({
        message: feature.commitMessage,
        tree: { sha: staged.treeSha },
        parents: [{ sha: featureBranch.baseSha }],
      });

      const moved = await gitDataService.updateBranch(owner, repo, featureBranch.name, created.body.sha);
      expect(moved).toHaveStatus(200);
      expect(moved.body.object.sha).toBe(created.body.sha);

      const onBranch = await contentsService.getFile(owner, repo, feature.filePath, featureBranch.name);
      expect(onBranch).toHaveStatus(200);
      expect(decodeContent(onBranch.body)).toBe(feature.content);
      const onDefault = await contentsService.getFile(owner, repo, feature.filePath, defaultBranch);
      expect(onDefault, 'the default branch must not change before the merge').toBeGitHubError(404);
      workflow.note('commit', created.body.sha);
      return created.body;
    });

    // ---------------------------------------------------------------- FR-PR-02
    const pr = await step('S06', 'FR-PR-02', 'Create a pull request', async () => {
      const title = `${data.pullRequest.titlePrefix} ${uniqueId()}`;
      const created = await pullService.create(owner, repo, {
        title,
        head: featureBranch.name,
        base: defaultBranch,
        body: data.pullRequest.body,
      });
      expect(created).toHaveStatus(201);
      expect(created.body).toMatchObject({
        title,
        body: data.pullRequest.body,
        state: 'open',
        user: { login: owner },
        head: { ref: featureBranch.name, sha: commit.sha },
        base: { ref: defaultBranch },
      });
      workflow.note('pullRequest', created.body.html_url);
      return created.body;
    });

    await step('S07', 'FR-PR-02', 'Verify pull request details through the API', async () => {
      const details = await pullService.waitForMergeability(owner, repo, pr.number);
      expect(details).toHaveStatus(200);
      expect(details.body).toMatchSchema(pullRequestSchema);
      expect(details.body).toMatchObject({
        number: pr.number,
        state: 'open',
        merged: false,
        draft: false,
        commits: 1,
        changed_files: 1,
        additions: featureLines,
        deletions: 0,
        mergeable: true,
        // Branch protection is in force: no approval yet, so GitHub blocks the merge.
        mergeable_state: 'blocked',
      });

      const files = await pullService.listFiles(owner, repo, pr.number);
      expect(files).toHaveStatus(200);
      expect(files.body).toHaveLength(1);
      expect(files.body[0]).toMatchObject({ filename: feature.filePath, status: 'added', additions: featureLines });

      const notMerged = await pullService.checkMerged(owner, repo, pr.number);
      expect(notMerged).toHaveStatus(404);
    });

    // ---------------------------------------------------------------- FR-PR-03
    await step('S08', 'FR-PR-03', 'Review the pull request with the separate reviewer account', async () => {
      const requested = await pullService.requestReviewers(owner, repo, pr.number, [reviewerAccount.login]);
      expect(requested).toHaveStatus(201);
      expect(requested.body.requested_reviewers?.map((r) => r.login)).toContain(reviewerAccount.login);

      // Submitted with the REVIEWER's token, for the exact commit that was reviewed.
      const review = await reviewerPullService.submitReview(owner, repo, pr.number, 'APPROVE', data.pullRequest.approval, commit.sha);
      expect(review).toHaveStatus(200);
      expect(review.body).toMatchSchema(reviewSchema);
      expect(review.body).toMatchObject({ state: 'APPROVED', user: { login: reviewerAccount.login }, commit_id: commit.sha });

      const reviews = await pullService.listReviews(owner, repo, pr.number);
      expect(reviews).toHaveStatus(200);
      expect(reviews.body).toContainEqual(expect.objectContaining({ id: review.body.id, state: 'APPROVED' }));
      expect(reviews.body.filter((r) => r.user.login === owner && r.state === 'APPROVED'), 'the author never approves').toHaveLength(0);
    });

    // ---------------------------------------------------------------- FR-PR-04
    const merge = await step('S09', 'FR-PR-04', 'Merge the pull request once GitHub allows it', async () => {
      // The merge is attempted only when GitHub reports the protection rules as satisfied.
      await expectMergeState(pullService, repository, pr.number, 'clean');

      const merged = await pullService.merge(owner, repo, pr.number, {
        merge_method: 'merge',
        sha: commit.sha, // only merge the commit that was reviewed
        commit_title: `${WF}: merge #${pr.number}`,
      });
      expect(merged).toHaveStatus(200);
      expect(merged.body.merged).toBe(true);
      expect(merged.body.sha).toMatch(/^[0-9a-f]{40}$/);
      return merged.body;
    });

    await step('S10', 'FR-PR-04', 'Verify the merged state', async () => {
      const after = await pullService.get(owner, repo, pr.number);
      expect(after).toHaveStatus(200);
      expect(after.body).toMatchObject({ state: 'closed', merged: true, merged_by: { login: owner } });
      expect(after.body.merged_at).not.toBeNull();

      expect(await pullService.checkMerged(owner, repo, pr.number)).toHaveStatus(204);

      const head = await branchService.get(owner, repo, defaultBranch);
      expect(head.body.commit.sha, 'the default branch points at the merge commit').toBe(merge.sha);
      const onDefault = await contentsService.getFile(owner, repo, feature.filePath, defaultBranch);
      expect(onDefault).toHaveStatus(200);
      expect(decodeContent(onDefault.body)).toBe(feature.content);

      await pullRequestPage.goto(repository.full_name, pr.number);
      await expect(pullRequestPage.title).toContainText(pr.title);
      await expect(pullRequestPage.stateBadge).toHaveText(prData.uiStates.merged);
    });

    // ---------------------------------------------------------------- FR-ISS
    const issue = await step('S11', 'FR-ISS-01', 'Create an issue through the REST API', async () => {
      const title = `${data.issue.titlePrefix} ${uniqueId()}`;
      const body = `${data.issue.body}\n\nRelated pull request: #${pr.number}`;
      const created = await issuesService.create(owner, repo, { title, body });
      expect(created).toHaveStatus(201);
      expect(created.body).toMatchSchema(issueSchema);
      expect(created.body).toMatchObject({ title, body, state: 'open', user: { login: owner } });
      expect(created.body.pull_request, 'an issue, not a pull request').toBeUndefined();
      workflow.note('issue', created.body.html_url);
      return created.body;
    });

    await step('S12', 'FR-ISS-01', 'Verify the issue in the GitHub UI', async () => {
      await issuesPage.gotoIssue(repository.full_name, issue.number);
      await expect(issuesPage.title).toContainText(issue.title);
      await expect(issuesPage.renderedText(data.issue.body)).toBeVisible();
      await issuesPage.expectOpenBadge(issueData.uiStateLabels.closed);

      // The detail page is available before the issue search index catches up.
      // Re-fetch the list within a bounded window; waiting on a static empty DOM cannot help.
      await expect(async () => {
        await issuesPage.gotoList(repository.full_name, 'is:issue state:open');
        await expect(issuesPage.issueLink(issue.title)).toBeVisible({ timeout: 1000 });
      }).toPass({ timeout: 60_000, intervals: [5000, 10000] });
    });

    await step('S13', 'FR-ISS-03', 'Close the issue', async () => {
      const closed = await issuesService.close(owner, repo, issue.number, 'completed');
      expect(closed).toHaveStatus(200);
      expect(closed.body).toMatchObject({ number: issue.number, state: 'closed', state_reason: data.issue.closeReason });

      // The UI reflects the change too.
      await issuesPage.gotoIssue(repository.full_name, issue.number);
      await issuesPage.expectClosedBadge(issueData.uiStateLabels.closed);
    });

    await step('S14', 'FR-ISS-03', 'Verify the final issue state through the API', async () => {
      const final = await issuesService.get(owner, repo, issue.number);
      expect(final).toHaveStatus(200);
      expect(final.body).toMatchObject({
        title: issue.title,
        state: 'closed',
        state_reason: data.issue.closeReason,
        closed_by: { login: owner },
      });
      expect(final.body.closed_at).not.toBeNull();

      const closedList = await issuesService.list(owner, repo, { state: 'closed' });
      expect(closedList.body.map((i) => i.number)).toContain(issue.number);
      const openList = await issuesService.list(owner, repo, { state: 'open' });
      expect(openList.body.map((i) => i.number)).not.toContain(issue.number);
    });

    // ---------------------------------------------------------------- cleanup
    await step('S15', 'FR-REP-04', 'Clean up automation-created resources', async () => {
      // Only resources registered by this workflow: the feature branch, then the repository
      // (its pull request, issue, protection rule and reviewer access go with it).
      const removed = await workflow.cleanup();
      expect(removed).toEqual([
        { kind: 'branch', name: `${repository.full_name}:${featureBranch.name}`, status: expect.any(Number) },
        { kind: 'repository', name: repository.full_name, status: 204 },
      ]);
      expect([204, 422]).toContain(removed[0]!.status);

      await expect
        .poll(async () => (await repoService.get(owner, repo)).status, { message: 'the repository is gone', timeout: 30_000 })
        .toBe(404);
    });
  });
});
