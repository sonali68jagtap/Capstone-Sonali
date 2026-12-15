import { test, expect } from '@src/fixtures';
import repos from '@test-data/repositories.json';

test.describe('Repository page', () => {
  for (const repo of repos.publicRepositories) {
    test(`REQ-UI-020: shows the main sections of ${repo.fullName}`, async ({ repoPage }) => {
      const response = await repoPage.goto(repo.fullName);

      expect(response?.status()).toBe(200);
      await expect(repoPage.page).toHaveTitle(new RegExp(repo.fullName, 'i'));
      await expect(repoPage.codeTab).toBeVisible();
      await expect(repoPage.codeButton).toBeVisible();
      await expect(repoPage.aboutHeading).toBeVisible();
    });
  }

  test('REQ-UI-021: returns a 404 page for an unknown repository', { tag: '@negative' }, async ({ repoPage }) => {
    const { owner, name } = repos.nonExistentRepository;
    const response = await repoPage.goto(`${owner}/${name}`);

    expect(response?.status()).toBe(404);
    await expect(repoPage.page).toHaveTitle(/Page not found/);
  });
});
