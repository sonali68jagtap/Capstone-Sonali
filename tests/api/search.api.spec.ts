import { test, expect } from '@src/fixtures';
import { searchRepositoriesSchema } from '@src/api/schemas';
import data from '@test-data/search.json';

test.describe('Search API', () => {
  for (const { id, query, expectedRepo } of data.repositorySearches) {
    test(`REQ-API-030: [${id}] "${query}" finds ${expectedRepo}`, { tag: '@smoke' }, async ({ searchService }) => {
      const result = await searchService.searchRepositories(query, { sort: 'stars', order: 'desc', perPage: 5 });

      expect(result).toHaveStatus(200);
      expect(result.body).toMatchSchema(searchRepositoriesSchema);
      const names = result.body.items.map((r) => r.full_name.toLowerCase());
      expect(names).toContain(expectedRepo.toLowerCase());
    });
  }

  test('REQ-API-031: respects the per_page parameter', async ({ searchService }) => {
    const result = await searchService.searchRepositories('playwright', { perPage: 3 });

    expect(result).toHaveStatus(200);
    expect(result.body.items.length).toBeLessThanOrEqual(3);
    expect(result.body.total_count).toBeGreaterThan(3);
  });

  test('REQ-API-032: applies the language qualifier', async ({ searchService }) => {
    const { query, language } = data.languageQuery;
    const result = await searchService.searchRepositories(query, { perPage: 10 });

    expect(result).toHaveStatus(200);
    expect(result.body.items.length).toBeGreaterThan(0);
    for (const item of result.body.items) {
      expect(item.language).toBe(language);
    }
  });

  test('REQ-API-033: returns 422 when the q parameter is missing', { tag: '@negative' }, async ({ searchService }) => {
    const result = await searchService.searchRepositoriesWithoutQuery();

    expect(result).toBeGitHubError(422);
  });

  test('REQ-API-034: returns an empty result set for a nonsense query', { tag: '@negative' }, async ({ searchService }) => {
    const result = await searchService.searchRepositories(data.noResultsQuery);

    expect(result).toHaveStatus(200);
    expect(result.body.total_count).toBe(0);
    expect(result.body.items).toEqual([]);
  });
});
