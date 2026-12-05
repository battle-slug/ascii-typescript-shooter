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
// cannot, as tools/vitest-ci.ts sets it on every run. Their hooks' limit is
// 180 s on both. A test that sets its own limit passes it through e2eTimeout:
// a number of ms, written out or as arithmetic, or an options object's
// timeout, would stay its limit on GitHub's runners too.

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

/** A config's own time limits: its testTimeout and its hookTimeout (undefined where it sets none). */
interface Limits {
  readonly test: unknown;
  readonly hook: unknown;
}

/** vitest.config.ts loaded afresh with `env` set (undefined unsets one): the root's time limits, and each project's own, by name. */
async function timeLimits(env: Readonly<Record<string, string | undefined>>): Promise<Record<string, Limits>> {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  try {
    vi.resetModules();
    const { test }: ViteUserConfig = (await import('../../vitest.config.ts')).default;
    const out: Record<string, Limits> = { root: { test: test?.testTimeout, hook: test?.hookTimeout } };
    const projects: readonly unknown[] = test?.projects ?? [];
    for (const p of projects) {
      const own = (p as { test?: { name?: unknown; testTimeout?: unknown; hookTimeout?: unknown } }).test;
      if (typeof own?.name === 'string') out[own.name] = { test: own.testTimeout, hook: own.hookTimeout };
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

/** A number literal, such as 120_000. */
const LITERAL = String.raw`[1-9][0-9_]*`;
/** Arithmetic on number literals, such as 2 * 60_000. */
const ARITHMETIC = String.raw`${LITERAL}(?:\s*[-+*/]\s*[0-9][0-9_]*)+`;
/** A number of ms as written: arithmetic on literals, or a literal. */
const MS = `(?:${ARITHMETIC}|${LITERAL})`;
/** MS as a call's last argument that can only be a time limit: arithmetic, or a literal of 4 characters or more (not a timer's 0 or 50). */
const BARE_MS = String.raw`(?:${ARITHMETIC}|[1-9][0-9_]{3,})`;
/** An options object whose timeout is MS, alone or among other options: `{ timeout: 120_000 }`, `{ retry: 1, timeout: 2 * 60_000 }`. */
const TIMEOUT_OPTION = String.raw`\{[^{}]*\btimeout\s*:\s*${MS}\s*(?:,[^{}]*)?\}`;
/** A test's or a suite's name as its call gives it: a quoted string or a template literal, or a name such as OPEN.name. */
const NAME = String.raw`(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|\`(?:[^\`\\]|\\.)*\`|[\w.]+)`;

/**
 * The lines that set a test's time limit without e2eTimeout. Vitest takes it as the last argument, a number of ms
 * (`it(name, fn, 120_000)`), or as an options object's timeout after the name (`it(name, { timeout: 120_000 }, fn)`);
 * a suite's applies to its tests. So: a line that ends a test or a suite with BARE_MS (`}, 120_000);`,
 * `), 2 * 60_000);`) or with TIMEOUT_OPTION (`}, { timeout: 120_000 });`, which Vitest refuses since its version 4), a
 * line comment after it or not; or a line that opens a test or a suite with TIMEOUT_OPTION after its name
 * (`it('a name', { timeout: 120_000 }, async () => {`).
 */
const RAW_LIMITS: readonly RegExp[] = [
  new RegExp(String.raw`(?:\}|\)),\s*(?:${BARE_MS}|${TIMEOUT_OPTION})\s*\);\s*(?:\/\/.*)?$`),
  new RegExp(String.raw`\b(?:describe|suite|it|test)(?:\.\w+)*(?:\([^()]*\))?\(\s*${NAME}\s*,\s*${TIMEOUT_OPTION}`),
];

/** Whether line `l` sets a test's time limit without e2eTimeout (RAW_LIMITS). */
const rawLimit = (l: string): boolean => RAW_LIMITS.some((re) => re.test(l));

/** The lines of `files` that set a test's time limit without e2eTimeout, each as `file:line: text`. */
const rawLimits = (files: readonly (readonly [string, string])[]): string[] =>
  files.flatMap(([name, text]) => text.split('\n').flatMap((l, i) => (rawLimit(l) ? [`${name}:${i + 1}: ${l.trim()}`] : [])));

/** A call of e2eTimeout with a number of ms, such as `e2eTimeout(120_000)`; the number is its first group. */
const E2E_TIMEOUT_CALL = /\be2eTimeout\(([1-9][0-9_]*)\)/g;
/** E2E_TIMEOUT_CALL as a test's last argument, at the end of its line: `}, e2eTimeout(120_000));`. */
const E2E_TIMEOUT_LAST = /\be2eTimeout\(([1-9][0-9_]*)\)(?=\);[ \t]*(?:\/\/.*)?$)/gm;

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
  const others = (t: Record<string, Limits>): Record<string, Limits> => Object.fromEntries(Object.entries(t).filter(([name]) => !name.startsWith('e2e-')));

  it("60 s with CI=1 alone, as on every run (tools/vitest-ci.ts), and 5 minutes with GITHUB_ACTIONS=true, as on GitHub's runners; their hooks 180 s on both; no other limit changes", async () => {
    const local = await timeLimits({ CI: '1', GITHUB_ACTIONS: undefined });
    expect([local['e2e-chromium'], local['e2e-webkit']], 'a local run').toEqual([
      { test: 60_000, hook: 180_000 },
      { test: 60_000, hook: 180_000 },
    ]);
    const github = await timeLimits({ CI: '1', GITHUB_ACTIONS: 'true' });
    expect([github['e2e-chromium'], github['e2e-webkit']], "GitHub's runners").toEqual([
      { test: 300_000, hook: 180_000 },
      { test: 300_000, hook: 180_000 },
    ]);
    expect(others(local), 'the root and the browser project').toMatchObject({ root: { test: 60_000 }, browser: { test: 60_000 } });
    expect(others(github), 'every other limit as on a local run').toEqual(others(local));
  });

  it("an e2e test's own longer limit (tests/e2e): kept on a local run, at least 5 minutes on GitHub's runners", () => {
    expect(GITHUB_E2E_TIMEOUT_MS).toBe(300_000);
    expect(e2eTimeout(120_000, { CI: '1' })).toBe(120_000);
    expect(e2eTimeout(120_000, { CI: '1', GITHUB_ACTIONS: 'true' })).toBe(300_000);
    expect(e2eTimeout(600_000, { CI: '1', GITHUB_ACTIONS: 'true' }), 'never shortened there').toBe(600_000);
  });

  it('no tests/e2e/*.e2e.test.ts sets a time limit but through e2eTimeout: no number of ms, written out or as arithmetic, and no options object with one', () => {
    const files = e2eTests();
    expect(files.length, 'the e2e test files').toBeGreaterThan(0);
    expect(rawLimits(files)).toEqual([]);
  });

  /** A line of rawLimits' output by its file and line, `file:line`. */
  const at = (l: string): string => l.slice(0, l.indexOf(': '));
  /** The lines rawLimits flags in `changed` (as `file:line`; no line moves) but not in `files`. */
  const newlyFlagged = (files: readonly (readonly [string, string])[], changed: readonly (readonly [string, string])[]): string[] => {
    const before = new Set(rawLimits(files).map(at));
    return rawLimits(changed)
      .map(at)
      .filter((l) => !before.has(l));
  };

  it('negative control: with each e2eTimeout(n) put back as a bare n or as 2 * n, and each last argument as { timeout: n }, the check flags every one of them, and none as { timeout: e2eTimeout(n) }', () => {
    const files = e2eTests();
    const of = (re: RegExp): string[] => files.flatMap(([name, text]) => [...text.matchAll(re)].map(() => name));
    const calls = of(E2E_TIMEOUT_CALL);
    const last = of(E2E_TIMEOUT_LAST);
    expect(calls.length, 'the e2eTimeout calls in tests/e2e').toBeGreaterThan(0);
    expect(last.length, 'the e2eTimeout calls that end a test').toBeGreaterThan(0);
    // The files of the lines flagged with each call `re` finds put back as `to`.
    const flagged = (re: RegExp, to: string): string[] =>
      newlyFlagged(files, files.map(([name, text]): [string, string] => [name, text.replace(re, to)])).map((l) => l.slice(0, l.indexOf(':')));
    expect(flagged(E2E_TIMEOUT_CALL, '$1'), 'a bare n').toEqual(calls);
    expect(flagged(E2E_TIMEOUT_CALL, '2 * $1'), '2 * n').toEqual(calls);
    expect(flagged(E2E_TIMEOUT_LAST, '{ timeout: $1 }'), '{ timeout: n }').toEqual(last);
    expect(flagged(E2E_TIMEOUT_LAST, '{ timeout: e2eTimeout($1) }'), '{ timeout: e2eTimeout(n) }').toEqual([]);
  });

  it("negative control: with { timeout: 120_000 } after its name, every test's and suite's opening line in tests/e2e is flagged, and none with { timeout: e2eTimeout(120_000) }", () => {
    const files = e2eTests();
    /** An opening line with no options, `it(name, async () => {` or `describe(name, () => {`, cut before its function. */
    const OPENING = /^(\s*(?:describe|it|test)\b.*?[^}\s]\s*,\s*)((?:async\s*)?\([^()]*\)\s*=>\s*\{\s*)$/;
    const openings = files.flatMap(([name, text]) => text.split('\n').flatMap((l, i) => (OPENING.test(l) ? [`${name}:${i + 1}`] : [])));
    // Every quoting the files' names use: single and double quotes, template literals, and it.each's tables.
    expect(openings.length, "the tests' and the suites' opening lines").toBeGreaterThan(100);
    const opened = (option: string): [string, string][] => files.map(([name, text]): [string, string] => [name, text.split('\n').map((l) => l.replace(OPENING, `$1${option}, $2`)).join('\n')]);
    expect(newlyFlagged(files, opened('{ timeout: 120_000 }'))).toEqual(openings);
    expect(newlyFlagged(files, opened('{ timeout: e2eTimeout(120_000) }'))).toEqual([]);
  });

  it("negative control: the check flags a limit with a comment after it, and a suite's or a table's options; never a `}, 0);` line (a 0 ms timer, a sum from 0), a timer's `}, 50);`, or a wait's options", () => {
    const flagged = [
      "  }, 120_000); // longer on GitHub's runners",
      "describe('the doors', { timeout: 120_000 }, () => {",
      "  it.each(CASES)('%s, the Start button %s', { retry: 1, timeout: 2 * 60_000 }, async (key, focus) => {",
    ];
    expect(flagged.filter((l) => !rawLimit(l))).toEqual([]);
    const lines = e2eTests().flatMap(([, text]) => text.split('\n'));
    const zeros = lines.filter((l) => /(?:\}|\)), 0\);\s*$/.test(l));
    expect(zeros.length, 'the `}, 0);` lines in tests/e2e').toBeGreaterThan(0);
    const waits = lines.filter((l) => /\b(?:poll|freeze)\(.*\btimeout\s*:/.test(l));
    expect(waits.length, "the waits' options in tests/e2e, expect.poll's and the WAIT constants'").toBeGreaterThan(0);
    expect([...zeros, '  }, 50);', ...waits].filter(rawLimit)).toEqual([]);
  });
});
