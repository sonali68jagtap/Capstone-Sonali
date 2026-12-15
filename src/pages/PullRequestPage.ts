import { type Locator, type Page, expect } from '@playwright/test';
import { BasePage } from './BasePage';

export type ReviewChoice = 'Comment' | 'Approve' | 'Request changes';

/**
 * A pull request: the compare page that opens one (/{owner}/{repo}/compare/{base}...{head}),
 * the Conversation tab (/pull/{n}) and the Files changed tab (/pull/{n}/files).
 *
 * Locator status
 *   VERIFIED on the live site (logged out, Dec 2026): the title heading (level 1), the
 *   state badge [data-component="StateLabel"] showing Open / Closed / Merged, the
 *   "wants to merge … into" / "merged … into" summary, navigation "Pull request
 *   navigation" with its Conversation / Commits / Files changed links, and the
 *   "File Tree" on the Files changed tab.
 *   NOT YET VERIFIED (only shown to a logged-in user with write access): the compare
 *   form, comment box, review dialog, merge box and Close / Reopen buttons. They use
 *   accessible names with tolerant patterns; if GitHub renames one, fix it here only.
 */
export class PullRequestPage extends BasePage {
  // ---------- compare page (create)
  readonly titleInput: Locator;
  readonly descriptionInput: Locator;
  readonly createPullRequestButton: Locator;

  // ---------- header
  readonly title: Locator;
  readonly stateBadge: Locator;
  readonly summary: Locator;
  readonly prNav: Locator;
  readonly conversationTab: Locator;
  readonly filesTab: Locator;
  readonly fileTree: Locator;

  // ---------- conversation
  readonly commentInput: Locator;
  readonly commentButton: Locator;
  readonly mergeButton: Locator;
  readonly confirmMergeButton: Locator;
  readonly mergeBlockedMessage: Locator;
  readonly mergedMessage: Locator;
  readonly closeButton: Locator;
  readonly reopenButton: Locator;

  // ---------- review (Files changed tab)
  readonly reviewButton: Locator;
  readonly reviewDialog: Locator;

  constructor(page: Page) {
    super(page);
    this.titleInput = page.getByRole('textbox', { name: /^(Add a )?title$/i });
    this.descriptionInput = page.getByRole('textbox', { name: /Markdown value|description|Leave a comment/i }).first();
    this.createPullRequestButton = page.getByRole('button', { name: 'Create pull request', exact: true });

    this.title = page.getByRole('heading', { level: 1 }).first();
    this.stateBadge = page.locator('[data-component="StateLabel"]').first();
    this.summary = page.getByText(/(wants to merge|merged) \d+ commits? into/).first();
    this.prNav = page.getByRole('navigation', { name: 'Pull request navigation' });
    this.conversationTab = page.getByRole('link', { name: /^Conversation/ }).first();
    this.filesTab = page.getByRole('link', { name: /^Files changed/ }).first();
    this.fileTree = page.getByRole('tree', { name: 'File Tree' });

    this.commentInput = page
      .getByRole('textbox', { name: /Markdown value|Use Markdown to format your comment|Add a comment|Leave a comment/i })
      .last();
    this.commentButton = page.getByRole('button', { name: 'Comment', exact: true });
    this.mergeButton = page.getByRole('button', { name: /^(Merge pull request|Squash and merge|Rebase and merge)$/ }).first();
    this.confirmMergeButton = page.getByRole('button', { name: /^Confirm (merge|squash and merge|rebase and merge)$/i });
    this.mergeBlockedMessage = page.getByText(/Merging is blocked|Review required|approving review is required/i).first();
    this.mergedMessage = page.getByText(/Pull request successfully merged and closed/i);
    this.closeButton = page.getByRole('button', { name: /^Close pull request$/i });
    this.reopenButton = page.getByRole('button', { name: /^Reopen pull request$/i });

    this.reviewButton = page.getByRole('button', { name: /^(Submit review|Review changes)$/ }).first();
    this.reviewDialog = page.getByRole('dialog').filter({ has: page.getByRole('radio', { name: /^Comment/ }) });
  }

  // ------------------------------------------------------------ navigation

  async goto(fullName: string, pullNumber: number) {
    const response = await this.open(`/${fullName}/pull/${pullNumber}`);
    await expect(this.title).toBeVisible();
    return response;
  }

  async gotoFiles(fullName: string, pullNumber: number) {
    const response = await this.open(`/${fullName}/pull/${pullNumber}/files`);
    await expect(this.title).toBeVisible();
    return response;
  }

  /** Raw view of a file on a branch, e.g. to check a commit landed on the feature branch. */
  async gotoBlob(fullName: string, ref: string, path: string) {
    return this.open(`/${fullName}/blob/${encodeURIComponent(ref)}/${path}`);
  }

  /** Link to a branch shown in the header summary (same-repository PRs show just the branch name). */
  branchLink(branch: string): Locator {
    return this.page.getByRole('link', { name: new RegExp(`(^|:)${escapeRegExp(branch)}$`) }).first();
  }

  /** A changed file in the Files changed tree, by file name (not full path). */
  changedFile(fileName: string): Locator {
    return this.fileTree.getByRole('treeitem', { name: fileName });
  }

  /** "<login> approved these changes" / "<login> requested changes" in the timeline. */
  reviewEvent(login: string, kind: 'approved' | 'requested changes' | 'reviewed'): Locator {
    return this.page.getByText(new RegExp(`${escapeRegExp(login)}\\s+${kind}`, 'i')).first();
  }

  // ------------------------------------------------------------ FR-PR-02 create

  /** Opens the compare page with the form expanded, fills it and submits. Returns the PR number. */
  async createPullRequest(fullName: string, base: string, head: string, { title, body }: { title: string; body?: string }) {
    await this.open(`/${fullName}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}?expand=1`);
    await this.titleInput.fill(title);
    if (body !== undefined) await this.descriptionInput.fill(body);
    await this.createPullRequestButton.click();
    await this.page.waitForURL(new RegExp(`/${fullName}/pull/\\d+`, 'i'), { waitUntil: 'domcontentloaded' });
    await expect(this.title).toContainText(title);
    return Number(new URL(this.page.url()).pathname.split('/').pop());
  }

  // ------------------------------------------------------------ FR-PR-03 comments + reviews

  async addComment(text: string): Promise<void> {
    await this.commentInput.fill(text);
    await this.commentButton.click();
    await expect(this.page.getByText(text).first()).toBeVisible();
  }

  /** Opens the review dialog on the Files changed tab (call gotoFiles first). */
  async openReviewDialog(): Promise<void> {
    await this.reviewButton.click();
    await expect(this.reviewDialog).toBeVisible();
  }

  reviewOption(choice: ReviewChoice): Locator {
    return this.reviewDialog.getByRole('radio', { name: new RegExp(`^${choice}`) });
  }

  async submitReview(choice: ReviewChoice, body: string): Promise<void> {
    await this.openReviewDialog();
    await this.reviewDialog.getByRole('textbox').first().fill(body);
    await this.reviewOption(choice).check();
    await this.reviewDialog.getByRole('button', { name: 'Submit review', exact: true }).click();
    await expect(this.reviewDialog).toBeHidden();
  }

  // ------------------------------------------------------------ FR-PR-04 merge, FR-PR-05 close/reopen

  async merge(): Promise<void> {
    await expect(this.mergeButton).toBeEnabled({ timeout: 60_000 }); // GitHub checks mergeability first
    await this.mergeButton.click();
    await this.confirmMergeButton.click();
    await expect(this.stateBadge).toHaveText('Merged', { timeout: 30_000 });
  }

  async close(): Promise<void> {
    await this.closeButton.click();
    await expect(this.stateBadge).toHaveText('Closed');
  }

  async reopen(): Promise<void> {
    await this.reopenButton.click();
    await expect(this.stateBadge).toHaveText('Open');
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
