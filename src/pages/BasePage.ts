import { type Locator, type Page, type Response, expect } from '@playwright/test';

/**
 * Parent of every page object. Holds the shared header and a safe `open()` helper.
 * GitHub pages load many third-party assets, so we wait for `domcontentloaded`
 * and then for real elements instead of the full `load` event.
 */
export abstract class BasePage {
  readonly header: Locator;
  readonly searchButton: Locator;
  readonly searchInput: Locator;

  protected constructor(readonly page: Page) {
    this.header = page.getByRole('banner');
    this.searchButton = page.getByRole('button', { name: /Search or jump to/i });
    this.searchInput = page.getByRole('combobox', { name: 'Search or jump to' });
  }

  protected async open(path: string): Promise<Response | null> {
    return this.page.goto(path, { waitUntil: 'domcontentloaded' });
  }

  /** Use the global header search box, like a real user would. */
  async searchFromHeader(term: string): Promise<void> {
    await this.searchButton.click();
    await expect(this.searchInput).toBeVisible();
    await this.searchInput.fill(term);
    await this.searchInput.press('Enter');
    await this.page.waitForURL(/\/search\?/, { waitUntil: 'domcontentloaded' });
  }
}
