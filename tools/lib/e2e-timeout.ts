// The e2e tests' time limits: the e2e projects' testTimeout (vitest.config.ts,
// which says why GitHub's runners get more) and the limit of each e2e test
// that sets its own (tests/e2e, each through e2eTimeout, never a bare number:
// tests/build/ci-workflow.test.ts). A local run keeps each limit as set; on
// GitHub's runners every e2e test gets at least 5 minutes. GitHub Actions sets
// GITHUB_ACTIONS=true on every runner, the webkit job's macos-15 as well as
// the chromium and e2e-mutants jobs' Linux runners. CI cannot tell a runner
// from a local run: tools/vitest-ci.ts sets CI=1 on every run.

/** Every e2e test's least time limit on GitHub's runners, in ms. */
export const GITHUB_E2E_TIMEOUT_MS = 300_000;

/** An e2e test's time limit in ms: `ms`, or GITHUB_E2E_TIMEOUT_MS when that is longer and `env` has GITHUB_ACTIONS=true. */
export const e2eTimeout = (ms: number, env: Readonly<Record<string, string | undefined>> = process.env): number =>
  env['GITHUB_ACTIONS'] === 'true' ? Math.max(ms, GITHUB_E2E_TIMEOUT_MS) : ms;
