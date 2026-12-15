# GitHub Test Automation Framework (Playwright + TypeScript)

UI and REST API test automation for [GitHub](https://github.com) and the [GitHub REST API](https://docs.github.com/en/rest), built with Playwright and TypeScript for the Zensar Capstone project.

---

## Table of Contents

- [What this framework does](#what-this-framework-does)
- [Tech stack](#tech-stack)
- [Prerequisites](#prerequisites)
- [Getting started](#getting-started)
- [Environment variables](#environment-variables)
- [Running tests](#running-tests)
- [Latest local validation](#latest-local-validation)
- [Reports, screenshots and traces](#reports-screenshots-and-traces)
- [Project structure](#project-structure)
- [How the pieces fit together](#how-the-pieces-fit-together)
- [File-by-file guide](#file-by-file-guide)
- [Requirement traceability matrix (RTM)](#requirement-traceability-matrix-rtm)
- [Test IDs in test titles](#test-ids-in-test-titles)
- [Safety and test data cleanup](#safety-and-test-data-cleanup)
- [CI/CD with GitHub Actions](#cicd-with-github-actions)
- [Writing a new test](#writing-a-new-test)
- [Troubleshooting](#troubleshooting)
- [AI Token Usage](#ai-token-usage)

---

## What this framework does

| Area | Covered |
|------|---------|
| **UI tests** | Home page, header search, search results, repository pages, login page (positive and negative cases), authenticated pages (optional) |
| **API tests** | Repositories, repository contents, issues and comments, pull requests (incl. merge), branches and Git references, users, search, rate limit: documented status codes, JSON schemas, response headers, authentication and permissions, pagination |
| **Browsers** | Chromium, Firefox, WebKit, run in parallel |
| **Reports** | Playwright HTML report, Allure report, JUnit XML; screenshots, traces and videos on failure |
| **Safety** | Write tests only touch temporary repositories with a fixed name prefix, and they clean up after themselves |

Read-only tests run with no credentials at all. Tests that need a token, or that create data, skip themselves with a clear reason until you supply the required settings.

---

## Tech stack

| Tool | Purpose |
|------|---------|
| [Playwright Test](https://playwright.dev) | Test runner, browser automation, `APIRequestContext` for REST calls |
| TypeScript (strict mode) | Type-safe test code |
| Node.js 20+ | Runtime |
| Page Object Model | One class per page, holding its locators and actions |
| Custom fixtures | Ready-made page objects, API services and test repositories injected into tests |
| Ajv | JSON Schema validation of API responses |
| Allure (`allure-playwright` + `allure` CLI) | Rich test report (no Java needed) |
| ESLint + `eslint-plugin-playwright` | Code quality rules |
| GitHub Actions | CI/CD pipeline |

---

## Prerequisites

- **Node.js 20 or later** (`node -v`); the project's `.nvmrc` says 22
- **npm** (`npm -v`)
- **Git** (`git --version`)
- For API write tests: a **dedicated GitHub test account** and a personal access token for it (see below). Never use your personal account.

---

## Getting started

```bash
# 1. Clone
git clone git@github.com:sonali68jagtap/Capstone-Sonali.git
cd Capstone-Sonali

# 2. Install dependencies
npm install

# 3. Install browsers (on Linux add --with-deps)
npx playwright install

# 4. Create your local settings file
cp .env.example .env
```

Then open `.env` and fill in what you need (see the next section). For read-only tests you can leave everything empty.

---

## Environment variables

All settings come from environment variables. Locally they are read from `.env`; in CI they come from GitHub secrets. `.env` is git-ignored: **never commit it**.

| Variable | Required? | What it does |
|----------|-----------|--------------|
| `BASE_URL` | No (default `https://github.com`) | Website under test |
| `API_BASE_URL` | No (default `https://api.github.com`) | REST API under test (for GitHub Enterprise use `https://<host>/api/v3`) |
| `API_VERSION` | No (default `2022-11-28`) | Sent as the `X-GitHub-Api-Version` header |
| `GH_TOKEN` | For authenticated API tests | Personal access token of the **test account** |
| `GH_REVIEWER_TOKEN` | For pull request approval tests | Token (scope `repo`) of a **second** test account. GitHub never lets authors approve their own pull requests, so approve / request-changes tests use this account. It is only invited to temporary test repositories. |
| `ENABLE_WRITE_TESTS` | For write tests | Must be `true` before any test creates repositories or issues |
| `TEST_REPO_PREFIX` | No (default `pw-autotest`) | Name prefix of every repository the tests create |
| `GH_USERNAME`, `GH_PASSWORD` | For authenticated UI tests | Login of the test account |
| `GH_TOTP_SECRET` | If the test account uses 2FA | Base32 secret of the authenticator app, used to generate login codes |
| `GH_MFA_REQUIRED` | No (default `false`) | `true` if the UI account has 2FA. Logged-in UI tests then run only when `GH_TOTP_SECRET` is set; otherwise they are skipped instead of failing at the 2FA prompt. |
| `CHROMIUM_CHANNEL` | No | `chrome` runs the Chromium project on your installed Google Chrome |
| `RECORD_VIDEO` | No (default `true`) | Record video of failed UI tests. Set `false` on macOS 12 (no compatible ffmpeg). |
| `WRITE_INTERVAL_MS` | No (default `8000`) | Minimum gap between write requests (POST/PATCH/PUT/DELETE) while write tests run. GitHub allows about 500 content-creating requests per hour and otherwise blocks the account with HTTP 403 *secondary rate limit*; 8 s keeps a run under 450 per hour. Write runs also use one worker and no retries. |
| `RETRIES` | No (default `1` locally, `2` in CI) | Retries per failed test. Traces are recorded on the first retry, so keep it at least `1`. |
| `LOG_LEVEL` | No (default `info`) | `debug`, `info`, `warn` or `error` |

### Main and reviewer tokens

The locally verified setup uses classic personal access tokens. In GitHub, open **Settings → Developer settings → Personal access tokens → Tokens (classic) → Generate new token (classic)**, give the token a descriptive name and a short expiration, then copy it directly into `.env` and save the file.

- **Main test account:** set `GH_TOKEN` to a token with `repo` and `delete_repo` scopes. `GH_USERNAME` and `GH_PASSWORD` must belong to this same account.
- **Second reviewer account:** sign in to a different test account before generating its token. Set `GH_REVIEWER_TOKEN` to its token with the `repo` scope; `delete_repo` is not needed for the reviewer. The fixtures invite this account to temporary repositories and accept the invitation through its token.
- Keep tokens out of source files, chat and screenshots. Never commit `.env`.

See [GitHub's token instructions](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens). Fine-grained tokens have **not** been validated against the complete framework; the earlier Administration/Issues-only permission list was incomplete for branch, contents and pull request operations. Do not treat it as a verified alternative to this setup.

Check credentials without printing their values:

```bash
npm run ci:capabilities
# Also evaluate write scopes and the separate reviewer prerequisite (macOS/Linux):
WRITE_TESTS_REQUESTED=true npm run ci:capabilities
```

`WRITE_TESTS_REQUESTED` affects the capability checker only. Actual tests use `ENABLE_WRITE_TESTS`. The checker's `ui_login` result checks configured prerequisites; only running the setup test verifies browser sign-in. A token reported as missing may indicate that `.env` has not been saved.

---

## Running tests

| Command | What it runs |
|---------|--------------|
| `npm test` / `npm run test:all` | Everything: API tests, UI tests on all 3 browsers and the end-to-end workflow |
| `npm run test:api` | API tests only (no browser needed) |
| `npm run test:ui` | UI tests on Chromium, Firefox and WebKit |
| `npm run test:chromium` | UI tests on Chromium only |
| `npm run test:e2e` | End-to-end workflow WF-E2E-01 (Chromium; needs a token, write tests and a reviewer token) |
| `npm run test:smoke` | Only tests tagged `@smoke` |
| `npm run test:headed` | Chromium UI tests with the browser window visible |
| `npm run test:debug` | Step through a test with the Playwright Inspector |
| `npx playwright test --grep REQ-API-001` | Tests for a single requirement ID |
| `npx playwright test --grep @negative` | All negative tests |
| `npx playwright test --ui` | Interactive UI mode |
| `npm run typecheck` | TypeScript compile check |
| `npm run lint` | ESLint |
| `npm run report:html` | Open the Playwright HTML report |
| `npm run report:allure` | Build the Allure report from `allure-results/` and open it |
| `npm run report:clean` | Delete all reports and results |
| `npm run test:api:smoke` | Read-only API smoke tests (what pull requests run) |
| `npm run validate` | Type check + lint |
| `npm run ci:capabilities` | Show which test groups your credentials allow (yes/no only) |
| `npm run ci:scrub-reports` / `ci:check-reports` | Remove credentials from reports / fail if any remain |

Tests run **in parallel**: every file and every test inside a file can run at the same time (`fullyParallel: true`). Locally Playwright uses half of your CPU cores and retries a failed test once; CI uses 2 workers and retries failed tests twice (`RETRIES`).

---

## Latest local validation

Recorded on **15 December 2026 (IST)** using the API, Chromium (installed Chrome), and E2E projects. Firefox and WebKit were not run locally.

| Run | Passed | Failed | Skipped / unfinished |
|-----|--------|--------|----------------------|
| Writes disabled | 66 | 0 | 141 skipped |
| Writes enabled for this command only | 105 | 40 | 2 interrupted; 60 did not run |

The main token authenticated successfully, browser sign-in and the authenticated profile-settings test passed, and the reviewer token was validated as belonging to a separate account. The main classic token had `repo` and `delete_repo` scopes. TypeScript and ESLint checks passed before the write-enabled run.

The write-enabled run used:

```bash
ENABLE_WRITE_TESTS=true npx playwright test --project=api --project=chromium --project=e2e --workers=2 --retries=0
```

This command overrides the write flag for one process; `.env` remained at `ENABLE_WRITE_TESTS=false`. It is recorded for reproducibility, not as a successful full-suite validation.

**The run was stopped after GitHub temporarily blocked content creation with a secondary rate limit.** Of the 40 failures, 31 contained that rate-limit response. The other 9 were:

- Issue pagination, label filtering, and open/closed list assertions did not see expected recently created or updated issues (5 cases). The cause remains unconfirmed.
- Invalid issue-state updates returned HTTP 200 while two tests expected 422.
- Repeating a merge returned HTTP 200 while two tests expected 405.

These observations need investigation before changing expectations. Reviewer approval and the full E2E workflow were not successfully validated by this run. The remaining UI cases also remain unverified.

After interruption, a read-only cleanup check found **zero temporary repositories** matching the configured test prefix. The report scrubber removed two credential occurrences from generated artifacts. The latest run replaces the previous HTML/JSON reports; Allure results may include earlier runs.

Open [the latest HTML report](playwright-report/index.html) or [the test summary](test-results/summary.md), or run `npm run report:html`.

Before another write run, allow the GitHub block to clear and investigate the assertion failures. Resume with small targeted batches, `--workers=1`, and `--retries=0`; one worker alone does not guarantee avoidance of secondary limits. Do not repeatedly restart the full write suite while GitHub is rejecting creation requests.

---

## Reports, screenshots and traces

Every run writes all of these (configured in `playwright.config.ts`):

| Output | Where | How to open | Shows |
|--------|-------|-------------|-------|
| Playwright HTML | `playwright-report/` | `npm run report:html` | Status, duration, steps, error with code frame, screenshot, video, trace, filters by project and tag |
| Allure | `allure-results/` → `allure-report/` | `npm run report:allure` | Same, plus history-style dashboards, suites, timeline, environment and failure **categories** (rate limit, timeouts, assertions, broken) |
| Summary | `test-results/summary.md`, `summary.json` | Any Markdown viewer | One row per test: **requirement IDs** taken from the title, status (passed, failed, flaky, skipped), duration, retries, first error line, evidence files. Lists tests without a requirement ID. In CI the totals and failures appear on the run page (job summary). |
| JSON | `test-results/results.json` | Any tool | Playwright's full machine-readable results |
| JUnit XML | `test-results/junit.xml` | CI tools | Status and duration per test |

Failure evidence (in `test-results/<test folder>/`, attached to the HTML and Allure reports):

| Evidence | When | Setting |
|----------|------|---------|
| Screenshot (full page) | Every failed attempt | `screenshot: { mode: 'only-on-failure', fullPage: true }` |
| Trace (`trace.zip`) | The first retry of a failed test | `trace: 'on-first-retry'`. Open with `npx playwright show-trace <path>`. Needs `RETRIES` ≥ 1. |
| Video (`video.webm`) | Failed tests | `video: 'retain-on-failure'` while `RECORD_VIDEO=true` |

Projects are reported separately: `api` (REST API, no browser), `chromium` / `firefox` / `webkit` (UI), `e2e` (end-to-end workflow) and `setup` (login). Filter by project in the HTML report, or run one with `npm run test:api`, `npm run test:ui` or `npm run test:e2e`.

Requirement IDs are part of every test name (for example `FR-PR-03 [API-TC-08] …`, `REQ-API-001: …`, `WF-E2E-01-S08 [FR-PR-03] …` for workflow steps), so they show in every report and work with `--grep`.

---

## Project structure

```
Capstone-Sonali/
├── .github/workflows/
│   └── playwright.yml          # CI/CD pipeline
├── .claude/hooks/
│   └── update-token-usage.mjs  # Updates the "AI Token Usage" section below
├── scripts/
│   └── cleanup-test-repos.ts   # Deletes leftover test repositories (dry run by default)
├── src/
│   ├── api/
│   │   ├── apiContext.ts       # The one place API authentication headers are set
│   │   ├── ApiClient.ts        # Sends requests: logging, retries, rate limits; assertStatus()
│   │   ├── ApiError.ts         # Error type for unexpected HTTP statuses
│   │   ├── schemas/index.ts    # JSON Schemas for response validation
│   │   └── services/           # One class per API area
│   │       ├── UserService.ts
│   │       ├── RepositoryService.ts
│   │       ├── IssuesService.ts
│   │       ├── ContentsService.ts
│   │       ├── PullRequestService.ts
│   │       ├── BranchService.ts
│   │       ├── GitDataService.ts
│   │       └── SearchService.ts
│   ├── config/
│   │   └── env.ts              # Reads and validates environment variables
│   ├── fixtures/
│   │   ├── api.fixtures.ts     # API clients, services, test account, temporary repository
│   │   ├── ui.fixtures.ts      # Page objects
│   │   ├── workflow.fixtures.ts # Resource registry + cleanup for end-to-end workflows
│   │   ├── expect.ts           # Response validation: toHaveStatus, toMatchSchema, toBeGitHubError
│   │   ├── assertions.ts       # Shared polling assertions (expectMergeState)
│   │   └── index.ts            # The `test` and `expect` every spec imports
│   ├── pages/                  # Page Object Model
│   │   ├── BasePage.ts
│   │   ├── ForkPage.ts
│   │   ├── HomePage.ts
│   │   ├── IssuesPage.ts
│   │   ├── LoginPage.ts
│   │   ├── NewRepositoryPage.ts
│   │   ├── PullRequestPage.ts
│   │   ├── RepositoryPage.ts
│   │   ├── RepositorySettingsPage.ts
│   │   ├── SearchResultsPage.ts
│   │   └── index.ts
│   ├── types/
│   │   └── github.ts           # TypeScript shapes of GitHub API objects
│   └── utils/
│       ├── dataFactory.ts      # Generates unique test data
│       ├── logger.ts           # Timestamped logger that masks secrets
│       └── schemaValidator.ts  # Ajv wrapper
├── test-data/                  # Data-driven test inputs (JSON)
│   ├── api-resources.json
│   ├── issues.json
│   ├── pull-requests.json
│   ├── repositories.json
│   ├── repository-management.json
│   ├── search.json
│   ├── users.json
│   └── workflow.json
├── tests/
│   ├── setup/auth.setup.ts     # Optional one-time UI login, saves the session
│   ├── api/                    # API specs (run once, no browser)
│   ├── e2e/                    # End-to-end business workflows (Chromium)
│   └── ui/                     # UI specs (run on every browser)
├── .env.example                # Template for .env
├── .gitignore
├── .nvmrc                      # Node version for nvm and CI
├── eslint.config.mjs
├── package.json
├── playwright.config.ts
└── tsconfig.json
```

Generated folders (git-ignored): `node_modules/`, `playwright-report/`, `test-results/`, `allure-results/`, `allure-report/`, `playwright/.auth/`.

---

## How the pieces fit together

```
 test file  ──uses──▶  fixtures  ──create──▶  page objects   ──drive──▶  browser ──▶ github.com
 (tests/)              (src/fixtures)          (src/pages)
                                    └──create──▶  API services ──use──▶  ApiClient ──▶ api.github.com
                                                  (src/api/services)    (src/api)
```

1. A **test** asks for what it needs by name, for example `async ({ homePage }) => …` or `async ({ repoService, testRepository }) => …`.
2. The **fixtures** build those objects before the test and clean up after it, even when the test fails.
3. **Page objects** know *where* things are on a page (locators) and *how* to do things (actions). Tests only say *what* should happen.
4. **API services** know the GitHub endpoints. They all send requests through one **ApiClient**, which handles logging, retries and rate limits in a single place.

---

## File-by-file guide

### Configuration files

| File | In plain words |
|------|----------------|
| `package.json` | Lists the libraries the project needs and short commands (`npm run test:api` and so on). |
| `tsconfig.json` | TypeScript settings. `strict` mode catches mistakes early. The `@src/*` and `@test-data/*` shortcuts let you write `import … from '@src/pages'` instead of long `../../` paths. |
| `playwright.config.ts` | The control panel of the test runner: where tests live, timeouts, retries, parallel workers, reporters (list, HTML, JUnit, Allure), screenshots/traces/videos on failure, and the **projects**: `setup` (optional login), `api` (no browser) and `chromium` / `firefox` / `webkit` (UI tests). |
| `.env.example` | A template listing every setting. Copy it to `.env` and fill in your values. |
| `.gitignore` | Keeps secrets (`.env`), installed packages and generated reports out of Git. |
| `.nvmrc` | The Node.js version. CI reads it so everyone uses the same version. |
| `eslint.config.mjs` | Code style and Playwright best-practice rules (for example: no `test.only` left behind, no hard-coded waits). Type-aware rules reject promises that are never awaited, and page objects and fixtures are checked for missing `await` on Playwright calls too. |
| `.github/workflows/playwright.yml` | The CI pipeline (see [CI/CD](#cicd-with-github-actions)). |

### Reusable components (`src/`)

| File | In plain words |
|------|----------------|
| `config/env.ts` | The only place that reads `process.env`. It loads `.env`, applies defaults, checks that URLs are valid, and exposes typed values such as `env.apiBaseUrl`. Helpers `hasToken()`, `canRunWriteTests()` and `hasUiCredentials()` decide whether a test may run. |
| `utils/logger.ts` | Prints timestamped log lines (`[INFO] [ApiClient] GET users/octocat -> 200 (120 ms)`). It **masks tokens and passwords** automatically, so secrets never appear in logs or CI output. |
| `types/github.ts` | Describes the shape of GitHub objects (user, repository, issue…) so TypeScript can autocomplete fields and catch typos. |
| `api/apiContext.ts` | **Centralized authentication.** `createApiContext(request, token?)` sets the base URL, the GitHub API headers and, when a token is given, `Authorization: Bearer <token>`. Fixtures and the cleanup script both use it, so auth is configured in exactly one place. |
| `api/ApiClient.ts` | Sends every HTTP request and logs the call and its duration. **Retries:** after a network error or a 502/503/504, only `GET` is retried, because a repeated POST/PATCH/PUT/DELETE could act twice (for example open a second issue). Rate-limit rejections (403/429 with rate-limit headers) are retried for every method, waiting for the reset if it is under about a minute away, because GitHub rejected those requests before doing anything. **Pagination:** `getAllPages()` follows the `Link: rel="next"` header page by page. It never throws because of a status code; for setup and cleanup code, `assertStatus(result, 201)` throws an `ApiError` instead. |
| `api/ApiError.ts` | A clear error message that includes method, URL, status and body. |
| `api/services/UserService.ts` | `GET /user`, `GET /users/{username}`, `GET /rate_limit`. |
| `api/services/RepositoryService.ts` | `GET /repos/{owner}/{repo}`, `POST /user/repos`, `PATCH /repos/{owner}/{repo}`, `GET /user/repos`, `DELETE /repos/{owner}/{repo}`. Update and delete **refuse** any repository whose name does not start with `TEST_REPO_PREFIX-`, and delete also refuses repositories not owned by the token's account. |
| `api/services/IssuesService.ts` | Everything about issues: list (filter by state, label or assignee; one page or all pages), get, create, update, close, reopen; check whether a user can be assigned and add or remove assignees; create labels and add them to an issue; add, list, read and edit comments. Writes only work in test repositories, because anyone may open issues on public repositories. GitHub's REST API cannot delete issues, so they disappear with the test repository. |
| `api/services/ContentsService.ts` | Get, create, update and delete files (`/repos/{owner}/{repo}/contents/{path}`). Encodes content to base64 for you; `decodeContent()` reads it back. Writes only work in test repositories. |
| `api/services/GitDataService.ts` | Git database endpoints, used to create a file and commit it as two separate steps: create a blob (the content), a tree (the file at its path), a commit, then move a prefixed branch to the commit (fast-forward only). Test repositories only. |
| `api/services/PullRequestService.ts` | Pull requests: list, create, get, update, close, reopen, list changed files, merge and check whether merged; conversation comments and line comments; request reviewers, submit and list reviews; `waitForMergeability()` re-reads the PR until GitHub has computed whether it can be merged. Writes only work in test repositories, and nothing bypasses branch protection. |
| `api/services/BranchService.ts` (protection) | `getProtection()` and `requirePullRequestReviews()`: protect a test repository's branch so it needs approving reviews, enforced for administrators too. Never used on real repositories. |
| `api/services/RepositoryService.ts` (collaborators) | `addCollaborator()`, `getCollaboratorPermission()` and `acceptInvitation()`: the reviewer account joins only test repositories owned by the test account. |
| `api/services/BranchService.ts` | List branches (single page or all pages), get one branch, create a branch reference (`POST git/refs`), delete one (`DELETE git/refs/heads/…`). Deletes only branches with the test prefix in test repositories, so a default or real branch can never be removed. `getHeadSha()` returns the commit a branch points at and throws if the branch cannot be read. |
| `api/services/SearchService.ts` | `GET /search/repositories` with sorting and paging options. |
| `api/schemas/index.ts` | JSON Schemas describing what a valid user, repository, issue, search result, error and rate-limit response must contain. They check required fields and types only, so they keep working when GitHub adds new fields. |
| `utils/schemaValidator.ts` | Runs a JSON Schema check with Ajv and returns readable error messages. |
| `utils/dataFactory.ts` | Creates unique test data: repository names like `pw-autotest-repo-1765770000000-a1b2c3`, issue titles, a username that does not exist. Unique names let parallel tests run without clashing. |
| `pages/BasePage.ts` | Shared parent of all pages: the header search box, and an `open()` helper that waits for the page to be ready. |
| `pages/HomePage.ts` | github.com home page: *Sign in*, *Sign up*, search button. |
| `pages/SearchResultsPage.ts` | Search results list, result titles, result count, and a link to a given repository. |
| `pages/RepositoryPage.ts` | Repository tabs (*Code*, *Issues*, *Pull requests*, *Settings*), the green *Code* button, the *Public/Private* badge, the *About* box and its description, the README, the *forked from* line, and `updateDescription()` (edits the description through the About dialog). |
| `pages/NewRepositoryPage.ts` | The *Create a new repository* form (`/new`): name, description, visibility, *Create repository* button and the *already exists* message. `chooseVisibility()` works with both GitHub layouts (radio buttons and the visibility menu). |
| `pages/RepositorySettingsPage.ts` | Repository settings: walks the 3-step *Delete this repository* dialog and enters the password if GitHub asks to confirm access (sudo mode). |
| `pages/IssuesPage.ts` | Issues: the list page (*Open*/*Closed* filters, search box, issue links), the new-issue form, and a single issue (title, state badge, description, assignees and labels sidebar, comments, *Close issue*/*Reopen issue*). Helpers create an issue, assign yourself, add labels, edit the title and description, add and edit comments. The header comment says which locators were checked on the live site and which only appear for a logged-in user. |
| `pages/PullRequestPage.ts` | A pull request: the compare page that creates one, the title, *Open/Closed/Merged* badge, branch summary, *Files changed* tab and file tree, comment box, review dialog, merge box, *Close/Reopen pull request*. The header comment says which locators were checked on the live site. |
| `pages/ForkPage.ts` | The fork form (`/{owner}/{repo}/fork`): gives the fork a prefixed name so cleanup can delete it. |
| `pages/LoginPage.ts` | Username, password, *Sign in* button, error alert and the 2FA code field. |
| `fixtures/api.fixtures.ts` | Prepares API objects for tests: an authenticated client (`api`), an `anonymousApi`, an `invalidTokenApi` for negative tests, all services, the `testAccount` (who owns the token), a **`testRepository`** created once per worker and deleted at the end, a **`repoTracker`** that deletes any repository a test creates (through the API or the UI), **`seedRepository()`**, which creates a prefixed repository already registered for cleanup, **`seedBranch()`**, which creates a prefixed branch with one commit in `testRepository` (ready to be a pull request head), **`seedIssue()`**, which opens an issue in `testRepository`, **`seedPullRequest()`**, which creates an isolated branch, a commit and an open pull request, and a **`branchTracker`** that deletes every seeded branch after the test. For reviews it adds `reviewerAccount` and `reviewerPullService` (the second account), **`protectedRepository`** (a temporary public repository whose default branch requires 1 approval, also for admins) and **`reviewRepository`** (the same repository with the reviewer invited with write access). |
| `fixtures/workflow.fixtures.ts` | The **`workflow`** fixture for end-to-end runs: register the repository and branches before creating them, `note()` facts for the report, and `cleanup()` deletes them (branches first, then the repository) and returns what it removed. If the workflow fails before its cleanup step, the fixture cleans up instead. A `workflow-summary.json` listing every created resource is attached to the report. The API fixtures also add **`gitDataService`** and **`grantReviewerAccess(repository)`**, which invites the reviewer account with write access and has it accept with its own token. |
| `fixtures/ui.fixtures.ts` | Gives tests ready-made page objects: `homePage`, `loginPage`, `searchPage`, `repoPage`, `newRepoPage`, `repoSettingsPage`, `forkPage`, `issuesPage`, `pullRequestPage`. It builds on the API fixtures, so one UI test can arrange data through the API, act in the browser and verify through the API. |
| `fixtures/expect.ts` | **Reusable response validation.** `expect(result).toHaveStatus(200)`, `expect(body).toMatchSchema(schema)`, `expect(result).toBeGitHubError(404, 'Not Found')` (status, error-body shape and message in one line; pass `[403, 404]` when GitHub documents either) and `expect(result).toHaveGitHubHeaders()` (JSON content type, request ID, selected API version, numeric rate-limit headers). Failure messages name the request and show the response body. |
| `fixtures/assertions.ts` | `expectMergeState(pullService, repository, number, 'clean' \| 'blocked')` polls until GitHub reports that merge state. Every merge in the suites waits for `clean` first, so no test merges before GitHub allows it. |
| `fixtures/index.ts` | Exports the combined `test` and `expect`. Every spec imports them from `@src/fixtures`. |

### Test data (`test-data/`)

| File | In plain words |
|------|----------------|
| `users.json` | Public accounts to look up (`octocat`, `github`) and their expected type. |
| `repositories.json` | Well-known public repositories used for read-only checks, plus one that does not exist. |
| `search.json` | Search queries with the repository each should find, a query with no results, and a language filter query. |
| `api-resources.json` | Public resources for read-only API tests: a known file (`octocat/Hello-World` `README`) with its exact text and a real commit, repositories with many branches, issues and pull requests (for pagination), and a number that never exists. |
| `issues.json` | Issue descriptions and comments, label colour, an invalid state value, and the badge names GitHub shows for a closed issue (*Closed*, *Done*, *Not planned*…). |
| `pull-requests.json` | Commit message, PR description, comment and review texts, the number of lines in a seeded file, and the badge texts. |
| `workflow.json` | File path, content and commit message, pull request and issue texts, and the approval comment for WF-E2E-01. |
| `repository-management.json` | Visibilities to check, the repository used for fork tests (`octocat/Spoon-Knife`, GitHub's practice repository), a repository the test account does not own, and standard descriptions. |

Tests loop over these lists, so **adding a row to the JSON adds a test**. This is data-driven testing.

### Tests (`tests/`)

| File | What it checks |
|------|----------------|
| `setup/auth.setup.ts` | Logs in once through the UI (with optional 2FA code) and saves the session to `playwright/.auth/user.json`. Skipped when no UI credentials are set. |
| `api/user.api.spec.ts` | User profiles, unknown user (404), `/user` with token, without auth (401) and with a bad token (401), unsupported API version (400), conditional request with ETag (304), rate-limit data. |
| `api/repository.api.spec.ts` | GET, POST, PATCH, DELETE repository, plus `/user/repos` pagination (API-REPO-01…17). |
| `api/contents.api.spec.ts` | GET a file, PUT to create and to update a file, DELETE a file (API-CONT-01…12). |
| `api/issue.api.spec.ts` | GET issues (with pagination), POST an issue, PATCH an issue, POST a comment (API-ISS-01…16). |
| `api/issues.spec.ts` | Issue management FR-ISS-01 to FR-ISS-04 (API-TC-01…15): create with and without a title, description, assign, labels, open/closed filters, update title and description, comments and comment edits, close, reopen, unauthorized updates, state consistency. |
| `api/pull-requests.spec.ts` | Pull request workflow FR-PR-01 to FR-PR-05 (API-TC-01…15): branch, commit, create, details, changed files, comments, author comment review, author cannot approve, reviewer approval and change request, protected-branch merge block, merge, merged state, close, reopen, unauthorized merge. |
| `api/pull-request.api.spec.ts` | GET pull requests, POST a pull request, GET details, PUT merge (API-PR-01…17). |
| `api/branch.api.spec.ts` | GET branches (with pagination), POST a Git reference, DELETE an eligible Git reference (API-BR-01…14). |
| `api/search.api.spec.ts` | Expected repositories found, `per_page` honoured, language filter, missing `q` (422), no-result query. |
| `e2e/github-workflow.spec.ts` | WF-E2E-01, the end-to-end delivery workflow: repository, branch, file, commit, pull request, reviewer approval, merge, issue, close, cleanup. Each of the 15 steps is a named `test.step` with its requirement ID. |
| `ui/home.spec.ts` | Home page loads with its main buttons; *Sign in* opens the login page. |
| `ui/search.spec.ts` | Header search, data-driven results, clicking a result, empty-result message. |
| `ui/repository.spec.ts` | Repository page sections for several repositories; 404 page for an unknown one. |
| `ui/login.spec.ts` | Login form visible; wrong credentials show *Incorrect username or password.*; empty form is blocked. |
| `ui/authenticated.spec.ts` | With a saved session, a settings page opens without a login prompt. |
| `ui/repository-access.spec.ts` | Logged-out visitors: sent to sign-in from `/new` and from forking, get 404 on another repository's settings and on a private test repository. |
| `ui/issues.spec.ts` | Issue management in the browser, FR-ISS-01 to FR-ISS-04 (UI-TC-01…15), each checked through the API too. UI-TC-14 checks a logged-out visitor cannot change an issue. Chromium only. |
| `ui/pull-requests.spec.ts` | Pull request workflow in the browser, FR-PR-01 to FR-PR-05 (UI-TC-01…15), each checked through the API too. Chromium only. |
| `ui/repository-management.spec.ts` | Logged-in test account (FR-REP-01 to FR-REP-05): create public/private, name required, duplicate name, description, visibility badge, repository details, no admin rights on others' repositories, update description, delete, deleted repository unavailable, fork. Chromium only. |

### Scripts

| File | In plain words |
|------|----------------|
| `scripts/ci-capabilities.ts` | Checks which credentials are configured and valid (token, scopes, separate reviewer account, UI login with 2FA secret) and prints a yes/no table. The CI workflow uses it to decide which secrets each job receives. |
| `scripts/scrub-secrets.ts` | Replaces token, password, TOTP secret and login-cookie values with `***` in all report files, also inside trace zips and the HTML report. `--check` fails if any value remains. |
| `scripts/cleanup-test-repos.ts` | A safety net for runs that crashed before cleanup. It lists repositories owned by the token's account that start with the prefix and are older than 60 minutes. It only **deletes** when you pass `--confirm`. |
| `scripts/rtm-check.ts` | Checks the traceability matrix against the real test list (`playwright test --list`, which runs no tests). It fails if an "Automated" row points to a test that does not exist. It warns about tests that no row traces. `--report` writes `traceability/RTM-coverage.md`. |

---

## Requirement traceability matrix (RTM)

The traceability matrix maps the *GitHub Business and Software Requirements Specification v1.0* (BR, FR, API, NFR and WF requirements) to test cases.

| File | What it is |
|------|------------|
| [`traceability/rtm.csv`](traceability/rtm.csv) | The matrix itself, one row per test case. Columns: requirement, test case ID, scenario, preconditions, steps, expected result, UI/API/E2E, positive/negative, priority, automation status, execution gate, test file and title reference, assumptions, notes. Opens in Excel or Sheets. |
| [`traceability/RTM-gap-analysis.md`](traceability/RTM-gap-analysis.md) | Missing acceptance criteria, assumptions to validate, ID mismatches between test titles and the spec, and the mapping of section 15 contracts and section 18 exception scenarios. |
| [`traceability/RTM-coverage.md`](traceability/RTM-coverage.md) | Generated coverage summary per requirement. |

**When you add or change a test:** update its row (or append a new `TC-<Requirement ID>-<nn>` row), then run:

```bash
npm run rtm:check     # fails on broken references, bad IDs or invalid values
npm run rtm:report    # also regenerates traceability/RTM-coverage.md
```

"Automated" means a test exists. It does not mean the test has passed. The **Execution Gate** column shows which credentials each test needs.

## Test IDs in test titles

Every test name starts with its requirement ID, for example `API-REPO-02: GET returns 404 for a repository that does not exist`. The ID therefore shows up in every report, and `npx playwright test --grep API-REPO-02` runs just that requirement. Tags (`@smoke`, `@negative`, `@security`, `@safety`) group tests by kind.

| ID | Requirement | Type | Needs |
|----|-------------|------|-------|
| REQ-API-001 | Public user profile is returned and valid | Positive, data-driven | – |
| REQ-API-002 | Unknown user returns 404 | Negative | – |
| REQ-API-003 | Authenticated user is returned for a valid token | Positive | `GH_TOKEN` |
| REQ-API-004 | `/user` without auth returns 401 | Negative | – |
| REQ-API-005 | Invalid token returns 401 *Bad credentials* | Negative, security | – |
| REQ-API-006 | Rate-limit info is exposed | Positive | – |
| REQ-API-030 | Repository search finds expected repository | Positive, data-driven | – |
| REQ-API-031 | Search honours `per_page` | Positive | – |
| REQ-API-032 | Search honours language qualifier | Positive | – |
| REQ-API-033 | Search without `q` returns 422 | Negative | – |
| REQ-API-034 | Nonsense query returns empty result | Negative | – |
| REQ-UI-001 | Home page loads with calls to action | Positive, smoke | – |
| REQ-UI-002 | *Sign in* opens the login page | Positive | – |
| REQ-UI-010 | Header search shows results | Positive, smoke | – |
| REQ-UI-011 | Search results include expected repository | Positive, data-driven | – |
| REQ-UI-012 | Opening a result shows the repository | Positive | – |
| REQ-UI-013 | Empty search shows *0 results* | Negative | – |
| REQ-UI-020 | Repository page shows main sections | Positive, data-driven | – |
| REQ-UI-021 | Unknown repository shows 404 page | Negative | – |
| REQ-UI-030 | Login form is shown | Positive, smoke | – |
| REQ-UI-031 | Invalid credentials are rejected | Negative (Chromium only) | – |
| REQ-UI-032 | Empty login form is blocked | Negative | – |
| REQ-UI-040 | Logged-in user reaches settings | Positive | UI credentials |

"write tests" means `GH_TOKEN` is set and `ENABLE_WRITE_TESTS=true`.

### REST API suite

No requirement IDs were supplied with the API specification, so this suite uses `API-<AREA>-<NN>`: `API-REPO`, `API-CONT`, `API-ISS`, `API-PR`, `API-BR`. Run one area with `npx playwright test --grep API-PR`. To map them to your own specification IDs, rename the prefix in the test titles.

Each spec has two parts: **public data (no token needed)**, with read-only calls on public repositories and anonymous write attempts that GitHub must reject with 401, and **test repository**, which needs `GH_TOKEN` and `ENABLE_WRITE_TESTS=true` and only writes inside the account's own temporary repositories.

| ID | Endpoint | Scenario | Type | Needs |
|----|----------|----------|------|-------|
| API-REPO-01 | `GET /repos/{owner}/{repo}` | Details, schema and standard headers (data-driven) | Positive | – |
| API-REPO-02 | `GET /repos/{owner}/{repo}` | Unknown repository → 404 | Negative | – |
| API-REPO-03 | `POST /user/repos` | No authentication → 401 | Negative, security | – |
| API-REPO-04 | `POST /user/repos` | Invalid token → 401 | Negative, security | – |
| API-REPO-05 | `PATCH /repos/{owner}/{repo}` | No authentication → 401 | Negative, security | – |
| API-REPO-06 | – | Service refuses to change or delete a non-test repository | Safety | – |
| API-REPO-07 | `GET /repos/{owner}/{repo}` | Private repository hidden from anonymous callers (404) | Negative, security | write tests |
| API-REPO-08 | `GET /user/repos` | Pagination via `Link` headers, no duplicates | Positive | write tests |
| API-REPO-09 | `POST /user/repos` | Create private repository → 201 | Positive | write tests |
| API-REPO-10 | `POST /user/repos` | Duplicate name → 422, original unchanged | Negative | write tests |
| API-REPO-11 | `POST /user/repos` | Empty name → 422 | Negative | write tests |
| API-REPO-12 | `PATCH /repos/{owner}/{repo}` | Update description and `has_issues` | Positive | write tests |
| API-REPO-13 | `PATCH /repos/{owner}/{repo}` | Unknown repository → 404 | Negative | write tests |
| API-REPO-14 | `PATCH /repos/{owner}/{repo}` | No admin rights → 403/404 | Negative, security | write tests |
| API-REPO-15 | `DELETE /repos/{owner}/{repo}` | Delete test repository → 204, then 404 | Positive | write tests |
| API-REPO-16 | `DELETE /repos/{owner}/{repo}` | Already deleted → 404 | Negative | write tests |
| API-REPO-17 | `DELETE /repos/{owner}/{repo}` | Invalid token → 401, repository still exists | Negative, security | write tests |
| API-CONT-01 | `GET …/contents/{path}` | File with base64 content, sha, `ETag` = sha | Positive | – |
| API-CONT-02 | `GET …/contents/{path}` | Unknown path → 404 | Negative | – |
| API-CONT-03 | `PUT …/contents/{path}` | No authentication → 401 | Negative, security | – |
| API-CONT-04 | `PUT …/contents/{path}` | Create file → 201, read back identical | Positive | write tests |
| API-CONT-05 | `PUT …/contents/{path}` | Update with current sha → 200, new sha | Positive | write tests |
| API-CONT-06 | `PUT …/contents/{path}` | Existing file without sha → 422 | Negative | write tests |
| API-CONT-07 | `PUT …/contents/{path}` | Outdated sha → 409, content unchanged | Negative | write tests |
| API-CONT-08 | `PUT …/contents/{path}` | Content not base64 → 422 | Negative | write tests |
| API-CONT-09 | `PUT …/contents/{path}` | No push access → 403/404 | Negative, security | write tests |
| API-CONT-10 | `DELETE …/contents/{path}` | Delete file → 200, then 404 | Positive | write tests |
| API-CONT-11 | `DELETE …/contents/{path}` | Unknown file → 404 | Negative | write tests |
| API-CONT-12 | `DELETE …/contents/{path}` | Missing sha → 422, file kept | Negative | write tests |
| API-ISS-01 | `GET …/issues` | One page at a time via `Link` (cursor pagination) | Positive | – |
| API-ISS-02 | `GET …/issues` | Unknown repository → 404 | Negative | – |
| API-ISS-03 | `POST …/issues/{n}/comments` | No authentication → 401 | Negative, security | – |
| API-ISS-04 | – | Service refuses to write issues outside test repositories | Safety | – |
| API-ISS-05 | `POST …/issues` | Create issue → 201 | Positive | write tests |
| API-ISS-06 | `POST …/issues` | Same POST twice → two different issues (not idempotent) | Positive | write tests |
| API-ISS-07 | `POST …/issues` | Missing title → 422 | Negative | write tests |
| API-ISS-08 | `POST …/issues` | Issues disabled → 410 | Negative | write tests |
| API-ISS-09 | `POST …/issues` | Invalid token → 401 | Negative, security | write tests |
| API-ISS-10 | `GET …/issues` | All pages contain every created issue | Positive | write tests |
| API-ISS-11 | `PATCH …/issues/{n}` | Update title, body, state, state_reason | Positive | write tests |
| API-ISS-12 | `PATCH …/issues/{n}` | Invalid state → 422 or ignored; the issue stays open | Negative | write tests |
| API-ISS-13 | `PATCH …/issues/{n}` | Unknown issue → 404 | Negative | write tests |
| API-ISS-14 | `POST …/issues/{n}/comments` | Add comment → 201 | Positive | write tests |
| API-ISS-15 | `POST …/issues/{n}/comments` | Missing body → 422 | Negative | write tests |
| API-ISS-16 | `POST …/issues/{n}/comments` | Unknown issue → 404 | Negative | write tests |
| API-PR-01 | `GET …/pulls` | List with `Link` pagination | Positive | – |
| API-PR-02 | `GET …/pulls/{n}` | Details incl. `merged`, `commits`, `changed_files` | Positive | – |
| API-PR-03 | `GET …/pulls/{n}` | Unknown pull request → 404 | Negative | – |
| API-PR-04 | `POST …/pulls` | No authentication → 401 | Negative, security | – |
| API-PR-05 | `PUT …/pulls/{n}/merge` | No authentication → 401 | Negative, security | – |
| API-PR-06 | `POST …/pulls` | Create pull request → 201 | Positive | write tests |
| API-PR-07 | `POST …/pulls` | Second PR for same branches → 422 | Negative | write tests |
| API-PR-08 | `POST …/pulls` | No commits between head and base → 422 | Negative | write tests |
| API-PR-09 | `POST …/pulls` | Unknown head branch → 422 | Negative | write tests |
| API-PR-10 | `GET …/pulls` | All pages contain the created PRs | Positive | write tests |
| API-PR-11 | `GET …/pulls/{n}` | Details: 1 commit, 1 changed file, head sha | Positive | write tests |
| API-PR-12 | `GET …/pulls/{n}` | Unknown number → 404 | Negative | write tests |
| API-PR-13 | `PUT …/pulls/{n}/merge` | Squash merge → 200, PR merged, file on base | Positive | write tests |
| API-PR-14 | `PUT …/pulls/{n}/merge` | Already merged → 405, or 200 with the same merge commit (no second merge) | Negative | write tests |
| API-PR-15 | `PUT …/pulls/{n}/merge` | Outdated head sha → 409, not merged | Negative | write tests |
| API-PR-16 | `PUT …/pulls/{n}/merge` | Invalid merge method → 422 | Negative | write tests |
| API-PR-17 | `PUT …/pulls/{n}/merge` | Invalid token → 401, not merged | Negative, security | write tests |
| API-BR-01 | `GET …/branches` | List with `Link` pagination | Positive | – |
| API-BR-02 | `GET …/branches` | Several pages, no duplicates | Positive | – |
| API-BR-03 | `GET …/branches` | Unknown repository → 404 | Negative | – |
| API-BR-04 | `POST …/git/refs` | No authentication → 401 | Negative, security | – |
| API-BR-05 | – | Service never deletes default or non-test branches | Safety | – |
| API-BR-06 | `GET …/branches` | New repository lists its default branch | Positive | write tests |
| API-BR-07 | `POST …/git/refs` | Create branch reference → 201 | Positive | write tests |
| API-BR-08 | `POST …/git/refs` | Existing reference → 422 | Negative | write tests |
| API-BR-09 | `POST …/git/refs` | Unknown sha → 422 | Negative | write tests |
| API-BR-10 | `POST …/git/refs` | Ref without `refs/` → 422 | Negative | write tests |
| API-BR-11 | `POST …/git/refs` | No push access → 403/404 | Negative, security | write tests |
| API-BR-12 | `GET …/branches` | All pages contain every branch | Positive | write tests |
| API-BR-13 | `DELETE …/git/refs/heads/{branch}` | Delete eligible branch → 204, then 404 | Positive | write tests |
| API-BR-14 | `DELETE …/git/refs/heads/{branch}` | Unknown reference → 422 | Negative | write tests |

How the API suite stays safe and reliable:

- **Unique data.** Repositories, branches and file paths include a timestamp and random suffix.
- **Writes only where allowed.** Every service that writes refuses repositories without the test prefix, so a bug can never post to a real project. Permission tests (API-REPO-14, API-CONT-09, API-BR-11) send writes to `octocat/Hello-World` with a token that has no rights there; GitHub rejects them before anything changes.
- **Cleanup.** Files, branches, issues and pull requests are created inside the worker's temporary `testRepository`, which is deleted when the worker finishes. Extra repositories are registered for cleanup before they are created.
- **Non-idempotent calls.** POST is never retried after a server error, and tests such as API-ISS-06, API-REPO-10, API-PR-07 and API-PR-14 check that repeating a call does not behave like the first.
- **Rate limits.** Requests use the token's 5,000/hour limit; short rate-limit waits are absorbed by the client. Without a token, GitHub allows only 60 requests per hour, which is about two runs of the public tests.

### Issue management (UI and API)

The requirement text for FR-ISS-01 to FR-ISS-04 was not supplied, so scenarios are grouped like this. Adjust the IDs in the two spec files if your specification groups them differently.

| Req ID | Scope |
|--------|-------|
| FR-ISS-01 | Create an issue |
| FR-ISS-02 | Assign and label an issue |
| FR-ISS-03 | Filter, update, close and reopen an issue; permissions; UI/API consistency |
| FR-ISS-04 | Comment on an issue and edit comments |

| # | Scenario | Req ID | API test (`tests/api/issues.spec.ts`) | UI test (`tests/ui/issues.spec.ts`) |
|---|----------|--------|---------------------------------------|-------------------------------------|
| 1 | Create an issue with a valid title | FR-ISS-01 | API-TC-01 | UI-TC-01 |
| 2 | Create an issue without a title | FR-ISS-01 | API-TC-02 (missing and empty title → 422, nothing created) | UI-TC-02 (form not submitted, nothing created) |
| 3 | Create an issue with a description | FR-ISS-01 | API-TC-03 | UI-TC-03 |
| 4 | Assign an issue to an eligible user | FR-ISS-02 | API-TC-04, API-TC-04b (ineligible user ignored) | UI-TC-04 |
| 5 | Add labels to an issue | FR-ISS-02 | API-TC-05, API-TC-05b (duplicate label → 422) | UI-TC-05 |
| 6 | Filter open issues | FR-ISS-03 | API-TC-06, API-TC-06a (public) | UI-TC-06 |
| 7 | Filter closed issues | FR-ISS-03 | API-TC-07, API-TC-07a/b (public, invalid state → 422) | UI-TC-07 |
| 8 | Update an issue title | FR-ISS-03 | API-TC-08 | UI-TC-08 |
| 9 | Update an issue description | FR-ISS-03 | API-TC-09, API-TC-09b (unknown issue → 404) | UI-TC-09 |
| 10 | Add a comment | FR-ISS-04 | API-TC-10, API-TC-10b (empty comment → 422) | UI-TC-10 |
| 11 | Edit a comment with permission | FR-ISS-04 | API-TC-11, API-TC-11b (unknown comment → 404) | UI-TC-11 |
| 12 | Close an issue | FR-ISS-03 | API-TC-12 | UI-TC-12 |
| 13 | Reopen an issue | FR-ISS-03 | API-TC-13, API-TC-13b (invalid state → 422 or ignored; issue stays open) | UI-TC-13 |
| 14 | Unauthorized updates are rejected | FR-ISS-03, FR-ISS-04 | API-TC-14 (no token / bad token → 401, nothing changed), API-TC-14a (service refuses non-test repositories) | UI-TC-14 (logged-out visitor has no edit controls) |
| 15 | UI and API show the same state | FR-ISS-03 | API-TC-15 (PATCH, GET and state filters agree) | UI-TC-15 (API→UI and UI→API) |

Needs: API-TC-06a, 07a, 07b and 14a run without a token. Other API tests need `GH_TOKEN` and `ENABLE_WRITE_TESTS=true`. UI-TC-14 needs the same. Every other UI test needs "UI login + write tests" (see below). All issues, labels and comments are created in the temporary test repository and removed with it.

### Pull requests (UI and API)

No requirement IDs were supplied for pull requests, so the suite uses FR-PR-01 to FR-PR-05. Rename them in the two spec files if your specification uses other IDs.

| Req ID | Scope |
|--------|-------|
| FR-PR-01 | Feature branch and commit |
| FR-PR-02 | Create and inspect a pull request |
| FR-PR-03 | Comments and reviews |
| FR-PR-04 | Merge: branch protection, merging, merged state, unauthorized merge |
| FR-PR-05 | Close and reopen |

| # | Scenario | Req ID | API test (`tests/api/pull-requests.spec.ts`) | UI test (`tests/ui/pull-requests.spec.ts`) | Needs |
|---|----------|--------|------------------------------------------------|----------------------------------------------|-------|
| 1 | Create a feature branch | FR-PR-01 | API-TC-01 (+ duplicate branch → 422) | UI-TC-01 | token |
| 2 | Commit a file to the feature branch | FR-PR-01 | API-TC-02 (file on the branch only) | UI-TC-02 | token |
| 3 | Create a pull request | FR-PR-02 | API-TC-03 (+ duplicate PR → 422) | UI-TC-03 | token |
| 4 | Verify pull request details | FR-PR-02 | API-TC-04 | UI-TC-04 | token |
| 5 | Verify changed files | FR-PR-02 | API-TC-05, API-TC-05b (unknown PR → 404) | UI-TC-05 | token |
| 6 | Add a pull request comment | FR-PR-03 | API-TC-06 (conversation + line comment), API-TC-06b (line outside the diff → 422) | UI-TC-06 | token |
| 7 | Submit an eligible review | FR-PR-03 | API-TC-07 (author COMMENT review), API-TC-07b (author APPROVE / REQUEST_CHANGES → 422) | UI-TC-07 (Approve disabled for the author) | token |
| 8 | Approve with a separate reviewer | FR-PR-03 | API-TC-08 | UI-TC-08 | reviewer token |
| 9 | Request changes | FR-PR-03 | API-TC-09, API-TC-09b (no body → 422) | UI-TC-09 | reviewer token |
| 10 | Verify merge restrictions | FR-PR-04 | API-TC-10 (protected branch, no approval → 405) | UI-TC-10 | token |
| 11 | Merge an eligible pull request | FR-PR-04 | API-TC-11 (unprotected), API-TC-11b (protected, after approval) | UI-TC-11 | token (11b: reviewer token) |
| 12 | Verify merged state | FR-PR-04 | API-TC-12 | UI-TC-12 | token |
| 13 | Close an unmerged pull request | FR-PR-05 | API-TC-13 | UI-TC-13 | token |
| 14 | Reopen an eligible pull request | FR-PR-05 | API-TC-14, API-TC-14b (head branch deleted → 422) | UI-TC-14 | token |
| 15 | Unauthorized merge is rejected | FR-PR-04 | API-TC-15 (bad token / anonymous), API-TC-15a (services refuse real repos, no token needed), API-TC-15b (signed-in user without access), API-TC-15c (stale SHA → 409) | UI-TC-15 (logged-out visitor has no merge controls) | token (15b: reviewer token) |

"token" means `GH_TOKEN` + `ENABLE_WRITE_TESTS=true`; UI tests also need the UI login of the same account (except UI-TC-15, which is logged out). "reviewer token" adds `GH_REVIEWER_TOKEN` for a second account.

How these tests respect GitHub's rules:

- **The author never approves their own pull request.** Approvals and change requests come only from the reviewer account. API-TC-07b and UI-TC-07 prove GitHub refuses self-approval.
- **Branch protection is respected, not bypassed.** Protected-branch tests use a temporary public repository (GitHub Free protects branches only in public repositories). Its default branch requires 1 approving review, also for administrators (`enforce_admins`), so the owner's token cannot merge around it. Merges without approval only happen after the test confirms the base branch is unprotected.
- **Isolated branches, careful cleanup.** Every branch is `<TEST_REPO_PREFIX>-<label>-<timestamp>-<random>`, registered with `branchTracker` before it is created and deleted after the test. Branch deletion refuses unprefixed branches. The reviewer is invited only to temporary test repositories and accepts only those invitations. Everything else is removed with the temporary repository.
- **Browser and reviewer.** UI tests stay logged in as the author. The reviewer's decision is submitted through the API with the reviewer's token, and the UI is checked for the result.

### End-to-end workflow WF-E2E-01

`tests/e2e/github-workflow.spec.ts` runs one business workflow as a single test. Each step is a `test.step` named `WF-E2E-01-Sxx [requirement] title`, so the HTML report, Allure and the trace viewer show exactly which step failed. The test also carries `workflow` and `requirements` annotations and the tags `@e2e @workflow @requires-reviewer`. Run it with `npm run test:e2e` or `npx playwright test --grep WF-E2E-01`.

| Step | Req ID | Action | Checked by |
|------|--------|--------|------------|
| S01 | FR-REP-01 | Create a dedicated public test repository, protect its default branch (1 approval, admins included), give the reviewer write access | API |
| S02 | FR-REP-02 | Verify the repository (schema, visibility, description, protected default branch) | API |
| S03 | FR-PR-01 | Create a feature branch from the default branch | API |
| S04 | FR-PR-01 | Create a file on the branch (blob + tree); not committed yet, so the branch does not contain it | API |
| S05 | FR-PR-01 | Commit and move the branch; the file is on the branch but not on the default branch | API |
| S06 | FR-PR-02 | Create a pull request | API |
| S07 | FR-PR-02 | Verify details, changed files, and that merging is **blocked** (no approval yet) | API |
| S08 | FR-PR-03 | Request a review; the separate reviewer account approves the exact head commit | API (reviewer token) |
| S09 | FR-PR-04 | Wait until GitHub reports the PR as mergeable (`clean`), then merge that commit | API |
| S10 | FR-PR-04 | Verify the merged state: merged flag, merge commit on the default branch, file present, *Merged* badge | API + UI |
| S11 | FR-ISS-01 | Create an issue | API |
| S12 | FR-ISS-01 | Verify the issue page and the open-issue list | UI |
| S13 | FR-ISS-03 | Close the issue (reason *completed*); the badge changes | API + UI |
| S14 | FR-ISS-03 | Verify the final state: closed, reason, closed by, listed under closed only | API |
| S15 | FR-REP-04 | Delete the feature branch and the repository, then confirm the repository returns 404 | API |

Needs `GH_TOKEN`, `ENABLE_WRITE_TESTS=true` and `GH_REVIEWER_TOKEN` (a different account); otherwise it is skipped. No browser login is needed, because the repository is public and the UI checks are made logged out. Nothing is bypassed: the owner's token cannot merge until the reviewer approves, and the merge is only attempted once GitHub says the rules are met. Only resources the workflow registered are deleted. If a step fails, the fixture still deletes them, and the screenshot, trace and `workflow-summary.json` are attached to the report.

### Repository management (UI)

Run them with `npx playwright test --grep FR-REP`. Run one requirement with, for example, `--grep FR-REP-04`, or one scenario with `--grep TC-11`.

| ID | Scenario | Test | Type | Needs |
|----|----------|------|------|-------|
| FR-REP-01 | TC-01 Create a public repository | `repository-management.spec.ts` | Positive, smoke | UI login + write tests |
| FR-REP-01 | TC-02 Create a private repository | `repository-management.spec.ts` | Positive | UI login + write tests |
| FR-REP-01 | TC-03 Repository name is mandatory | `repository-management.spec.ts` | Negative | UI login + write tests |
| FR-REP-01 | TC-04 Duplicate repository name | `repository-management.spec.ts` | Negative | UI login + write tests |
| FR-REP-01 | TC-05 Repository description is saved | `repository-management.spec.ts` | Positive | UI login + write tests |
| FR-REP-01 | TC-09a Logged-out visitor cannot open the create form | `repository-access.spec.ts` | Negative | – |
| FR-REP-02 | TC-06 Visibility badge (Public, Private) | `repository-management.spec.ts` | Positive, data-driven | UI login + write tests |
| FR-REP-02 | TC-07 Repository details | `repository-management.spec.ts` | Positive, smoke | UI login + write tests |
| FR-REP-02 | TC-09c Private repository hidden from logged-out visitor | `repository-access.spec.ts` | Negative, security | write tests |
| FR-REP-02 | TC-09d No admin access to repositories not owned | `repository-management.spec.ts` | Negative, security | UI login + write tests |
| FR-REP-03 | TC-08 Update repository description | `repository-management.spec.ts` | Positive | UI login + write tests |
| FR-REP-03 | TC-09b Settings hidden from logged-out visitor | `repository-access.spec.ts` | Negative | – |
| FR-REP-04 | TC-11 Delete a dedicated test repository | `repository-management.spec.ts` | Positive | UI login + write tests; password re-entry (sudo mode) |
| FR-REP-04 | TC-12 Deleted repository is unavailable | `repository-management.spec.ts` | Negative | UI login + write tests |
| FR-REP-05 | TC-10 Fork an eligible repository | `repository-management.spec.ts` | Positive | UI login + write tests; no existing fork of `octocat/Spoon-Knife` |
| FR-REP-05 | TC-10a Logged-out visitor must sign in to fork | `repository-access.spec.ts` | Negative | – |

"UI login + write tests" means `GH_USERNAME`, `GH_PASSWORD` (plus `GH_TOTP_SECRET` if 2FA is on), `GH_TOKEN` and `ENABLE_WRITE_TESTS=true`. The login and the token must belong to the **same** test account. In reports these tests carry the tags `@requires-auth` and `@requires-token`, and tests with extra account conditions carry a `precondition` annotation.

How these tests stay safe:

- **Arrange through the API, act through the UI, verify both.** Test repositories are created with `seedRepository()`. After a UI action, the REST API confirms the real state (for example `private: true`, the new description, `fork: true`).
- **Unique names.** Every repository, including forks, is named `<TEST_REPO_PREFIX>-<label>-<timestamp>-<random>`.
- **Only automation's resources are deleted.** Each repository is registered for cleanup *before* it is created, so cleanup also runs when a test fails half-way. Cleanup refuses anything without the prefix or not owned by the test account. TC-11 deletes, through the UI, only a repository the test itself just created.
- **Chromium only.** The logged-in tests run once instead of on three browsers, to limit how many repositories are created on GitHub.

---

## Safety and test data cleanup

The framework is designed so it **cannot damage real repositories**:

1. **Opt-in writes.** Nothing is created unless `ENABLE_WRITE_TESTS=true` and a token is present.
2. **Dedicated test repositories.** Write tests never use existing repositories. Each worker creates its own private repository named `<TEST_REPO_PREFIX>-repo-<timestamp>-<random>`.
3. **Name and owner guard.** `RepositoryService.update()` and `deleteTestRepository()` throw before sending any request if the name lacks the prefix or the owner is not the token's account. Tests `API-REPO-06`, `API-ISS-04` and `API-BR-05` prove this.
4. **Automatic cleanup.** Fixtures delete what they created in a `finally` block, so cleanup runs even when the test fails. Issues are closed (the REST API cannot delete them) and disappear with their repository.
5. **Sweeper for crashed runs.** `npm run cleanup:repos` lists stale prefixed repositories (dry run). `npm run cleanup:repos -- --confirm` deletes them. CI runs it after every pipeline.
6. **Dedicated account.** Use a separate GitHub test account and token, never a personal one.

---

## CI/CD with GitHub Actions

The workflow `.github/workflows/playwright.yml` runs on **pushes to `main`**, **pull requests to `main`** and **manually** (**Actions → Playwright Tests → Run workflow**).

| Job | Push / pull request | Manual run | Timeout |
|-----|--------------|------------|---------|
| **TypeScript, lint and RTM validation** | yes | yes | 10 min |
| **Check test prerequisites** | yes | yes | 5 min |
| **API tests** | read-only `@smoke` tests | full API project | 20 min |
| **UI tests** | Chromium | Chromium, or all 3 browsers (`browsers: all`) | 30 min |
| **End-to-end workflow** | never | only with `run_e2e`, write tests and a reviewer account | 25 min |
| **Sweep stale test repositories** | never | only after write tests | 10 min |
| **Combined HTML and Allure reports** | yes | yes | 15 min |

Every job installs Node.js 22 from `.nvmrc`, runs `npm ci`, and (UI and end-to-end jobs) installs the Playwright browsers it needs with their system dependencies.

**Artifacts** (kept 14 days, on the run's summary page): `playwright-html-report` (one HTML report merged from every job), `allure-report`, and per job `results-<job>` with the raw HTML report, Allure results, screenshots, videos, traces and `summary.md`.

### Safety by default

- **No destructive tests on pushes or pull requests.** `ENABLE_WRITE_TESTS` is `false` on these automatic runs. Write tests (they create and delete `pw-autotest-*` repositories) run only in a **manual** run with `run_write_tests` ticked **and** the repository variable `ALLOW_WRITE_TESTS=true`.
- **Prerequisites are checked before tests start.** The *Check test prerequisites* job (`scripts/ci-capabilities.ts`) validates the credentials and outputs yes/no flags, shown in the run summary. A job only receives a secret when its flag is yes:

  | Flag | Yes when | Unlocks |
  |------|----------|---------|
  | `api_token` | `TEST_GH_TOKEN` is accepted by GitHub | Authenticated read-only tests |
  | `write_tests` | write tests requested and allowed, token valid, classic token has `repo` + `delete_repo` | Tests that create, change and delete test resources |
  | `reviewer` | write tests on, and `TEST_GH_REVIEWER_TOKEN` is valid and belongs to a **different** account | Approval / change-request tests, end-to-end workflow |
  | `ui_login` | username and password set, and the TOTP secret too when `GH_MFA_REQUIRED=true` | Logged-in UI tests (MFA accounts never run without their 2FA secret) |

  Tests also check these conditions themselves (`test.skip`), so missing prerequisites mean **skipped**, never failed.
- **Pull requests from forks** get no secrets from GitHub, so they run only the public, anonymous tests.

### Secrets stay secret

- **Least privilege:** `permissions: contents: read` for the whole workflow; `actions/checkout` does not keep its token (`persist-credentials: false`).
- Secrets are never set for a whole job: each one goes only to the step that needs it, and never to `npm ci`.
- GitHub masks secret values in logs, and the framework logger masks them again. Nothing prints a secret: the prerequisite check prints yes/no only.
- **Reports are scrubbed before upload.** Playwright traces record full request headers (`Authorization: Bearer …`) and cookies, and the HTML, blob and Allure reports embed those traces. Before any upload, `npm run ci:scrub-reports` replaces every token, password, TOTP secret and login-cookie value with `***` (inside the zip files too), and `npm run ci:check-reports` fails the job if one remains. Without a successful check, nothing is uploaded. The saved login session is deleted at the end of the UI job.
- The workflow never uses `pull_request_target`, so code from a pull request never runs with secrets of the base repository.

### Configure the secrets and variables

Use **dedicated test accounts**, never your personal account.

1. **Create the tokens.** Signed in as the test account, open **Settings → Developer settings → Personal access tokens**.
   - *Classic token:* scopes `repo` and `delete_repo` (and `read:user`). The prerequisite check can verify these scopes.
   - *Fine-grained token:* resource owner = the test account, **All repositories**, permissions *Administration*, *Contents*, *Issues*, *Pull requests* = **Read and write**. Its scopes cannot be checked automatically.
   - For approval tests, sign in as a **second** test account and create a token with scope `repo` the same way.
   - Set an expiry date and renew the secret when it expires.
2. **Add the secrets.** In this repository open **Settings → Secrets and variables → Actions → Secrets → New repository secret**:

   | Secret | Needed for | Value |
   |--------|------------|-------|
   | `TEST_GH_TOKEN` | Authenticated and write tests | Token of the test account |
   | `TEST_GH_REVIEWER_TOKEN` | Approval tests, end-to-end workflow | Token of the second account |
   | `TEST_GH_USERNAME` | Logged-in UI tests | Login of the test account (the `TEST_GH_TOKEN` account) |
   | `TEST_GH_PASSWORD` | Logged-in UI tests | Its password |
   | `TEST_GH_TOTP_SECRET` | Logged-in UI tests if the account has 2FA | The Base32 setup key of its authenticator app (shown as "setup key" / "enter this text code" when you add 2FA) |

   Secret values cannot be read back after saving; GitHub only lets you replace them. With the CLI: `gh secret set TEST_GH_TOKEN` (it prompts for the value, so it is not stored in your shell history).
3. **Add the variables.** Same page, **Variables** tab (variables are not secret and are visible in logs):

   | Variable | Value |
   |----------|-------|
   | `ALLOW_WRITE_TESTS` | `true` to allow manual runs to execute write tests. Leave unset to block them completely. |
   | `GH_MFA_REQUIRED` | `true` if the UI test account has 2FA |
   | `TEST_REPO_PREFIX` | Optional, default `pw-autotest` |

4. **Run it.** Open **Actions → Playwright Tests → Run workflow**, choose the browsers, tick `run_write_tests` and/or `run_e2e` if you want them, and start. The *Check test prerequisites* job's summary shows which test groups were enabled and why.

Everything is optional: without any secret the pipeline still validates the code and runs the public, anonymous tests.

Notes: GitHub often asks for device verification when a new machine logs in with a password, which can block UI login from CI runners; 2FA with `TEST_GH_TOTP_SECRET` avoids that prompt. To harden further, pin the actions to commit SHAs and protect the secrets with an [environment](https://docs.github.com/en/actions/deployment/targeting-different-environments/using-environments-for-deployment) that requires approval.

---

## Writing a new test

**1. Add locators to a page object** (or create a new one in `src/pages/` and register it in `src/fixtures/ui.fixtures.ts`):

```ts
// src/pages/RepositoryPage.ts
this.starButton = page.getByRole('button', { name: /Star/ });
```

**2. Write the test.** Import `test` and `expect` from `@src/fixtures` and start the name with the requirement ID:

```ts
import { test, expect } from '@src/fixtures';

test('REQ-UI-022: shows the star button', async ({ repoPage }) => {
  await repoPage.goto('microsoft/playwright');
  await expect(repoPage.starButton).toBeVisible();
});
```

**3. For an API test**, add a method to the right service (check the endpoint in the [official docs](https://docs.github.com/en/rest) first), then:

```ts
test('REQ-API-099: returns octocat', { tag: '@smoke' }, async ({ userService }) => {
  const result = await userService.getUser('octocat');
  expect(result).toHaveStatus(200);
  expect(result.body).toMatchSchema(userSchema);
});
```

### Best practices used here

- Prefer user-facing locators: `getByRole`, `getByLabel`, `getByText`, `getByTestId`.
- Never use fixed waits (`waitForTimeout`); rely on auto-waiting `expect(...)` assertions.
- Keep tests independent; any test can run alone and in any order.
- Keep test data in `test-data/`, secrets in `.env`, and nothing hard-coded.
- Create what you modify, and let fixtures clean it up.

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| `Executable doesn't exist` | Run `npx playwright install` |
| `Playwright does not support chromium on mac12` | Playwright no longer ships browsers for macOS 12. In `.env` set `CHROMIUM_CHANNEL=chrome` (uses installed Google Chrome) and `RECORD_VIDEO=false`, then run `npm run test:chromium`. Firefox and WebKit run in CI. |
| `Playwright does not support ffmpeg on mac12` / no video files | Playwright 1.66 has no video encoder for macOS 12, and the older macOS 12 build does not accept the options it now uses. Keep `RECORD_VIDEO=false` locally; videos are recorded in CI (Linux). |
| Tests are skipped | Expected without credentials. The skip reason in the report says which variable to set. |
| API returns 403/429 with a rate-limit message | Check the response: a valid token does not prevent secondary limits. Stop content-creation tests when GitHub temporarily blocks them; respect any retry guidance and resume with small batches after the block clears. |
| Write tests fail with 403/404 | Inspect the response before diagnosing permissions: secondary limits also return 403. Check token validity and scopes with `WRITE_TESTS_REQUESTED=true npm run ci:capabilities`. The verified classic main-token setup uses `repo` + `delete_repo`. |
| Login setup fails | GitHub may ask for device verification on new machines. Log in once manually from that machine, or set `GH_TOTP_SECRET`. |
| FR-REP-05 fork test fails at the fork form | The test account already owns a fork of `octocat/Spoon-Knife` (GitHub allows one per account). Delete that fork, or run `npm run cleanup:repos -- --confirm` if it has the test prefix. |
| FR-REP-04 delete test stops at *Confirm access* | GitHub asked for the password again (sudo mode). Make sure `GH_PASSWORD` is set. Passkey-only accounts are not supported. |
| Logged-in UI tests fail on a field or button | They could not be checked against a logged-in GitHub session when written. Open the trace to see the page, and update the locator in the page object. |
| A test repository was left behind | `npm run cleanup:repos` (dry run), then `npm run cleanup:repos -- --confirm` |
| UI locator stopped matching | GitHub changes its UI. Open the trace (`npx playwright show-trace …`) to see the page at the failing step, then update the page object. |
| `Cannot find module '@src/…'` | Run commands from the project root so `tsconfig.json` is found. |

---

## AI Token Usage

Token usage of Claude Code (the AI assistant used to build this project) is tracked here. A project hook (`.claude/hooks/update-token-usage.mjs`, registered in `.claude/settings.json`) runs after every Claude response, reads the session's usage numbers, saves them in `.claude/token-usage.json` and refreshes the table below.

<!-- AI-TOKEN-USAGE:START -->

_Updated automatically after every Claude Code response · last update: 2026-12-15 08:18 UTC_

| Total tokens | Output tokens | Model requests | Sessions |
|---:|---:|---:|---:|
| **67,730,540** | 610,207 | 346 | 1 |

<details><summary>Per-session breakdown</summary>

| # | Date | Session | Model | Requests | Input | Cache write | Cache read | Output | Total |
|---:|---|---|---|---:|---:|---:|---:|---:|---:|
| 1 | 2026-12-15 | `6477c0de` | claude-opus-5-5, <synthetic> | 346 | 738 | 1,301,375 | 65,818,220 | 610,207 | **67,730,540** |

</details>

- **Input**: new prompt tokens sent to the model.
- **Cache write / Cache read**: prompt tokens stored in / reused from the prompt cache (cache reads are much cheaper).
- **Output**: tokens the model generated (including its reasoning).

<!-- AI-TOKEN-USAGE:END -->

---

## Useful links

- [Playwright documentation](https://playwright.dev/docs/intro)
- [Playwright API testing](https://playwright.dev/docs/api-testing)
- [Playwright fixtures](https://playwright.dev/docs/test-fixtures)
- [GitHub REST API documentation](https://docs.github.com/en/rest)
- [GitHub REST API rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)
- [Allure Report](https://allurereport.org/docs/playwright/)
