import { test as base, type APIRequestContext } from '@playwright/test';
import { ApiClient, assertStatus } from '@src/api/ApiClient';
import { createApiContext } from '@src/api/apiContext';
import { BranchService } from '@src/api/services/BranchService';
import { ContentsService } from '@src/api/services/ContentsService';
import { GitDataService } from '@src/api/services/GitDataService';
import { IssuesService } from '@src/api/services/IssuesService';
import { PullRequestService } from '@src/api/services/PullRequestService';
import { RepositoryService } from '@src/api/services/RepositoryService';
import { SearchService } from '@src/api/services/SearchService';
import { UserService } from '@src/api/services/UserService';
import { env } from '@src/config/env';
import type {
  CreateIssueRequest,
  CreateRepositoryRequest,
  GitHubIssue,
  GitHubRepository,
  GitHubUser,
  PullRequest,
} from '@src/types/github';
import { buildIssue, buildRepository, fileContent, testBranchName, testFilePath } from '@src/utils/dataFactory';
import { createLogger } from '@src/utils/logger';

const log = createLogger('ApiFixtures');

/** Deliberately wrong token for negative authentication tests. */
const INVALID_TOKEN = 'ghp_invalidTokenForNegativeTests000000000';

/**
 * Register repositories a test creates (through the API or the UI).
 * They are deleted after the test even if it fails. Register BEFORE creating,
 * so a repository is cleaned up even if the test fails right after creation.
 */
export interface RepoTracker {
  track(owner: string, name: string): void;
}

type ApiTestFixtures = {
  /** Authenticated when GH_TOKEN is set, anonymous otherwise. */
  api: ApiClient;
  anonymousApi: ApiClient;
  invalidTokenApi: ApiClient;
  userService: UserService;
  repoService: RepositoryService;
  issuesService: IssuesService;
  searchService: SearchService;
  contentsService: ContentsService;
  branchService: BranchService;
  pullService: PullRequestService;
  gitDataService: GitDataService;
  repoTracker: RepoTracker;
  /** Create a prefixed repository through the API, already registered for cleanup. */
  seedRepository: (overrides?: Partial<CreateRepositoryRequest>) => Promise<GitHubRepository>;
  /**
   * Create a prefixed branch in the worker's testRepository with one extra commit,
   * ready to be used as the head of a pull request.
   */
  seedBranch: (label?: string, repository?: GitHubRepository) => Promise<SeededBranch>;
  /**
   * Isolated branch + one commit + an open pull request into the default branch.
   * Defaults to the worker's testRepository.
   */
  seedPullRequest: (options?: { repository?: GitHubRepository; label?: string; title?: string }) => Promise<SeededPullRequest>;
  /** Branches registered here are deleted after the test (prefixed branches in test repositories only). */
  branchTracker: BranchTracker;
  /** API client authenticated as the SECOND (reviewer) account. Needs GH_REVIEWER_TOKEN. */
  reviewerApi: ApiClient;
  reviewerPullService: PullRequestService;
  /**
   * Give the reviewer account write access to a test repository the token owner
   * created (invite → reviewer accepts with its own token → permission checked).
   * Returns the permission GitHub reports ("write", "maintain" or "admin").
   */
  grantReviewerAccess: (repository: GitHubRepository) => Promise<string>;
  /**
   * Open an issue in the worker's testRepository through the API.
   * GitHub's REST API cannot delete issues; they are removed together with the
   * test repository when the worker finishes.
   */
  seedIssue: (overrides?: Partial<CreateIssueRequest>) => Promise<GitHubIssue>;
};

export interface SeededBranch {
  name: string;
  /** SHA of the commit added on the branch (the PR head). */
  headSha: string;
  /** SHA of the default branch the new branch started from. */
  baseSha: string;
  filePath: string;
}

export interface SeededPullRequest {
  pr: PullRequest;
  branch: SeededBranch;
  repository: GitHubRepository;
}

export interface BranchTracker {
  track(repository: GitHubRepository, branch: string): void;
}

type ApiWorkerFixtures = {
  authContext: APIRequestContext;
  /** The user that owns GH_TOKEN. Requires a token. */
  testAccount: GitHubUser;
  /** One dedicated temporary repository per worker, deleted when the worker finishes. */
  testRepository: GitHubRepository;
  reviewerContext: APIRequestContext;
  /** The account behind GH_REVIEWER_TOKEN; always different from testAccount. */
  reviewerAccount: GitHubUser;
  /**
   * A PUBLIC temporary repository whose default branch is protected: 1 approving
   * review required, enforced for administrators too. (GitHub Free only supports
   * branch protection on public repositories.) Created only when a test uses it.
   */
  protectedRepository: GitHubRepository;
  /** protectedRepository with the reviewer account added as a collaborator with write access. */
  reviewRepository: GitHubRepository;
};

export const apiTest = base.extend<ApiTestFixtures, ApiWorkerFixtures>({
  // ---------- worker scope: created once per worker process ----------
  authContext: [
    async ({ playwright }, use) => {
      const ctx = await createApiContext(playwright.request, env.githubToken || undefined);
      await use(ctx);
      await ctx.dispose();
    },
    { scope: 'worker' },
  ],

  testAccount: [
    async ({ authContext }, use) => {
      if (!env.githubToken) {
        throw new Error('The testAccount fixture needs GH_TOKEN. Guard the test with test.skip(!hasToken()).');
      }
      const me = assertStatus(await new UserService(new ApiClient(authContext)).getAuthenticatedUser(), 200);
      await use(me.body);
    },
    { scope: 'worker' },
  ],

  testRepository: [
    async ({ authContext, testAccount }, use) => {
      const repos = new RepositoryService(new ApiClient(authContext));
      const { body: repo } = assertStatus(await repos.create(buildRepository()), 201);
      log.info(`Created worker test repository ${repo.full_name}`);
      try {
        await use(repo);
      } finally {
        await repos
          .deleteTestRepository(repo.owner.login, repo.name, testAccount.login)
          .catch((e: unknown) => log.error(`Cleanup failed for ${repo.full_name}. Run "npm run cleanup:repos".`, String(e)));
      }
    },
    { scope: 'worker' },
  ],

  reviewerContext: [
    async ({ playwright }, use) => {
      if (!env.reviewerToken) {
        throw new Error('This test needs GH_REVIEWER_TOKEN. Guard it with test.skip(!canRunReviewerTests()).');
      }
      const ctx = await createApiContext(playwright.request, env.reviewerToken);
      await use(ctx);
      await ctx.dispose();
    },
    { scope: 'worker' },
  ],

  reviewerAccount: [
    async ({ reviewerContext, testAccount }, use) => {
      const reviewer = assertStatus(await new UserService(new ApiClient(reviewerContext)).getAuthenticatedUser(), 200).body;
      // GitHub never lets an author approve their own pull request, so the reviewer
      // must be a different person.
      if (reviewer.login.toLowerCase() === testAccount.login.toLowerCase()) {
        throw new Error('GH_REVIEWER_TOKEN must belong to a different account than GH_TOKEN.');
      }
      await use(reviewer);
    },
    { scope: 'worker' },
  ],

  protectedRepository: [
    async ({ authContext, testAccount }, use) => {
      const api = new ApiClient(authContext);
      const repos = new RepositoryService(api);
      const { body: repo } = assertStatus(await repos.create(buildRepository({ private: false })), 201);
      try {
        assertStatus(await new BranchService(api).requirePullRequestReviews(repo.owner.login, repo.name, repo.default_branch, 1), 200);
        log.info(`Created protected test repository ${repo.full_name}`);
        await use(repo);
      } finally {
        await repos
          .deleteTestRepository(repo.owner.login, repo.name, testAccount.login)
          .catch((e: unknown) => log.error(`Cleanup failed for ${repo.full_name}. Run "npm run cleanup:repos".`, String(e)));
      }
    },
    { scope: 'worker' },
  ],

  reviewRepository: [
    async ({ authContext, protectedRepository, reviewerAccount, reviewerContext, testAccount }, use) => {
      await grantWriteAccess(new ApiClient(authContext), new ApiClient(reviewerContext), protectedRepository, reviewerAccount.login, testAccount.login);
      await use(protectedRepository);
    },
    { scope: 'worker' },
  ],

  // ---------- test scope: fresh for every test ----------
  api: async ({ authContext }, use) => {
    await use(new ApiClient(authContext));
  },

  anonymousApi: async ({ playwright }, use) => {
    const ctx = await createApiContext(playwright.request);
    await use(new ApiClient(ctx));
    await ctx.dispose();
  },

  invalidTokenApi: async ({ playwright }, use) => {
    const ctx = await createApiContext(playwright.request, INVALID_TOKEN);
    await use(new ApiClient(ctx));
    await ctx.dispose();
  },

  userService: async ({ api }, use) => use(new UserService(api)),
  repoService: async ({ api }, use) => use(new RepositoryService(api)),
  issuesService: async ({ api }, use) => use(new IssuesService(api)),
  searchService: async ({ api }, use) => use(new SearchService(api)),
  contentsService: async ({ api }, use) => use(new ContentsService(api)),
  branchService: async ({ api }, use) => use(new BranchService(api)),
  pullService: async ({ api }, use) => use(new PullRequestService(api)),
  gitDataService: async ({ api }, use) => use(new GitDataService(api)),

  repoTracker: async ({ repoService, testAccount }, use) => {
    const created: Array<{ owner: string; name: string }> = [];
    await use({ track: (owner, name) => created.push({ owner, name }) });
    for (const { owner, name } of created) {
      // Guarded: only prefixed repositories owned by the test account can be deleted.
      await repoService
        .deleteTestRepository(owner, name, testAccount.login)
        .catch((e: unknown) => log.error(`Cleanup failed for ${owner}/${name}`, String(e)));
    }
  },

  seedRepository: async ({ repoService, repoTracker, testAccount }, use) => {
    await use(async (overrides = {}) => {
      const payload = buildRepository(overrides);
      repoTracker.track(testAccount.login, payload.name);
      return assertStatus(await repoService.create(payload), 201).body;
    });
  },

  reviewerApi: async ({ reviewerContext }, use) => {
    await use(new ApiClient(reviewerContext));
  },
  reviewerPullService: async ({ reviewerApi }, use) => use(new PullRequestService(reviewerApi)),
  grantReviewerAccess: async ({ api, reviewerApi, reviewerAccount, testAccount }, use) => {
    await use((repository) => grantWriteAccess(api, reviewerApi, repository, reviewerAccount.login, testAccount.login));
  },

  branchTracker: async ({ branchService }, use) => {
    const created: Array<{ repository: GitHubRepository; branch: string }> = [];
    await use({ track: (repository, branch) => created.push({ repository, branch }) });
    for (const { repository, branch } of created) {
      // Guarded: prefixed branches in prefixed repositories only. 422/404 = already
      // deleted (for example by the test itself, or with its repository).
      await branchService
        .deleteBranchRef(repository.owner.login, repository.name, branch)
        .then((r) => assertStatus(r, [204, 404, 422]))
        .catch((e: unknown) => log.warn(`Branch cleanup failed for ${repository.full_name}:${branch}`, String(e)));
    }
  },

  // Branches, files, issues and PRs live inside test repositories. Branches are
  // deleted after each test; everything else goes with the repository.
  seedBranch: async ({ testRepository, branchService, branchTracker, contentsService }, use) => {
    await use(async (label = 'branch', repository = testRepository) => {
      const owner = repository.owner.login;
      const repo = repository.name;
      const baseSha = await branchService.getHeadSha(owner, repo, repository.default_branch);
      const name = testBranchName(label);
      branchTracker.track(repository, name); // register before creating, like repoTracker
      assertStatus(await branchService.createBranchRef(owner, repo, name, baseSha), 201);
      const filePath = testFilePath(label);
      const commit = assertStatus(
        await contentsService.createFile(owner, repo, filePath, { message: `Add ${filePath}`, content: fileContent(label), branch: name }),
        201,
      );
      return { name, headSha: commit.body.commit.sha, baseSha, filePath };
    });
  },

  seedPullRequest: async ({ testRepository, seedBranch, pullService }, use) => {
    await use(async ({ repository = testRepository, label = 'pr', title } = {}) => {
      const branch = await seedBranch(label, repository);
      const prTitle = title ?? `Automation PR ${branch.name}`;
      const created = await pullService.create(repository.owner.login, repository.name, {
        title: prTitle,
        head: branch.name,
        base: repository.default_branch,
        body: `Adds ${branch.filePath}. Created by Playwright automation.`,
      });
      return { pr: assertStatus(created, 201).body, branch, repository };
    });
  },

  seedIssue: async ({ testRepository, issuesService }, use) => {
    await use(async (overrides = {}) => {
      const result = await issuesService.create(testRepository.owner.login, testRepository.name, buildIssue(overrides));
      return assertStatus(result, 201).body;
    });
  },
});

/**
 * Invite `reviewerLogin` to a test repository with push (write) access and accept the
 * invitation with the reviewer's own client. Only invitations to prefixed repositories
 * owned by `ownerLogin` are accepted, so the reviewer never joins anything else.
 * Approvals only count toward branch protection from users with write access, so the
 * resulting permission is checked.
 */
async function grantWriteAccess(
  ownerApi: ApiClient,
  reviewerApi: ApiClient,
  repository: GitHubRepository,
  reviewerLogin: string,
  ownerLogin: string,
): Promise<string> {
  const ownerRepos = new RepositoryService(ownerApi);
  const owner = repository.owner.login;
  const invited = assertStatus(await ownerRepos.addCollaborator(owner, repository.name, reviewerLogin, 'push'), [201, 204]);
  if (invited.status === 201 && invited.body) {
    assertStatus(await new RepositoryService(reviewerApi).acceptInvitation(invited.body, ownerLogin), 204);
  }
  const { permission } = assertStatus(await ownerRepos.getCollaboratorPermission(owner, repository.name, reviewerLogin), 200).body;
  if (!['write', 'maintain', 'admin'].includes(permission)) {
    throw new Error(`Reviewer has "${permission}" access to ${repository.full_name}; write access is required for approvals to count.`);
  }
  return permission;
}
