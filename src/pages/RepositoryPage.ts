import { type Locator, type Page, expect } from '@playwright/test';
import { BasePage } from './BasePage';

export class RepositoryPage extends BasePage {
  readonly repoNav: Locator;
  readonly codeTab: Locator;
  readonly issuesTab: Locator;
  readonly pullRequestsTab: Locator;
  readonly settingsTab: Locator;
  readonly codeButton: Locator;
  /** "Public" / "Private" badge next to the repository name. */
  readonly visibilityLabel: Locator;
  readonly aboutHeading: Locator;
  /** Description paragraph in the About sidebar. */
  readonly aboutDescription: Locator;
  /** Gear icon in the About sidebar (only shown to users who can edit the repository). */
  readonly editMetadataButton: Locator;
  readonly readme: Locator;
  /** "forked from <owner>/<repo>" line under the name of a fork. */
  readonly forkedFromText: Locator;

  constructor(page: Page) {
    super(page);
    this.repoNav = page.getByRole('navigation', { name: 'Repository' }).first();
    this.codeTab = this.repoNav.getByRole('link', { name: /^Code/ });
    this.issuesTab = this.repoNav.getByRole('link', { name: /^Issues/ });
    this.pullRequestsTab = this.repoNav.getByRole('link', { name: /^Pull requests/ });
    this.settingsTab = this.repoNav.getByRole('link', { name: /^Settings/ });
    this.codeButton = page.getByRole('button', { name: 'Code', exact: true });
    this.visibilityLabel = page.getByTestId('repo-visibility-label');
    this.aboutHeading = page.getByRole('heading', { name: 'About', exact: true });
    // Innermost element that contains the About heading, then its first paragraph.
    this.aboutDescription = page.locator('div').filter({ has: this.aboutHeading }).last().locator('p').first();
    this.editMetadataButton = page.getByRole('button', { name: 'Edit repository metadata' });
    this.readme = page.locator('article.markdown-body').first();
    this.forkedFromText = page.getByText(/forked from/i).first();
  }

  async goto(fullName: string) {
    return this.open(`/${fullName}`);
  }

  /** Link to another repository shown on the page, e.g. the parent of a fork. */
  repoLink(fullName: string): Locator {
    return this.page.locator(`a[href="/${fullName}" i]`).first();
  }

  /** FR-REP-03: edit the description through the About sidebar dialog. */
  async updateDescription(description: string): Promise<void> {
    await this.editMetadataButton.click();
    const dialog = this.page.getByRole('dialog');
    const field = dialog.getByRole('textbox', { name: 'Description' });
    await expect(field).toBeVisible();
    await field.fill(description);
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(dialog).toBeHidden();
  }
}
