import fs from 'node:fs';
import path from 'node:path';
import { TOTP } from 'otpauth';
import { test as setup, expect } from '@playwright/test';
import { env, hasUiCredentials } from '@src/config/env';
import { LoginPage } from '@src/pages';

/**
 * Logs in once through the UI and saves cookies to playwright/.auth/user.json.
 * Authenticated UI tests reuse that file, so they don't log in again.
 * Skipped automatically when GH_USERNAME / GH_PASSWORD are not set.
 */
setup('authenticate test account', async ({ page }) => {
  setup.skip(!hasUiCredentials(), 'GH_USERNAME / GH_PASSWORD not set (or GH_MFA_REQUIRED=true without GH_TOTP_SECRET) – authenticated UI tests will be skipped.');

  const login = new LoginPage(page);
  await login.goto();
  await login.login(env.username, env.password);

  // Wait for GitHub's answer to the sign-in: the account, a 2FA prompt, or an error on /session.
  // (A plain isVisible() check would not wait, and would miss a 2FA prompt that loads a moment later.)
  await page
    .waitForURL((url) => url.pathname !== '/login' && url.pathname !== '/session', { timeout: 20_000 })
    .catch(async () => {
      const error = (await login.errorAlert.first().textContent().catch(() => null))?.trim();
      throw new Error(`Login failed: ${error || 'still on the sign-in page'}. Check GH_USERNAME / GH_PASSWORD.`);
    });

  // Two-factor authentication with an authenticator app.
  if (new URL(page.url()).pathname.startsWith('/sessions/two-factor')) {
    if (!env.totpSecret) {
      throw new Error('GitHub asks for a 2FA code: set GH_TOTP_SECRET (and GH_MFA_REQUIRED=true) for this account.');
    }
    // Accounts with a passkey or security key are asked for that first; switch to the app code.
    if (!page.url().includes('/sessions/two-factor/app')) {
      await page.goto('/sessions/two-factor/app', { waitUntil: 'domcontentloaded' });
    }
    await login.otpInput.fill(new TOTP({ secret: env.totpSecret }).generate()); // GitHub submits after 6 digits
  }

  await expect(page, 'Login did not finish. GitHub may require device verification for this account.').not.toHaveURL(
    /\/(login|session|sessions\/)/,
    { timeout: 20_000 },
  );

  fs.mkdirSync(path.dirname(env.authStatePath), { recursive: true });
  await page.context().storageState({ path: env.authStatePath });
});
