/**
 * Checks the requirement traceability matrix (traceability/rtm.csv) against the
 * real Playwright test inventory, so the RTM cannot silently drift from the code.
 *
 * It fails (exit 1) when:
 *   - the CSV header, an enum value or a Test Case ID is wrong or duplicated;
 *   - a row marked Automated / Partially Automated names a file that does not
 *     exist, or a reference that matches no test title in that file;
 *   - a row marked Not Automated / Manual / Not Applicable still names a file.
 * It warns (exit 0) when a test exists that no RTM row references, so new tests
 * get traced. With --strict those warnings fail too.
 *
 *   npm run rtm:check                       # validate
 *   npm run rtm:check -- --strict           # also fail on untraced tests
 *   npm run rtm:report                      # validate + write traceability/RTM-coverage.md
 *
 * The test list comes from `playwright test --list --reporter=json`, which
 * neither runs tests nor calls GitHub.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const RTM_PATH = path.join(ROOT, 'traceability', 'rtm.csv');

const COLUMNS = [
  'Requirement ID',
  'Requirement Description',
  'Test Case ID',
  'Test Scenario',
  'Preconditions',
  'Test Steps',
  'Expected Result',
  'Test Type',
  'Positive/Negative',
  'Priority',
  'Automation Status',
  'Execution Gate',
  'Automated Test File Path',
  'Automated Test Reference',
  'Assumption / Validation',
  'Notes',
] as const;
type Column = (typeof COLUMNS)[number];
type Row = Record<Column, string> & { line: number };

const ALLOWED: Partial<Record<Column, readonly string[]>> = {
  'Test Type': ['UI', 'API', 'E2E'],
  'Positive/Negative': ['Positive', 'Negative'],
  Priority: ['P1', 'P2', 'P3'],
  'Automation Status': ['Automated', 'Partially Automated', 'Not Automated', 'Manual', 'Not Applicable'],
  'Execution Gate': ['none', 'token', 'write', 'ui-login', 'ui-write', 'reviewer', 'ui-reviewer', 'n/a'],
};
const LINKED_STATUSES = new Set(['Automated', 'Partially Automated']);

/** Minimal RFC 4180 parser: quoted fields, "" escapes, CRLF or LF. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        field += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += c;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0].trim() === ''));
}

interface ListedSuite {
  title: string;
  file: string;
  suites?: ListedSuite[];
  specs?: { title: string; file: string }[];
}

/** Returns file (repo-relative) -> full test titles ("describe › test"). */
function listTests(): Map<string, Set<string>> {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rtm-')), 'list.json');
  execFileSync(path.join(ROOT, 'node_modules', '.bin', 'playwright'), ['test', '--list', '--reporter=json'], {
    cwd: ROOT,
    env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: out },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const report = JSON.parse(fs.readFileSync(out, 'utf8')) as { config: { rootDir: string }; suites: ListedSuite[] };
  const tests = new Map<string, Set<string>>();
  const walk = (suite: ListedSuite, parents: string[]): void => {
    for (const spec of suite.specs ?? []) {
      const file = path.relative(ROOT, path.join(report.config.rootDir, spec.file)).split(path.sep).join('/');
      if (!tests.has(file)) tests.set(file, new Set());
      tests.get(file)!.add([...parents, spec.title].join(' › '));
    }
    for (const child of suite.suites ?? []) walk(child, [...parents, child.title]);
  };
  // The top-level suites are files; their title is the file name, not a describe.
  for (const fileSuite of report.suites) walk(fileSuite, []);
  return tests;
}

function loadRows(errors: string[]): Row[] {
  const [header, ...records] = parseCsv(fs.readFileSync(RTM_PATH, 'utf8'));
  if (header.join('|') !== COLUMNS.join('|')) {
    errors.push(`Header must be exactly: ${COLUMNS.join(', ')}`);
    return [];
  }
  return records.map((cells, index) => {
    const line = index + 2;
    if (cells.length !== COLUMNS.length) errors.push(`line ${line}: ${cells.length} columns, expected ${COLUMNS.length}`);
    const row = { line } as Row;
    COLUMNS.forEach((column, i) => (row[column] = (cells[i] ?? '').trim()));
    return row;
  });
}

function main(): void {
  const args = process.argv.slice(2);
  const strict = args.includes('--strict');
  const reportPath = args.includes('--report') ? path.join(ROOT, 'traceability', 'RTM-coverage.md') : undefined;

  const errors: string[] = [];
  const warnings: string[] = [];
  const rows = loadRows(errors);
  const tests = listTests();
  const referenced = new Set<string>();
  const seenIds = new Set<string>();

  for (const row of rows) {
    const where = `line ${row.line} (${row['Test Case ID'] || 'no id'})`;
    for (const column of ['Requirement ID', 'Test Case ID', 'Test Scenario', 'Expected Result'] as const) {
      if (!row[column]) errors.push(`${where}: '${column}' is empty`);
    }
    if (seenIds.has(row['Test Case ID'])) errors.push(`${where}: duplicate Test Case ID`);
    seenIds.add(row['Test Case ID']);
    if (row['Test Case ID'] && !row['Test Case ID'].startsWith(`TC-${row['Requirement ID']}-`)) {
      errors.push(`${where}: Test Case ID must start with TC-${row['Requirement ID']}-`);
    }
    for (const [column, allowed] of Object.entries(ALLOWED) as [Column, readonly string[]][]) {
      if (!allowed.includes(row[column])) errors.push(`${where}: '${column}' is '${row[column]}', allowed: ${allowed.join(' | ')}`);
    }

    const file = row['Automated Test File Path'];
    const refs = row['Automated Test Reference'].split('|').map((r) => r.trim()).filter(Boolean);
    if (!LINKED_STATUSES.has(row['Automation Status'])) {
      if (file || refs.length) errors.push(`${where}: status '${row['Automation Status']}' must not name a test file or reference`);
      continue;
    }
    if (!file || refs.length === 0) {
      errors.push(`${where}: status '${row['Automation Status']}' needs a file path and a reference`);
      continue;
    }
    if (!fs.existsSync(path.join(ROOT, file))) {
      errors.push(`${where}: file not found: ${file}`);
      continue;
    }
    if (!file.startsWith('tests/')) continue; // tool / script controls (e.g. scripts/scrub-secrets.ts)
    const titles = [...(tests.get(file) ?? [])];
    for (const ref of refs) {
      const hits = titles.filter((title) => title.includes(ref));
      if (hits.length === 0) errors.push(`${where}: no test in ${file} matches '${ref}'`);
      hits.forEach((title) => referenced.add(`${file} :: ${title}`));
    }
  }

  const untraced: string[] = [];
  for (const [file, titles] of tests) {
    for (const title of titles) if (!referenced.has(`${file} :: ${title}`)) untraced.push(`${file} :: ${title}`);
  }
  if (untraced.length) {
    (strict ? errors : warnings).push(`${untraced.length} test(s) are not referenced by any RTM row:\n    ${untraced.join('\n    ')}`);
  }

  const summary = summarize(rows, tests, referenced.size);
  console.log(summary.text);
  if (reportPath) {
    fs.writeFileSync(reportPath, summary.markdown);
    console.log(`\nWrote ${path.relative(ROOT, reportPath)}`);
  }
  for (const w of warnings) console.warn(`\nWARN ${w}`);
  for (const e of errors) console.error(`ERROR ${e}`);
  if (errors.length) {
    console.error(`\nRTM check failed: ${errors.length} error(s).`);
    process.exit(1);
  }
  console.log('\nRTM check passed.');
}

function summarize(rows: Row[], tests: Map<string, Set<string>>, tracedTests: number): { text: string; markdown: string } {
  const statuses = ALLOWED['Automation Status']!;
  const byRequirement = new Map<string, Row[]>();
  for (const row of rows) {
    if (!byRequirement.has(row['Requirement ID'])) byRequirement.set(row['Requirement ID'], []);
    byRequirement.get(row['Requirement ID'])!.push(row);
  }
  const totalTests = [...tests.values()].reduce((n, s) => n + s.size, 0);
  const count = (list: Row[], status: string) => list.filter((r) => r['Automation Status'] === status).length;
  const reqCoverage = (list: Row[]) =>
    list.every((r) => ['Automated', 'Not Applicable', 'Manual'].includes(r['Automation Status']))
      ? 'Full'
      : list.some((r) => LINKED_STATUSES.has(r['Automation Status']))
        ? 'Partial'
        : 'None';

  const text = [
    `RTM rows: ${rows.length} test cases across ${byRequirement.size} requirements`,
    ...statuses.map((s) => `  ${s.padEnd(20)} ${count(rows, s)}`),
    `Playwright tests listed: ${totalTests} (unique per file), traced by the RTM: ${tracedTests}`,
  ].join('\n');

  const lines = [
    '# RTM coverage summary',
    '',
    'Generated by `npm run rtm:report` from `traceability/rtm.csv`. Do not edit by hand.',
    '',
    `- Test cases: **${rows.length}** across **${byRequirement.size}** requirements`,
    ...statuses.map((s) => `- ${s}: **${count(rows, s)}**`),
    `- Playwright tests traced: **${tracedTests} / ${totalTests}**`,
    '',
    '| Requirement | Test cases | Automated | Partial | Not automated | Manual / N/A | Coverage |',
    '|---|---:|---:|---:|---:|---:|---|',
    ...[...byRequirement].map(
      ([id, list]) =>
        `| ${id} | ${list.length} | ${count(list, 'Automated')} | ${count(list, 'Partially Automated')} | ${count(list, 'Not Automated')} | ${count(list, 'Manual') + count(list, 'Not Applicable')} | ${reqCoverage(list)} |`,
    ),
    '',
  ];
  return { text, markdown: lines.join('\n') };
}

main();
