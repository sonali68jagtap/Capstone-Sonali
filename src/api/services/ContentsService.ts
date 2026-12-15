import type { ApiClient } from '../ApiClient';
import { assertTestRepository } from './RepositoryService';
import type { ContentFile, FileCommitResult } from '@src/types/github';

export interface WriteFileOptions {
  message: string;
  /** Plain text; the service base64-encodes it as the API requires. */
  content: string;
  branch?: string;
}

/**
 * Repository contents – https://docs.github.com/en/rest/repos/contents
 * Every write is a commit. Writes are only allowed on test repositories.
 */
export class ContentsService {
  constructor(private readonly api: ApiClient) {}

  /** GET /repos/{owner}/{repo}/contents/{path} */
  getFile(owner: string, repo: string, path: string, ref?: string) {
    return this.api.get<ContentFile>(contentsPath(owner, repo, path), { params: ref ? { ref } : undefined });
  }

  /** PUT /repos/{owner}/{repo}/contents/{path} without `sha` – creates a new file (201). */
  async createFile(owner: string, repo: string, path: string, { message, content, branch }: WriteFileOptions) {
    assertTestRepository(repo);
    return this.api.put<FileCommitResult>(contentsPath(owner, repo, path), {
      data: { message, content: encode(content), ...(branch ? { branch } : {}) },
    });
  }

  /** PUT with the current blob `sha` – replaces an existing file (200). */
  async updateFile(owner: string, repo: string, path: string, { message, content, branch }: WriteFileOptions, sha: string) {
    assertTestRepository(repo);
    return this.api.put<FileCommitResult>(contentsPath(owner, repo, path), {
      data: { message, content: encode(content), sha, ...(branch ? { branch } : {}) },
    });
  }

  /** DELETE /repos/{owner}/{repo}/contents/{path} – needs the current blob `sha`. */
  async deleteFile(owner: string, repo: string, path: string, message: string, sha: string, branch?: string) {
    assertTestRepository(repo);
    return this.api.delete<FileCommitResult>(contentsPath(owner, repo, path), {
      data: { message, sha, ...(branch ? { branch } : {}) },
    });
  }
}

/** Decode the base64 `content` of a ContentFile (GitHub wraps it in newlines). */
export function decodeContent(file: Pick<ContentFile, 'content'>): string {
  return Buffer.from(file.content, 'base64').toString('utf8');
}

function encode(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

function contentsPath(owner: string, repo: string, path: string): string {
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  return `repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}`;
}
