// .github/workflows/pages.yml publishes the production page to GitHub Pages.
// It starts only by hand (workflow_dispatch), has exactly two jobs, build and
// deploy, and holds no token rights it does not use: none at the top level,
// contents: read to build, and only pages: write and id-token: write to
// deploy. Its checkout keeps no credentials, every action is pinned by commit
// (checkout and setup-node at the pins ci.yml uses), and every step runs under
// ci.yml's explicit `shell: bash` (pipefail), which no job or step overrides.
// The build runs ci.yml's page checks, the R21 size gate (tools/size.ts)
// included, then uploads dist/ without public/_headers, and nothing in the
// build job has an if: or a continue-on-error:, so none of its steps can be
// skipped or let fail.
//
// The workflow is read line by line, without a YAML parser, as
// tests/build/ci-workflow.test.ts reads ci.yml: the readers below key on the
// two-space indentation both workflows use.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const at = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));
const TEXT = readFileSync(at('../../.github/workflows/pages.yml'), 'utf8');
const CI = readFileSync(at('../../.github/workflows/ci.yml'), 'utf8');
const LINES = TEXT.split('\n');

/** A line without its comment: a `#` at the start or after a space (no value here quotes one). */
const code = (l: string): string => l.replace(/(^|\s)#.*$/, '').trimEnd();
const indent = (l: string): number => l.length - l.trimStart().length;

/** A top-level key's lines: after its own `<key>:` line, up to the next line at column 0 that is not a comment. */
function topLevel(key: string): string[] {
  const start = LINES.findIndex((l) => code(l) === `${key}:`);
  if (start < 0) throw new Error(`no top-level ${key}: block`);
  const next = LINES.findIndex((l, i) => i > start && /^\S/.test(code(l)));
  return LINES.slice(start + 1, next < 0 ? LINES.length : next);
}

/** The keys (or any other entries) of `lines` at exactly `depth` spaces. */
const keysAt = (lines: readonly string[], depth: number): string[] =>
  lines
    .map(code)
    .filter((l) => l !== '' && indent(l) === depth)
    .map((l) => l.trim().replace(/\s*:.*$/, ''));

/** The lines (comments dropped) that set one of `keys`: a key or list entry at any depth, or a flow-mapping entry, quoted or not. */
function setting(lines: readonly string[], ...keys: string[]): string[] {
  const key = new RegExp(`(?:^\\s*(?:- )?|[{,]\\s*)["']?(?:${keys.join('|')})["']?\\s*:`);
  return lines.map(code).filter((l) => key.test(l));
}

/** A job's lines: from `  <name>:` to the next line at the jobs' indentation or less. */
function job(name: string): string[] {
  const start = LINES.indexOf(`  ${name}:`);
  if (start < 0) throw new Error(`no job ${name}`);
  const next = LINES.findIndex((l, i) => i > start && code(l) !== '' && indent(l) <= 2);
  return LINES.slice(start, next < 0 ? LINES.length : next);
}

/** A job's `permissions:` entries (`<scope>: <level>`), or its one-line value (`read-all`, `{}`); none if it sets none. */
function permissions(name: string): string[] {
  const lines = job(name).map(code);
  const start = lines.findIndex((l) => /^ {4}permissions:/.test(l));
  if (start < 0) return [];
  const inline = (lines[start] ?? '').replace(/^ {4}permissions:\s*/, '');
  if (inline !== '') return [inline];
  const out: string[] = [];
  for (const l of lines.slice(start + 1)) {
    if (l === '') continue;
    if (indent(l) <= 4) break;
    out.push(l.trim());
  }
  return out;
}

/** A job's steps, each its lines (comments dropped) from its `- ` to the next step. */
function steps(name: string): string[][] {
  const lines = job(name).map(code);
  const start = lines.indexOf('    steps:');
  if (start < 0) throw new Error(`no steps in job ${name}`);
  const out: string[][] = [];
  for (const l of lines.slice(start + 1)) {
    if (l === '') continue;
    if (indent(l) <= 4) break;
    if (/^ {6}- /.test(l)) out.push([l]);
    else out.at(-1)?.push(l);
  }
  return out;
}

/** A job's `run:` commands, in order. */
const runs = (name: string): string[] =>
  steps(name).flatMap((s) => s.filter((l) => /^\s*(?:- )?run:/.test(l)).map((l) => l.replace(/^\s*(?:- )?run:\s*/, '')));

const USES = /^\s*(?:- )?uses:/;
/** `uses: owner/repo@<40-hex commit> # v<version>`. */
const PINNED = /^(?:- )?uses: [\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d[\w.-]*$/;

/** The distinct `uses:` values (ref and version comment) a workflow gives an action. */
const pins = (text: string, action: string): string[] => [
  ...new Set(
    text
      .split('\n')
      .filter((l) => USES.test(l) && l.includes(` ${action}@`))
      .map((l) => l.replace(/^\s*(?:- )?uses:\s*/, '').trim()),
  ),
];

const TRIGGERS = /^(push|pull_request|pull_request_target|schedule|workflow_run)$/;

describe('pages.yml', () => {
  it('starts only by hand: its on: block holds workflow_dispatch and nothing else', () => {
    expect(keysAt(topLevel('on'), 2)).toEqual(['workflow_dispatch']);
  });

  it('names no push, pull_request, pull_request_target, schedule or workflow_run trigger anywhere in the file', () => {
    // A key or list entry at any depth, or a word of a one-line `on:` value, so
    // a second on: block or a flow list cannot add one either.
    const hits = LINES.map(code).filter((l) => {
      const inline = /^["']?on["']?\s*:(.*)$/.exec(l);
      const words = inline ? (inline[1] ?? '').split(/[^\w-]+/) : [/^\s*(?:- )?["']?([\w-]+)["']?\s*(?::|$)/.exec(l)?.[1] ?? ''];
      return words.some((w) => TRIGGERS.test(w));
    });
    expect(hits).toEqual([]);
  });

  it('has exactly two jobs, build and deploy, under its one jobs: key', () => {
    expect(LINES.map(code).filter((l) => /^["']?jobs["']?\s*:/.test(l))).toEqual(['jobs:']);
    expect([...keysAt(topLevel('jobs'), 2)].sort()).toEqual(['build', 'deploy']);
  });

  it('grants no token rights at the top level (permissions: {})', () => {
    expect(LINES.map(code).filter((l) => /^["']?permissions["']?\s*:/.test(l))).toEqual(['permissions: {}']);
  });

  it('the build job may only read the repository (contents: read)', () => {
    expect(permissions('build')).toEqual(['contents: read']);
  });

  it('the deploy job holds exactly pages: write and id-token: write', () => {
    expect([...permissions('deploy')].sort()).toEqual(['id-token: write', 'pages: write']);
  });

  it('every checkout keeps no credentials (persist-credentials: false)', () => {
    const checkouts = keysAt(topLevel('jobs'), 2)
      .flatMap((name) => steps(name))
      .filter((s) => s.some((l) => /^\s*(?:- )?uses: actions\/checkout@/.test(l)));
    expect(checkouts.length).toBeGreaterThan(0);
    for (const s of checkouts) expect(s.map((l) => l.trim())).toContain('persist-credentials: false');
  });

  it('pins every action to a 40-hex commit with a `# v` version comment, checkout and setup-node at the pins of ci.yml', () => {
    const uses = LINES.filter((l) => USES.test(l));
    expect(uses.length).toBeGreaterThan(0);
    for (const l of uses) expect(l.trim()).toMatch(PINNED);
    for (const action of ['actions/checkout', 'actions/setup-node']) {
      const ci = pins(CI, action);
      expect(ci, `${action} in ci.yml`).toHaveLength(1);
      expect(pins(TEXT, action), action).toEqual(ci);
    }
  });

  it('runs every step under `shell: bash` (pipefail), as ci.yml does', () => {
    // The workflow-wide default, at column 0 then two and four spaces.
    expect(TEXT).toMatch(/^defaults:\n {2}run:\n {4}shell: bash\s*$/m);
    // And it is the file's only shell: key, so no job's defaults: and no step sets another shell.
    expect(setting(LINES, 'shell')).toEqual(['    shell: bash']);
  });

  it('the build job runs npm ci, the build, dist-check and the size gate, then removes dist/_headers, in that order', () => {
    expect(runs('build')).toEqual(['npm ci', 'npm run build', 'npm run dist-check', 'npm run size', 'rm dist/_headers']);
  });

  it('nothing in the build job can be skipped or let fail: no if: or continue-on-error: on the job or a step', () => {
    expect(setting(job('build'), 'if', 'continue-on-error')).toEqual([]);
  });

  it('the last step of the build job uploads dist/ as the Pages artifact', () => {
    const last = steps('build').at(-1) ?? [];
    expect(
      last.some((l) => /^\s*(?:- )?uses: actions\/upload-pages-artifact@/.test(l)),
      'actions/upload-pages-artifact',
    ).toBe(true);
    expect(last.map((l) => l.trim())).toContain('path: dist');
  });

  it('negative control: the readers find the deploy step, its needs: and id: keys and no run step in the deploy job, and throw for a missing job', () => {
    expect(steps('deploy').map((s) => s.some((l) => l.includes('uses: actions/deploy-pages@')))).toEqual([true]);
    expect(runs('deploy')).toEqual([]);
    expect(setting(job('deploy'), 'needs', 'id')).toEqual(['    needs: build', '      - id: deployment']);
    expect(() => job('no-such-job')).toThrow(/no job/);
  });
});
