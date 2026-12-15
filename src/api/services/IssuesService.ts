import type { ApiClient } from '../ApiClient';
import { assertTestRepository } from './RepositoryService';
import type {
  CreateIssueRequest,
  GitHubIssue,
  IssueComment,
  IssueLabel,
  UpdateIssueRequest,
} from '@src/types/github';

export interface ListIssuesOptions {
  state?: 'open' | 'closed' | 'all';
  /** Comma-separated label names, e.g. "bug,ui". */
  labels?: string;
  /** A login, "none" or "*". */
  assignee?: string;
  perPage?: number;
  page?: number;
}

/**
 * Issue management through the GitHub REST API (FR-ISS-01 … FR-ISS-04).
 *
 * Endpoints used (all documented):
 *   Issues    https://docs.github.com/en/rest/issues/issues
 *   Assignees https://docs.github.com/en/rest/issues/assignees
 *   Labels    https://docs.github.com/en/rest/issues/labels
 *   Comments  https://docs.github.com/en/rest/issues/comments
 *
 * Every method returns the raw ApiResult and never throws on an HTTP status, so
 * tests can assert on error responses too. Write methods refuse to run against
 * repositories without the TEST_REPO_PREFIX: anyone can open issues and comments
 * on public repositories, so without this guard a bug could post to a real project.
 *
 * None of the POST endpoints here are idempotent: calling create() twice opens two
 * issues, and createComment() twice adds two comments. The ApiClient therefore never
 * retries POST, PATCH or DELETE after a server error.
 */
export class IssuesService {
  constructor(private readonly api: ApiClient) {}

  // ------------------------------------------------------------------ issues

  /** GET /repos/{owner}/{repo}/issues. GitHub also returns pull requests here (they have `pull_request`). */
  list(owner: string, repo: string, options: ListIssuesOptions = {}) {
    return this.api.get<GitHubIssue[]>(`${base(owner, repo)}/issues`, { params: listParams(options) });
  }

  /** GET /repos/{owner}/{repo}/issues, following the Link header page by page. */
  listAll(owner: string, repo: string, options: ListIssuesOptions = {}, maxPages = 10) {
    return this.api.getAllPages<GitHubIssue>(`${base(owner, repo)}/issues`, { params: listParams(options) }, maxPages);
  }

  /** GET /repos/{owner}/{repo}/issues/{issue_number} */
  get(owner: string, repo: string, issueNumber: number) {
    return this.api.get<GitHubIssue>(`${issuePath(owner, repo, issueNumber)}`);
  }

  /** POST /repos/{owner}/{repo}/issues → 201. Not idempotent: each call opens a new issue. */
  async create(owner: string, repo: string, payload: CreateIssueRequest) {
    assertTestRepository(repo);
    return this.api.post<GitHubIssue>(`${base(owner, repo)}/issues`, { data: payload });
  }

  /** PATCH /repos/{owner}/{repo}/issues/{issue_number} → 200 */
  async update(owner: string, repo: string, issueNumber: number, payload: UpdateIssueRequest) {
    assertTestRepository(repo);
    return this.api.patch<GitHubIssue>(issuePath(owner, repo, issueNumber), { data: payload });
  }

  /** Issues cannot be deleted through REST, so "remove" means close. */
  close(owner: string, repo: string, issueNumber: number, reason: 'completed' | 'not_planned' = 'completed') {
    return this.update(owner, repo, issueNumber, { state: 'closed', state_reason: reason });
  }

  reopen(owner: string, repo: string, issueNumber: number) {
    return this.update(owner, repo, issueNumber, { state: 'open', state_reason: 'reopened' });
  }

  // --------------------------------------------------------------- assignees

  /**
   * GET /repos/{owner}/{repo}/assignees/{assignee}
   * 204 = the user can be assigned issues in this repository, 404 = cannot.
   */
  checkAssignable(owner: string, repo: string, login: string) {
    return this.api.get<void>(`${base(owner, repo)}/assignees/${encodeURIComponent(login)}`);
  }

  /**
   * POST /repos/{owner}/{repo}/issues/{issue_number}/assignees → 201 with the issue.
   * GitHub silently ignores users who cannot be assigned, so always check the
   * returned `assignees` instead of trusting the status code alone.
   */
  async addAssignees(owner: string, repo: string, issueNumber: number, assignees: string[]) {
    assertTestRepository(repo);
    return this.api.post<GitHubIssue>(`${issuePath(owner, repo, issueNumber)}/assignees`, { data: { assignees } });
  }

  /** DELETE /repos/{owner}/{repo}/issues/{issue_number}/assignees → 200 with the issue. */
  async removeAssignees(owner: string, repo: string, issueNumber: number, assignees: string[]) {
    assertTestRepository(repo);
    return this.api.delete<GitHubIssue>(`${issuePath(owner, repo, issueNumber)}/assignees`, { data: { assignees } });
  }

  // ------------------------------------------------------------------ labels

  /** POST /repos/{owner}/{repo}/labels → 201; 422 if a label with that name already exists. */
  async createLabel(owner: string, repo: string, label: { name: string; color?: string; description?: string }) {
    assertTestRepository(repo);
    return this.api.post<IssueLabel>(`${base(owner, repo)}/labels`, { data: label });
  }

  /**
   * POST /repos/{owner}/{repo}/issues/{issue_number}/labels → 200 with ALL labels now on the issue.
   * Adds to the existing labels; a name that does not exist yet is created by GitHub.
   */
  async addLabels(owner: string, repo: string, issueNumber: number, labels: string[]) {
    assertTestRepository(repo);
    return this.api.post<IssueLabel[]>(`${issuePath(owner, repo, issueNumber)}/labels`, { data: { labels } });
  }

  /** GET /repos/{owner}/{repo}/issues/{issue_number}/labels */
  listLabels(owner: string, repo: string, issueNumber: number) {
    return this.api.get<IssueLabel[]>(`${issuePath(owner, repo, issueNumber)}/labels`);
  }

  // ---------------------------------------------------------------- comments

  /** POST /repos/{owner}/{repo}/issues/{issue_number}/comments → 201. Not idempotent. */
  async createComment(owner: string, repo: string, issueNumber: number, body: string) {
    assertTestRepository(repo);
    return this.api.post<IssueComment>(`${issuePath(owner, repo, issueNumber)}/comments`, { data: { body } });
  }

  /** GET /repos/{owner}/{repo}/issues/{issue_number}/comments */
  listComments(owner: string, repo: string, issueNumber: number, perPage = 30) {
    return this.api.get<IssueComment[]>(`${issuePath(owner, repo, issueNumber)}/comments`, {
      params: { per_page: perPage },
    });
  }

  /** GET /repos/{owner}/{repo}/issues/comments/{comment_id} */
  getComment(owner: string, repo: string, commentId: number) {
    return this.api.get<IssueComment>(`${base(owner, repo)}/issues/comments/${commentId}`);
  }

  /** PATCH /repos/{owner}/{repo}/issues/comments/{comment_id} → 200. Allowed for the author and repo maintainers. */
  async updateComment(owner: string, repo: string, commentId: number, body: string) {
    assertTestRepository(repo);
    return this.api.patch<IssueComment>(`${base(owner, repo)}/issues/comments/${commentId}`, { data: { body } });
  }
}

function listParams({ state = 'open', labels, assignee, perPage = 30, page }: ListIssuesOptions) {
  return {
    state,
    per_page: perPage,
    ...(labels ? { labels } : {}),
    ...(assignee ? { assignee } : {}),
    ...(page ? { page } : {}),
  };
}

function base(owner: string, repo: string): string {
  return `repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

function issuePath(owner: string, repo: string, issueNumber: number): string {
  return `${base(owner, repo)}/issues/${issueNumber}`;
}
