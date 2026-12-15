import type { PullRequestService } from '@src/api/services/PullRequestService';
import type { GitHubRepository } from '@src/types/github';
import { expect } from './expect';

/**
 * Waits until GitHub reports the expected `mergeable_state` for a pull request
 * ("clean" = may be merged now, "blocked" = protection rules not met, …).
 * GitHub computes it in the background, so this polls instead of sleeping.
 * Merge only after `expectMergeState(…, 'clean')`: never force or bypass a rule.
 */
export async function expectMergeState(
  pulls: PullRequestService,
  repository: Pick<GitHubRepository, 'owner' | 'name'>,
  pullNumber: number,
  state: string,
): Promise<void> {
  await expect
    .poll(async () => (await pulls.waitForMergeability(repository.owner.login, repository.name, pullNumber)).body.mergeable_state, {
      message: `pull request #${pullNumber} should reach mergeable_state "${state}"`,
      intervals: [1_000, 2_000, 5_000],
      timeout: 60_000,
    })
    .toBe(state);
}
