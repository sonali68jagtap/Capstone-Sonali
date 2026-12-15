import { assertStatus } from '@src/api/ApiClient';
import type { GitHubRepository } from '@src/types/github';
import { createLogger } from '@src/utils/logger';
import { test as uiTest } from './ui.fixtures';

const log = createLogger('WorkflowFixtures');

/** One deleted resource, as reported by WorkflowResources.cleanup(). */
export interface CleanupRecord {
  kind: 'branch' | 'repository';
  name: string;
  /** HTTP status of the DELETE (204 deleted; 404/422 already gone). */
  status: number;
}

/**
 * Registry of everything an end-to-end workflow creates.
 *
 * Register a resource BEFORE creating it, so it is cleaned up even if the
 * workflow fails right after the create call. The workflow calls cleanup()
 * itself as its last step (and asserts the result); if it never gets there,
 * the fixture teardown calls cleanup() instead. Calling it twice is safe.
 *
 * Only automation-created resources can be registered: the services refuse to
 * delete repositories or branches without the TEST_REPO_PREFIX, and repositories
 * not owned by the test account. Issues and pull requests cannot be deleted
 * through the REST API; they are removed together with their repository.
 */
export interface WorkflowResources {
  trackRepository(owner: string, name: string): void;
  trackBranch(repository: GitHubRepository, branch: string): void;
  /** Adds a key/value to the workflow summary attached to the test report. */
  note(key: string, value: unknown): void;
  /** Deletes registered branches, then repositories. Throws if a delete fails. */
  cleanup(): Promise<CleanupRecord[]>;
}

type WorkflowFixtures = {
  workflow: WorkflowResources;
};

export const test = uiTest.extend<WorkflowFixtures>({
  workflow: async ({ branchService, repoService, testAccount }, use, testInfo) => {
    const repositories: Array<{ owner: string; name: string }> = [];
    const branches: Array<{ repository: GitHubRepository; branch: string }> = [];
    const summary: Record<string, unknown> = {};

    const cleanup = async (): Promise<CleanupRecord[]> => {
      const records: CleanupRecord[] = [];
      // Branches first, so each automation branch is removed explicitly before its repository.
      while (branches.length > 0) {
        const { repository, branch } = branches[0]!;
        const result = assertStatus(await branchService.deleteBranchRef(repository.owner.login, repository.name, branch), [204, 404, 422]);
        records.push({ kind: 'branch', name: `${repository.full_name}:${branch}`, status: result.status });
        branches.shift();
      }
      while (repositories.length > 0) {
        const { owner, name } = repositories[0]!;
        // Guarded: prefixed repositories owned by the test account only.
        const result = await repoService.deleteTestRepository(owner, name, testAccount.login);
        records.push({ kind: 'repository', name: `${owner}/${name}`, status: result.status });
        repositories.shift();
      }
      return records;
    };

    await use({
      trackRepository: (owner, name) => repositories.push({ owner, name }),
      trackBranch: (repository, branch) => branches.push({ repository, branch }),
      note: (key, value) => {
        summary[key] = value;
      },
      cleanup,
    });

    // Safety net: the workflow did not reach its cleanup step.
    const leftovers = [...branches.map((b) => `${b.repository.full_name}:${b.branch}`), ...repositories.map((r) => `${r.owner}/${r.name}`)];
    if (leftovers.length > 0) {
      summary.cleanupByTeardown = leftovers;
      await cleanup().catch((e: unknown) =>
        log.error(`Workflow cleanup failed for ${leftovers.join(', ')}. Run "npm run cleanup:repos".`, String(e)),
      );
    }
    await testInfo.attach('workflow-summary.json', { body: JSON.stringify(summary, null, 2), contentType: 'application/json' });
  },
});
