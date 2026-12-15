import { test, expect } from '@src/fixtures';
import { assertStatus } from '@src/api/ApiClient';
import { contentFileSchema, fileCommitSchema } from '@src/api/schemas';
import { decodeContent } from '@src/api/services/ContentsService';
import { canRunWriteTests } from '@src/config/env';
import { fileContent, testFilePath } from '@src/utils/dataFactory';
import data from '@test-data/api-resources.json';

/**
 * Repository contents APIs – https://docs.github.com/en/rest/repos/contents
 *   GET    /repos/{owner}/{repo}/contents/{path}   200, 302, 304, 403, 404
 *   PUT    /repos/{owner}/{repo}/contents/{path}   200 (updated), 201 (created), 404, 409, 422
 *   DELETE /repos/{owner}/{repo}/contents/{path}   200, 404, 409, 422, 503
 */
test.describe('Contents API – public data (no token needed)', () => {
  const { owner, repo, path, text } = data.publicFile;

  test('API-CONT-01: GET returns a file with base64 content, sha and ETag', { tag: '@smoke' }, async ({
    contentsService,
  }) => {
    const result = await contentsService.getFile(owner, repo, path);

    expect(result).toHaveStatus(200);
    expect(result).toHaveGitHubHeaders();
    expect(result.body).toMatchSchema(contentFileSchema);
    expect(result.body).toMatchObject({ type: 'file', encoding: 'base64', path, name: path });
    expect(decodeContent(result.body)).toBe(text);
    expect(result.body.size).toBe(Buffer.byteLength(text));
    expect(result.headers.etag).toBe(`"${result.body.sha}"`); // the blob sha doubles as the ETag
  });

  test('API-CONT-02: GET returns 404 for a path that does not exist', { tag: '@negative' }, async ({ contentsService }) => {
    const result = await contentsService.getFile(owner, repo, `${testFilePath('missing')}`);

    expect(result).toBeGitHubError(404, 'Not Found');
  });

  test('API-CONT-03: PUT without authentication returns 401', { tag: ['@negative', '@security'] }, async ({
    anonymousApi,
  }) => {
    const result = await anonymousApi.put(`repos/${owner}/${repo}/contents/${testFilePath('anon')}`, {
      data: { message: 'x', content: Buffer.from('x').toString('base64') },
    });

    expect(result).toBeGitHubError(401, 'Requires authentication');
  });
});

test.describe('Contents API – test repository', () => {
  test.skip(!canRunWriteTests(), 'Needs GH_TOKEN and ENABLE_WRITE_TESTS=true');

  test('API-CONT-04: PUT creates a file (201) and GET reads it back', { tag: '@smoke' }, async ({
    contentsService,
    testRepository,
  }) => {
    const { login: owner } = testRepository.owner;
    const path = testFilePath('create');
    const content = fileContent('API-CONT-04');

    const created = await contentsService.createFile(owner, testRepository.name, path, { message: 'API-CONT-04 create', content });

    expect(created).toHaveStatus(201);
    expect(created.body).toMatchSchema(fileCommitSchema);
    expect(created.body.content?.path).toBe(path);
    expect(created.body.commit.message).toBe('API-CONT-04 create');

    const read = await contentsService.getFile(owner, testRepository.name, path);
    expect(read).toHaveStatus(200);
    expect(read.body.sha).toBe(created.body.content?.sha);
    expect(decodeContent(read.body)).toBe(content);
  });

  test('API-CONT-05: PUT with the current sha updates a file (200)', async ({ contentsService, testRepository }) => {
    const { login: owner } = testRepository.owner;
    const path = testFilePath('update');
    const created = assertStatus(await contentsService.createFile(owner, testRepository.name, path, { message: 'create', content: 'v1' }), 201);
    const oldSha = created.body.content?.sha ?? '';

    const updated = await contentsService.updateFile(owner, testRepository.name, path, { message: 'API-CONT-05 update', content: 'v2' }, oldSha);

    expect(updated).toHaveStatus(200);
    expect(updated.body).toMatchSchema(fileCommitSchema);
    expect(updated.body.content?.sha).not.toBe(oldSha);
    expect(decodeContent((await contentsService.getFile(owner, testRepository.name, path)).body)).toBe('v2');
  });

  test('API-CONT-06: PUT on an existing file without sha returns 422', { tag: '@negative' }, async ({
    contentsService,
    testRepository,
  }) => {
    const { login: owner } = testRepository.owner;
    const path = testFilePath('nosha');
    assertStatus(await contentsService.createFile(owner, testRepository.name, path, { message: 'create', content: 'v1' }), 201);

    // Same call again: PUT-to-create is not repeatable once the file exists.
    const again = await contentsService.createFile(owner, testRepository.name, path, { message: 'again', content: 'v2' });

    expect(again).toBeGitHubError(422);
  });

  test('API-CONT-07: PUT with an outdated sha returns 409', { tag: '@negative' }, async ({ contentsService, testRepository }) => {
    const { login: owner } = testRepository.owner;
    const path = testFilePath('stale');
    const v1 = assertStatus(await contentsService.createFile(owner, testRepository.name, path, { message: 'v1', content: 'v1' }), 201);
    const staleSha = v1.body.content?.sha ?? '';
    assertStatus(await contentsService.updateFile(owner, testRepository.name, path, { message: 'v2', content: 'v2' }, staleSha), 200);

    const conflict = await contentsService.updateFile(owner, testRepository.name, path, { message: 'v3', content: 'v3' }, staleSha);

    expect(conflict).toBeGitHubError(409);
    expect(decodeContent((await contentsService.getFile(owner, testRepository.name, path)).body)).toBe('v2');
  });

  test('API-CONT-08: PUT with content that is not base64 returns 422', { tag: '@negative' }, async ({ api, testRepository }) => {
    const result = await api.put(`repos/${testRepository.full_name}/contents/${testFilePath('bad')}`, {
      data: { message: 'bad content', content: 'not base64 !!' },
    });

    expect(result).toBeGitHubError(422);
  });

  test('API-CONT-09: PUT is refused on a repository without push access', { tag: ['@negative', '@security'] }, async ({
    api,
  }) => {
    const { owner, repo } = data.publicFile;
    // Valid token, but no push rights on this repository: rejected, nothing is written.
    const result = await api.put(`repos/${owner}/${repo}/contents/${testFilePath('forbidden')}`, {
      data: { message: 'x', content: Buffer.from('x').toString('base64') },
    });

    expect(result).toBeGitHubError([403, 404]);
  });

  test('API-CONT-10: DELETE removes a file (200) and it is gone afterwards', async ({ contentsService, testRepository }) => {
    const { login: owner } = testRepository.owner;
    const path = testFilePath('delete');
    const created = assertStatus(await contentsService.createFile(owner, testRepository.name, path, { message: 'create', content: 'bye' }), 201);

    const deleted = await contentsService.deleteFile(owner, testRepository.name, path, 'API-CONT-10 delete', created.body.content?.sha ?? '');

    expect(deleted).toHaveStatus(200);
    expect(deleted.body).toMatchSchema(fileCommitSchema);
    expect(deleted.body.content).toBeNull();
    expect(deleted.body.commit.message).toBe('API-CONT-10 delete');
    expect(await contentsService.getFile(owner, testRepository.name, path)).toBeGitHubError(404, 'Not Found');
  });

  test('API-CONT-11: DELETE of a file that does not exist returns 404', { tag: '@negative' }, async ({
    contentsService,
    testRepository,
  }) => {
    const result = await contentsService.deleteFile(
      testRepository.owner.login,
      testRepository.name,
      testFilePath('missing'),
      'delete missing',
      '0'.repeat(40),
    );

    expect(result).toBeGitHubError(404);
  });

  test('API-CONT-12: DELETE without sha returns 422', { tag: '@negative' }, async ({ api, contentsService, testRepository }) => {
    const path = testFilePath('delnosha');
    assertStatus(await contentsService.createFile(testRepository.owner.login, testRepository.name, path, { message: 'create', content: 'x' }), 201);

    const result = await api.delete(`repos/${testRepository.full_name}/contents/${path}`, { data: { message: 'no sha' } });

    expect(result).toBeGitHubError(422);
    expect(await contentsService.getFile(testRepository.owner.login, testRepository.name, path)).toHaveStatus(200);
  });
});
