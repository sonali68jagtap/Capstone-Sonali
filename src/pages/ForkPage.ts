import { type Locator, type Page, expect } from '@playwright/test';
import { BasePage } from './BasePage';

/** github.com/{owner}/{repo}/fork – FR-REP-05 Fork repository. Requires a logged-in user. */
export class ForkPage extends BasePage {
  readonly nameInput: Locator;
  readonly createForkButton: Locator;

  constructor(page: Page) {
    super(page);
    this.nameInput = page.getByRole('textbox', { name: /Repository name/i });
    this.createForkButton = page.getByRole('button', { name: 'Create fork' });
  }

  async goto(sourceFullName: string) {
    return this.open(`/${sourceFullName}/fork`);
  }

  /**
   * Creates the fork under a custom name. A custom name is required here:
   * it gives the fork the test prefix, so cleanup is allowed to delete it.
   */
  async createFork(owner: string, forkName: string): Promise<void> {
    await expect(this.nameInput).toBeVisible();
    await this.nameInput.fill(forkName);
    await expect(this.createForkButton).toBeEnabled();
    await this.createForkButton.click();
    // Forking runs in the background on GitHub's side, so allow extra time.
    await this.page.waitForURL(new RegExp(`/${owner}/${forkName}/?$`, 'i'), {
      waitUntil: 'domcontentloaded',
      timeout: 60_000,
    });
  }
}
