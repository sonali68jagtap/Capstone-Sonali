import type { Locator, Page } from '@playwright/test';
import { BasePage } from './BasePage';

export type SearchType = 'repositories' | 'issues' | 'users' | 'topics';

export class SearchResultsPage extends BasePage {
  readonly resultsList: Locator;
  readonly resultTitles: Locator;
  readonly resultCount: Locator;

  constructor(page: Page) {
    super(page);
    this.resultsList = page.getByTestId('results-list');
    this.resultTitles = this.resultsList.getByRole('heading', { level: 3 });
    this.resultCount = page.getByRole('heading', { level: 2, name: /results?$/ });
  }

  async goto(query: string, type: SearchType = 'repositories') {
    const params = new URLSearchParams({ q: query, type });
    return this.open(`/search?${params.toString()}`);
  }

  /** Link to a repository inside the results, e.g. "microsoft/playwright". */
  resultLink(fullName: string): Locator {
    return this.resultsList.locator(`a[href="/${fullName}" i]`).first();
  }
}
