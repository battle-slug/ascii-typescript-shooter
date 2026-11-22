// Test projects (plan: "Research Insights: CI and determinism", task 1.11).
//
// - unit: every Node test except the shared and browser ones.
// - determinism-node: tests/determinism/*.shared.test.ts in Node.
// - browser: the same shared tests plus tests/gl/*.browser.test.ts, in
//   Chromium and WebKit through Playwright (headless). One committed hash set:
//   only the Node project may write a golden; the browsers compare against it.
//
// `npm test` runs the two Node projects; `npm run test:browser` the browsers
// (`-- --browser=chromium` or `-- --browser=webkit` for one).

import { playwright } from '@vitest/browser-playwright';
import { BaseSequencer, type TestSpecification } from 'vitest/node';
import { defineConfig } from 'vitest/config';

const SHARED = ['tests/determinism/*.shared.test.ts'];
const BROWSER = ['tests/gl/*.browser.test.ts'];
const FIRST = 'tests/gl/backend.browser.test.ts';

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
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          include: ['tests/**/*.test.ts'],
          exclude: ['tests/fixtures/**', 'node_modules/**', 'tests/**/*.shared.test.ts', 'tests/**/*.browser.test.ts'],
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
    ],
  },
});
