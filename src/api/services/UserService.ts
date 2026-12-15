import type { ApiClient } from '../ApiClient';
import type { GitHubUser, RateLimit } from '@src/types/github';

/**
 * Users endpoints – https://docs.github.com/en/rest/users/users
 * Rate limit endpoint – https://docs.github.com/en/rest/rate-limit/rate-limit
 */
export class UserService {
  constructor(private readonly api: ApiClient) {}

  /** GET /user – the user who owns the token (requires auth). */
  getAuthenticatedUser() {
    return this.api.get<GitHubUser>('user');
  }

  /** GET /users/{username} – any public user profile. */
  getUser(username: string) {
    return this.api.get<GitHubUser>(`users/${encodeURIComponent(username)}`);
  }

  /** GET /rate_limit – does not count against the rate limit. */
  getRateLimit() {
    return this.api.get<RateLimit>('rate_limit');
  }
}
