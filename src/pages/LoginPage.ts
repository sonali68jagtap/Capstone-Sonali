import type { Locator, Page } from '@playwright/test';
import { BasePage } from './BasePage';

export class LoginPage extends BasePage {
  readonly usernameInput: Locator;
  readonly passwordInput: Locator;
  readonly signInButton: Locator;
  readonly errorAlert: Locator;
  readonly otpInput: Locator;

  constructor(page: Page) {
    super(page);
    this.usernameInput = page.getByLabel('Username or email address');
    this.passwordInput = page.getByLabel('Password');
    this.signInButton = page.getByRole('button', { name: 'Sign in', exact: true });
    this.errorAlert = page.getByRole('alert');
    // Authenticator-app code field on /sessions/two-factor/app (label first, id as a fallback).
    this.otpInput = page.getByLabel(/Authentication code/i).or(page.locator('#app_totp')).first();
  }

  async goto() {
    return this.open('/login');
  }

  async login(username: string, password: string): Promise<void> {
    await this.usernameInput.fill(username);
    await this.passwordInput.fill(password);
    await this.signInButton.click();
  }
}
