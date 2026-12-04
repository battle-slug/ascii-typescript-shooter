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
// FLOORS: 45 minutes for the node and chromium jobs, which ran close to or
// past their former 30 and 35 on GitHub's runner, 50 for the e2e-mutants
// job, and the other jobs' limits as they were.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const FILE = fileURLToPath(new URL('../../.github/workflows/ci.yml', import.meta.url));
const TEXT = readFileSync(FILE, 'utf8');

/** Each job's lowest allowed time limit, in minutes; every job in ci.yml must have one here. */
const FLOORS: Readonly<Record<string, number>> = Object.freeze({ node: 45, 'gate-stage1': 45, chromium: 45, 'e2e-mutants': 50, webkit: 20, windows: 60 });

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

  it('every job has a time limit, none below its floor: node and chromium 45 minutes, e2e-mutants 50', () => {
    expect([...jobs()].sort()).toEqual(Object.keys(FLOORS).sort());
    expect(belowFloor()).toEqual([]);
  });

  it('negative control: the job reader finds no e2e step in a job without one (node)', () => {
    expect(runs('node').filter((l) => l.includes('e2e'))).toEqual([]);
    expect(() => job('no-such-job')).toThrow(/no job/);
  });

  it('negative control: the floor check flags the former limits (node 30, chromium 35), a job without a limit, and a job without a floor', () => {
    const set = (minutes: string) => (l: string): string => l.replace(/^( {4}timeout-minutes:).*$/, `$1 ${minutes}`);
    expect(belowFloor(edited('node', set('30')))).toEqual(['node']);
    expect(belowFloor(edited('chromium', set('35')))).toEqual(['chromium']);
    expect(belowFloor(edited('e2e-mutants', (l) => (/^ {4}timeout-minutes:/.test(l) ? '' : l)))).toEqual(['e2e-mutants']);
    expect(belowFloor(edited('windows', (l) => l.replace(/^ {2}windows:$/, '  windows-arm:')))).toEqual(['windows-arm']);
  });

  it("negative control: the skip check finds the chromium job's `if: failure()` (not its `if-no-files-found:`) and the node job's `continue-on-error: true`", () => {
    expect(setting(job('chromium'), 'if', 'continue-on-error')).toEqual(['      - if: failure()']);
    expect(setting(job('node'), 'if', 'continue-on-error')).toEqual(['        continue-on-error: true']);
  });
});
