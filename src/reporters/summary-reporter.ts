import fs from 'node:fs';
import path from 'node:path';
import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';

/**
 * Requirement-traceability summary of a run.
 *
 * For every test it records the requirement / test-case IDs found in its title
 * (FR-PR-03, REQ-API-001, API-TC-08, UI-TC-12, WF-E2E-01 …), the final status,
 * the duration, the number of retries, the first error and the evidence files
 * (screenshot, video, trace). It writes:
 *
 *   test-results/summary.json   machine-readable, one row per test
 *   test-results/summary.md     human-readable tables (totals, failures, all tests)
 *   $GITHUB_STEP_SUMMARY        totals + failures on the GitHub Actions run page (CI only)
 *
 * Tests whose title has no requirement ID are listed as a warning (setup projects excluded).
 * Use it next to the HTML and Allure reporters; it does not replace them.
 */

const REQUIREMENT_ID = /\b(?:FR|NFR|REQ|WF|API|UI|TC)(?:-[A-Z0-9]+)*-\d{2,3}[a-z]?\b/g;

interface Options {
  outputDir?: string;
}

export interface SummaryRow {
  project: string;
  file: string;
  title: string;
  requirementIds: string[];
  /** passed, failed, timedOut, skipped, interrupted, or "flaky" (passed after a retry). */
  status: string;
  /** Duration of the final attempt. */
  durationMs: number;
  /** Duration of all attempts together. */
  totalDurationMs: number;
  retries: number;
  error?: string;
  evidence: string[];
}

class SummaryReporter implements Reporter {
  private readonly outputDir: string;
  private readonly rows = new Map<string, SummaryRow>();
  private readonly startedAt = Date.now();

  constructor(options: Options = {}) {
    this.outputDir = path.resolve(options.outputDir ?? 'test-results');
  }

  printsToStdio(): boolean {
    return false;
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    const previous = this.rows.get(test.id);
    const outcome = test.outcome();
    this.rows.set(test.id, {
      project: test.parent.project()?.name ?? '',
      file: path.relative(process.cwd(), test.location.file),
      title: test.titlePath().slice(3).join(' › ') || test.title,
      requirementIds: [...new Set(test.titlePath().join(' ').match(REQUIREMENT_ID) ?? [])],
      status: outcome === 'flaky' ? 'flaky' : result.status,
      durationMs: result.duration,
      totalDurationMs: (previous?.totalDurationMs ?? 0) + result.duration,
      retries: result.retry,
      error: result.errors[0] ? firstLines(stripAnsi(result.errors[0].message ?? result.errors[0].value ?? '')) : undefined,
      evidence: result.attachments
        .filter((a) => a.path && ['screenshot', 'video', 'trace'].includes(a.name))
        .map((a) => `${a.name}: ${path.relative(process.cwd(), a.path!)}`),
    });
  }

  onEnd(result: FullResult): void {
    const rows = [...this.rows.values()].sort((a, b) => a.project.localeCompare(b.project) || a.file.localeCompare(b.file));
    const count = (status: string) => rows.filter((r) => r.status === status).length;
    const failures = rows.filter((r) => ['failed', 'timedOut', 'interrupted'].includes(r.status));
    const withoutId = rows.filter((r) => r.requirementIds.length === 0 && r.project !== 'setup');
    const totals = {
      status: result.status,
      startedAt: new Date(this.startedAt).toISOString(),
      durationMs: Date.now() - this.startedAt,
      tests: rows.length,
      passed: count('passed'),
      failed: failures.length,
      flaky: count('flaky'),
      skipped: count('skipped'),
      requirementIds: [...new Set(rows.flatMap((r) => r.requirementIds))].sort(),
    };

    fs.mkdirSync(this.outputDir, { recursive: true });
    fs.writeFileSync(path.join(this.outputDir, 'summary.json'), JSON.stringify({ totals, tests: rows }, null, 2));

    const header = [
      `## Test summary – ${totals.status.toUpperCase()}`,
      '',
      '| Tests | Passed | Failed | Flaky | Skipped | Duration |',
      '|------:|-------:|-------:|------:|--------:|---------:|',
      `| ${totals.tests} | ${totals.passed} | ${totals.failed} | ${totals.flaky} | ${totals.skipped} | ${seconds(totals.durationMs)} |`,
      '',
      `Requirement IDs covered: ${totals.requirementIds.length}`,
      '',
    ];
    const failureTable = failures.length
      ? [
          '### Failures',
          '',
          '| Project | Requirement IDs | Test | Status | Duration | Error |',
          '|---------|-----------------|------|--------|---------:|-------|',
          ...failures.map((r) => `| ${r.project} | ${ids(r)} | ${cell(r.title)} | ${r.status} | ${seconds(r.durationMs)} | ${cell(r.error ?? '')} |`),
          '',
        ]
      : [];
    const warning = withoutId.length
      ? ['### Tests without a requirement ID', '', ...withoutId.map((r) => `- ${r.project}: ${r.title}`), '']
      : [];
    const allTests = [
      '### All tests',
      '',
      '| Project | Requirement IDs | Test | Status | Duration | Retries |',
      '|---------|-----------------|------|--------|---------:|--------:|',
      ...rows.map((r) => `| ${r.project} | ${ids(r)} | ${cell(r.title)} | ${r.status} | ${seconds(r.durationMs)} | ${r.retries} |`),
      '',
    ];

    fs.writeFileSync(path.join(this.outputDir, 'summary.md'), [...header, ...failureTable, ...warning, ...allTests].join('\n'));
    if (process.env.GITHUB_STEP_SUMMARY) {
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, [...header, ...failureTable, ...warning].join('\n') + '\n');
    }
  }
}

function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;]*m/g, '');
}

function firstLines(text: string, max = 300): string {
  const compact = text.split('\n').filter((l) => l.trim()).slice(0, 3).join(' ').replace(/\s+/g, ' ').trim();
  return compact.length > max ? `${compact.slice(0, max)}…` : compact;
}

function cell(text: string): string {
  return text.replace(/\|/g, '\\|');
}

function ids(row: SummaryRow): string {
  return row.requirementIds.join(', ') || '–';
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

export default SummaryReporter;
