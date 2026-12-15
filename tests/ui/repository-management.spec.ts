import { test, expect } from '@src/fixtures';
import { canRunUiWriteTests, env } from '@src/config/env';
import { testRepoName } from '@src/utils/dataFactory';
import type { Visibility } from '@src/pages';
import data from '@test-data/repository-management.json';

/**
 * GitHub repository management through the UI (FR-REP-01 … FR-REP-05).
 *
 * ACCOUNT CONFIGURATION REQUIRED – every test here is skipped unless:
 *   - GH_USERNAME / GH_PASSWORD (+ GH_TOTP_SECRET if 2FA) log in a DEDICATED test account
 *   - GH_TOKEN belongs to the SAME account, with repo + delete_repo scopes
 *   - ENABLE_WRITE_TESTS=true
 *
 * Pattern: arrange through the API (fast, reliable), act through the UI,
 * verify in the UI AND through the API. Every repository gets a unique
 * TEST_REPO_PREFIX name and is deleted after the test – only resources
 * created by automation are ever deleted.
 */
test.describe('Repository management (logged-in test account)', () => {
  test.skip(!canRunUiWriteTests(), 'Needs GH_USERNAME, GH_PASSWORD, GH_TOKEN and ENABLE_WRITE_TESTS=true');
  // Creating and deleting real repositories once is enough; repeating it on 3 browsers only adds load on GitHub.
  test.skip(({ browserName }) => browserName !== 'chromium', 'Repository write scenarios run on Chromium only');
  test.use({ storageState: env.authStatePath });

  // ---------------------------------------------------------------- FR-REP-01 Create
  test('FR-REP-01 [TC-01] creates a public repository', { tag: ['@smoke', '@requires-auth'] }, async ({
    newRepoPage,
    repoPage,
    repoService,
    repoTracker,
    testAccount,
  }) => {
    const name = testRepoName('ui-public');
    repoTracker.track(testAccount.login, name);

    await newRepoPage.goto();
    await newRepoPage.createRepository(testAccount.login, { name, visibility: 'Public' });

    await expect(repoPage.page).toHaveTitle(new RegExp(name, 'i'));
    await expect(repoPage.visibilityLabel).toHaveText('Public');
    const created = await repoService.get(testAccount.login, name);
    expect(created).toHaveStatus(200);
    expect(created.body).toMatchObject({ name, private: false });
  });

  test('FR-REP-01 [TC-02] creates a private repository', { tag: '@requires-auth' }, async ({
    newRepoPage,
    repoPage,
    repoService,
    repoTracker,
    testAccount,
  }) => {
    const name = testRepoName('ui-private');
    repoTracker.track(testAccount.login, name);

    await newRepoPage.goto();
    await newRepoPage.createRepository(testAccount.login, { name, visibility: 'Private' });

    await expect(repoPage.visibilityLabel).toHaveText('Private');
    const created = await repoService.get(testAccount.login, name);
    expect(created).toHaveStatus(200);
    expect(created.body.private).toBe(true);
  });

  test('FR-REP-01 [TC-03] requires a repository name', { tag: ['@negative', '@requires-auth'] }, async ({
    newRepoPage,
  }) => {
    await newRepoPage.goto();
    await newRepoPage.descriptionInput.fill(data.descriptions.initial);

    // GitHub either disables the button or rejects the submit; both must leave us on the form.
    if (await newRepoPage.createButton.isEnabled()) await newRepoPage.createButton.click();

    await expect(newRepoPage.page).toHaveURL(/\/new(\?|$)/);
    await expect(newRepoPage.nameInput).toBeVisible();
    await expect(newRepoPage.nameInput).toHaveValue('');
  });

  test('FR-REP-01 [TC-04] rejects a duplicate repository name', { tag: ['@negative', '@requires-auth'] }, async ({
    newRepoPage,
    repoService,
    seedRepository,
    testAccount,
  }) => {
    const existing = await seedRepository();

    await newRepoPage.goto();
    await newRepoPage.nameInput.fill(existing.name);

    await expect(newRepoPage.nameAlreadyExistsMessage).toBeVisible();
    if (await newRepoPage.createButton.isEnabled()) await newRepoPage.createButton.click();
    await expect(newRepoPage.page).toHaveURL(/\/new(\?|$)/);
    // The original repository is untouched.
    const after = await repoService.get(testAccount.login, existing.name);
    expect(after).toHaveStatus(200);
    expect(after.body.id).toBe(existing.id);
  });

  test('FR-REP-01 [TC-05] saves the repository description', { tag: '@requires-auth' }, async ({
    newRepoPage,
    page,
    repoService,
    repoTracker,
    testAccount,
  }) => {
    const name = testRepoName('ui-desc');
    const description = `${data.descriptions.initial} (${name})`;
    repoTracker.track(testAccount.login, name);

    await newRepoPage.goto();
    await newRepoPage.createRepository(testAccount.login, { name, description, visibility: 'Private' });

    // A new empty repository has no About box yet; the owner's repository list shows the description.
    await page.goto(`/${testAccount.login}?tab=repositories&q=${name}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByText(description)).toBeVisible();
    const created = await repoService.get(testAccount.login, name);
    expect(created.body.description).toBe(description);
  });

  // ---------------------------------------------------------------- FR-REP-02 View
  for (const visibility of data.visibilities as Visibility[]) {
    test(`FR-REP-02 [TC-06] shows the "${visibility}" visibility badge`, { tag: '@requires-auth' }, async ({
      repoPage,
      seedRepository,
    }) => {
      const repo = await seedRepository({ private: visibility === 'Private' });

      await repoPage.goto(repo.full_name);

      await expect(repoPage.visibilityLabel).toHaveText(visibility);
    });
  }

  test('FR-REP-02 [TC-07] shows the repository details', { tag: ['@smoke', '@requires-auth'] }, async ({
    repoPage,
    seedRepository,
  }) => {
    const repo = await seedRepository({ description: data.descriptions.initial });

    const response = await repoPage.goto(repo.full_name);

    expect(response?.status()).toBe(200);
    await expect(repoPage.page).toHaveTitle(new RegExp(repo.full_name, 'i'));
    await expect(repoPage.visibilityLabel).toHaveText('Private');
    await expect(repoPage.aboutDescription).toHaveText(data.descriptions.initial);
    await expect(repoPage.codeTab).toBeVisible();
    await expect(repoPage.settingsTab).toBeVisible(); // owner sees Settings
    await expect(repoPage.readme).toContainText(repo.name); // README created by auto_init
  });

  test('FR-REP-02 [TC-09d] gives the test account no admin access to repositories it does not own', {
    tag: ['@negative', '@security', '@requires-auth'],
  }, async ({ repoPage, repoSettingsPage }) => {
    await repoPage.goto(data.repoNotOwnedByTestAccount);
    await expect(repoPage.codeTab).toBeVisible();
    await expect(repoPage.settingsTab).toHaveCount(0);
    await expect(repoPage.editMetadataButton).toHaveCount(0);

    const response = await repoSettingsPage.goto(data.repoNotOwnedByTestAccount);
    expect(response?.status()).toBe(404);
  });

  // ---------------------------------------------------------------- FR-REP-03 Update
  test('FR-REP-03 [TC-08] updates the repository description', { tag: '@requires-auth' }, async ({
    repoPage,
    repoService,
    seedRepository,
  }) => {
    const repo = await seedRepository({ description: data.descriptions.initial });
    const updated = `${data.descriptions.updated} ${Date.now()}`;

    await repoPage.goto(repo.full_name);
    await repoPage.updateDescription(updated);

    await expect(repoPage.aboutDescription).toHaveText(updated);
    const after = await repoService.get(repo.owner.login, repo.name);
    expect(after.body.description).toBe(updated);
  });

  // ---------------------------------------------------------------- FR-REP-04 Delete
  test(
    'FR-REP-04 [TC-11] deletes a dedicated test repository',
    {
      tag: '@requires-auth',
      annotation: {
        type: 'precondition',
        description: 'GitHub may ask for the password again (sudo mode); GH_PASSWORD is used. Passkey-only accounts are not supported.',
      },
    },
    async ({ repoSettingsPage, repoService, seedRepository }) => {
      const repo = await seedRepository(); // created by automation, prefixed – safe to delete

      await repoSettingsPage.goto(repo.full_name);
      await repoSettingsPage.deleteRepository(repo.full_name);

      await expect(repoSettingsPage.deletedMessage).toContainText(repo.full_name);
      expect(await repoService.get(repo.owner.login, repo.name)).toBeGitHubError(404, 'Not Found');
    },
  );

  test('FR-REP-04 [TC-12] makes a deleted repository unavailable', { tag: ['@negative', '@requires-auth'] }, async ({
    repoPage,
    repoService,
    seedRepository,
    testAccount,
  }) => {
    const repo = await seedRepository();
    // Arrange the deletion through the API so this test only checks the outcome.
    await repoService.deleteTestRepository(repo.owner.login, repo.name, testAccount.login);

    const response = await repoPage.goto(repo.full_name);

    expect(response?.status()).toBe(404);
    await expect(repoPage.page).toHaveTitle(/Page not found/);
    await expect(repoPage.codeTab).toHaveCount(0);
    expect(await repoService.get(repo.owner.login, repo.name)).toBeGitHubError(404, 'Not Found');
  });

  // ---------------------------------------------------------------- FR-REP-05 Fork
  test(
    'FR-REP-05 [TC-10] forks an eligible repository',
    {
      tag: '@requires-auth',
      annotation: {
        type: 'precondition',
        description: `The test account must not already own a fork of ${data.forkSource.fullName} (GitHub allows one fork per account).`,
      },
    },
    async ({ forkPage, repoPage, repoService, repoTracker, testAccount }) => {
      const forkName = testRepoName('fork');
      repoTracker.track(testAccount.login, forkName); // the prefixed name makes the fork deletable by cleanup

      await forkPage.goto(data.forkSource.fullName);
      await forkPage.createFork(testAccount.login, forkName);

      await expect(repoPage.forkedFromText).toBeVisible();
      await expect(repoPage.repoLink(data.forkSource.fullName)).toBeVisible();
      const fork = await repoService.get(testAccount.login, forkName);
      expect(fork).toHaveStatus(200);
      expect(fork.body.fork).toBe(true);
      expect(fork.body.parent?.full_name.toLowerCase()).toBe(data.forkSource.fullName.toLowerCase());
    },
  );
});
