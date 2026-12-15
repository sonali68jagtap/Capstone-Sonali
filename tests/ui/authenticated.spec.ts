import { test, expect } from '@src/fixtures';
import { env, hasUiCredentials } from '@src/config/env';

// Reuses cookies saved by tests/setup/auth.setup.ts – no login inside the test.
test.describe('Authenticated user', () => {
  test.skip(!hasUiCredentials(), 'GH_USERNAME / GH_PASSWORD not set');
  test.use({ storageState: env.authStatePath });

  test('REQ-UI-040: can open profile settings without being asked to log in', async ({ page }) => {
    await page.goto('/settings/profile', { waitUntil: 'domcontentloaded' });

    await expect(page).toHaveURL(/\/settings\/profile/);
    await expect(page.getByLabel('Username or email address')).toHaveCount(0);
  });
});
