import { type Locator, type Page, expect } from '@playwright/test';
import { assertTestRepository } from '@src/api/services/RepositoryService';
import { env } from '@src/config/env';
import { BasePage } from './BasePage';

/** github.com/{owner}/{repo}/settings – FR-REP-04 Delete repository. Requires admin access. */
export class RepositorySettingsPage extends BasePage {
  readonly deleteRepositoryButton: Locator;
  readonly deleteDialog: Locator;
  readonly deletedMessage: Locator;
  /** GitHub "sudo mode": asks for the password again before dangerous actions. */
  readonly confirmAccessHeading: Locator;

  constructor(page: Page) {
    super(page);
    this.deleteRepositoryButton = page.getByRole('button', { name: 'Delete this repository' });
    this.deleteDialog = page.getByRole('dialog');
    this.deletedMessage = page.getByText(/was successfully deleted/i);
    this.confirmAccessHeading = page.getByRole('heading', { name: /Confirm access/i });
  }

  async goto(fullName: string) {
    return this.open(`/${fullName}/settings`);
  }

  /**
   * Walks GitHub's three-step delete dialog:
   * "I want to delete this repository" -> "I have read and understand these effects"
   * -> type "owner/repo" -> "Delete this repository".
   * Handles the password re-confirmation (sudo mode) if GitHub asks for it.
   */
  async deleteRepository(fullName: string): Promise<void> {
    // Same guard as the API: only prefixed, automation-created repositories may be deleted.
    assertTestRepository(fullName.split('/').pop() ?? '');
    await this.deleteRepositoryButton.click();
    await this.deleteDialog.getByRole('button', { name: 'I want to delete this repository' }).click();
    await this.deleteDialog.getByRole('button', { name: 'I have read and understand these effects' }).click();
    await this.deleteDialog.getByRole('textbox').fill(fullName);
    await this.deleteDialog.getByRole('button', { name: 'Delete this repository' }).click();

    // Either the success message appears, or GitHub asks for the password first.
    await expect(this.deletedMessage.or(this.confirmAccessHeading)).toBeVisible({ timeout: 30_000 });
    if (await this.confirmAccessHeading.isVisible()) {
      await this.page.getByLabel('Password').fill(env.password);
      await this.page.getByRole('button', { name: 'Confirm' }).click();
      await expect(this.deletedMessage).toBeVisible({ timeout: 30_000 });
    }
  }
}
