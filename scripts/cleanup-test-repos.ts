/**
 * Sweeps up test repositories left behind by crashed or cancelled runs.
 *
 *   npm run cleanup:repos                 -> DRY RUN: only lists what would be deleted
 *   npm run cleanup:repos -- --confirm    -> actually deletes
 *   npm run cleanup:repos -- --confirm --older-than-minutes=0
 *
 * Only repositories that are (1) owned by the GH_TOKEN user AND (2) named with
 * TEST_REPO_PREFIX AND (3) older than the age limit are touched.
 */
import { request } from '@playwright/test';
import { ApiClient, assertStatus } from '@src/api/ApiClient';
import { createApiContext } from '@src/api/apiContext';
import { RepositoryService, isTestRepositoryName } from '@src/api/services/RepositoryService';
import { UserService } from '@src/api/services/UserService';
import { env } from '@src/config/env';
import { createLogger } from '@src/utils/logger';

const log = createLogger('cleanup');

async function main(): Promise<void> {
  const confirm = process.argv.includes('--confirm');
  const ageArg = process.argv.find((a) => a.startsWith('--older-than-minutes='));
  const minAgeMinutes = ageArg ? Number(ageArg.split('=')[1]) : 60;

  if (!env.githubToken) {
    log.warn('GH_TOKEN not set – nothing to clean up.');
    return;
  }

  const ctx = await createApiContext(request, env.githubToken);

  try {
    const api = new ApiClient(ctx);
    const me = assertStatus(await new UserService(api).getAuthenticatedUser(), 200).body.login;
    const repos = new RepositoryService(api);
    const cutoff = Date.now() - minAgeMinutes * 60_000;

    const candidates: string[] = [];
    for (let page = 1; page <= 10; page++) {
      const { body } = assertStatus(await repos.listOwned(page), 200);
      if (body.length === 0) break;
      for (const repo of body) {
        if (repo.owner.login === me && isTestRepositoryName(repo.name) && Date.parse(repo.created_at) < cutoff) {
          candidates.push(repo.name);
        }
      }
    }

    log.info(`${candidates.length} stale test repositories found for ${me} (prefix "${env.testRepoPrefix}-", older than ${minAgeMinutes} min)`);
    for (const name of candidates) {
      if (!confirm) {
        log.info(`[dry run] would delete ${me}/${name}`);
        continue;
      }
      await repos.deleteTestRepository(me, name, me);
    }
    if (!confirm && candidates.length) log.info('Re-run with --confirm to delete them.');
  } finally {
    await ctx.dispose();
  }
}

main().catch((error: unknown) => {
  log.error('Cleanup failed', String(error));
  process.exit(1);
});
