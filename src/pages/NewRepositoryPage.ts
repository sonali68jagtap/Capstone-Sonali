import { type Locator, type Page, expect } from '@playwright/test';
import { BasePage } from './BasePage';

export type Visibility = 'Public' | 'Private';

export interface NewRepositoryForm {
  name: string;
  description?: string;
  visibility?: Visibility;
}

/** github.com/new – FR-REP-01 Create repository. Requires a logged-in user. */
export class NewRepositoryPage extends BasePage {
  readonly heading: Locator;
  readonly nameInput: Locator;
  readonly descriptionInput: Locator;
  readonly createButton: Locator;
  /** Inline message shown when the name is already used by the account. */
  readonly nameAlreadyExistsMessage: Locator;

  constructor(page: Page) {
    super(page);
    this.heading = page.getByRole('heading', { name: /Create a new repository/i });
    this.nameInput = page.getByRole('textbox', { name: /Repository name/i });
    this.descriptionInput = page.getByRole('textbox', { name: /Description/i });
    this.createButton = page.getByRole('button', { name: 'Create repository' });
    this.nameAlreadyExistsMessage = page.getByText(/already exists on this account/i);
  }

  async goto() {
    const response = await this.open('/new');
    await expect(this.nameInput).toBeVisible();
    return response;
  }

  /**
   * Supports both GitHub layouts: visibility radio buttons (classic)
   * and the "Choose visibility" menu (current). No waits: the form is
   * already visible when this runs, so `count()` reflects the layout.
   */
  async chooseVisibility(visibility: Visibility): Promise<void> {
    const option = new RegExp(`^${visibility}\\b`);
    const radio = this.page.getByRole('radio', { name: option });
    if ((await radio.count()) > 0) {
      await radio.check();
      return;
    }
    await this.page.getByRole('button', { name: /visibility/i }).click();
    await this.page.getByRole('menuitemradio', { name: option }).click();
  }

  async fill(form: NewRepositoryForm): Promise<void> {
    await this.nameInput.fill(form.name);
    if (form.description !== undefined) await this.descriptionInput.fill(form.description);
    if (form.visibility) await this.chooseVisibility(form.visibility);
  }

  /** Fill the form, submit, and wait for the new repository page. */
  async createRepository(owner: string, form: NewRepositoryForm): Promise<void> {
    await this.fill(form);
    await expect(this.createButton).toBeEnabled();
    await this.createButton.click();
    await this.page.waitForURL(new RegExp(`/${owner}/${form.name}/?$`, 'i'), { waitUntil: 'domcontentloaded' });
  }
}
