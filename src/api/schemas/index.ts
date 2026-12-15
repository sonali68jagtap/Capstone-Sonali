/**
 * JSON Schemas used to validate the *shape* of GitHub responses.
 * They check required fields and types only, so they stay stable when GitHub adds fields.
 */
const nullableString = { type: ['string', 'null'] } as const;

export const userSchema = {
  type: 'object',
  required: ['login', 'id', 'node_id', 'type', 'html_url', 'created_at'],
  properties: {
    login: { type: 'string', minLength: 1 },
    id: { type: 'integer', minimum: 1 },
    node_id: { type: 'string' },
    type: { enum: ['User', 'Organization', 'Bot'] },
    html_url: { type: 'string', format: 'uri' },
    public_repos: { type: 'integer', minimum: 0 },
    created_at: { type: 'string', format: 'date-time' },
  },
} as const;

export const repositorySchema = {
  type: 'object',
  required: ['id', 'name', 'full_name', 'private', 'owner', 'html_url', 'default_branch'],
  properties: {
    id: { type: 'integer' },
    name: { type: 'string', minLength: 1 },
    full_name: { type: 'string', pattern: '^[^/]+/[^/]+$' },
    private: { type: 'boolean' },
    owner: {
      type: 'object',
      required: ['login', 'id'],
      properties: { login: { type: 'string' }, id: { type: 'integer' } },
    },
    html_url: { type: 'string', format: 'uri' },
    description: nullableString,
    default_branch: { type: 'string' },
  },
} as const;

export const issueSchema = {
  type: 'object',
  required: ['id', 'number', 'title', 'state', 'html_url'],
  properties: {
    id: { type: 'integer' },
    number: { type: 'integer', minimum: 1 },
    title: { type: 'string' },
    body: nullableString,
    state: { enum: ['open', 'closed'] },
    html_url: { type: 'string', format: 'uri' },
    labels: { type: 'array' },
    assignees: { type: 'array', items: { type: 'object', required: ['login'] } },
  },
} as const;

export const labelSchema = {
  type: 'object',
  required: ['id', 'name', 'color'],
  properties: {
    id: { type: 'integer' },
    name: { type: 'string', minLength: 1 },
    color: { type: 'string', pattern: '^[0-9a-fA-F]{6}$' },
    description: nullableString,
  },
} as const;

export const searchRepositoriesSchema = {
  type: 'object',
  required: ['total_count', 'incomplete_results', 'items'],
  properties: {
    total_count: { type: 'integer', minimum: 0 },
    incomplete_results: { type: 'boolean' },
    items: { type: 'array', items: repositorySchema },
  },
} as const;

export const errorSchema = {
  type: 'object',
  required: ['message'],
  properties: {
    message: { type: 'string', minLength: 1 },
    documentation_url: { type: 'string' },
  },
} as const;

const bucket = {
  type: 'object',
  required: ['limit', 'remaining', 'reset', 'used'],
  properties: {
    limit: { type: 'integer' },
    remaining: { type: 'integer' },
    reset: { type: 'integer' },
    used: { type: 'integer' },
  },
} as const;

export const rateLimitSchema = {
  type: 'object',
  required: ['resources', 'rate'],
  properties: {
    resources: { type: 'object', required: ['core', 'search'], properties: { core: bucket, search: bucket } },
    rate: bucket,
  },
} as const;

const sha = { type: 'string', pattern: '^[0-9a-f]{40}$' } as const;

export const issueCommentSchema = {
  type: 'object',
  required: ['id', 'body', 'html_url', 'issue_url', 'user', 'created_at'],
  properties: {
    id: { type: 'integer' },
    body: { type: 'string' },
    html_url: { type: 'string', format: 'uri' },
    issue_url: { type: 'string', format: 'uri' },
    user: { type: 'object', required: ['login'] },
    created_at: { type: 'string', format: 'date-time' },
  },
} as const;

export const contentFileSchema = {
  type: 'object',
  required: ['type', 'encoding', 'size', 'name', 'path', 'sha', 'content'],
  properties: {
    type: { const: 'file' },
    encoding: { const: 'base64' },
    size: { type: 'integer', minimum: 0 },
    name: { type: 'string' },
    path: { type: 'string' },
    sha,
    content: { type: 'string' },
  },
} as const;

export const fileCommitSchema = {
  type: 'object',
  required: ['content', 'commit'],
  properties: {
    content: {
      oneOf: [{ type: 'null' }, { type: 'object', required: ['name', 'path', 'sha'], properties: { sha } }],
    },
    commit: { type: 'object', required: ['sha', 'message'], properties: { sha, message: { type: 'string' } } },
  },
} as const;

export const branchSchema = {
  type: 'object',
  required: ['name', 'commit', 'protected'],
  properties: {
    name: { type: 'string', minLength: 1 },
    commit: { type: 'object', required: ['sha'], properties: { sha } },
    protected: { type: 'boolean' },
  },
} as const;

export const gitRefSchema = {
  type: 'object',
  required: ['ref', 'node_id', 'url', 'object'],
  properties: {
    ref: { type: 'string', pattern: '^refs/' },
    url: { type: 'string', format: 'uri' },
    object: { type: 'object', required: ['sha', 'type'], properties: { sha, type: { const: 'commit' } } },
  },
} as const;

const prBranch = { type: 'object', required: ['ref', 'sha'], properties: { ref: { type: 'string' }, sha } } as const;

export const pullRequestSchema = {
  type: 'object',
  required: ['id', 'number', 'state', 'title', 'html_url', 'user', 'head', 'base'],
  properties: {
    id: { type: 'integer' },
    number: { type: 'integer', minimum: 1 },
    state: { enum: ['open', 'closed'] },
    title: { type: 'string' },
    body: nullableString,
    html_url: { type: 'string', format: 'uri' },
    user: { type: 'object', required: ['login'] },
    head: prBranch,
    base: prBranch,
  },
} as const;

export const mergeResultSchema = {
  type: 'object',
  required: ['sha', 'merged', 'message'],
  properties: { sha, merged: { const: true }, message: { type: 'string' } },
} as const;

export const pullRequestFileSchema = {
  type: 'object',
  required: ['sha', 'filename', 'status', 'additions', 'deletions', 'changes'],
  properties: {
    filename: { type: 'string', minLength: 1 },
    status: { enum: ['added', 'removed', 'modified', 'renamed', 'copied', 'changed', 'unchanged'] },
    additions: { type: 'integer', minimum: 0 },
    deletions: { type: 'integer', minimum: 0 },
    changes: { type: 'integer', minimum: 0 },
  },
} as const;

export const reviewSchema = {
  type: 'object',
  required: ['id', 'user', 'body', 'state', 'commit_id', 'html_url'],
  properties: {
    id: { type: 'integer' },
    user: { type: 'object', required: ['login'] },
    body: { type: 'string' },
    state: { enum: ['APPROVED', 'CHANGES_REQUESTED', 'COMMENTED', 'DISMISSED', 'PENDING'] },
    commit_id: sha,
    html_url: { type: 'string', format: 'uri' },
  },
} as const;

export const reviewCommentSchema = {
  type: 'object',
  required: ['id', 'body', 'path', 'commit_id', 'user', 'html_url'],
  properties: {
    id: { type: 'integer' },
    body: { type: 'string' },
    path: { type: 'string', minLength: 1 },
    commit_id: sha,
    user: { type: 'object', required: ['login'] },
    html_url: { type: 'string', format: 'uri' },
  },
} as const;
