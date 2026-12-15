import path from 'node:path';
import dotenv from 'dotenv';

// Load `.env` from the project root (does nothing in CI where vars come from secrets).
dotenv.config({ path: path.resolve(__dirname, '../../.env'), quiet: true });

function read(name: string, fallback = ''): string {
  return (process.env[name] ?? fallback).trim();
}

function readBool(name: string, fallback = false): boolean {
  const value = read(name);
  return value === '' ? fallback : ['true', '1', 'yes'].includes(value.toLowerCase());
}

function readInt(name: string, fallback: number): number {
  const value = read(name);
  if (value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`Environment variable ${name} must be a whole number >= 0, got "${value}"`);
  }
  return parsed;
}

function readUrl(name: string, fallback: string): string {
  const value = read(name, fallback).replace(/\/+$/, '');
  try {
    new URL(value);
  } catch {
    throw new Error(`Environment variable ${name} is not a valid URL: "${value}"`);
  }
  return value;
}

/**
 * Typed, validated access to every environment variable the framework uses.
 * Import `env` instead of reading `process.env` directly anywhere else.
 */
export const env = Object.freeze({
  isCI: readBool('CI'),
  baseUrl: readUrl('BASE_URL', 'https://github.com'),
  apiBaseUrl: readUrl('API_BASE_URL', 'https://api.github.com'),
  apiVersion: read('API_VERSION', '2022-11-28'),

  githubToken: read('GH_TOKEN'),
  /** Token of a second test account that reviews pull requests (an author cannot approve their own PR). */
  reviewerToken: read('GH_REVIEWER_TOKEN'),
  enableWriteTests: readBool('ENABLE_WRITE_TESTS'),
  /**
   * Minimum gap between two POST/PATCH/PUT/DELETE requests while write tests run.
   * GitHub allows about 500 content-creating requests per hour (secondary rate limit);
   * 8000 ms keeps a run under 450 per hour, also when runs follow each other.
   */
  writeIntervalMs: readInt('WRITE_INTERVAL_MS', 8000),
  testRepoPrefix: read('TEST_REPO_PREFIX', 'pw-autotest'),

  username: read('GH_USERNAME'),
  password: read('GH_PASSWORD'),
  totpSecret: read('GH_TOTP_SECRET'),
  /** Set true when the UI test account has two-factor authentication: UI login then also needs GH_TOTP_SECRET. */
  mfaRequired: readBool('GH_MFA_REQUIRED'),

  /** Set to "chrome" to run the chromium project on installed Google Chrome (e.g. on macOS 12). */
  chromiumChannel: read('CHROMIUM_CHANNEL'),
  /** Keep a video of failed browser tests. Needs Playwright's ffmpeg (see README for macOS 12). */
  recordVideo: readBool('RECORD_VIDEO', true),
  /**
   * Retries per failed test. Traces are recorded on the first retry, so keep this >= 1
   * to get a trace for every failure. Default: 2 in CI, 1 locally.
   */
  retries: readInt('RETRIES', readBool('CI') ? 2 : 1),
  logLevel: read('LOG_LEVEL', 'info'),
  authStatePath: path.resolve(__dirname, '../../playwright/.auth/user.json'),
});

export const hasToken = (): boolean => env.githubToken.length > 0;
export const canRunWriteTests = (): boolean => hasToken() && env.enableWriteTests;
/**
 * A UI login is possible: username and password are set, and when the account uses
 * two-factor authentication (GH_MFA_REQUIRED=true) the TOTP secret is set too.
 * Without it, every logged-in UI test is skipped instead of failing at the 2FA prompt.
 */
export const hasUiCredentials = (): boolean =>
  env.username.length > 0 && env.password.length > 0 && (!env.mfaRequired || env.totpSecret.length > 0);
/** UI tests that change data need a UI login AND a token (used to arrange, verify and clean up). */
export const canRunUiWriteTests = (): boolean => hasUiCredentials() && canRunWriteTests();
/** Approve / request-changes tests need a second account besides the token owner. */
export const canRunReviewerTests = (): boolean => canRunWriteTests() && env.reviewerToken.length > 0;

if (env.testRepoPrefix.length < 4) {
  throw new Error('TEST_REPO_PREFIX must be at least 4 characters so cleanup can never match real repositories.');
}
