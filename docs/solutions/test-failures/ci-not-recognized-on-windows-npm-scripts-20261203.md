---
module: Test Scripts and Tools (npm on Windows)
date: 2026-12-03
problem_type: test_failure
component: testing_framework
symptoms:
  - "On Windows, npm test stops at once: 'CI' is not recognized as an internal or external command, operable program or batch file."
  - "test:browser, test:e2e, test:e2e:chromium and test:e2e:webkit stop the same way; no test runs"
  - "Once the scripts run, tools and tests that compare a node:path path with '/' fail, or pass a check they skipped"
root_cause: config_error
resolution_type: tooling_addition
severity: high
related_components:
  - tooling
  - development_workflow
tags: [windows, cmd-exe, npm-scripts, ci-env, vitest, path-separators, script-shell]
---

# Troubleshooting: npm test stopped at once on Windows, because cmd.exe cannot run a `CI=1` prefix

## Problem

After [the black screen](../runtime-errors/black-screen-on-windows-checkout-level-20261203.md), the game started on Windows, but `npm test` printed one line and exited 1. Every test script began with `CI=1`, and npm runs a script through cmd.exe there.

## Environment

- **Project:** glyph. Node 22.21.1 with npm 10.9.4, Vitest 5.1.0, Vite 8.3.8.
- **Shell:** on Windows npm runs a script as `cmd.exe /d /s /c <script>` (ComSpec), whatever shell npm was started from: PowerShell, Git Bash or cmd.exe.
- **Reproduced** without Windows: npm with `--script-shell=cmd` and a stand-in for cmd.exe first on the PATH, so npm builds the command line as on Windows.
- **Fixed in** `fde748d` (the scripts' test) and `2e98e4f` (the tool and the scripts), then `e323d30` (the test reads Vitest's output without colours), `4fa7249` and `13d1ff3` (the tool passes a signal on to Vitest); `f497fdc` (the path tests), `a8e75c0` (the tools' paths, the gate's build, the preview server) and `121730a` (two tests' scans), then `8f8a0c3` and `fa55d5f` (the e2e mutants ignore case); `a95e3dd` (retried deletes) and `1726dc6` (test budgets).

## Symptoms

- `npm test`: `'CI' is not recognized as an internal or external command, operable program or batch file.`, exit 1. The four other test scripts the same.
- With the prefix gone, five Node tests would have failed on Windows (two in `tests/tools/gate.test.ts`, one each in `tests/tools/flash-check.test.ts`, `tests/sim/only-the-player-kills.test.ts` and `tests/replay/flash-check.test.ts`), `npm run flash` would have passed without judging stress-arena at the headroom gain, and `gate:stage1` and `e2e:mutants` would have failed every Vitest check and every mutant build.

## Root cause

1. **cmd.exe.** A command's name ends at a space or `=`, so `CI=1 vitest run` runs a command named `CI`. Single quotes are characters to it: `--project 'browser*'` reached Vitest with its quotes, which Vitest's own option parsing happens to strip, so that glob still matched.
2. **When CI is read.** Vitest reads CI as its modules load (std-env's isCI): a missing snapshot or golden fails instead of being written (`tests/golden.ts`), `test.only` fails the run, and the browsers run headless. Setting it in `vitest.config.ts` is too late.
3. **Paths.** On Windows node:path and `fileURLToPath` write `\`, while Vitest's report and Vite's module ids write `/`. Vite's ids also have the case on disk, where a root keeps the case the shell was given. The tools cut names at the last `/`, compared report names with `resolve()`, and a test compared `relative()` keys with `/` strings.

## Solution

- **The scripts:** `tools/vitest-ci.ts` runs Vitest's own bin with this Node, `run`, the script's arguments and CI=1, and exits with Vitest's code. On POSIX it passes a signal sent to it alone on to Vitest, as npm passes its own SIGINT and SIGTERM on to the script (a SIGINT a second later, since the terminal's Ctrl+C reaches Vitest itself); on Windows it sends none on, since `ChildProcess.kill` ends a process there and throws for SIGHUP. Each test script is `node tools/vitest-ci.ts --project ...`, with a glob in double quotes (`--project "browser*"`), which sh strips and node's argument parsing strips after cmd.exe. `golden:accept` still runs Vitest without CI, so it writes goldens.
- **The check:** `tests/build/scripts.test.ts` holds every script to what both shells run alike (no leading assignment, no single quotes, no `$`, no redirection, only `&&` and `||`, only node or a package's bin), and runs the tool on a fixture that checks CI=1 and, on POSIX, on one that waits, to signal the tool.
- **Paths:** the gate finds a report's file by its path under the root with `/`; flash-check names runs with `replayName` (basename); the e2e mutants match a module by its path under the root (`relative()`, which ignores case on Windows, where Vite's ids have the case on disk and the root the case the shell was given); the tools' messages name the tool with basename; two tests key files with `/`. `tests/tools/paths.test.ts` keeps `tools/` from cutting a path at `/`.
- **Also:** the gate builds with `node --run build`, since a spawn without a shell cannot start `npm.cmd`; the preview server refuses `_headers` by its file identity, not its name (`/_HEADERS`, `/_headers/`); recursive deletes of fresh builds retry (a scanner may hold a file); no Node test gets Vitest's 5 s default, and four long budgets that a fast machine used about half of are wider.

## Prevention

- **Write a script for both shells:** `node <tool>` or a package's bin with plain arguments. Set the environment in a tool, never with `NAME=value`; quote a glob in double quotes; no `rm`, `$VAR` or `/dev/null`.
- **Check a script under cmd.exe without Windows:** npm detects cmd by the shell's name, `/(?:^|\\)cmd(?:\.exe)?$/i` (`@npmcli/promise-spawn`), so a full POSIX path does not match: put a stand-in named `cmd` first on the PATH and run `npm --script-shell=cmd run <script>`.
- **Paths:** take a file's name with `basename`; compare a node:path path with a `/` name through `relative()`, which on Windows also ignores case (turning `\` into `/` does not, and Vite's ids have the case on disk); spawn `process.execPath` or `node --run`, never a bare `npm`.
- **A Windows CI job** (runs-on `windows-2025`: `npm ci`, typecheck, `gen:check`, `npm test`) would catch the next one; adding it is the user's decision.

## Related Issues

- **The black screen:** [the CRLF levels on a Windows checkout](../runtime-errors/black-screen-on-windows-checkout-level-20261203.md).
- **Plan:** [the staged plan](../../plans/2026-11-16-001-feat-glyph-typesetter-staged-plan.md), "Writing goldens".
