import { test, expect } from '@src/fixtures';
import data from '@test-data/search.json';

test.describe('Search', () => {
  test('REQ-UI-010: header search box shows repository results', { tag: '@smoke' }, async ({ homePage, searchPage }) => {
    await homePage.goto();
    await homePage.searchFromHeader('playwright');

    await expect(searchPage.page).toHaveURL(/q=playwright/);
    await expect(searchPage.resultsList).toBeVisible();
    await expect(searchPage.resultTitles.first()).toBeVisible();
  });

  for (const { id, query, expectedRepo } of data.repositorySearches) {
    test(`REQ-UI-011: [${id}] results for "${query}" include ${expectedRepo}`, async ({ searchPage }) => {
      await searchPage.goto(query);

      await expect(searchPage.resultLink(expectedRepo)).toBeVisible();
    });
  }

  test('REQ-UI-012: opening a result navigates to the repository', async ({ searchPage, repoPage }) => {
    await searchPage.goto('playwright in:name');
    await searchPage.resultLink('microsoft/playwright').click();

    await expect(repoPage.page).toHaveURL(/\/microsoft\/playwright\/?$/);
    await expect(repoPage.codeTab).toBeVisible();
  });

  test('REQ-UI-013: shows an empty state for a query with no matches', { tag: '@negative' }, async ({ searchPage }) => {
    await searchPage.goto(data.noResultsQuery);

    await expect(searchPage.resultCount).toHaveText('0 results');
    await expect(searchPage.page.getByText('Your search did not match any repositories')).toBeVisible();
    await expect(searchPage.resultsList).toHaveCount(0);
  });
});
