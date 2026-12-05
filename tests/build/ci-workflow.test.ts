// .github/workflows/ci.yml: a step that pipes a check into another command
// (`gate | tee gate.json`) only fails with the check under pipefail. GitHub
// runs an unspecified shell as `bash -e {0}` (no pipefail); only an explicit
// `shell: bash` runs `bash --noprofile --norc -eo pipefail {0}`.
//
// The browser jobs run the e2e tests on the built page (tests/e2e) right after
// their browser tests, with their engine installed. The e2e mutants
// (tools/e2e-mutants.ts) run in a job of their own, e2e-mutants, set up as the
// chromium job is (the same runner, steps and pins, through its Chromium
// install), so their time adds to neither browser job's. Nothing in that job
// has an if: or a continue-on-error:, so none of its steps can be skipped or
// let fail.
//
// Every job has a time limit (timeout-minutes), none below its floor in
// FLOORS: 60 minutes for the node and chromium jobs (30 and 35, then 45,
// before): in run 47258479318 they took 43.0 and 35.3 minutes, the chromium
// job with six e2e tests stopped at 60 s that need up to about 3 minutes each
// on its runner. 60 for the gate-stage1 job (45 before): in runs 47258479318,
// 47351632553 and 47389345091 it took 25.9, 42.1 and 42.5 minutes. 50 for the
// e2e-mutants job, and the other jobs' limits as they were.
//
// The e2e tests' time limit (vitest.config.ts, tools/lib/e2e-timeout.ts) is
// 60 s on a local run, or the 120 s a test sets, and at least 5 minutes on
// GitHub's runners, which GITHUB_ACTIONS=true tells from a local run: CI=1
// cannot, as tools/vitest-ci.ts sets it on every run. A test that sets its
// own limit passes it through e2eTimeout: a bare number of ms would stay its
// limit on GitHub's runners too.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { ViteUserConfig } from 'vitest/config';
import { e2eTimeout, GITHUB_E2E_TIMEOUT_MS } from '../../tools/lib/e2e-timeout.ts';

const FILE = fileURLToPath(new URL('../../.github/workflows/ci.yml', import.meta.url));
const TEXT = readFileSync(FILE, 'utf8');

/** Each job's lowest allowed time limit, in minutes; every job in ci.yml must have one here. */
const FLOORS: Readonly<Record<string, number>> = Object.freeze({ node: 60, 'gate-stage1': 60, chromium: 60, 'e2e-mutants': 50, webkit: 20, windows: 60 });

/** The `run:` lines that pipe one command into another (a `|` that is not `||`), outside comments. */
const pipedRuns = (text: string): string[] =>
  text
    .split('\n')
    .filter((l) => /^\s*-?\s*run:/.test(l))
    .filter((l) => /(^|[^|])\|([^|]|$)/.test(l.replace(/^\s*-?\s*run:/, '')));

/** A job's lines: from `  <name>:` to the next job at the same indentation. */
function job(name: string, text = TEXT): string[] {
  const lines = text.split('\n');
  const start = lines.indexOf(`  ${name}:`);
  if (start < 0) throw new Error(`no job ${name}`);
  const next = lines.findIndex((l, i) => i > start && /^ {2}[A-Za-z0-9_-]+:\s*$/.test(l));
  return lines.slice(start, next < 0 ? lines.length : next);
}

/** A job's `run:` commands, in order. */
const runs = (name: string): string[] => job(name).filter((l) => /^\s*-?\s*run:/.test(l)).map((l) => l.replace(/^\s*-?\s*run:\s*/, '').trim());

/** A line without its comment: a `#` at the start or after a space (no value here quotes one). */
const code = (l: string): string => l.replace(/(^|\s)#.*$/, '').trimEnd();

/** The lines (comments dropped) that set one of `keys`: a key or list entry at any depth, or a flow-mapping entry, quoted or not. */
function setting(lines: readonly string[], ...keys: string[]): string[] {
  const key = new RegExp(`(?:^\\s*(?:- )?|[{,]\\s*)["']?(?:${keys.join('|')})["']?\\s*:`);
  return lines.map(code).filter((l) => key.test(l));
}

/** The jobs' names, in order: the keys at two spaces under the top-level `jobs:`. */
function jobs(text = TEXT): string[] {
  const lines = text.split('\n');
  const start = lines.indexOf('jobs:');
  if (start < 0) throw new Error('no jobs:');
  const end = lines.findIndex((l, i) => i > start && /^[^\s#]/.test(l));
  return lines
    .slice(start + 1, end < 0 ? lines.length : end)
    .filter((l) => /^ {2}[A-Za-z0-9_-]+:\s*$/.test(l))
    .map((l) => l.trim().replace(/:$/, ''));
}

/** A job's time limit in minutes (its `timeout-minutes:`), or null when it sets none. */
function limit(name: string, text = TEXT): number | null {
  const l = job(name, text).find((x) => /^ {4}timeout-minutes:/.test(x));
  return l === undefined ? null : Number(l.replace(/^ {4}timeout-minutes:\s*/, '').replace(/\s+#.*$/, ''));
}

/** The jobs whose time limit is missing or below their floor (a job without a floor counts too). */
const belowFloor = (text = TEXT): string[] =>
  jobs(text).filter((name) => {
    const m = limit(name, text);
    return m === null || !(m >= (FLOORS[name] ?? Number.POSITIVE_INFINITY));
  });

/** ci.yml with each line of job `name` passed through `f`. */
function edited(name: string, f: (line: string) => string): string {
  const lines = TEXT.split('\n');
  const start = lines.indexOf(`  ${name}:`);
  const own = job(name);
  return [...lines.slice(0, start), ...own.map(f), ...lines.slice(start + own.length)].join('\n');
}

/** A job's lines from its `runs-on:` through its Chromium install, its time limit left out. */
function chromiumSetup(name: string): string[] {
  const lines = job(name).filter((l) => !/^ {4}timeout-minutes:/.test(l));
  const install = lines.indexOf('      - run: npx playwright install --with-deps chromium');
  if (install < 0) throw new Error(`no Chromium install in job ${name}`);
  return lines.slice(1, install + 1);
}

/** vitest.config.ts loaded afresh with `env` set (undefined unsets one): the root's testTimeout, and each project's own, by name. */
async function testTimeouts(env: Readonly<Record<string, string | undefined>>): Promise<Record<string, unknown>> {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  try {
    vi.resetModules();
    const { test }: ViteUserConfig = (await import('../../vitest.config.ts')).default;
    const out: Record<string, unknown> = { root: test?.testTimeout };
    const projects: readonly unknown[] = test?.projects ?? [];
    for (const p of projects) {
      const own = (p as { test?: { name?: unknown; testTimeout?: unknown } }).test;
      if (typeof own?.name === 'string') out[own.name] = own.testTimeout;
    }
    return out;
  } finally {
    vi.unstubAllEnvs();
  }
}

/** tests/e2e/*.e2e.test.ts, each file's name and text, by name. */
function e2eTests(): [string, string][] {
  const dir = fileURLToPath(new URL('../e2e/', import.meta.url));
  return readdirSync(dir)
    .filter((f) => f.endsWith('.e2e.test.ts'))
    .sort()
    .map((f) => [f, readFileSync(join(dir, f), 'utf8')]);
}

/** A line that ends a test with a bare number of ms for its time limit, as `}, 120_000);` and `), 120_000);` did. */
const RAW_LIMIT = /(?:\}|\)), [1-9][0-9_]{3,}\);\s*$/;

/** The lines of `files` that end a test with a bare time limit, each as `file:line: text`. */
const rawLimits = (files: readonly (readonly [string, string])[]): string[] =>
  files.flatMap(([name, text]) => text.split('\n').flatMap((l, i) => (RAW_LIMIT.test(l) ? [`${name}:${i + 1}: ${l.trim()}`] : [])));

/** A call of e2eTimeout with a number of ms, such as `e2eTimeout(120_000)`; the number is its first group. */
const E2E_TIMEOUT_CALL = /\be2eTimeout\(([1-9][0-9_]*)\)/g;

describe('ci.yml', () => {
  it('pipes the Stage 1 gate into tee (the case this guards)', () => {
    expect(pipedRuns(TEXT).some((l) => l.includes('gate:stage1') && l.includes('tee'))).toBe(true);
  });

  it('runs every step under `shell: bash` (pipefail), so a piped check fails its step', () => {
    // The workflow-wide default, at column 0 then two and four spaces.
    expect(TEXT).toMatch(/^defaults:\n {2}run:\n {4}shell: bash\s*$/m);
  });

  it('the chromium job runs the e2e tests right after its browser tests, and no e2e mutants', () => {
    const r = runs('chromium');
    const browser = r.indexOf('npm run test:browser -- --browser=chromium');
    expect(browser, 'its browser tests').toBeGreaterThanOrEqual(0);
    const install = r.indexOf('npx playwright install --with-deps chromium');
    expect([install >= 0, install < browser], 'Chromium installed first').toEqual([true, true]);
    expect(r[browser + 1]).toBe('npm run test:e2e:chromium');
    expect(r.filter((l) => l.includes('e2e:mutants'))).toEqual([]);
  });

  it('the e2e-mutants job sets up as the chromium job does, then runs the e2e mutants', () => {
    expect(runs('e2e-mutants')).toEqual(['npm ci', 'npx playwright install --with-deps chromium', 'npm run e2e:mutants -- --json']);
    // The runner and every step through the Chromium install, line for line: the checkout (pinned, no
    // credentials kept), setup-node, npm ci, the Playwright cache and its key, and the install.
    const setup = chromiumSetup('e2e-mutants');
    expect(setup).toContain('    runs-on: ubuntu-24.04');
    expect(setup).toEqual(chromiumSetup('chromium'));
  });

  it('nothing in the e2e-mutants job can be skipped or let fail: no if: or continue-on-error: on the job or a step', () => {
    expect(setting(job('e2e-mutants'), 'if', 'continue-on-error')).toEqual([]);
  });

  it('the webkit job runs the e2e tests right after its browser tests', () => {
    const r = runs('webkit');
    const browser = r.indexOf('npm run test:browser -- --browser=webkit');
    expect(browser, 'its browser tests').toBeGreaterThanOrEqual(0);
    const install = r.indexOf('npx playwright install webkit');
    expect([install >= 0, install < browser], 'WebKit installed first').toEqual([true, true]);
    expect(r[browser + 1]).toBe('npm run test:e2e:webkit');
  });

  it('every job has a time limit, none below its floor: node, gate-stage1 and chromium 60 minutes, e2e-mutants 50', () => {
    expect([...jobs()].sort()).toEqual(Object.keys(FLOORS).sort());
    expect(belowFloor()).toEqual([]);
  });

  it('negative control: the job reader finds no e2e step in a job without one (node)', () => {
    expect(runs('node').filter((l) => l.includes('e2e'))).toEqual([]);
    expect(() => job('no-such-job')).toThrow(/no job/);
  });

  it('negative control: the floor check flags the former limits (node 30 and 45, gate-stage1 45, chromium 35 and 45), a job without a limit, and a job without a floor', () => {
    const set = (minutes: string) => (l: string): string => l.replace(/^( {4}timeout-minutes:).*$/, `$1 ${minutes}`);
    expect(belowFloor(edited('node', set('30')))).toEqual(['node']);
    expect(belowFloor(edited('node', set('45')))).toEqual(['node']);
    expect(belowFloor(edited('gate-stage1', set('45')))).toEqual(['gate-stage1']);
    expect(belowFloor(edited('chromium', set('35')))).toEqual(['chromium']);
    expect(belowFloor(edited('chromium', set('45')))).toEqual(['chromium']);
    expect(belowFloor(edited('e2e-mutants', (l) => (/^ {4}timeout-minutes:/.test(l) ? '' : l)))).toEqual(['e2e-mutants']);
    expect(belowFloor(edited('windows', (l) => l.replace(/^ {2}windows:$/, '  windows-arm:')))).toEqual(['windows-arm']);
  });

  it("negative control: the skip check finds the chromium job's `if: failure()` (not its `if-no-files-found:`) and the node job's `continue-on-error: true`", () => {
    expect(setting(job('chromium'), 'if', 'continue-on-error')).toEqual(['      - if: failure()']);
    expect(setting(job('node'), 'if', 'continue-on-error')).toEqual(['        continue-on-error: true']);
  });
});

describe("the e2e tests' time limit (vitest.config.ts, tools/lib/e2e-timeout.ts)", () => {
  /** The limits other than the e2e projects'. */
  const others = (t: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(t).filter(([name]) => !name.startsWith('e2e-')));

  it("60 s with CI=1 alone, as on every run (tools/vitest-ci.ts), and 5 minutes with GITHUB_ACTIONS=true, as on GitHub's runners; no other limit changes", async () => {
    const local = await testTimeouts({ CI: '1', GITHUB_ACTIONS: undefined });
    expect([local['e2e-chromium'], local['e2e-webkit']], 'a local run').toEqual([60_000, 60_000]);
    const github = await testTimeouts({ CI: '1', GITHUB_ACTIONS: 'true' });
    expect([github['e2e-chromium'], github['e2e-webkit']], "GitHub's runners").toEqual([300_000, 300_000]);
    expect(others(local), 'the root and the browser project').toMatchObject({ root: 60_000, browser: 60_000 });
    expect(others(github), 'every other limit as on a local run').toEqual(others(local));
  });

  it("an e2e test's own longer limit (tests/e2e): kept on a local run, at least 5 minutes on GitHub's runners", () => {
    expect(GITHUB_E2E_TIMEOUT_MS).toBe(300_000);
    expect(e2eTimeout(120_000, { CI: '1' })).toBe(120_000);
    expect(e2eTimeout(120_000, { CI: '1', GITHUB_ACTIONS: 'true' })).toBe(300_000);
    expect(e2eTimeout(600_000, { CI: '1', GITHUB_ACTIONS: 'true' }), 'never shortened there').toBe(600_000);
  });

  it('no tests/e2e/*.e2e.test.ts ends a test with a bare time limit: each test that sets its own passes it through e2eTimeout', () => {
    const files = e2eTests();
    expect(files.length, 'the e2e test files').toBeGreaterThan(0);
    expect(rawLimits(files)).toEqual([]);
  });

  it('negative control: with each e2eTimeout(n) put back to a bare n, the check flags every one of them, and no `}, 0);` line (a 0 ms timer, a sum from 0)', () => {
    const files = e2eTests();
    const calls = files.flatMap(([name, text]) => [...text.matchAll(E2E_TIMEOUT_CALL)].map(() => name));
    expect(calls.length, 'the e2eTimeout calls in tests/e2e').toBeGreaterThan(0);
    const bare = files.map(([name, text]): [string, string] => [name, text.replace(E2E_TIMEOUT_CALL, '$1')]);
    // Each flagged line by its file and line (put back, no line moves); the lines flagged before are left out.
    const at = (l: string): string => l.slice(0, l.indexOf(': '));
    const before = new Set(rawLimits(files).map(at));
    const flagged = rawLimits(bare).map(at).filter((l) => !before.has(l));
    expect(flagged.map((l) => l.slice(0, l.indexOf(':'))), 'the files of the lines put back').toEqual(calls);
    const zeros = files.flatMap(([, text]) => text.split('\n').filter((l) => /(?:\}|\)), 0\);\s*$/.test(l)));
    expect(zeros.length, 'the `}, 0);` lines in tests/e2e').toBeGreaterThan(0);
    expect(zeros.filter((l) => RAW_LIMIT.test(l))).toEqual([]);
  });
});
