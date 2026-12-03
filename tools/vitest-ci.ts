// Runs `vitest run` with CI=1 in Vitest's environment: package.json's test
// scripts (`test`, `test:browser`, `test:e2e`, `test:e2e:chromium`,
// `test:e2e:webkit`; docs/agents.md, "Browser tests" and "End-to-end tests")
// call it in place of a `CI=1 vitest run` prefix.
//
// npm runs a script through sh, and on Windows through cmd.exe (ComSpec),
// whatever shell npm was started from. cmd.exe takes a leading `CI=1` for the
// name of a command, so no test ran there, and it keeps single quotes as
// characters where sh strips them. A script here is `node tools/vitest-ci.ts
// <arguments>`, with any glob in double quotes, which both shells strip
// (docs/solutions/test-failures/ci-not-recognized-on-windows-npm-scripts-20261203.md).
//
// Vitest reads CI when its modules load (std-env's isCI), so it is set here,
// before Vitest starts. Under it a missing snapshot or golden fails instead of
// being written (plan: "Writing goldens"; tests/golden.ts), test.only fails the
// run, the browsers run headless and the reporter is not interactive.
// `npm run golden:accept` runs Vitest without it, to write goldens.
//
// Usage: node tools/vitest-ci.ts [vitest run arguments]...
// It runs Vitest's own bin (node_modules/vitest/package.json "bin") with this
// Node, `run` and the arguments, with the terminal inherited.
// Exit codes: Vitest's; 1 when a signal ended it; 2 when Vitest cannot start.

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = fileURLToPath(new URL('../node_modules/vitest/package.json', import.meta.url));

function vitestBin(): string {
  let bin: unknown;
  try {
    bin = (JSON.parse(readFileSync(PKG, 'utf8')) as { bin?: unknown }).bin;
  } catch (err) {
    throw new Error(`cannot read Vitest's package.json (npm ci first): ${err instanceof Error ? err.message : String(err)}`);
  }
  const rel = typeof bin === 'string' ? bin : typeof bin === 'object' && bin !== null ? (bin as Record<string, unknown>)['vitest'] : undefined;
  if (typeof rel !== 'string') throw new Error(`no vitest bin in ${PKG}`);
  return resolve(dirname(PKG), rel);
}

const fail = (message: string): void => {
  process.stderr.write(`vitest-ci: ${message}\n`);
  process.exitCode = 2;
};

try {
  const child = spawn(process.execPath, [vitestBin(), 'run', ...process.argv.slice(2)], { env: { ...process.env, CI: '1' }, stdio: 'inherit' });
  // The terminal's Ctrl+C reaches Vitest as well: wait for it to stop. A signal
  // sent to this process alone is passed on.
  process.on('SIGINT', () => {});
  for (const signal of ['SIGTERM', 'SIGHUP'] as const) process.on(signal, () => child.kill(signal));
  child.on('error', (err) => fail(err.message));
  child.on('exit', (code) => {
    process.exitCode = code ?? 1;
  });
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
}
