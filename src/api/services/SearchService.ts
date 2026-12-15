import type { ApiClient } from '../ApiClient';
import type { GitHubRepository, SearchResult } from '@src/types/github';

export interface RepoSearchOptions {
  sort?: 'stars' | 'forks' | 'help-wanted-issues' | 'updated';
  order?: 'asc' | 'desc';
  perPage?: number;
  page?: number;
}

/** Search endpoints – https://docs.github.com/en/rest/search/search */
export class SearchService {
  constructor(private readonly api: ApiClient) {}

  /** GET /search/repositories?q=... */
  searchRepositories(query: string, options: RepoSearchOptions = {}) {
    const params: Record<string, string | number> = { q: query, per_page: options.perPage ?? 10 };
    if (options.sort) params.sort = options.sort;
    if (options.order) params.order = options.order;
    if (options.page) params.page = options.page;
    return this.api.get<SearchResult<GitHubRepository>>('search/repositories', { params });
  }

  /** Same endpoint without the required `q` parameter – used for negative tests. */
  searchRepositoriesWithoutQuery() {
    return this.api.get<SearchResult<GitHubRepository>>('search/repositories');
  }
}
