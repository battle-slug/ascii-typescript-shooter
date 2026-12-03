// The e2e projects' globalSetup (vitest.config.ts): builds the preview page
// and the production page once per project, each into a fresh temporary
// directory, serves each with public/_headers' headers
// (tools/lib/preview-server.ts) and provides their URLs to the tests:
// `e2eUrl`, the preview page the tests drive through the agent hook
// (tests/e2e/page.ts open), and `e2eProdUrl`, the production page players get
// (page.ts openProduction, tests/e2e/prod.e2e.test.ts). The teardown stops the
// servers and removes the directory, the builds' module lists with it.
//
// With GLYPH_E2E_URL or GLYPH_E2E_PROD_URL set (preview-server.ts
// PAGE_URL_ENV, read by givenPages) it builds nothing and provides the URLs
// given, '' for one not given: the e2e mutants (tools/e2e-mutants.ts) serve a
// mutated build of one page, or the baseline's of both, and run a test on it.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';
import { buildPage, givenPages, serveDir, type BuildMode, type Served } from '../../tools/lib/preview-server.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    /** The preview page under test: its served build's root URL (trailing slash), or '' when the e2e mutants serve only the production page. */
    e2eUrl: string;
    /** The production page under test: its served build's root URL (trailing slash), or '' when the e2e mutants serve only the preview page. */
    e2eProdUrl: string;
  }
}

/** The pages, in build order, and the name each URL is provided under. */
const PAGES: readonly (readonly [BuildMode, 'e2eUrl' | 'e2eProdUrl'])[] = [
  ['preview', 'e2eUrl'],
  ['production', 'e2eProdUrl'],
];

export default async function setup(project: TestProject): Promise<(() => Promise<void>) | undefined> {
  const given = givenPages(process.env);
  if (given !== null) {
    for (const [mode, key] of PAGES) project.provide(key, given[mode]);
    return undefined;
  }
  const dir = mkdtempSync(join(tmpdir(), 'glyph-e2e-'));
  const served: Served[] = [];
  const stop = async (): Promise<void> => {
    for (const s of served) await s.close();
    // Retries: on Windows a scanner may still hold a file of the builds (EBUSY, EPERM).
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  };
  try {
    for (const [mode, key] of PAGES) {
      // Each site in a subdirectory, so the module list beside it stays inside `dir`.
      const site = join(dir, mode);
      await buildPage(site, mode);
      const s = await serveDir(site);
      served.push(s);
      project.provide(key, s.url);
    }
    return stop;
  } catch (err) {
    await stop();
    throw err;
  }
}
