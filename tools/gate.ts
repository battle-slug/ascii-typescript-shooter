// The stage gate (plan: "Session API and agent interfaces", `npm run
// gate:stageN -- --json`; "Quality Gates"; task 1.12). It runs a stage's
// scriptable checks by reusing the existing tests and tools, and lists the
// human sign-offs the stage still needs. A green run never claims the gate
// passed: the gate passes only when every pending_human item is signed off.
//
// Stage 1's checks:
// - Vitest, in one run with GLYPH_GATE=1 (tests/gate-matrix.ts), which widens
//   the layout and option lists of the property tests to every layout preset
//   and every option combination: turn shift (and layout-independent simHash),
//   the R2/R3 lints, the R7 lint, actors never vanish, zero unwarned hits, copy
//   equals the tick frame, and options are render-only (every combination
//   leaves the frame's arrays as the defaults', so the per-frame checks at the
//   default options hold for all of them). Each file carries its own negative
//   controls.
// - The tools: flash-check (the gate: every replay, preset and mode; WARN, exit
//   3, passes), the production build and the size gate, the allocation check,
//   letter-screen --chosen, gen:check, and bench (advisory: reported, never
//   failing).
// Checks run concurrently (size after the build); bench runs alone at the end.
//
// Usage: node tools/gate.ts <stage> [--only id,id] [--negative-control] [--json]
//   --only               run only the named checks (ids as in --json)
//   --negative-control   add a planted check that always fails (the run must exit 1)
// --json prints { ok, stage, scriptable, gate, durationMs, checks: [{ id, title,
// status, advisory, exitCode, durationMs, details }], pending_human: [{ id,
// title, ref }], notRun: [id] }. status is pass, warn (passes), fail, advisory
// (bench, never failing) or skipped (a check it depends on failed). gate is
// 'pending_human' when every scriptable check passes and 'fail' otherwise;
// never 'pass'. A run with --only is partial: notRun lists the checks it left
// out, and when the ones it ran pass, scriptable is 'partial' and gate
// 'incomplete' (exit 0), so a partial run never reads as the scriptable gate.
// Exit codes: 0 every scriptable check passes (human sign-off still pending);
// 1 a check failed; 2 usage; 3 a stage whose gate is not implemented yet.

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join, relative, resolve, sep, type PlatformPath } from 'node:path';
import { emit, parseArgs, runTool, ToolError } from './lib/cli.ts';
import { ROOT } from './lib/files.ts';

export type CheckStatus = 'pass' | 'warn' | 'fail' | 'advisory' | 'skipped';

interface BaseSpec {
  readonly id: string;
  readonly title: string;
  /** Reported, never failing (bench). */
  readonly advisory?: boolean;
  /** Ids that must finish (and not fail) first. */
  readonly after?: readonly string[];
  /** Runs alone, after every other check (timing-sensitive). */
  readonly exclusive?: boolean;
}

export interface CommandSpec extends BaseSpec {
  readonly kind: 'command';
  readonly cmd: string;
  readonly args: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  /** Exit codes that pass. */
  readonly pass: readonly number[];
  /** Exit codes that pass with a warning (flash-check's WARN). */
  readonly warn?: readonly number[];
  /** Picks the details from the tool's --json line. */
  readonly summarize?: (json: never) => unknown;
}

export interface VitestSpec extends BaseSpec {
  readonly kind: 'vitest';
  /** Test files, relative to the repo root; all of them run in the gate's one Vitest run. */
  readonly files: readonly string[];
}

export type CheckSpec = CommandSpec | VitestSpec;

export interface CheckResult {
  readonly id: string;
  readonly title: string;
  readonly status: CheckStatus;
  readonly advisory: boolean;
  /** The process exit code (null for a Vitest check, or a process that did not start). */
  readonly exitCode: number | null;
  readonly durationMs: number;
  readonly details: unknown;
}

export interface PendingHuman {
  readonly id: string;
  readonly title: string;
  /** Where its protocol lives. */
  readonly ref: string;
}

export interface GateReport {
  readonly ok: boolean;
  readonly stage: number;
  /** Whether every scriptable check passed ('partial': the ones run passed, but notRun is not empty). */
  readonly scriptable: 'pass' | 'partial' | 'fail';
  /** Never 'pass': the gate is the scriptable checks and the human sign-offs ('incomplete': a partial run). */
  readonly gate: 'pending_human' | 'incomplete' | 'fail';
  readonly exitCode: 0 | 1;
  readonly durationMs: number;
  readonly checks: readonly CheckResult[];
  readonly pending_human: readonly PendingHuman[];
  /** The stage's checks this run left out (--only). */
  readonly notRun: readonly string[];
}

const NODE = process.execPath;
const tool = (name: string): string => resolve(ROOT, 'tools', name);

/** Only these keys of a JSON object; arrays become their length. */
const pick = (json: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(keys.filter((k) => Object.hasOwn(json, k)).map((k) => [k, Array.isArray(json[k]) ? (json[k] as unknown[]).length : json[k]]));

interface FlashRow {
  readonly replay: string;
  readonly layout: string;
  readonly mode: string;
  readonly verdict: string;
}

/** Stage 1's scriptable checks, in report order. */
export const STAGE1_CHECKS: readonly CheckSpec[] = Object.freeze([
  { id: 'turn-shift', title: 'Turn shift on col0 (caster and Session, across the seam and after a rotation) and layout-independent simHash', kind: 'vitest', files: ['tests/render/turn.property.test.ts'] },
  { id: 'r2-r3-lints', title: 'R2 (printable ASCII) and R3 (glyph classes) lints over every replayed tick and golden plane', kind: 'vitest', files: ['tests/lint/r3.test.ts', 'tests/cells/text.test.ts'] },
  { id: 'r7-lint', title: 'R7 lint: over every replayed tick, the door, switch and lift cells exactly where a recount of the cast puts them, and the key signs in their keys’ colours', kind: 'vitest', files: ['tests/lint/r7.test.ts'] },
  {
    id: 'actors-never-vanish',
    title: 'Actors never vanish: no alerted creature blinks out over any replay; conservative claim, crowd spread, claim permutation, visibility rule',
    kind: 'vitest',
    files: ['tests/replay/vanish-check.test.ts', 'tests/typeset/actor-pass.test.ts', 'tests/typeset/claim.test.ts', 'tests/typeset/visibility.test.ts'],
  },
  { id: 'unwarned-hits', title: 'Zero unwarned hits on every replay (the sim is layout-independent); the warning lifecycle and presented frames', kind: 'vitest', files: ['tests/replay/warn-check.test.ts', 'tests/sim/warn.test.ts', 'tests/sim/warn-presented.test.ts'] },
  { id: 'copy-equals-frame', title: 'Copy equals the tick frame (its golden text) over every replay; copying changes nothing', kind: 'vitest', files: ['tests/session/copy.test.ts'] },
  { id: 'options-render-only', title: 'Every option combination is render-only: the same frame arrays as the defaults, simHash untouched', kind: 'vitest', files: ['tests/session/options.test.ts'] },
  {
    id: 'flash-check',
    title: 'Flash check (npm run flash): every replay, preset and mode; the governor-off negative control must FAIL',
    kind: 'command',
    cmd: NODE,
    args: [tool('flash-check.ts'), '--json'],
    pass: [0],
    warn: [3],
    summarize: (j: { verdict: string; runs: readonly FlashRow[]; negativeControls?: readonly { ok: boolean }[] }) => ({
      verdict: j.verdict,
      runs: j.runs.length,
      warn: j.runs.filter((r) => r.verdict === 'WARN').map((r) => `${r.replay} ${r.layout} ${r.mode}`).slice(0, 10),
      fail: j.runs.filter((r) => r.verdict === 'FAIL').map((r) => `${r.replay} ${r.layout} ${r.mode}`).slice(0, 10),
      negativeControls: j.negativeControls?.length ?? 0,
      negativeControlsOk: (j.negativeControls ?? []).every((c) => c.ok),
    }),
  },
  // `node --run`, not npm: on Windows npm is npm.cmd, which a spawn without a shell cannot start.
  { id: 'build', title: 'Production build (the build script), for the size gate', kind: 'command', cmd: NODE, args: ['--run', 'build'], pass: [0] },
  {
    id: 'size',
    title: 'Size gate (R21): the typeset library and the whole page, no node_modules',
    kind: 'command',
    cmd: NODE,
    args: [tool('size.ts'), '--json'],
    pass: [0],
    after: ['build'],
    summarize: (j: { library: { gzip9: number; limit: number }; page: { gzip9: number; brotli11: number; limit: number }; nodeModules: readonly string[] }) => ({
      libraryGzip9: j.library.gzip9,
      libraryLimit: j.library.limit,
      pageGzip9: j.page.gzip9,
      pageBrotli11: j.page.brotli11,
      pageLimit: j.page.limit,
      nodeModules: j.nodeModules,
    }),
  },
  {
    id: 'alloc',
    title: 'Allocation check: the steady-state frame path allocates nothing, every tier',
    kind: 'command',
    cmd: NODE,
    args: ['--expose-gc', tool('alloc-check.ts'), '--json'],
    pass: [0],
    summarize: (j: { pass: boolean; cases: readonly { pass: boolean; name?: string }[] }) => ({ pass: j.pass, cases: j.cases.length, failing: j.cases.filter((c) => !c.pass).length }),
  },
  {
    id: 'letter-screen',
    title: 'letter-screen:gate: the shipped identity letters pass the provisional gates',
    kind: 'command',
    cmd: NODE,
    args: [tool('letter-screen.ts'), '--chosen', '--json'],
    pass: [0],
    summarize: (j: { font: string; chosen: { letters: string; pass: boolean; failures: readonly unknown[] } | null }) => ({ font: j.font, letters: j.chosen?.letters, pass: j.chosen?.pass, failures: j.chosen?.failures.length }),
  },
  { id: 'gen-check', title: 'gen:check: generated files match a fresh generation', kind: 'command', cmd: NODE, args: [tool('generated.ts'), 'check', '--json'], pass: [0], summarize: (j: Record<string, unknown>) => pick(j, ['checked', 'stale', 'missing']) },
  {
    id: 'bench',
    title: 'Microbenchmarks (advisory: reported, never failing)',
    kind: 'command',
    cmd: NODE,
    args: [tool('bench.ts'), '--runs', '3', '--json'],
    pass: [0],
    advisory: true,
    exclusive: true,
    summarize: (j: { results: readonly { layout: string; castNsPerSample: number; typesetNsPerCell: number }[]; regressions: readonly string[] }) => ({
      results: j.results.map((r) => ({ layout: r.layout, castNsPerSample: Number(r.castNsPerSample.toFixed(1)), typesetNsPerCell: Number(r.typesetNsPerCell.toFixed(1)) })),
      regressions: j.regressions,
    }),
  },
] satisfies CheckSpec[]);

/** What Stage 1 still needs from people; a green scriptable run never signs these off. */
export const STAGE1_PENDING_HUMAN: readonly PendingHuman[] = Object.freeze([
  {
    id: 'device-r20',
    title: 'Device performance runs (R20): the 10-minute protocol, 3 runs per device on the reference and floor devices, the floor in the 30 Hz tier (?tier=30 on the preview build)',
    ref: 'docs/testing/device-protocol.md, section 1',
  },
  { id: 'readability-playtest', title: 'The reproducible readability playtest in colour and in mono, plus the CVD pass', ref: 'docs/playtests/typesetter-protocol.md' },
  { id: 'look-check', title: 'The Look check for letters and shading against the reference stills, approved by the developer plus one tester', ref: 'docs/playtests/typesetter-protocol.md, "Look check"; docs/playtests/reference-stills/' },
  { id: 'font-trials', title: 'The task 0.3 font acceptance trials on devices, scored, and the letter-screen gates recalibrated', ref: 'docs/testing/device-protocol.md, section 2' },
  { id: 'copy-paste', title: 'The manual copy-paste checks: Discord or Slack code blocks, VS Code and macOS TextEdit, from a portrait and a landscape frame', ref: 'docs/testing/copy-as-text.md' },
  { id: 'ios-replay-hashes', title: 'The iOS Safari spot check of the replay hashes on a real device', ref: 'docs/agents.md, "Browser tests"' },
  { id: 'preview-deploy', title: 'The task 0.10 preview deploy: the Cloudflare Pages project, the Access policy and the first deploy', ref: 'docs/testing/preview-deploy.md' },
]);

const PLANTED: CommandSpec = { id: 'planted-failure', title: 'Negative control: a planted check that always fails', kind: 'command', cmd: NODE, args: ['-e', 'process.exit(1)'], pass: [0] };

interface Proc {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly error: string | null;
  readonly ms: number;
}

function run(cmd: string, args: readonly string[], env: Readonly<Record<string, string>> = {}): Promise<Proc> {
  const t0 = performance.now();
  return new Promise((done) => {
    let stdout = '';
    let stderr = '';
    let error: string | null = null;
    const p = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.setEncoding('utf8').on('data', (d: string) => (stdout += d));
    p.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d));
    let settled = false;
    const finish = (code: number | null): void => {
      if (settled) return;
      settled = true;
      done({ code, stdout, stderr, error, ms: Math.max(performance.now() - t0, Number.MIN_VALUE) });
    };
    // A process that cannot start emits 'error' and may never emit 'close'.
    p.on('error', (e) => {
      error = e.message;
      finish(null);
    });
    p.on('close', (code) => finish(code));
  });
}

const tail = (s: string, n = 1500): string => (s.length <= n ? s : `…${s.slice(-n)}`).trim();

/** The last line of stdout as JSON, or null. */
function lastJson(stdout: string): unknown {
  const line = stdout.trim().split('\n').at(-1) ?? '';
  try {
    return JSON.parse(line) as unknown;
  } catch {
    return null;
  }
}

function commandResult(s: CommandSpec, p: Proc): CheckResult {
  const passed = p.code !== null && s.pass.includes(p.code);
  const warned = p.code !== null && (s.warn ?? []).includes(p.code);
  const status: CheckStatus = s.advisory === true ? 'advisory' : passed ? 'pass' : warned ? 'warn' : 'fail';
  const json = lastJson(p.stdout);
  let details: unknown = null;
  if (json !== null && typeof json === 'object' && s.summarize !== undefined && (json as { ok?: unknown }).ok !== false) {
    try {
      details = (s.summarize as (j: unknown) => unknown)(json);
    } catch (e) {
      details = { summarizeError: String(e) };
    }
  } else if (json !== null) details = json;
  if (p.error !== null) details = { error: p.error };
  else if (!passed && !warned) details = { output: details, stderr: tail(p.stderr) || undefined, stdout: details === null ? tail(p.stdout) || undefined : undefined };
  return { id: s.id, title: s.title, status, advisory: s.advisory === true, exitCode: p.code, durationMs: Math.round(p.ms), details };
}

interface VitestFile {
  readonly name: string;
  readonly status: string;
  readonly startTime?: number;
  readonly endTime?: number;
  readonly message?: string;
  readonly assertionResults: readonly { readonly status: string; readonly fullName: string; readonly failureMessages: readonly string[] }[];
}

/**
 * A Vitest check's outcome from the JSON report (null: no report, the run did not finish). The report names a file
 * by its whole path with '/', on Windows too, where node:path (`paths`) writes '\': the two meet as the file's path
 * under `root` with '/', as `files` names it.
 */
export function vitestOutcome(report: unknown, files: readonly string[], root: string = ROOT, paths: Pick<PlatformPath, 'relative' | 'sep'> = { relative, sep }): { status: 'pass' | 'fail'; durationMs: number; details: Record<string, unknown> } {
  const results = (report as { testResults?: readonly VitestFile[] } | null)?.testResults;
  if (!Array.isArray(results)) return { status: 'fail', durationMs: 0, details: { error: 'no Vitest report' } };
  let durationMs = 0;
  let tests = 0;
  let failed = 0;
  const failures: string[] = [];
  const missing: string[] = [];
  for (const f of files) {
    const r = (results as readonly VitestFile[]).find((x) => paths.relative(root, x.name).split(paths.sep).join('/') === f);
    if (r === undefined) {
      missing.push(f);
      continue;
    }
    durationMs += Math.max(0, (r.endTime ?? 0) - (r.startTime ?? 0));
    for (const a of r.assertionResults) {
      if (a.status === 'passed') tests++;
      else if (a.status === 'failed') {
        tests++;
        failed++;
        if (failures.length < 5) failures.push(`${a.fullName}: ${(a.failureMessages[0] ?? '').split('\n')[0]}`);
      }
    }
    if (r.status !== 'passed' && r.assertionResults.every((a) => a.status !== 'failed')) {
      failed++;
      if (failures.length < 5) failures.push(`${f}: ${(r.message ?? r.status).split('\n')[0]}`);
    }
  }
  const status = failed === 0 && missing.length === 0 && tests > 0 ? 'pass' : 'fail';
  return { status, durationMs, details: { files: files.length, tests, failed, ...(failures.length > 0 ? { failures } : {}), ...(missing.length > 0 ? { missing } : {}) } };
}

async function runVitest(specs: readonly VitestSpec[]): Promise<{ report: unknown; proc: Proc }> {
  const dir = mkdtempSync(join(tmpdir(), 'glyph-gate-'));
  const out = join(dir, 'vitest.json');
  const files = [...new Set(specs.flatMap((s) => s.files))];
  const workers = Math.max(2, availableParallelism() - 3);
  const proc = await run(NODE, [resolve(ROOT, 'node_modules/vitest/vitest.mjs'), 'run', '--project', 'unit', '--reporter=json', `--outputFile=${out}`, `--maxWorkers=${workers}`, ...files], { CI: '1', GLYPH_GATE: '1' });
  let report: unknown = null;
  try {
    report = JSON.parse(readFileSync(out, 'utf8')) as unknown;
  } catch {
    report = null;
  }
  // Retries: on Windows a scanner may still hold a file Vitest just wrote (EBUSY, EPERM).
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  return { report, proc };
}

export interface GateOptions {
  /** Called as each check finishes (the text mode's progress on stderr). */
  readonly onResult?: (r: CheckResult) => void;
  /** Resolves Vitest file names (tests). */
  readonly root?: string;
  /** The stage's checks left out of `specs` (--only): the run is partial. */
  readonly notRun?: readonly string[];
}

/** Runs the checks: concurrently, `after` respected, `exclusive` ones alone at the end. Results in spec order. */
export async function runGate(stage: number, specs: readonly CheckSpec[], opts: GateOptions = {}): Promise<GateReport> {
  const t0 = performance.now();
  const results = new Map<string, CheckResult>();
  const done = (r: CheckResult): void => {
    results.set(r.id, r);
    opts.onResult?.(r);
  };
  const vitest = specs.filter((s): s is VitestSpec => s.kind === 'vitest');
  const commands = specs.filter((s): s is CommandSpec => s.kind === 'command');
  const waiters = new Map<string, Promise<void>>();

  const vitestRun =
    vitest.length === 0
      ? Promise.resolve()
      : runVitest(vitest).then(({ report, proc }) => {
          for (const s of vitest) {
            const o = vitestOutcome(report, s.files, opts.root);
            const details = report === null ? { ...o.details, exitCode: proc.code, stderr: tail(proc.stderr) } : o.details;
            done({ id: s.id, title: s.title, status: s.advisory === true ? 'advisory' : o.status, advisory: s.advisory === true, exitCode: null, durationMs: Math.round(o.durationMs), details });
          }
        });
  for (const s of vitest) waiters.set(s.id, vitestRun);

  const start = (s: CommandSpec): Promise<void> => {
    const existing = waiters.get(s.id);
    if (existing !== undefined) return existing;
    const p = (async () => {
      const deps = s.after ?? [];
      await Promise.all(deps.map((d) => waiters.get(d) ?? Promise.resolve()));
      const failedDep = deps.find((d) => {
        const r = results.get(d);
        return r !== undefined && (r.status === 'fail' || r.status === 'skipped');
      });
      if (failedDep !== undefined) {
        done({ id: s.id, title: s.title, status: 'skipped', advisory: s.advisory === true, exitCode: null, durationMs: 0, details: { reason: `${failedDep} failed` } });
        return;
      }
      done(commandResult(s, await run(s.cmd, s.args, s.env)));
    })();
    waiters.set(s.id, p);
    return p;
  };
  await Promise.all([vitestRun, ...commands.filter((s) => s.exclusive !== true).map(start)]);
  for (const s of commands.filter((c) => c.exclusive === true)) await start(s);

  const checks = specs.map((s) => results.get(s.id)!);
  const ok = checks.every((c) => c.advisory || c.status === 'pass' || c.status === 'warn');
  const notRun = opts.notRun ?? [];
  const partial = notRun.length > 0;
  return {
    ok,
    stage,
    scriptable: !ok ? 'fail' : partial ? 'partial' : 'pass',
    gate: !ok ? 'fail' : partial ? 'incomplete' : 'pending_human',
    exitCode: ok ? 0 : 1,
    durationMs: Math.round(performance.now() - t0),
    checks,
    pending_human: STAGE1_PENDING_HUMAN,
    notRun,
  };
}

const LABEL: Readonly<Record<CheckStatus, string>> = { pass: 'PASS', warn: 'WARN', fail: 'FAIL', advisory: 'ADV ', skipped: 'SKIP' };
const secs = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

export function formatGate(r: GateReport): string {
  const w = Math.max(...r.checks.map((c) => c.id.length));
  const lines = [`Stage ${r.stage} gate: scriptable checks`];
  for (const c of r.checks) {
    lines.push(`  ${LABEL[c.status]}  ${c.id.padEnd(w)}  ${secs(c.durationMs).padStart(8)}  ${c.title}`);
    if (c.status === 'fail' || c.status === 'skipped' || c.advisory) lines.push(`        ${JSON.stringify(c.details)}`);
  }
  const failed = r.checks.filter((c) => !c.advisory && c.status !== 'pass' && c.status !== 'warn');
  const counted = r.checks.filter((c) => !c.advisory);
  const notRun = r.notRun ?? [];
  const tally =
    notRun.length > 0
      ? `${counted.length - failed.length} of ${counted.length + notRun.length} run; not run: ${notRun.join(', ')}`
      : `${counted.length - failed.length} of ${counted.length}`;
  lines.push('', `Scriptable checks: ${r.scriptable.toUpperCase()} (${tally}${failed.length > 0 ? `; failed: ${failed.map((c) => c.id).join(', ')}` : ''}), ${secs(r.durationMs)}`);
  lines.push('', `Pending human sign-off (${r.pending_human.length}):`);
  for (const p of r.pending_human) lines.push(`  [ ] ${p.id}: ${p.title} (${p.ref})`);
  lines.push(
    '',
    r.scriptable === 'pass'
      ? `Stage ${r.stage} gate: NOT passed. The scriptable checks pass; the gate passes only when every item above is signed off.`
      : r.scriptable === 'partial'
        ? `Stage ${r.stage} gate: NOT passed. A partial run (--only): ${notRun.length} scriptable check${notRun.length === 1 ? '' : 's'} not run.`
        : `Stage ${r.stage} gate: NOT passed. ${failed.length} scriptable check${failed.length === 1 ? '' : 's'} failed.`,
  );
  return lines.join('\n');
}

const USAGE = 'usage: node tools/gate.ts <stage> [--only id,id] [--negative-control] [--json]';

async function main(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, ['only'], ['negative-control']);
  if (args.positional.length !== 1) throw new ToolError(USAGE, 2);
  const stage = args.positional[0];
  if (stage === '2' || stage === '3') throw new ToolError(`gate:stage${stage}: not yet implemented`, 3);
  if (stage !== '1') throw new ToolError(`unknown stage '${stage}' (1, 2 or 3); ${USAGE}`, 2);
  let specs: CheckSpec[] = [...STAGE1_CHECKS];
  const only = args.values.get('only');
  if (only !== undefined) {
    const ids = only.split(',').filter((x) => x !== '');
    const unknown = ids.filter((id) => !STAGE1_CHECKS.some((c) => c.id === id));
    if (ids.length === 0 || unknown.length > 0) throw new ToolError(`unknown check ${unknown.join(', ') || "''"}; the checks are ${STAGE1_CHECKS.map((c) => c.id).join(', ')}`, 2);
    // A check's dependencies run with it (size needs the build).
    const want = new Set(ids);
    for (const c of STAGE1_CHECKS) if (want.has(c.id)) for (const d of c.after ?? []) want.add(d);
    specs = specs.filter((c) => want.has(c.id));
  }
  const notRun = STAGE1_CHECKS.filter((c) => !specs.includes(c) && c.advisory !== true).map((c) => c.id);
  if (args.flags.has('negative-control')) specs.push(PLANTED);
  const progress = (c: CheckResult): void => {
    process.stderr.write(`${LABEL[c.status]} ${c.id} (${secs(c.durationMs)})\n`);
  };
  const report = await runGate(1, specs, args.json ? { notRun } : { onResult: progress, notRun });
  emit(args.json, report, formatGate(report));
  return report.exitCode;
}

runTool(import.meta.url, main);
