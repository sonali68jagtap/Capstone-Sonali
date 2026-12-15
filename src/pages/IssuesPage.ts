import { type Locator, type Page, expect } from '@playwright/test';
import { BasePage } from './BasePage';

/**
 * GitHub issues: the list page (/{owner}/{repo}/issues), the new-issue form
 * (/{owner}/{repo}/issues/new) and a single issue (/{owner}/{repo}/issues/{n}).
 *
 * Locator status
 *   VERIFIED on the live site (logged out, Dec 2026): list "Filter issues by state" with
 *   Open/Closed links, list "Issues", combobox "Search issues", link "New issue",
 *   test ids issue-title, header-state, issue-body, markdown-body,
 *   sidebar-assignees-section, sidebar-labels-section, button "Issue body actions",
 *   list "Activity", link "Sign in to comment".
 *   NOT YET VERIFIED (only rendered for a logged-in user with write access): the
 *   new-issue form fields, the title/body/comment editors, Close/Reopen buttons and the
 *   assignee/label pickers. They use accessible names with tolerant patterns; if GitHub
 *   renames one, only this file needs to change.
 *
 * Note: the header state badge shows GitHub's workflow status ("Open", "Backlog",
 * "In progress", "Done", "Not planned"…), not only Open/Closed, so state checks
 * take the list of "closed" names from test data.
 */
export class IssuesPage extends BasePage {
  // ---------- list page
  readonly listHeading: Locator;
  readonly newIssueLink: Locator;
  readonly issueSearch: Locator;
  readonly openFilter: Locator;
  readonly closedFilter: Locator;
  readonly issueList: Locator;

  // ---------- new issue form
  readonly titleInput: Locator;
  readonly descriptionInput: Locator;
  readonly createButton: Locator;
  readonly titleRequiredError: Locator;

  // ---------- single issue
  readonly issueHeader: Locator;
  readonly title: Locator;
  readonly stateBadge: Locator;
  readonly body: Locator;
  readonly bodyActionsButton: Locator;
  readonly editTitleButton: Locator;
  readonly assigneesSection: Locator;
  readonly labelsSection: Locator;
  readonly activity: Locator;
  readonly commentInput: Locator;
  readonly commentButton: Locator;
  readonly closeIssueButton: Locator;
  readonly reopenIssueButton: Locator;
  readonly signInToComment: Locator;

  constructor(page: Page) {
    super(page);
    this.listHeading = page.getByRole('heading', { name: 'Issues', level: 1 });
    this.newIssueLink = page.getByRole('link', { name: 'New issue' }).first();
    this.issueSearch = page.getByRole('combobox', { name: 'Search issues' });
    const stateFilter = page.getByRole('list', { name: 'Filter issues by state' });
    this.openFilter = stateFilter.getByRole('link', { name: /^Open/ });
    this.closedFilter = stateFilter.getByRole('link', { name: /^Closed/ });
    this.issueList = page.getByRole('list', { name: 'Issues', exact: true });

    this.titleInput = page.getByRole('textbox', { name: /^(Add a )?title$/i });
    this.descriptionInput = page.getByRole('textbox', { name: /Markdown value|description/i }).first();
    this.createButton = page.getByRole('button', { name: 'Create', exact: true });
    this.titleRequiredError = page.getByText(/title (can ?not|cannot|can't) be (blank|empty)/i);

    this.issueHeader = page.getByTestId('issue-header');
    this.title = page.getByTestId('issue-title').first();
    this.stateBadge = page.getByTestId('header-state').first();
    this.body = page.getByTestId('issue-body');
    this.bodyActionsButton = page.getByRole('button', { name: 'Issue body actions' });
    this.editTitleButton = this.issueHeader.getByRole('button', { name: /^Edit( issue)?( title)?$/i });
    this.assigneesSection = page.getByTestId('sidebar-assignees-section');
    this.labelsSection = page.getByTestId('sidebar-labels-section');
    this.activity = page.getByRole('list', { name: 'Activity' });
    this.commentInput = page
      .getByRole('textbox', { name: /Markdown value|Use Markdown to format your comment|Add a comment/i })
      .last();
    this.commentButton = page.getByRole('button', { name: 'Comment', exact: true });
    this.closeIssueButton = page.getByRole('button', { name: /^Close issue$/i });
    this.reopenIssueButton = page.getByRole('button', { name: /^Reopen issue$/i });
    this.signInToComment = page.getByRole('link', { name: 'Sign in to comment' });
  }

  // ------------------------------------------------------------ navigation

  /** Opens the issue list; `query` is GitHub's search syntax, e.g. "is:issue state:closed". */
  async gotoList(fullName: string, query?: string) {
    const suffix = query ? `?q=${encodeURIComponent(query)}` : '';
    const response = await this.open(`/${fullName}/issues${suffix}`);
    await expect(this.listHeading).toBeVisible();
    return response;
  }

  async gotoNew(fullName: string) {
    return this.open(`/${fullName}/issues/new`);
  }

  async gotoIssue(fullName: string, issueNumber: number) {
    const response = await this.open(`/${fullName}/issues/${issueNumber}`);
    await expect(this.title).toBeVisible();
    return response;
  }

  /** Link to an issue in the list, matched by its exact title. */
  issueLink(title: string): Locator {
    return this.issueList.getByRole('link', { name: title, exact: true });
  }

  // ------------------------------------------------------------ FR-ISS-01 create

  /** Fills the new-issue form and submits it. Returns the number of the created issue. */
  async createIssue(fullName: string, { title, description }: { title: string; description?: string }): Promise<number> {
    await this.titleInput.fill(title);
    if (description !== undefined) await this.descriptionInput.fill(description);
    await this.createButton.click();
    await this.page.waitForURL(new RegExp(`/${fullName}/issues/\\d+`, 'i'), { waitUntil: 'domcontentloaded' });
    await expect(this.title).toHaveText(title);
    return Number(new URL(this.page.url()).pathname.split('/').pop());
  }

  // ------------------------------------------------------------ FR-ISS-02 assign + label

  /** Assigns the logged-in user through the "assign yourself" shortcut in the sidebar. */
  async assignYourself(): Promise<void> {
    await this.assigneesSection.getByRole('button', { name: /assign yourself/i }).click();
  }

  /** Opens the label picker, selects each label and closes the picker, which saves it. */
  async addLabels(labels: string[]): Promise<void> {
    await this.labelsSection.getByRole('button', { name: /Edit labels/i }).click();
    for (const name of labels) {
      await this.page.getByRole('option', { name: new RegExp(`^${escapeRegExp(name)}`) }).click();
    }
    await this.page.keyboard.press('Escape');
    for (const name of labels) await expect(this.labelsSection).toContainText(name);
  }

  // ------------------------------------------------------------ FR-ISS-03 update + state

  async updateTitle(title: string): Promise<void> {
    await this.editTitleButton.click();
    const input = this.issueHeader.getByRole('textbox');
    await input.fill(title);
    await this.issueHeader.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(this.title).toHaveText(title);
  }

  async updateDescription(description: string): Promise<void> {
    await this.bodyActionsButton.click();
    await this.page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
    const editor = this.body.getByRole('textbox');
    await editor.fill(description);
    await this.body.getByRole('button', { name: /^(Save|Update comment)$/ }).click();
    await expect(editor).toBeHidden();
  }

  async closeIssue(): Promise<void> {
    await this.closeIssueButton.click();
    await expect(this.reopenIssueButton).toBeVisible();
  }

  async reopenIssue(): Promise<void> {
    await this.reopenIssueButton.click();
    await expect(this.closeIssueButton).toBeVisible();
  }

  /** The badge shows one of the "closed" workflow names. Works logged in and logged out. */
  async expectClosedBadge(closedNames: string[]): Promise<void> {
    await expect(this.stateBadge).toHaveText(anyOf(closedNames));
  }

  async expectOpenBadge(closedNames: string[]): Promise<void> {
    await expect(this.stateBadge).toBeVisible();
    await expect(this.stateBadge).not.toHaveText(anyOf(closedNames));
  }

  // ------------------------------------------------------------ FR-ISS-04 comments

  /** Rendered markdown of the issue body or a comment that contains `text`. */
  renderedText(text: string): Locator {
    return this.page.getByTestId('markdown-body').filter({ hasText: text });
  }

  async addComment(text: string): Promise<void> {
    await this.commentInput.fill(text);
    await this.commentButton.click();
    await expect(this.renderedText(text)).toBeVisible();
  }

  /** Edits the comment whose text is `currentText` through its "…" actions menu. */
  async editComment(currentText: string, newText: string): Promise<void> {
    const comment = this.page
      .locator('div')
      .filter({ has: this.renderedText(currentText) })
      .filter({ has: this.page.getByRole('button', { name: /comment actions/i }) })
      .last();
    await comment.getByRole('button', { name: /comment actions/i }).click();
    await this.page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
    const editor = comment.getByRole('textbox');
    await editor.fill(newText);
    await comment.getByRole('button', { name: /^(Save|Update comment)$/ }).click();
    await expect(this.renderedText(newText)).toBeVisible();
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function anyOf(names: string[]): RegExp {
  return new RegExp(`^(${names.map(escapeRegExp).join('|')})$`);
}
