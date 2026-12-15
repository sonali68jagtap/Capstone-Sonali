import type { ApiClient } from '../ApiClient';
import { assertTestRepository } from './RepositoryService';
import type {
  CreatePullRequest,
  IssueComment,
  MergeResult,
  PullRequest,
  PullRequestFile,
  PullRequestReview,
  ReviewComment,
  ReviewEvent,
  UpdatePullRequest,
} from '@src/types/github';

export interface ListPullsOptions {
  state?: 'open' | 'closed' | 'all';
  perPage?: number;
  page?: number;
}

export interface MergeOptions {
  merge_method?: 'merge' | 'squash' | 'rebase';
  /** Head SHA the PR must still have; GitHub answers 409 if it moved. */
  sha?: string;
  commit_title?: string;
}

export interface ReviewCommentInput {
  body: string;
  /** Head commit the comment refers to. */
  commit_id: string;
  path: string;
  /** Line in the new version of the file. */
  line: number;
  side?: 'LEFT' | 'RIGHT';
}

/**
 * Pull requests through the GitHub REST API.
 *
 *   Pulls          https://docs.github.com/en/rest/pulls/pulls
 *   Reviews        https://docs.github.com/en/rest/pulls/reviews
 *   Review comments https://docs.github.com/en/rest/pulls/comments
 *   Reviewers      https://docs.github.com/en/rest/pulls/review-requests
 *   Conversation comments use the Issues API (every pull request is also an issue):
 *                  https://docs.github.com/en/rest/issues/comments
 *
 * Writes only run against test repositories. Nothing here bypasses branch
 * protection: merge() simply asks GitHub, and GitHub enforces the rules.
 */
export class PullRequestService {
  constructor(private readonly api: ApiClient) {}

  // ------------------------------------------------------------------ pull requests

  /** GET /repos/{owner}/{repo}/pulls (one page) */
  list(owner: string, repo: string, options: ListPullsOptions = {}) {
    return this.api.get<PullRequest[]>(`${base(owner, repo)}/pulls`, { params: listParams(options) });
  }

  /** GET /repos/{owner}/{repo}/pulls, following pagination links. */
  listAll(owner: string, repo: string, options: ListPullsOptions = {}, maxPages = 10) {
    return this.api.getAllPages<PullRequest>(`${base(owner, repo)}/pulls`, { params: listParams(options) }, maxPages);
  }

  /** GET /repos/{owner}/{repo}/pulls/{pull_number} */
  get(owner: string, repo: string, pullNumber: number) {
    return this.api.get<PullRequest>(pullPath(owner, repo, pullNumber));
  }

  /** POST /repos/{owner}/{repo}/pulls → 201. Not idempotent; a second PR for the same head returns 422. */
  async create(owner: string, repo: string, payload: CreatePullRequest) {
    assertTestRepository(repo);
    return this.api.post<PullRequest>(`${base(owner, repo)}/pulls`, { data: payload });
  }

  /** PATCH /repos/{owner}/{repo}/pulls/{pull_number} → 200 */
  async update(owner: string, repo: string, pullNumber: number, payload: UpdatePullRequest) {
    assertTestRepository(repo);
    return this.api.patch<PullRequest>(pullPath(owner, repo, pullNumber), { data: payload });
  }

  /** Close without merging. */
  close(owner: string, repo: string, pullNumber: number) {
    return this.update(owner, repo, pullNumber, { state: 'closed' });
  }

  /** Reopen a closed, unmerged pull request. GitHub answers 422 if its head branch is gone. */
  reopen(owner: string, repo: string, pullNumber: number) {
    return this.update(owner, repo, pullNumber, { state: 'open' });
  }

  /** GET /repos/{owner}/{repo}/pulls/{pull_number}/files */
  listFiles(owner: string, repo: string, pullNumber: number, perPage = 30) {
    return this.api.get<PullRequestFile[]>(`${pullPath(owner, repo, pullNumber)}/files`, { params: { per_page: perPage } });
  }

  /**
   * GitHub computes `mergeable` and `mergeable_state` in the background, so the
   * first GET after a change often returns null / "unknown". Re-reads the pull
   * request (with growing pauses, max ~60 s) until both are known.
   */
  async waitForMergeability(owner: string, repo: string, pullNumber: number, timeoutMs = 60_000) {
    const deadline = Date.now() + timeoutMs;
    for (let delay = 1_000; ; delay = Math.min(delay * 2, 5_000)) {
      const result = await this.get(owner, repo, pullNumber);
      const known = result.body.mergeable !== null && result.body.mergeable_state !== 'unknown';
      if (result.status !== 200 || known || Date.now() + delay > deadline) return result;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  // ------------------------------------------------------------------ merge

  /** PUT /repos/{owner}/{repo}/pulls/{pull_number}/merge → 200; 405 when branch protection or state forbids it. */
  async merge(owner: string, repo: string, pullNumber: number, options: MergeOptions = {}) {
    assertTestRepository(repo);
    return this.api.put<MergeResult>(`${pullPath(owner, repo, pullNumber)}/merge`, { data: options });
  }

  /** GET /repos/{owner}/{repo}/pulls/{pull_number}/merge → 204 if merged, 404 if not. */
  checkMerged(owner: string, repo: string, pullNumber: number) {
    return this.api.get<void>(`${pullPath(owner, repo, pullNumber)}/merge`);
  }

  // ------------------------------------------------------------------ comments

  /** POST /repos/{owner}/{repo}/issues/{issue_number}/comments – a comment in the PR conversation. Not idempotent. */
  async addConversationComment(owner: string, repo: string, pullNumber: number, body: string) {
    assertTestRepository(repo);
    return this.api.post<IssueComment>(`${base(owner, repo)}/issues/${pullNumber}/comments`, { data: { body } });
  }

  /** GET /repos/{owner}/{repo}/issues/{issue_number}/comments */
  listConversationComments(owner: string, repo: string, pullNumber: number) {
    return this.api.get<IssueComment[]>(`${base(owner, repo)}/issues/${pullNumber}/comments`);
  }

  /** POST /repos/{owner}/{repo}/pulls/{pull_number}/comments – a comment on one line of the diff. */
  async addReviewComment(owner: string, repo: string, pullNumber: number, comment: ReviewCommentInput) {
    assertTestRepository(repo);
    return this.api.post<ReviewComment>(`${pullPath(owner, repo, pullNumber)}/comments`, {
      data: { side: 'RIGHT', ...comment },
    });
  }

  /** GET /repos/{owner}/{repo}/pulls/{pull_number}/comments */
  listReviewComments(owner: string, repo: string, pullNumber: number) {
    return this.api.get<ReviewComment[]>(`${pullPath(owner, repo, pullNumber)}/comments`);
  }

  // ------------------------------------------------------------------ reviews

  /** POST /repos/{owner}/{repo}/pulls/{pull_number}/requested_reviewers → 201 */
  async requestReviewers(owner: string, repo: string, pullNumber: number, reviewers: string[]) {
    assertTestRepository(repo);
    return this.api.post<PullRequest>(`${pullPath(owner, repo, pullNumber)}/requested_reviewers`, {
      data: { reviewers },
    });
  }

  /**
   * POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews → 200.
   * GitHub answers 422 when the author tries to APPROVE or REQUEST_CHANGES on
   * their own pull request; only COMMENT is allowed for the author.
   * `commitId` pins the review to the head the reviewer actually looked at.
   */
  async submitReview(owner: string, repo: string, pullNumber: number, event: ReviewEvent, body: string, commitId?: string) {
    assertTestRepository(repo);
    return this.api.post<PullRequestReview>(`${pullPath(owner, repo, pullNumber)}/reviews`, {
      data: { event, body, ...(commitId ? { commit_id: commitId } : {}) },
    });
  }

  /** GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews */
  listReviews(owner: string, repo: string, pullNumber: number) {
    return this.api.get<PullRequestReview[]>(`${pullPath(owner, repo, pullNumber)}/reviews`);
  }
}

function listParams({ state = 'open', perPage = 30, page }: ListPullsOptions) {
  return { state, per_page: perPage, ...(page ? { page } : {}) };
}

function base(owner: string, repo: string): string {
  return `repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

function pullPath(owner: string, repo: string, pullNumber: number): string {
  return `${base(owner, repo)}/pulls/${pullNumber}`;
}
