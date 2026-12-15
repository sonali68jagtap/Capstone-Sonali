/** Thrown when GitHub returns a status code the caller did not expect. */
export class ApiError extends Error {
  constructor(
    readonly method: string,
    readonly url: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`${method} ${url} failed with HTTP ${status}: ${JSON.stringify(body).slice(0, 500)}`);
    this.name = 'ApiError';
  }
}
