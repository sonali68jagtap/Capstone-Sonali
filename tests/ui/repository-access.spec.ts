import { test, expect } from '@src/fixtures';
import { canRunWriteTests } from '@src/config/env';
import data from '@test-data/repository-management.json';

/**
 * Scenario 9 (and the negative side of FR-REP-05): what a visitor who is NOT logged in can do.
 * Three of these run with no configuration at all; the private-repository check needs a token.
 */
test.describe('Repository access – logged-out visitor', () => {
  test('FR-REP-01 [TC-09a] sends a logged-out visitor to sign in instead of the create form', { tag: '@negative' }, async ({
    page,
  }) => {
    await page.goto('/new', { waitUntil: 'domcontentloaded' });

    await expect(page).toHaveURL(/\/login\?return_to=.*%2Fnew/);
    await expect(page.getByLabel('Username or email address')).toBeVisible();
  });

  test('FR-REP-03 [TC-09b] hides repository settings from a logged-out visitor', { tag: '@negative' }, async ({
    repoSettingsPage,
  }) => {
    const response = await repoSettingsPage.goto(data.repoNotOwnedByTestAccount);

    expect(response?.status()).toBe(404);
    await expect(repoSettingsPage.page).toHaveTitle(/Page not found/);
    await expect(repoSettingsPage.deleteRepositoryButton).toHaveCount(0);
  });

  test('FR-REP-05 [TC-10a] requires sign-in before forking', { tag: '@negative' }, async ({ repoPage, forkPage }) => {
    await repoPage.goto(data.forkSource.fullName);
    await expect(repoPage.page.getByRole('link', { name: 'You must be signed in to fork a repository' })).toBeVisible();

    await forkPage.goto(data.forkSource.fullName);
    await expect(forkPage.page).toHaveURL(/\/login\?return_to=.*%2Ffork/);
    await expect(forkPage.createForkButton).toHaveCount(0);
  });

  test.describe('with a private test repository', () => {
    // Skipping here (not inside the test) stops the seedRepository fixture from running without a token.
    test.skip(!canRunWriteTests(), 'Needs GH_TOKEN and ENABLE_WRITE_TESTS=true');

    test(
      'FR-REP-02 [TC-09c] hides a private test repository from a logged-out visitor',
      {
        tag: ['@negative', '@security', '@requires-token'],
        annotation: { type: 'precondition', description: 'GH_TOKEN and ENABLE_WRITE_TESTS=true (creates a private test repository)' },
      },
      async ({ seedRepository, repoPage }) => {
        const repo = await seedRepository({ private: true });

        // The default `page` has no login, so it sees what any stranger would see.
        const response = await repoPage.goto(repo.full_name);

        expect(response?.status()).toBe(404);
        await expect(repoPage.page).toHaveTitle(/Page not found/);
        await expect(repoPage.visibilityLabel).toHaveCount(0);
      },
    );
  });
});
