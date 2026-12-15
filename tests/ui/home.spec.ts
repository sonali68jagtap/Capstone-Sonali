import { test, expect } from '@src/fixtures';

test.describe('Home page', () => {
  test('REQ-UI-001: loads with the main calls to action', { tag: '@smoke' }, async ({ homePage }) => {
    const response = await homePage.goto();

    expect(response?.status()).toBe(200);
    await expect(homePage.page).toHaveTitle(/GitHub/);
    await expect(homePage.signInLink).toBeVisible();
    await expect(homePage.signUpLink).toBeVisible();
    await expect(homePage.searchButton).toBeVisible();
  });

  test('REQ-UI-002: "Sign in" opens the login page', async ({ homePage, loginPage }) => {
    await homePage.goto();
    await homePage.signInLink.click();

    await expect(homePage.page).toHaveURL(/\/login/);
    await expect(loginPage.usernameInput).toBeVisible();
  });
});
