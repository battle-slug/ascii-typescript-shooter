// package.json's scripts run alike under sh and under cmd.exe, which npm runs
// them through on Windows whatever shell npm was started from
// (docs/solutions/test-failures/ci-not-recognized-on-windows-npm-scripts-20261203.md):
//
// - cmd.exe ends a command's name at a space or '=', so a leading `CI=1` is a
//   command named CI that it cannot find, and no test ran;
// - it passes single quotes on as characters, where sh strips them (Vitest's
//   own option parsing strips a pair around a value, a tool's does not);
// - it has no $NAME, no /dev/null, and only && and || chain commands as sh does;
// - a script's commands are node and the packages' bins, which npm puts on the
//   PATH in both shells.
//
// The test scripts run Vitest through tools/vitest-ci.ts, which gives it CI=1:
// a missing golden fails instead of being written (plan: "Writing goldens").
// golden:accept runs Vitest without it, to write them. On POSIX the tool passes
// on a signal sent to it alone, as npm passes its own SIGINT and SIGTERM on to
// the script, and Vitest stops with its own code; the terminal's Ctrl+C, which
// reaches the tool and Vitest at once, still stops Vitest with its own 130.
//
// The controls: the check flags each of the old test scripts and each kind of
// script it guards against; Vitest run without the tool fails the fixture; the
// signal fixture's test waits a minute, so only a signal stops it in seconds.

import { spawn, spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SCRIPTS = (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> }).scripts;
/** node and the commands npm puts on the PATH (node_modules/.bin, where Windows has a .cmd for each). */
const PROGRAMS = new Set(['node', ...readdirSync(new URL('../../node_modules/.bin/', import.meta.url)).map((f) => f.replace(/\.(cmd|ps1)$/i, ''))]);

/** What in a script cmd.exe would not run as sh does; [] when nothing. */
function cmdProblems(script: string): string[] {
  const problems: string[] = [];
  // Outside double quotes, which both shells strip (cmd.exe through the program's own argument parsing).
  const bare = script.replace(/"[^"]*"/g, '""');
  if (bare.includes("'")) problems.push('single quotes, which cmd.exe passes on');
  if (/[$`%]/.test(script)) problems.push('a variable or a substitution');
  if (/[<>]/.test(bare)) problems.push('a redirection');
  if (/[*?]/.test(bare)) problems.push('a glob outside double quotes, which sh expands');
  if (script.includes('\\')) problems.push('a backslash');
  if (/;|(^|[^&])&($|[^&])|(^|[^|])\|($|[^|])/.test(bare)) problems.push('a separator other than && and ||');
  for (const command of bare.split(/&&|\|\|/)) {
    const name = command.trim().split(/\s+/)[0] ?? '';
    if (/^[A-Za-z_]\w*=/.test(name)) problems.push(`a leading assignment, which cmd.exe runs as a command named ${name.split('=')[0]}`);
    else if (!PROGRAMS.has(name)) problems.push(`${name}, neither node nor a package's bin`);
  }
  return problems;
}

/** The test scripts and the arguments they give Vitest. */
const TEST_SCRIPTS: Readonly<Record<string, string>> = {
  test: '--project unit --project determinism-node',
  'test:browser': '--project "browser*"',
  'test:e2e': '--project "e2e-*"',
  'test:e2e:chromium': '--project e2e-chromium',
  'test:e2e:webkit': '--project e2e-webkit',
};

describe("package.json's scripts", () => {
  it('run under cmd.exe as under sh', () => {
    expect(Object.keys(SCRIPTS).length).toBeGreaterThan(20);
    for (const [name, script] of Object.entries(SCRIPTS)) expect(cmdProblems(script), `${name}: ${script}`).toEqual([]);
  });

  it('negative controls: the old test scripts, and each kind of script the check guards against', () => {
    expect(cmdProblems('CI=1 vitest run --project unit --project determinism-node')).toEqual(['a leading assignment, which cmd.exe runs as a command named CI']);
    expect(cmdProblems("CI=1 vitest run --project 'browser*'")).toEqual([
      'single quotes, which cmd.exe passes on',
      'a glob outside double quotes, which sh expands',
      'a leading assignment, which cmd.exe runs as a command named CI',
    ]);
    expect(cmdProblems("vitest run --project 'e2e-*'")).toContain('single quotes, which cmd.exe passes on');
    expect(cmdProblems('vitest run --project e2e-*')).toEqual(['a glob outside double quotes, which sh expands']);
    expect(cmdProblems('rm -rf dist && vite build')).toEqual(["rm, neither node nor a package's bin"]);
    expect(cmdProblems('vite build > /dev/null')).toEqual(['a redirection']);
    expect(cmdProblems('node tools/play.ts --level $LEVEL')).toEqual(['a variable or a substitution']);
    expect(cmdProblems('vite build; node tools/csp.ts dist/index.html')).toEqual(['a separator other than && and ||']);
    expect(cmdProblems('node tools\\csp.ts dist/index.html')).toEqual(['a backslash']);
    expect(cmdProblems('vite build && node tools/csp.ts dist/index.html')).toEqual([]);
  });

  it('the test scripts run Vitest through tools/vitest-ci.ts; golden:accept runs it without CI=1, to write goldens', () => {
    for (const [name, args] of Object.entries(TEST_SCRIPTS)) expect(SCRIPTS[name], name).toBe(`node tools/vitest-ci.ts ${args}`);
    expect(SCRIPTS['golden:accept']).toBe('vitest run --project unit --project determinism-node --update');
  });
});

describe('tools/vitest-ci.ts', () => {
  // The fixture checks that its run has CI=1; its folder is Vitest's root, and --no-cache keeps Vitest from writing there.
  const FIXTURE = ['--root', 'tests/fixtures/vitest-ci', '--no-cache'];
  // Without CI, and without colours: Vitest's colour check says yes on Windows and wherever FORCE_COLOR is set.
  const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1' };
  delete env['CI'];
  delete env['FORCE_COLOR'];
  const run = (args: readonly string[]): { status: number | null; out: string } => {
    const r = spawnSync(process.execPath, args, { cwd: ROOT, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { status: r.status, out: `${r.stdout}${r.stderr}`.replace(/\u001b\[[0-9;]*m/g, '') };
  };

  it('runs `vitest run` with its arguments and CI=1, and exits with its code', () => {
    const ok = run(['tools/vitest-ci.ts', ...FIXTURE]);
    expect(ok.status, ok.out).toBe(0);
    expect(ok.out).toMatch(/Tests {2}1 passed \(1\)/);
    const none = run(['tools/vitest-ci.ts', ...FIXTURE, '--project', 'no-such-project']);
    expect(none.status, none.out).toBe(1);
    expect(none.out).toContain('No projects matched the filter "no-such-project".');
  });

  it('negative control: Vitest run without it, and without CI, fails the fixture', () => {
    const r = run(['node_modules/vitest/vitest.mjs', 'run', ...FIXTURE]);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toMatch(/Tests {2}1 failed \(1\)/);
  });

  // POSIX only: Windows signals a process only by ending it (ChildProcess.kill calls TerminateProcess), and its
  // console's Ctrl+C reaches every process in the console, Vitest too.
  const STOP_MS = 10_000;
  /**
   * Runs the tool on the signal fixture, whose test waits a minute, sends `signal` to the tool alone or to its whole
   * process group once Vitest has started, and gives the tool's exit code: null when it was killed, because Vitest
   * had not started 40 s on or had not stopped STOP_MS after the signal.
   */
  const signalled = (signal: NodeJS.Signals, to: 'tool' | 'group'): Promise<{ code: number | null; out: string }> =>
    new Promise((done) => {
      // Detached: its own process group, as a terminal gives a command, which the test can end whole.
      const tool = spawn(process.execPath, ['tools/vitest-ci.ts', '--root', 'tests/fixtures/vitest-ci-signal', '--no-cache'], { cwd: ROOT, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
      // Never a pid of 0 or below: -0 would be this test's own process group.
      const send = (sig: NodeJS.Signals, whole: boolean): void => {
        if (tool.pid === undefined || tool.pid <= 0) return;
        try {
          process.kill(whole ? -tool.pid : tool.pid, sig);
        } catch {
          // It has ended.
        }
      };
      let out = '';
      let sent = false;
      let timer = setTimeout(() => send('SIGKILL', true), 40_000);
      const read = (chunk: Buffer): void => {
        out += chunk.toString('utf8');
        // Vitest prints RUN once its own signal handlers are in place.
        if (sent || !out.includes(' RUN ')) return;
        sent = true;
        send(signal, to === 'group');
        clearTimeout(timer);
        timer = setTimeout(() => send('SIGKILL', true), STOP_MS);
      };
      tool.stdout.on('data', read);
      tool.stderr.on('data', read);
      tool.on('error', (err) => {
        clearTimeout(timer);
        done({ code: null, out: err.message });
      });
      tool.on('close', (code) => {
        clearTimeout(timer);
        done({ code, out: out.replace(/\u001b\[[0-9;]*m/g, '') });
      });
    });

  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]] as const) {
    it.skipIf(process.platform === 'win32')(`passes a ${signal} sent to it alone on to Vitest, as npm passes its own on: Vitest stops with its ${code} within ${STOP_MS / 1000} s`, async () => {
      const r = await signalled(signal, 'tool');
      expect(r.code, r.out).toBe(code);
    });
  }

  it.skipIf(process.platform === 'win32')("the terminal's Ctrl+C, a SIGINT to the whole process group, reaches Vitest itself: it stops with its 130", async () => {
    const r = await signalled('SIGINT', 'group');
    expect(r.code, r.out).toBe(130);
  });
});
