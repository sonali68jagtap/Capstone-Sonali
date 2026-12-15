/**
 * Minimal TypeScript shapes for the GitHub REST API resources we use.
 * Only the fields the tests rely on are listed; GitHub returns many more.
 * Reference: https://docs.github.com/en/rest
 */

export interface GitHubUser {
  login: string;
  id: number;
  node_id: string;
  type: 'User' | 'Organization' | 'Bot';
  html_url: string;
  public_repos: number;
  created_at: string;
}

export interface GitHubRepository {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  visibility?: 'public' | 'private' | 'internal';
  owner: { login: string; id: number };
  html_url: string;
  description: string | null;
  language: string | null;
  default_branch: string;
  has_issues: boolean;
  created_at: string;
  fork: boolean;
  /** Present on forks: the repository this one was forked from. */
  parent?: { full_name: string };
}

export interface GitHubIssue {
  id: number;
  number: number;
  title: string;
  body: string | null;
  state: 'open' | 'closed';
  state_reason?: string | null;
  html_url: string;
  labels: Array<IssueLabel | string>;
  user?: { login: string };
  assignees?: Array<{ login: string }>;
  comments?: number;
  closed_at?: string | null;
  closed_by?: { login: string } | null;
  /** Present only when the "issue" is really a pull request. */
  pull_request?: unknown;
}

export interface IssueLabel {
  id: number;
  name: string;
  color: string;
  description?: string | null;
}

export interface SearchResult<T> {
  total_count: number;
  incomplete_results: boolean;
  items: T[];
}

export interface RateLimit {
  resources: { core: RateLimitBucket; search: RateLimitBucket };
  rate: RateLimitBucket;
}

export interface RateLimitBucket {
  limit: number;
  remaining: number;
  reset: number;
  used: number;
}

/** GitHub's standard error body, e.g. { message: "Not Found", documentation_url: "..." } */
export interface GitHubError {
  message: string;
  documentation_url?: string;
  status?: string;
  errors?: Array<Record<string, unknown>>;
}

export interface CreateRepositoryRequest {
  name: string;
  description?: string;
  private?: boolean;
  auto_init?: boolean;
  has_issues?: boolean;
}

export interface UpdateRepositoryRequest {
  description?: string;
  homepage?: string;
  has_issues?: boolean;
}

export interface CreateIssueRequest {
  title: string;
  body?: string;
  labels?: string[];
  assignees?: string[];
}

// ---------- Issues: update + comments (https://docs.github.com/en/rest/issues) ----------

export interface UpdateIssueRequest {
  title?: string;
  body?: string;
  state?: 'open' | 'closed';
  state_reason?: 'completed' | 'not_planned' | 'reopened' | null;
  labels?: string[];
  assignees?: string[];
}

export interface IssueComment {
  id: number;
  body: string;
  html_url: string;
  issue_url: string;
  user: { login: string };
  created_at: string;
  updated_at?: string;
}

// ---------- Repository contents (https://docs.github.com/en/rest/repos/contents) ----------

export interface ContentFile {
  type: 'file';
  encoding: 'base64';
  size: number;
  name: string;
  path: string;
  sha: string;
  content: string;
  html_url: string;
}

/** Response of PUT/DELETE /repos/{owner}/{repo}/contents/{path}. `content` is null after a delete. */
export interface FileCommitResult {
  content: { name: string; path: string; sha: string } | null;
  commit: { sha: string; message: string; parents?: Array<{ sha: string }> };
}

// ---------- Branches and Git references (https://docs.github.com/en/rest/branches, /git/refs) ----------

export interface Branch {
  name: string;
  commit: { sha: string };
  protected: boolean;
}

export interface GitRef {
  ref: string;
  node_id: string;
  url: string;
  object: { sha: string; type: string };
}

// ---------- Git database (https://docs.github.com/en/rest/git) ----------

/** POST /repos/{owner}/{repo}/git/blobs */
export interface GitBlob {
  sha: string;
  url: string;
}

export interface GitTreeEntry {
  path: string;
  mode: '100644' | '100755' | '040000' | '160000' | '120000';
  type: 'blob' | 'tree' | 'commit';
  sha: string;
}

/** POST /repos/{owner}/{repo}/git/trees */
export interface GitTree {
  sha: string;
  tree: GitTreeEntry[];
  truncated: boolean;
}

/** GET / POST /repos/{owner}/{repo}/git/commits */
export interface GitCommit {
  sha: string;
  message: string;
  tree: { sha: string };
  parents: Array<{ sha: string }>;
  author: { name: string; email: string; date: string };
}

// ---------- Pull requests (https://docs.github.com/en/rest/pulls/pulls) ----------

export interface PullRequest {
  id: number;
  number: number;
  state: 'open' | 'closed';
  title: string;
  body: string | null;
  html_url: string;
  user: { login: string };
  head: { ref: string; sha: string };
  base: { ref: string; sha: string };
  merged?: boolean;
  /** null while GitHub is still computing it. */
  mergeable?: boolean | null;
  commits?: number;
  changed_files?: number;
  additions?: number;
  deletions?: number;
  draft?: boolean;
  merged_at?: string | null;
  merged_by?: { login: string } | null;
  /** "clean", "blocked", "behind", "dirty", "unstable", "has_hooks" or "unknown" while computing. */
  mergeable_state?: string;
  requested_reviewers?: Array<{ login: string }>;
}

export interface UpdatePullRequest {
  title?: string;
  body?: string;
  state?: 'open' | 'closed';
}

/** GET /repos/{owner}/{repo}/pulls/{pull_number}/files */
export interface PullRequestFile {
  sha: string;
  filename: string;
  status: 'added' | 'removed' | 'modified' | 'renamed' | 'copied' | 'changed' | 'unchanged';
  additions: number;
  deletions: number;
  changes: number;
  patch?: string;
}

export type ReviewEvent = 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT';

export interface PullRequestReview {
  id: number;
  user: { login: string };
  body: string;
  state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED' | 'PENDING';
  commit_id: string;
  html_url: string;
}

/** A comment on a line of the diff (not a conversation comment). */
export interface ReviewComment {
  id: number;
  body: string;
  path: string;
  line?: number | null;
  commit_id: string;
  user: { login: string };
  html_url: string;
}

// ---------- Branch protection + collaborators ----------

export interface BranchProtection {
  required_pull_request_reviews?: { required_approving_review_count: number; dismiss_stale_reviews?: boolean };
  enforce_admins: { enabled: boolean };
}

export interface RepositoryInvitation {
  id: number;
  permissions: string;
  repository: { name: string; full_name: string; owner: { login: string } };
  invitee: { login: string } | null;
}

export interface CreatePullRequest {
  title: string;
  head: string;
  base: string;
  body?: string;
}

export interface MergeResult {
  sha: string;
  merged: boolean;
  message: string;
}
