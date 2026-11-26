// The e2e projects' globalSetup (vitest.config.ts): builds the preview page
// once per project into a fresh temporary directory, serves it with
// public/_headers' headers (tools/lib/preview-server.ts) and provides its URL
// to the tests as `e2eUrl` (tests/e2e/page.ts injects it). The teardown stops
// the server and removes the directory, the build's module list with it.
//
// With GLYPH_E2E_URL set it builds nothing and provides that URL: the e2e
// mutants (tools/e2e-mutants.ts) serve a mutated build and run a test on it.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';
import { buildPage, serveDir } from '../../tools/lib/preview-server.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    /** The page under test: the served preview build's root URL (trailing slash). */
    e2eUrl: string;
  }
}

export default async function setup(project: TestProject): Promise<(() => Promise<void>) | undefined> {
  const given = process.env['GLYPH_E2E_URL'];
  if (given !== undefined && given !== '') {
    project.provide('e2eUrl', given);
    return undefined;
  }
  const dir = mkdtempSync(join(tmpdir(), 'glyph-e2e-'));
  try {
    // The site in a subdirectory, so the module list beside it stays inside `dir`.
    const site = join(dir, 'site');
    await buildPage(site, 'preview');
    const served = await serveDir(site);
    project.provide('e2eUrl', served.url);
    return async () => {
      await served.close();
      rmSync(dir, { recursive: true, force: true });
    };
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}
