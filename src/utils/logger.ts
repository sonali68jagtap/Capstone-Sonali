import { env } from '@src/config/env';

type Level = 'debug' | 'info' | 'warn' | 'error';
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = ORDER[(env.logLevel as Level)] ?? ORDER.info;

/** Hide tokens and passwords if they ever end up in a log line. */
export function mask(text: string): string {
  let out = text.replace(/(gh[pousr]_|github_pat_)[A-Za-z0-9_]+/g, '$1****');
  for (const secret of [env.githubToken, env.reviewerToken, env.password, env.totpSecret]) {
    if (secret) out = out.split(secret).join('****');
  }
  return out;
}

function write(level: Level, scope: string, message: string, data?: unknown): void {
  if (ORDER[level] < threshold) return;
  const extra = data === undefined ? '' : ` ${typeof data === 'string' ? data : JSON.stringify(data)}`;
  const line = mask(`${new Date().toISOString()} [${level.toUpperCase()}] [${scope}] ${message}${extra}`);
  (level === 'error' ? console.error : level === 'warn' ? console.warn : console.log)(line);
}

/** Small scoped logger: `const log = createLogger('RepoService'); log.info('created', name)` */
export function createLogger(scope: string) {
  return {
    debug: (msg: string, data?: unknown) => write('debug', scope, msg, data),
    info: (msg: string, data?: unknown) => write('info', scope, msg, data),
    warn: (msg: string, data?: unknown) => write('warn', scope, msg, data),
    error: (msg: string, data?: unknown) => write('error', scope, msg, data),
  };
}

export type Logger = ReturnType<typeof createLogger>;
