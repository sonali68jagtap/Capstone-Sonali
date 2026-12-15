import { randomBytes } from 'node:crypto';
import { env } from '@src/config/env';
import type { CreateIssueRequest, CreateRepositoryRequest } from '@src/types/github';

/** Short random suffix so parallel workers never collide. */
export function uniqueId(): string {
  return `${Date.now()}-${randomBytes(3).toString('hex')}`;
}

/** Every repository name created by tests goes through here, so it always carries the safety prefix. */
export function testRepoName(label = 'repo'): string {
  return `${env.testRepoPrefix}-${label}-${uniqueId()}`.toLowerCase();
}

export function buildRepository(overrides: Partial<CreateRepositoryRequest> = {}): CreateRepositoryRequest {
  return {
    name: testRepoName(),
    description: 'Temporary repository created by Playwright automation. Safe to delete.',
    private: true,
    auto_init: true,
    has_issues: true,
    ...overrides,
  };
}

export function buildIssue(overrides: Partial<CreateIssueRequest> = {}): CreateIssueRequest {
  return {
    title: `Automation issue ${uniqueId()}`,
    body: 'Created by the Playwright API test suite.',
    ...overrides,
  };
}

/** A username that is syntactically valid but almost certainly does not exist. */
export function nonExistentUsername(): string {
  return `pw-no-user-${randomBytes(6).toString('hex')}`;
}

/** Branch names carry the test prefix so BranchService is allowed to delete them. */
export function testBranchName(label = 'branch'): string {
  return `${env.testRepoPrefix}-${label}-${uniqueId()}`.toLowerCase();
}

/** A unique file path inside a test repository. */
export function testFilePath(label = 'file'): string {
  return `automation/${label}-${uniqueId()}.md`;
}

export function fileContent(label = 'content'): string {
  return `# ${label}\n\nWritten by Playwright API automation at ${new Date().toISOString()}.\n`;
}

/**
 * Prefixed label name (GitHub allows up to 50 characters), created only inside test repositories.
 * The label part is shortened, never the unique suffix, so parallel names cannot collide.
 */
export function testLabelName(label = 'label'): string {
  const id = uniqueId();
  const room = Math.max(1, 50 - env.testRepoPrefix.length - id.length - 2);
  return `${env.testRepoPrefix}-${label.slice(0, room)}-${id}`;
}
