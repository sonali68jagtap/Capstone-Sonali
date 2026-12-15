import { defineConfig, devices } from '@playwright/test';
import { env } from './src/config/env';

/** Desktop Chrome settings; optionally on the locally installed Chrome (CHROMIUM_CHANNEL=chrome). */
const chromium = {
  ...devices['Desktop Chrome'],
  ...(env.chromiumChannel ? { channel: env.chromiumChannel } : {}),
};

/**
 * Central Playwright configuration.
 * Docs: https://playwright.dev/docs/test-configuration
 *
 * Reporting (every run):
 *   playwright-report/          HTML report: status, duration, steps, errors, screenshots, video, trace
 *   allure-results/             Allure results  → `npm run report:allure` builds allure-report/
 *   test-results/junit.xml      JUnit XML for CI tools
 *   test-results/results.json   Playwright JSON (full machine-readable results)
 *   test-results/summary.md     Requirement IDs, status, duration and first error per test
 *   test-results/<test>/        Failure evidence: screenshot, video, trace.zip
 */
export default defineConfig({
  testDir: './tests',
  outputDir: 'test-results',
  fullyParallel: true, // tests inside a file also run in parallel
  forbidOnly: env.isCI, // fail CI if someone left `test.only` in the code
  retries: env.enableWriteTests ? 0 : env.retries, // traces are captured on the first retry
  workers: env.enableWriteTests ? 1 : env.isCI ? 2 : undefined, // undefined = half of the CPU cores locally
  timeout: env.enableWriteTests ? 300_000 : 60_000, // writes are spaced (WRITE_INTERVAL_MS)
  expect: { timeout: 10_000 },
  reportSlowTests: { max: 10, threshold: 60_000 },

  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['junit', { outputFile: 'test-results/junit.xml' }],
    ['json', { outputFile: 'test-results/results.json' }],
    ['./src/reporters/summary-reporter.ts', { outputDir: 'test-results' }],
    [
      'allure-playwright',
      {
        resultsDir: 'allure-results',
        detail: true,
        suiteTitle: true,
        environmentInfo: {
          BASE_URL: env.baseUrl,
          API_BASE_URL: env.apiBaseUrl,
          NODE_VERSION: process.version,
          OS: `${process.platform} ${process.arch}`,
          CI: String(env.isCI),
          RETRIES: String(env.retries),
        },
        // Groups failures on the Allure "Categories" tab.
        categories: [
          { name: 'GitHub rate limit', messageRegex: '.*(rate limit|RateLimit|secondary rate).*' },
          { name: 'Timeouts', messageRegex: '.*(Timeout|timed out|exceeded).*' },
          { name: 'Assertion failures', matchedStatuses: ['failed'] },
          { name: 'Broken tests (errors outside assertions)', matchedStatuses: ['broken'] },
        ],
      },
    ],
    // CI only: annotations on the run page, and a blob report per job that the
    // workflow merges into one HTML report (BLOB_REPORT_NAME keeps file names unique).
    ...(env.isCI
      ? ([['github'], ['blob', { outputDir: 'blob-report', fileName: `${process.env.BLOB_REPORT_NAME ?? 'report'}.zip` }]] as const)
      : []),
  ],

  use: {
    baseURL: env.baseUrl,
    screenshot: { mode: 'only-on-failure', fullPage: true },
    trace: 'on-first-retry',
    video: env.recordVideo ? 'retain-on-failure' : 'off',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    locale: 'en-US',
    timezoneId: 'UTC',
  },

  projects: [
    // 1) Optional UI login. Saves cookies to playwright/.auth/user.json
    { name: 'setup', testMatch: /.*\.setup\.ts/, use: chromium },

    // 2) REST API tests – no browser needed, run once (not per browser)
    {
      name: 'api',
      testDir: './tests/api',
      timeout: 120_000, // leaves room to wait out a short GitHub rate-limit window
      use: { baseURL: env.apiBaseUrl },
    },

    // 3) End-to-end business workflows (API + logged-out UI checks). Chromium only.
    {
      name: 'e2e',
      testDir: './tests/e2e',
      timeout: 300_000, // one long workflow: ~45 API calls, mergeability polling, page loads
      use: chromium,
    },

    // 4) UI tests on all three browser engines
    {
      name: 'chromium',
      testDir: './tests/ui',
      use: chromium,
      dependencies: ['setup'],
    },
    {
      name: 'firefox',
      testDir: './tests/ui',
      use: { ...devices['Desktop Firefox'] },
      dependencies: ['setup'],
    },
    {
      name: 'webkit',
      testDir: './tests/ui',
      use: { ...devices['Desktop Safari'] },
      dependencies: ['setup'],
    },
  ],
});
