import {
  ForkPage,
  HomePage,
  IssuesPage,
  LoginPage,
  NewRepositoryPage,
  PullRequestPage,
  RepositoryPage,
  RepositorySettingsPage,
  SearchResultsPage,
} from '@src/pages';
import { apiTest } from './api.fixtures';

type UiFixtures = {
  homePage: HomePage;
  loginPage: LoginPage;
  searchPage: SearchResultsPage;
  repoPage: RepositoryPage;
  newRepoPage: NewRepositoryPage;
  repoSettingsPage: RepositorySettingsPage;
  forkPage: ForkPage;
  issuesPage: IssuesPage;
  pullRequestPage: PullRequestPage;
};

/**
 * Builds on the API fixtures, so a UI test can arrange data through the API,
 * act through the browser, and verify through the API in one place.
 */
export const test = apiTest.extend<UiFixtures>({
  homePage: async ({ page }, use) => use(new HomePage(page)),
  loginPage: async ({ page }, use) => use(new LoginPage(page)),
  searchPage: async ({ page }, use) => use(new SearchResultsPage(page)),
  repoPage: async ({ page }, use) => use(new RepositoryPage(page)),
  newRepoPage: async ({ page }, use) => use(new NewRepositoryPage(page)),
  repoSettingsPage: async ({ page }, use) => use(new RepositorySettingsPage(page)),
  forkPage: async ({ page }, use) => use(new ForkPage(page)),
  issuesPage: async ({ page }, use) => use(new IssuesPage(page)),
  pullRequestPage: async ({ page }, use) => use(new PullRequestPage(page)),
});
