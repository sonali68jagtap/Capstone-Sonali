/**
 * Removes credentials from test reports before they are uploaded as CI artifacts.
 *
 * Why: Playwright traces record full request headers (including
 * "Authorization: Bearer <token>") and browser cookies. Traces are kept in
 * test-results/, copied into the HTML report and the blob report, and attached
 * to Allure results. Anyone who can download the artifacts could read them.
 *
 * What it replaces with "***":
 *   - the values of GH_TOKEN, GH_REVIEWER_TOKEN, GH_PASSWORD and GH_TOTP_SECRET
 *   - the cookie values of the saved UI login (playwright/.auth/user.json)
 * in every file under the given folders, including inside .zip files (traces,
 * nested blob reports) and the HTML report's embedded data.
 *
 * Usage:
 *   tsx scripts/scrub-secrets.ts <folder>...           scrub in place
 *   tsx scripts/scrub-secrets.ts --check <folder>...   only look; exit 1 if any secret is found
 *
 * It never prints a secret: only counts and file names.
 * Needs the `zip` and `unzip` commands (present on GitHub's ubuntu runners and macOS).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { env } from '@src/config/env';

const SECRET_VARIABLES = ['GH_TOKEN', 'GH_REVIEWER_TOKEN', 'GH_PASSWORD', 'GH_TOTP_SECRET'];
const MASK = Buffer.from('***');
/** Binary media never contains request headers; skipping them keeps the run fast. */
const SKIPPED_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webm', '.webp', '.woff', '.woff2', '.ttf']);
const EMBEDDED_REPORT = /(id="playwrightReportBase64"[^>]*>data:application\/zip;base64,)([A-Za-z0-9+/=]+)/;

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const roots = args.filter((a) => a !== '--check');

function collectSecrets(): Buffer[] {
  const values = new Set<string>();
  for (const name of SECRET_VARIABLES) {
    const value = (process.env[name] ?? '').trim();
    if (value.length >= 6) values.add(value);
  }
  if (fs.existsSync(env.authStatePath)) {
    const state = JSON.parse(fs.readFileSync(env.authStatePath, 'utf8')) as { cookies?: Array<{ value: string }> };
    // Session cookies are long random strings; short values ("en", "true", "1") are not secrets.
    for (const cookie of state.cookies ?? []) if (cookie.value.length >= 16) values.add(cookie.value);
  }
  // Longest first, so a secret that contains another one is replaced whole.
  return [...values].sort((a, b) => b.length - a.length).map((v) => Buffer.from(v));
}

const secrets = collectSecrets();
const affectedFiles = new Set<string>();
let occurrences = 0;

/** Replaces (or, in check mode, only counts) every secret in a buffer. */
function scrubBuffer(input: Buffer): { output: Buffer; count: number } {
  let output = input;
  let count = 0;
  for (const secret of secrets) {
    let index = output.indexOf(secret);
    if (index === -1) continue;
    const parts: Buffer[] = [];
    let start = 0;
    while (index !== -1) {
      parts.push(output.subarray(start, index), MASK);
      count++;
      start = index + secret.length;
      index = output.indexOf(secret, start);
    }
    parts.push(output.subarray(start));
    output = Buffer.concat(parts);
  }
  return { output, count };
}

/** Scrubs a zip archive by unpacking it, scrubbing the files and packing it again. */
function scrubZip(file: string, label: string): number {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scrub-'));
  try {
    execFileSync('unzip', ['-q', '-o', file, '-d', dir]);
    const count = scrubDirectory(dir, label);
    if (count > 0 && !checkOnly) {
      const target = path.resolve(file);
      fs.rmSync(target);
      // -D: no directory entries (Playwright's merge-reports opens every entry as a file).
      execFileSync('zip', ['-q', '-r', '-X', '-D', target, '.'], { cwd: dir });
    }
    return count;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The HTML report keeps its test data as a base64 zip inside index.html. */
function scrubEmbeddedReport(file: string, html: Buffer): number {
  const match = EMBEDDED_REPORT.exec(html.toString('latin1'));
  if (!match) return 0;
  const zipFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'scrub-html-')), 'report.zip');
  try {
    fs.writeFileSync(zipFile, Buffer.from(match[2]!, 'base64'));
    const count = scrubZip(zipFile, `${file} (embedded report)`);
    if (count > 0 && !checkOnly) {
      const encoded = fs.readFileSync(zipFile).toString('base64');
      fs.writeFileSync(file, html.toString('latin1').replace(EMBEDDED_REPORT, `$1${encoded}`), 'latin1');
    }
    return count;
  } finally {
    fs.rmSync(path.dirname(zipFile), { recursive: true, force: true });
  }
}

function scrubFile(file: string, label: string): number {
  const extension = path.extname(file).toLowerCase();
  if (SKIPPED_EXTENSIONS.has(extension)) return 0;
  if (extension === '.zip') return scrubZip(file, label);

  const { output, count } = scrubBuffer(fs.readFileSync(file));
  if (count > 0) {
    affectedFiles.add(label);
    if (!checkOnly) fs.writeFileSync(file, output);
  }
  return count + (extension === '.html' ? scrubEmbeddedReport(file, checkOnly ? fs.readFileSync(file) : output) : 0);
}

function scrubDirectory(dir: string, label: string): number {
  let count = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const entryLabel = path.join(label, entry.name);
    if (entry.isDirectory()) count += scrubDirectory(full, entryLabel);
    else if (entry.isFile()) count += scrubFile(full, entryLabel);
  }
  return count;
}

if (roots.length === 0) {
  console.error('Usage: tsx scripts/scrub-secrets.ts [--check] <folder>...');
  process.exit(2);
}
if (secrets.length === 0) {
  console.log('No credentials configured; nothing to scrub.');
  process.exit(0);
}
for (const root of roots) {
  if (fs.existsSync(root)) occurrences += scrubDirectory(root, root);
}

const summary = `${occurrences} occurrence(s) of ${secrets.length} credential value(s) in ${affectedFiles.size} file(s)`;
if (checkOnly) {
  if (occurrences > 0) {
    console.error(`Secret check FAILED: found ${summary}:`);
    for (const file of [...affectedFiles].sort()) console.error(`  ${file}`);
    process.exit(1);
  }
  console.log(`Secret check passed: no credential values in ${roots.join(', ')}.`);
} else {
  console.log(`Scrubbed ${summary}.`);
}
