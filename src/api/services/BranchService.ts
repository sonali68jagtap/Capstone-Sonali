import { assertStatus, type ApiClient } from '../ApiClient';
import { assertTestRepository } from './RepositoryService';
import { env } from '@src/config/env';
import type { Branch, BranchProtection, GitRef } from '@src/types/github';

/**
 * Branches – https://docs.github.com/en/rest/branches/branches
 * Git references – https://docs.github.com/en/rest/git/refs
 * Branch protection – https://docs.github.com/en/rest/branches/branch-protection
 */
export class BranchService {
  constructor(private readonly api: ApiClient) {}

  /** GET /repos/{owner}/{repo}/branches (one page) */
  list(owner: string, repo: string, perPage = 30, page?: number) {
    return this.api.get<Branch[]>(`${base(owner, repo)}/branches`, {
      params: { per_page: perPage, ...(page ? { page } : {}) },
    });
  }

  /** GET /repos/{owner}/{repo}/branches, following pagination links. */
  listAll(owner: string, repo: string, perPage = 100, maxPages = 10) {
    return this.api.getAllPages<Branch>(`${base(owner, repo)}/branches`, { params: { per_page: perPage } }, maxPages);
  }

  /** GET /repos/{owner}/{repo}/branches/{branch} */
  get(owner: string, repo: string, branch: string) {
    return this.api.get<Branch>(`${base(owner, repo)}/branches/${encodeURIComponent(branch)}`);
  }

  /**
   * SHA of the commit a branch points at. Throws (ApiError) if the branch cannot be
   * read, so arrange steps fail at the real cause instead of on `undefined` later.
   */
  async getHeadSha(owner: string, repo: string, branch: string): Promise<string> {
    return assertStatus(await this.get(owner, repo, branch), 200).body.commit.sha;
  }

  /** POST /repos/{owner}/{repo}/git/refs – creates branch `refs/heads/{branch}` at `sha`. Not idempotent. */
  async createBranchRef(owner: string, repo: string, branch: string, sha: string) {
    assertTestRepository(repo);
    return this.api.post<GitRef>(`${base(owner, repo)}/git/refs`, { data: { ref: `refs/heads/${branch}`, sha } });
  }

  /**
   * DELETE /repos/{owner}/{repo}/git/refs/heads/{branch}
   * Eligible refs only: a test repository AND a branch carrying the test prefix,
   * so the default branch and real branches can never be deleted.
   */
  async deleteBranchRef(owner: string, repo: string, branch: string) {
    assertTestRepository(repo);
    if (!branch.startsWith(`${env.testRepoPrefix}-`)) {
      throw new Error(`Refusing to delete branch "${branch}": only branches starting with "${env.testRepoPrefix}-" may be deleted.`);
    }
    return this.api.delete<void>(`${base(owner, repo)}/git/refs/heads/${branch.split('/').map(encodeURIComponent).join('/')}`);
  }

  /** GET /repos/{owner}/{repo}/branches/{branch}/protection → 200, or 404 "Branch not protected". */
  getProtection(owner: string, repo: string, branch: string) {
    return this.api.get<BranchProtection>(`${base(owner, repo)}/branches/${encodeURIComponent(branch)}/protection`);
  }

  /**
   * PUT /repos/{owner}/{repo}/branches/{branch}/protection → 200.
   * Requires `approvals` approving reviews before merging and applies the rule to
   * administrators too (enforce_admins), so the repository owner cannot bypass it.
   * Test repositories only: the framework never changes protection on real repositories.
   * Note: GitHub Free supports branch protection on PUBLIC repositories only.
   */
  async requirePullRequestReviews(owner: string, repo: string, branch: string, approvals = 1) {
    assertTestRepository(repo);
    return this.api.put<BranchProtection>(`${base(owner, repo)}/branches/${encodeURIComponent(branch)}/protection`, {
      data: {
        required_status_checks: null,
        enforce_admins: true,
        required_pull_request_reviews: { required_approving_review_count: approvals, dismiss_stale_reviews: false },
        restrictions: null,
      },
    });
  }
}

function base(owner: string, repo: string): string {
  return `repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}
