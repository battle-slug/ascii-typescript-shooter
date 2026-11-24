// .github/workflows/ci.yml: a step that pipes a check into another command
// (`gate | tee gate.json`) only fails with the check under pipefail. GitHub
// runs an unspecified shell as `bash -e {0}` (no pipefail); only an explicit
// `shell: bash` runs `bash --noprofile --norc -eo pipefail {0}`.
//
// The browser jobs run the e2e tests on the built page (tests/e2e) right after
// their browser tests, with their engine installed: the chromium job then runs
// the e2e mutants (tools/e2e-mutants.ts), within 35 minutes in all.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const FILE = fileURLToPath(new URL('../../.github/workflows/ci.yml', import.meta.url));
const TEXT = readFileSync(FILE, 'utf8');

/** The `run:` lines that pipe one command into another (a `|` that is not `||`), outside comments. */
const pipedRuns = (text: string): string[] =>
  text
    .split('\n')
    .filter((l) => /^\s*-?\s*run:/.test(l))
    .filter((l) => /(^|[^|])\|([^|]|$)/.test(l.replace(/^\s*-?\s*run:/, '')));

/** A job's lines: from `  <name>:` to the next job at the same indentation. */
function job(name: string): string[] {
  const lines = TEXT.split('\n');
  const start = lines.indexOf(`  ${name}:`);
  if (start < 0) throw new Error(`no job ${name}`);
  const next = lines.findIndex((l, i) => i > start && /^ {2}[A-Za-z0-9_-]+:\s*$/.test(l));
  return lines.slice(start, next < 0 ? lines.length : next);
}

/** A job's `run:` commands, in order. */
const runs = (name: string): string[] => job(name).filter((l) => /^\s*-?\s*run:/.test(l)).map((l) => l.replace(/^\s*-?\s*run:\s*/, '').trim());

describe('ci.yml', () => {
  it('pipes the Stage 1 gate into tee (the case this guards)', () => {
    expect(pipedRuns(TEXT).some((l) => l.includes('gate:stage1') && l.includes('tee'))).toBe(true);
  });

  it('runs every step under `shell: bash` (pipefail), so a piped check fails its step', () => {
    // The workflow-wide default, at column 0 then two and four spaces.
    expect(TEXT).toMatch(/^defaults:\n {2}run:\n {4}shell: bash\s*$/m);
  });

  it('the chromium job runs the e2e tests right after its browser tests, then the e2e mutants, within 35 minutes', () => {
    const r = runs('chromium');
    const browser = r.indexOf('npm run test:browser -- --browser=chromium');
    expect(browser, 'its browser tests').toBeGreaterThanOrEqual(0);
    const install = r.indexOf('npx playwright install --with-deps chromium');
    expect([install >= 0, install < browser], 'Chromium installed first').toEqual([true, true]);
    expect(r.slice(browser + 1, browser + 3)).toEqual(['npm run test:e2e:chromium', 'npm run e2e:mutants -- --json']);
    expect(job('chromium')).toContain('    timeout-minutes: 35');
  });

  it('the webkit job runs the e2e tests right after its browser tests', () => {
    const r = runs('webkit');
    const browser = r.indexOf('npm run test:browser -- --browser=webkit');
    expect(browser, 'its browser tests').toBeGreaterThanOrEqual(0);
    const install = r.indexOf('npx playwright install webkit');
    expect([install >= 0, install < browser], 'WebKit installed first').toEqual([true, true]);
    expect(r[browser + 1]).toBe('npm run test:e2e:webkit');
  });

  it('negative control: the job reader finds no e2e step in a job without one (node)', () => {
    expect(runs('node').filter((l) => l.includes('e2e'))).toEqual([]);
    expect(() => job('no-such-job')).toThrow(/no job/);
  });
});
