import { assertStatus, type ApiClient } from '../ApiClient';
import type {
  CreateRepositoryRequest,
  GitHubRepository,
  RepositoryInvitation,
  UpdateRepositoryRequest,
} from '@src/types/github';
import { env } from '@src/config/env';
import { createLogger } from '@src/utils/logger';

const log = createLogger('RepositoryService');

/** Repositories endpoints – https://docs.github.com/en/rest/repos/repos */
export class RepositoryService {
  constructor(private readonly api: ApiClient) {}

  /** GET /repos/{owner}/{repo} */
  get(owner: string, repo: string) {
    return this.api.get<GitHubRepository>(repoPath(owner, repo));
  }

  /** POST /user/repos – create a repository for the authenticated user. */
  create(payload: CreateRepositoryRequest) {
    return this.api.post<GitHubRepository>('user/repos', { data: payload });
  }

  /** PATCH /repos/{owner}/{repo} */
  async update(owner: string, repo: string, payload: UpdateRepositoryRequest) {
    assertTestRepository(repo);
    return this.api.patch<GitHubRepository>(repoPath(owner, repo), { data: payload });
  }

  /** GET /user/repos – repositories the authenticated user owns (one page). */
  listOwned(page = 1, perPage = 100) {
    return this.api.get<GitHubRepository[]>('user/repos', {
      params: { affiliation: 'owner', sort: 'created', direction: 'desc', per_page: perPage, page },
    });
  }

  /** GET /user/repos, following pagination links. */
  listAllOwned(perPage = 100, maxPages = 10) {
    return this.api.getAllPages<GitHubRepository>(
      'user/repos',
      { params: { affiliation: 'owner', sort: 'created', direction: 'desc', per_page: perPage } },
      maxPages,
    );
  }

  /**
   * DELETE /repos/{owner}/{repo}
   *
   * SAFETY: refuses to delete anything whose name does not start with TEST_REPO_PREFIX,
   * or that is not owned by `expectedOwner` (the token's own login).
   * Real repositories can therefore never be deleted by the framework.
   */
  async deleteTestRepository(owner: string, repo: string, expectedOwner: string) {
    assertTestRepository(repo);
    if (owner.toLowerCase() !== expectedOwner.toLowerCase()) {
      throw new Error(`Refusing to delete ${owner}/${repo}: it is not owned by the test account "${expectedOwner}".`);
    }
    log.info(`Deleting test repository ${owner}/${repo}`);
    // 404 = already gone, which is fine for cleanup
    return assertStatus(await this.api.delete<void>(repoPath(owner, repo)), [204, 404]);
  }

  // ---------- collaborators – https://docs.github.com/en/rest/collaborators

  /**
   * PUT /repos/{owner}/{repo}/collaborators/{username}
   * 201 = invitation created (the body is the invitation), 204 = already a collaborator.
   * Test repositories only.
   */
  async addCollaborator(owner: string, repo: string, username: string, permission: 'pull' | 'triage' | 'push' = 'push') {
    assertTestRepository(repo);
    return this.api.put<RepositoryInvitation | undefined>(
      `${repoPath(owner, repo)}/collaborators/${encodeURIComponent(username)}`,
      { data: { permission } },
    );
  }

  /** GET /repos/{owner}/{repo}/collaborators/{username}/permission → { permission: "admin" | "write" | "read" | "none" … } */
  getCollaboratorPermission(owner: string, repo: string, username: string) {
    return this.api.get<{ permission: string; user: { login: string } | null }>(
      `${repoPath(owner, repo)}/collaborators/${encodeURIComponent(username)}/permission`,
    );
  }

  /**
   * PATCH /user/repository_invitations/{invitation_id} → 204 (called with the INVITEE's token).
   * Only accepts an invitation to a test repository owned by `expectedOwner`, so the
   * reviewer account never joins anything the automation did not create.
   */
  async acceptInvitation(invitation: RepositoryInvitation, expectedOwner: string) {
    assertTestRepository(invitation.repository.name);
    if (invitation.repository.owner.login.toLowerCase() !== expectedOwner.toLowerCase()) {
      throw new Error(`Refusing to accept an invitation to ${invitation.repository.full_name}: not owned by "${expectedOwner}".`);
    }
    return this.api.patch<void>(`user/repository_invitations/${invitation.id}`);
  }
}

export function isTestRepositoryName(name: string): boolean {
  return name.startsWith(`${env.testRepoPrefix}-`);
}

export function assertTestRepository(name: string): void {
  if (!isTestRepositoryName(name)) {
    throw new Error(
      `Refusing to modify "${name}": only repositories starting with "${env.testRepoPrefix}-" may be changed by tests.`,
    );
  }
}

function repoPath(owner: string, repo: string): string {
  return `repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}
