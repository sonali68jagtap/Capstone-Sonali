import type { ApiClient } from '../ApiClient';
import { assertTestRepository } from './RepositoryService';
import { env } from '@src/config/env';
import type { GitBlob, GitCommit, GitRef, GitTree, GitTreeEntry } from '@src/types/github';

/**
 * Low-level Git database endpoints – https://docs.github.com/en/rest/git
 *
 * They split "create a file" from "commit it", like a local git client:
 *   1. createBlob  – store the file content           POST git/blobs
 *   2. createTree  – place it at a path (the staging)  POST git/trees
 *   3. createCommit – record the tree as a commit      POST git/commits
 *   4. updateBranch – move the branch to that commit   PATCH git/refs/heads/{branch}
 *
 * None of these calls is idempotent. Writes only run against test repositories,
 * and updateBranch only moves prefixed (automation-created) branches, never
 * fast-forwards with force, and never touches the default branch.
 */
export class GitDataService {
  constructor(private readonly api: ApiClient) {}

  /** POST /repos/{owner}/{repo}/git/blobs → 201 */
  async createBlob(owner: string, repo: string, content: string) {
    assertTestRepository(repo);
    return this.api.post<GitBlob>(`${base(owner, repo)}/git/blobs`, { data: { content, encoding: 'utf-8' } });
  }

  /** POST /repos/{owner}/{repo}/git/trees → 201. `baseTree` keeps every file that already exists. */
  async createTree(owner: string, repo: string, baseTree: string, entries: GitTreeEntry[]) {
    assertTestRepository(repo);
    return this.api.post<GitTree>(`${base(owner, repo)}/git/trees`, { data: { base_tree: baseTree, tree: entries } });
  }

  /** GET /repos/{owner}/{repo}/git/commits/{commit_sha} */
  getCommit(owner: string, repo: string, sha: string) {
    return this.api.get<GitCommit>(`${base(owner, repo)}/git/commits/${encodeURIComponent(sha)}`);
  }

  /** POST /repos/{owner}/{repo}/git/commits → 201. The commit is not on any branch until updateBranch. */
  async createCommit(owner: string, repo: string, commit: { message: string; tree: string; parents: string[] }) {
    assertTestRepository(repo);
    return this.api.post<GitCommit>(`${base(owner, repo)}/git/commits`, { data: commit });
  }

  /** PATCH /repos/{owner}/{repo}/git/refs/heads/{branch} → 200 (fast-forward only: force is always false). */
  async updateBranch(owner: string, repo: string, branch: string, sha: string) {
    assertTestRepository(repo);
    if (!branch.startsWith(`${env.testRepoPrefix}-`)) {
      throw new Error(`Refusing to move branch "${branch}": only branches starting with "${env.testRepoPrefix}-" may be updated.`);
    }
    return this.api.patch<GitRef>(`${base(owner, repo)}/git/refs/heads/${branch.split('/').map(encodeURIComponent).join('/')}`, {
      data: { sha, force: false },
    });
  }
}

function base(owner: string, repo: string): string {
  return `repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}
