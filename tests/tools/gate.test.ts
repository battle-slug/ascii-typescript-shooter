// tools/gate.ts, the stage gate (plan: "Session API and agent interfaces",
// `npm run gate:stageN -- --json`; task 1.12). The gate tool itself: a planted
// failing check makes it exit 1, an advisory check never does, pending_human is
// always in the output, and a green run never claims that the gate passed.
// The checks it runs have their own tests (and their negative controls); here
// only the cheap ones run through the CLI.

import { execFileSync } from 'node:child_process';
import { win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { formatGate, runGate, STAGE1_CHECKS, STAGE1_PENDING_HUMAN, vitestOutcome, type CheckSpec, type GateReport } from '../../tools/gate.ts';

const TOOL = fileURLToPath(new URL('../../tools/gate.ts', import.meta.url));

const exec = (...args: string[]): { code: number; out: string; err: string } => {
  try {
    return { code: 0, out: execFileSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }), err: '' };
  } catch (e) {
    const x = e as { status: number; stdout: string; stderr: string };
    return { code: x.status, out: x.stdout, err: x.stderr };
  }
};

/** A command check that runs `node -e <code>`. */
const node = (id: string, code: string, extra: Partial<CheckSpec> = {}): CheckSpec => ({ id, title: id, kind: 'command', cmd: process.execPath, args: ['-e', code], pass: [0], ...extra }) as CheckSpec;

const PENDING_IDS = ['device-r20', 'readability-playtest', 'look-check', 'font-trials', 'copy-paste', 'ios-replay-hashes', 'preview-deploy'];

const neverClaimsPass = (r: GateReport | Record<string, unknown>): void => {
  expect(r).toHaveProperty('gate');
  expect((r as { gate: string }).gate).not.toBe('pass');
  expect((r as { pending_human: unknown[] }).pending_human.length).toBe(PENDING_IDS.length);
};

describe('the Stage 1 check list', () => {
  it('names every scriptable Stage 1 check; only bench is advisory', () => {
    expect(STAGE1_CHECKS.map((c) => c.id)).toEqual([
      'turn-shift',
      'r2-r3-lints',
      'r7-lint',
      'actors-never-vanish',
      'unwarned-hits',
      'copy-equals-frame',
      'options-render-only',
      'flash-check',
      'build',
      'size',
      'alloc',
      'letter-screen',
      'gen-check',
      'bench',
    ]);
    expect(STAGE1_CHECKS.filter((c) => c.advisory === true).map((c) => c.id)).toEqual(['bench']);
  });

  it('every command check runs this Node: on Windows npm is npm.cmd, which a spawn without a shell cannot start', () => {
    for (const c of STAGE1_CHECKS) if (c.kind === 'command') expect(c.cmd, c.id).toBe(process.execPath);
    expect(STAGE1_CHECKS.find((c) => c.id === 'build')).toMatchObject({ args: ['--run', 'build'] });
  });

  it('flash-check passes on PASS (0) and WARN (3), never on FAIL (1)', () => {
    const f = STAGE1_CHECKS.find((c) => c.id === 'flash-check')!;
    expect(f.kind === 'command' && f.pass).toEqual([0]);
    expect(f.kind === 'command' && f.warn).toEqual([3]);
  });

  it('pending_human lists the human sign-offs, each with where its protocol lives', () => {
    expect(STAGE1_PENDING_HUMAN.map((p) => p.id)).toEqual(PENDING_IDS);
    for (const p of STAGE1_PENDING_HUMAN) expect(p.title.length).toBeGreaterThan(10);
    expect(STAGE1_PENDING_HUMAN.find((p) => p.id === 'device-r20')!.title).toMatch(/10-minute.*3 runs per device.*30 Hz tier/);
  });
});

describe('runGate', () => {
  it('all scriptable checks pass: exit 0, but the gate is pending human sign-off, never passed', async () => {
    const r = await runGate(1, [node('a', ''), node('b', 'process.exit(3)', { warn: [3] })]);
    expect(r.scriptable).toBe('pass');
    expect(r.exitCode).toBe(0);
    expect(r.gate).toBe('pending_human');
    expect(r.checks.map((c) => [c.id, c.status])).toEqual([['a', 'pass'], ['b', 'warn']]);
    neverClaimsPass(r);
    expect(r.notRun).toEqual([]);
    expect(formatGate(r)).toMatch(/NOT passed/);
  });

  it('a run of only some checks is partial: scriptable is never \'pass\' and the checks left out are listed', async () => {
    const r = await runGate(1, [node('a', '')], { notRun: ['b', 'c'] });
    expect(r).toMatchObject({ ok: true, exitCode: 0, scriptable: 'partial', gate: 'incomplete', notRun: ['b', 'c'] });
    neverClaimsPass(r);
    expect(formatGate(r)).toMatch(/PARTIAL \(1 of 3 run; not run: b, c\)/);
    const bad = await runGate(1, [node('a', 'process.exit(1)')], { notRun: ['b'] });
    expect(bad).toMatchObject({ scriptable: 'fail', gate: 'fail', exitCode: 1 });
  });

  it('negative control: a planted failing check makes the run fail (exit 1); pending_human is still listed', async () => {
    const r = await runGate(1, [node('a', ''), node('planted', 'process.exit(1)')]);
    expect(r.scriptable).toBe('fail');
    expect(r.exitCode).toBe(1);
    expect(r.gate).toBe('fail');
    expect(r.checks.find((c) => c.id === 'planted')).toMatchObject({ status: 'fail', exitCode: 1 });
    neverClaimsPass(r);
  });

  it('an advisory check is reported, never failing: its exit code is in the details, the run still passes', async () => {
    const r = await runGate(1, [node('a', ''), node('adv', 'process.exit(1)', { advisory: true })]);
    expect(r.exitCode).toBe(0);
    expect(r.checks.find((c) => c.id === 'adv')).toMatchObject({ status: 'advisory', advisory: true, exitCode: 1 });
  });

  it('a check that cannot start, or a dependency that failed, fails the run; the dependant is skipped', async () => {
    const missing = await runGate(1, [{ id: 'x', title: 'x', kind: 'command', cmd: '/nonexistent/tool', args: [], pass: [0] }]);
    expect(missing.exitCode).toBe(1);
    const dep = await runGate(1, [node('first', 'process.exit(1)'), node('second', '', { after: ['first'] })]);
    expect(dep.checks.map((c) => [c.id, c.status])).toEqual([['first', 'fail'], ['second', 'skipped']]);
    expect(dep.exitCode).toBe(1);
  });

  it('records each check\'s duration and, from a tool\'s --json line, its details', async () => {
    const r = await runGate(1, [node('j', 'console.log(JSON.stringify({ ok: true, verdict: "PASS", big: [1, 2, 3] }))', { summarize: (j: { verdict: string }) => ({ verdict: j.verdict }) })]);
    const c = r.checks[0]!;
    expect(c.durationMs).toBeGreaterThan(0);
    expect(c.details).toEqual({ verdict: 'PASS' });
  });
});

describe('vitestOutcome', () => {
  const report = {
    testResults: [
      { name: '/r/tests/a.test.ts', status: 'passed', startTime: 10, endTime: 30, assertionResults: [{ status: 'passed', fullName: 'a ok', failureMessages: [] }] },
      { name: '/r/tests/b.test.ts', status: 'failed', startTime: 10, endTime: 20, assertionResults: [{ status: 'failed', fullName: 'b bad', failureMessages: ['expected 1 to be 0'] }] },
    ],
  };

  it('passes a check whose files all passed, with test counts and the summed file time', () => {
    expect(vitestOutcome(report, ['tests/a.test.ts'], '/r')).toMatchObject({ status: 'pass', durationMs: 20, details: { files: 1, tests: 1, failed: 0 } });
  });

  it('negative controls: a failed file fails its check with the first failure; a file missing from the report fails too', () => {
    expect(vitestOutcome(report, ['tests/a.test.ts', 'tests/b.test.ts'], '/r')).toMatchObject({ status: 'fail', details: { failed: 1, failures: ['b bad: expected 1 to be 0'] } });
    expect(vitestOutcome(report, ['tests/c.test.ts'], '/r')).toMatchObject({ status: 'fail', details: { missing: ['tests/c.test.ts'] } });
    expect(vitestOutcome(null, ['tests/a.test.ts'], '/r').status).toBe('fail');
  });

  it("on Windows, finds a file Vitest names with '/' under a root node:path names with '\\'", () => {
    const win = { testResults: report.testResults.map((r) => ({ ...r, name: `C:${r.name}` })) };
    expect(vitestOutcome(win, ['tests/a.test.ts'], 'C:\\r', win32)).toMatchObject({ status: 'pass', details: { files: 1, tests: 1, failed: 0 } });
    expect(vitestOutcome(win, ['tests/a.test.ts', 'tests/b.test.ts'], 'c:\\r\\', win32)).toMatchObject({ status: 'fail', details: { failed: 1, failures: ['b bad: expected 1 to be 0'] } });
    // The other tests' report and root as they run on Windows, on the current drive.
    expect(vitestOutcome(report, ['tests/a.test.ts'], '/r', win32).status).toBe('pass');
    expect(vitestOutcome(win, ['tests/c.test.ts'], 'C:\\r', win32)).toMatchObject({ status: 'fail', details: { missing: ['tests/c.test.ts'] } });
  });
});

describe('tools/gate.ts', () => {
  it('--only runs the named checks; --json gives per-check status, duration and details, plus pending_human', () => {
    const { code, out } = exec('1', '--only', 'gen-check,letter-screen', '--json');
    expect(code).toBe(0);
    const r = JSON.parse(out) as GateReport;
    // A partial run never reports the scriptable gate as passed: the checks it left out are listed.
    expect(r).toMatchObject({ ok: true, stage: 1, scriptable: 'partial', gate: 'incomplete' });
    expect(r.checks.map((c) => [c.id, c.status])).toEqual([['letter-screen', 'pass'], ['gen-check', 'pass']]);
    // The scriptable checks left out (bench is advisory: never part of the verdict).
    expect(r.notRun).toEqual(STAGE1_CHECKS.filter((c) => c.advisory !== true).map((c) => c.id).filter((id) => id !== 'letter-screen' && id !== 'gen-check'));
    for (const c of r.checks) expect(typeof c.durationMs).toBe('number');
    expect(r.pending_human.map((p) => p.id)).toEqual(PENDING_IDS);
    neverClaimsPass(r);
  }, 60_000);

  it('negative control: --negative-control plants a failing check, and the run exits 1 with pending_human listed', () => {
    const { code, out } = exec('1', '--only', 'gen-check', '--negative-control', '--json');
    expect(code).toBe(1);
    const r = JSON.parse(out) as GateReport;
    expect(r.checks.find((c) => c.id === 'planted-failure')).toMatchObject({ status: 'fail' });
    neverClaimsPass(r);
  }, 60_000);

  it('prints a human-readable report by default that lists what is pending and does not claim a pass', () => {
    const { code, out } = exec('1', '--only', 'gen-check');
    expect(code).toBe(0);
    expect(out).toMatch(/PASS\s+gen-check/);
    expect(out).toMatch(/pending human sign-off/i);
    expect(out).toMatch(/NOT passed/);
    expect(out).toMatch(new RegExp(`Scriptable checks: PARTIAL \\(1 of ${STAGE1_CHECKS.filter((c) => c.advisory !== true).length} run`));
  }, 60_000);

  it('exits 2 for usage errors: no stage, an unknown stage or check, an unknown flag; 3 for a stage not built yet', () => {
    expect(exec('--json').code).toBe(2);
    expect(exec('7', '--json').code).toBe(2);
    expect(exec('1', '--only', 'nope', '--json').code).toBe(2);
    expect(exec('1', '--frobnicate').code).toBe(2);
    const later = exec('2', '--json');
    expect(later.code).toBe(3);
    expect(JSON.parse(later.out)).toMatchObject({ ok: false, reason: expect.stringMatching(/not yet implemented/) });
  });
});
