/**
 * Decides which test groups may run, from the credentials that are configured.
 *
 * Prints a yes/no table (never a secret value), and in GitHub Actions writes the
 * booleans to $GITHUB_OUTPUT and the table to the job summary. The workflow only
 * hands a credential to a job when the matching capability is "true", so tests
 * that need MFA, a second reviewer account or special token permissions are not
 * started unless their prerequisites are really in place.
 *
 * Inputs (environment): GH_TOKEN, GH_REVIEWER_TOKEN, GH_USERNAME, GH_PASSWORD,
 * GH_TOTP_SECRET, GH_MFA_REQUIRED, WRITE_TESTS_REQUESTED (true only when a person
 * asked for write tests in a manual run and the repository allows them).
 *
 *   npm run ci:capabilities
 */
import fs from 'node:fs';
import { env } from '@src/config/env';

interface Check {
  name: string;
  enabled: boolean;
  reason: string;
}

interface TokenInfo {
  valid: boolean;
  login?: string;
  /** Classic tokens list their scopes; fine-grained tokens send no X-OAuth-Scopes header. */
  scopes?: string[];
}

async function inspectToken(token: string): Promise<TokenInfo> {
  if (!token) return { valid: false };
  try {
    const response = await fetch(`${env.apiBaseUrl}/user`, {
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': env.apiVersion },
    });
    if (response.status !== 200) return { valid: false };
    const body = (await response.json()) as { login: string };
    const scopeHeader = response.headers.get('x-oauth-scopes');
    return {
      valid: true,
      login: body.login,
      scopes: scopeHeader === null ? undefined : scopeHeader.split(',').map((s) => s.trim()).filter(Boolean),
    };
  } catch {
    return { valid: false };
  }
}

async function main(): Promise<void> {
  const writeRequested = ['true', '1', 'yes'].includes((process.env.WRITE_TESTS_REQUESTED ?? '').toLowerCase());
  const author = await inspectToken(env.githubToken);
  const reviewer = await inspectToken(env.reviewerToken);

  // Write tests create and delete temporary repositories: they need repo + delete_repo.
  const missingScopes = author.scopes ? ['repo', 'delete_repo'].filter((s) => !author.scopes!.includes(s)) : [];
  const apiToken: Check = {
    name: 'api_token',
    enabled: author.valid,
    reason: env.githubToken ? (author.valid ? 'GH_TOKEN is valid' : 'GH_TOKEN was rejected by GitHub') : 'GH_TOKEN not set',
  };
  const writeTests: Check = {
    name: 'write_tests',
    enabled: writeRequested && author.valid && missingScopes.length === 0,
    reason: !writeRequested
      ? 'not requested (manual run with run_write_tests=true and repository variable ALLOW_WRITE_TESTS=true)'
      : !author.valid
        ? 'needs a valid GH_TOKEN'
        : missingScopes.length > 0
          ? `GH_TOKEN lacks scope(s): ${missingScopes.join(', ')}`
          : author.scopes
            ? 'requested; token has repo + delete_repo'
            : 'requested; fine-grained token (scopes cannot be checked: needs Administration, Contents, Issues, Pull requests = write)',
  };
  const reviewerReady: Check = {
    name: 'reviewer',
    enabled: writeTests.enabled && reviewer.valid && reviewer.login?.toLowerCase() !== author.login?.toLowerCase(),
    reason: !env.reviewerToken
      ? 'GH_REVIEWER_TOKEN not set'
      : !reviewer.valid
        ? 'GH_REVIEWER_TOKEN was rejected by GitHub'
        : reviewer.login?.toLowerCase() === author.login?.toLowerCase()
          ? 'GH_REVIEWER_TOKEN belongs to the same account as GH_TOKEN'
          : writeTests.enabled
            ? 'separate reviewer account is valid'
            : 'reviewer tests also need write tests',
  };
  const credentialsSet = env.username.length > 0 && env.password.length > 0;
  const uiLogin: Check = {
    name: 'ui_login',
    enabled: credentialsSet && (!env.mfaRequired || env.totpSecret.length > 0),
    reason: !credentialsSet
      ? 'GH_USERNAME / GH_PASSWORD not set'
      : env.mfaRequired && !env.totpSecret
        ? 'GH_MFA_REQUIRED=true but GH_TOTP_SECRET not set'
        : env.mfaRequired
          ? 'credentials + TOTP secret set'
          : 'credentials set (account without 2FA)',
  };

  const checks = [apiToken, writeTests, reviewerReady, uiLogin];
  const table = [
    '### Test prerequisites',
    '',
    '| Capability | Enabled | Reason |',
    '|------------|---------|--------|',
    ...checks.map((c) => `| ${c.name} | ${c.enabled ? 'yes' : 'no'} | ${c.reason} |`),
    '',
  ].join('\n');

  console.log(table);
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, checks.map((c) => `${c.name}=${c.enabled}`).join('\n') + '\n');
  }
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, table + '\n');
}

void main();
