# Zensar Capstone – Playwright Automation

End-to-end test automation framework built with [Playwright](https://playwright.dev/) for the Zensar Capstone project.

---

## Table of Contents

- [Tech Stack](#tech-stack)
- [Prerequisites](#prerequisites)
- [Getting Started](#getting-started)
- [Project Structure](#project-structure)
- [Running Tests](#running-tests)
- [Test Reports](#test-reports)
- [Environment Configuration](#environment-configuration)
- [Writing Tests](#writing-tests)
- [Git Workflow](#git-workflow)
- [Troubleshooting](#troubleshooting)

---

## Tech Stack

| Tool | Purpose |
|------|---------|
| Playwright | Browser automation and test runner |
| TypeScript / JavaScript | Test language |
| Node.js | Runtime |
| Page Object Model (POM) | Test design pattern |
| HTML Reporter | Test reports |

---

## Prerequisites

Make sure the following are installed:

- **Node.js** 18 or later → check with `node -v`
- **npm** → check with `npm -v`
- **Git** → check with `git --version`
- An **SSH key** added to your GitLab account

---

## Getting Started

### 1. Clone the repository

```bash
git clone git@gitlab.com:playwright-automaations/zensar-capstone.git
cd zensar-capstone
```

### 2. Install dependencies

```bash
npm install
```

### 3. Install Playwright browsers

```bash
npx playwright install
```

On Linux, also install system dependencies:

```bash
npx playwright install --with-deps
```

### 4. Set up environment variables

```bash
cp .env.example .env
```

Then open `.env` and fill in the required values (see [Environment Configuration](#environment-configuration)).

---

## Project Structure

```
zensar-capstone/
├── tests/                  # Test specs (*.spec.ts)
├── pages/                  # Page Object classes
├── fixtures/               # Custom fixtures and test setup
├── test-data/              # Test data files (JSON, CSV)
├── utils/                  # Helper functions
├── playwright-report/      # Generated HTML reports (git-ignored)
├── test-results/           # Screenshots, videos, traces (git-ignored)
├── playwright.config.ts    # Playwright configuration
├── package.json
├── .env.example            # Sample environment variables
├── .gitignore
└── README.md
```

---

## Running Tests

| Command | Description |
|---------|-------------|
| `npx playwright test` | Run all tests (headless) |
| `npx playwright test --headed` | Run with the browser visible |
| `npx playwright test --ui` | Open interactive UI mode |
| `npx playwright test tests/login.spec.ts` | Run a single test file |
| `npx playwright test -g "login"` | Run tests whose title matches "login" |
| `npx playwright test --project=chromium` | Run on one browser only |
| `npx playwright test --debug` | Run step-by-step with Playwright Inspector |
| `npx playwright codegen <url>` | Record actions and generate test code |

### Run on specific browsers

```bash
npx playwright test --project=chromium
npx playwright test --project=firefox
npx playwright test --project=webkit
```

---

## Test Reports

After a test run, open the HTML report:

```bash
npx playwright show-report
```

View a trace file for a failed test:

```bash
npx playwright show-trace test-results/<test-folder>/trace.zip
```

Screenshots, videos and traces of failed tests are saved in `test-results/`.

---

## Environment Configuration

Environment-specific values are stored in a `.env` file, which is **never committed** to Git.

Example `.env.example`:

```env
BASE_URL=https://your-application-url.com
TEST_USERNAME=
TEST_PASSWORD=
```

> ⚠️ Never commit real credentials. Keep `.env` listed in `.gitignore`.

---

## Writing Tests

Tests follow the **Page Object Model**: page locators and actions live in `pages/`, and test logic lives in `tests/`.

**Page object — `pages/LoginPage.ts`**

```ts
import { Page, Locator } from '@playwright/test';

export class LoginPage {
  readonly page: Page;
  readonly usernameInput: Locator;
  readonly passwordInput: Locator;
  readonly loginButton: Locator;

  constructor(page: Page) {
    this.page = page;
    this.usernameInput = page.getByLabel('Username');
    this.passwordInput = page.getByLabel('Password');
    this.loginButton = page.getByRole('button', { name: 'Login' });
  }

  async goto() {
    await this.page.goto('/login');
  }

  async login(username: string, password: string) {
    await this.usernameInput.fill(username);
    await this.passwordInput.fill(password);
    await this.loginButton.click();
  }
}
```

**Test — `tests/login.spec.ts`**

```ts
import { test, expect } from '@playwright/test';
import { LoginPage } from '../pages/LoginPage';

test('user can log in with valid credentials', async ({ page }) => {
  const loginPage = new LoginPage(page);
  await loginPage.goto();
  await loginPage.login(process.env.TEST_USERNAME!, process.env.TEST_PASSWORD!);
  await expect(page).toHaveURL(/dashboard/);
});
```

### Best practices

- Prefer user-facing locators: `getByRole`, `getByLabel`, `getByText`, `getByTestId`
- Avoid hard waits (`waitForTimeout`); use web-first assertions like `expect(...).toBeVisible()`
- Keep each test independent; don't rely on the order tests run in
- Use clear, descriptive test names
- Keep test data in `test-data/`, not hardcoded in tests

---

## Git Workflow

```bash
git pull                              # Get latest changes
git checkout -b feature/<name>        # Create a feature branch
git add .                             # Stage changes
git commit -m "Add login tests"       # Commit with a clear message
git push -u origin feature/<name>     # Push the branch
```

Then open a **Merge Request** on GitLab for review.

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| `Executable doesn't exist` / browser not found | Run `npx playwright install` |
| `Permission denied (publickey)` when cloning | Add your SSH key to GitLab and run `ssh-add ~/.ssh/id_ed25519` |
| Tests time out | Check `BASE_URL` in `.env` and that the application is reachable |
| `Cannot find module` | Run `npm install` again |
| Flaky tests | Use the trace viewer to inspect the failure: `npx playwright show-trace` |

---

## Useful Links

- [Playwright Documentation](https://playwright.dev/docs/intro)
- [Playwright Locators](https://playwright.dev/docs/locators)
- [Playwright Best Practices](https://playwright.dev/docs/best-practices)
