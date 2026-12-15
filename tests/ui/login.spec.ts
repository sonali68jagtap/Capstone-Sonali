import { test, expect } from '@src/fixtures';
import { nonExistentUsername } from '@src/utils/dataFactory';

test.describe('Login page', () => {
  test('REQ-UI-030: shows the sign-in form', { tag: '@smoke' }, async ({ loginPage }) => {
    await loginPage.goto();

    await expect(loginPage.usernameInput).toBeVisible();
    await expect(loginPage.passwordInput).toBeVisible();
    await expect(loginPage.signInButton).toBeEnabled();
  });

  test('REQ-UI-031: rejects invalid credentials', { tag: '@negative' }, async ({ loginPage, browserName }) => {
    // Run once only: repeated failed logins can trigger GitHub's abuse protection.
    test.skip(browserName !== 'chromium', 'Runs on Chromium only to limit failed login attempts');

    await loginPage.goto();
    await loginPage.login(nonExistentUsername(), 'definitely-not-the-password');

    await expect(loginPage.errorAlert).toContainText('Incorrect username or password.');
  });

  test('REQ-UI-032: blocks submission when fields are empty', { tag: '@negative' }, async ({ loginPage }) => {
    await loginPage.goto();
    await loginPage.signInButton.click();

    await expect(loginPage.page).toHaveURL(/\/login/);
    const missing = await loginPage.usernameInput.evaluate((el: HTMLInputElement) => el.validity.valueMissing);
    expect(missing).toBe(true);
  });
});
