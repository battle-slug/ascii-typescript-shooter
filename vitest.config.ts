// Test projects (plan: "Research Insights: CI and determinism", task 1.11).
//
// - unit: every Node test except the shared and browser ones.
// - determinism-node: tests/determinism/*.shared.test.ts in Node.
// - browser: the same shared tests plus tests/gl/*.browser.test.ts, in
//   Chromium and WebKit through Playwright (headless). One committed hash set:
//   only the Node project may write a golden; the browsers compare against it.
//
// - e2e-chromium and e2e-webkit: tests/e2e/*.e2e.test.ts, in Node, each driving
//   the built preview page (served by tests/e2e/setup.ts, the globalSetup) in
//   its engine through the playwright library: the real main.ts, the bundle and
//   its CSP. The two run one after the other (groupOrder), one file at a time.
//
// `npm test` runs the two Node projects; `npm run test:browser` the browsers
// (`-- --browser=chromium` or `-- --browser=webkit` for one); `npm run
// test:e2e` both e2e projects (`test:e2e:chromium` or `test:e2e:webkit` for one).
// Each runs `vitest run` through tools/vitest-ci.ts, which sets CI=1, so a
// missing golden fails instead of being written, on Windows as elsewhere: npm
// runs the scripts through cmd.exe there, which cannot run a `CI=1 vitest run`
// script (revised before Stage 2, on 2026-12-03, at the user's request).

import { playwright } from '@vitest/browser-playwright';
import { BaseSequencer, type TestSpecification } from 'vitest/node';
import { defineConfig, type TestProjectInlineConfiguration } from 'vitest/config';
import { e2eTimeout } from './tools/lib/e2e-timeout.ts';

const SHARED = ['tests/determinism/*.shared.test.ts'];
const BROWSER = ['tests/gl/*.browser.test.ts'];
const FIRST = 'tests/gl/backend.browser.test.ts';

/** An e2e project: the built page in one engine (tests/e2e/page.ts reads GLYPH_E2E_ENGINE). */
const e2e = (engine: 'chromium' | 'webkit', groupOrder: number): TestProjectInlineConfiguration => ({
  extends: true,
  test: {
    name: `e2e-${engine}`,
    environment: 'node',
    include: ['tests/e2e/*.e2e.test.ts'],
    globalSetup: ['tests/e2e/setup.ts'],
    // One page at a time (each test boots its own), and one engine after the other.
    fileParallelism: false,
    sequence: { groupOrder },
    // 60 s on a local run, and 5 minutes on GitHub's runners
    // (tools/lib/e2e-timeout.ts): the chromium job's Linux runner draws WebGL in
    // software (SwiftShader), about 5 to 6 times slower than a local run, and
    // the six longest tests at 60 s (hurt-border's dead, fire-use's three
    // key-door cases, economy's two drains), which take about 10 to 32 s
    // locally, ran past 60 s there in CI runs 47258479318 and 47351632553. The
    // webkit job's macos-15 runner, which draws on its GPU, gets 5 minutes too
    // (revised before Stage 2, on 2026-12-04, at the user's request).
    testTimeout: e2eTimeout(60_000),
    hookTimeout: 180_000,
    env: { GLYPH_E2E_ENGINE: engine },
  },
});

/** The WebGL2 backend check runs before every other browser file, so a lost GL fails first and loudly. */
class BackendFirst extends BaseSequencer {
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const sorted = await super.sort(files);
    const first = (f: TestSpecification): number => (f.moduleId.endsWith(FIRST) ? 0 : 1);
    return [...sorted].sort((a, b) => first(a) - first(b));
  }
}

export default defineConfig({
  define: {
    __DEV_TOOLS__: 'true',
    __BUILD_KIND__: JSON.stringify('dev'),
  },
  test: {
    exclude: ['tests/fixtures/**', 'node_modules/**'],
    sequence: { sequencer: BackendFirst },
    // No test gets Vitest's 5 s default: a test that takes 2 or 3 s on a fast
    // machine can pass it on a slower one (a Windows laptop whose scanner reads
    // each file a test opens). The browser and e2e projects set their own.
    testTimeout: 60_000,
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          include: ['tests/**/*.test.ts'],
          exclude: ['tests/fixtures/**', 'node_modules/**', 'tests/**/*.shared.test.ts', 'tests/**/*.browser.test.ts', 'tests/**/*.e2e.test.ts'],
        },
      },
      {
        extends: true,
        test: { name: 'determinism-node', environment: 'node', include: SHARED },
      },
      {
        extends: true,
        test: {
          name: 'browser',
          include: [...SHARED, ...BROWSER],
          // One WebGL context at a time; the backend check first (BackendFirst).
          fileParallelism: false,
          testTimeout: 60_000,
          browser: {
            enabled: true,
            headless: true,
            screenshotFailures: false,
            provider: playwright(),
            instances: [
              {
                browser: 'chromium',
                // Keep software GL (SwiftShader through ANGLE) available on CPU-only
                // Linux runners: Chrome no longer falls back to it on its own.
                provider: playwright({ launchOptions: { args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] } }),
              },
              { browser: 'webkit' },
            ],
          },
        },
      },
      e2e('chromium', 1),
      e2e('webkit', 2),
    ],
  },
});
