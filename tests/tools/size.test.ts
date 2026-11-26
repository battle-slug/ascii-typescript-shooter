import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { LIBRARY_LIMIT_GZIP, measureSize, PAGE_LIMIT_GZIP } from '../../tools/size.ts';

const TOOL = fileURLToPath(new URL('../../tools/size.ts', import.meta.url));

/** Text that gzips to roughly `n` bytes (incompressible digits). */
function noise(n: number): string {
  let x = 12345;
  let s = '';
  while (s.length < n * 2.2) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    s += String.fromCharCode(0x21 + (x >>> 24) % 90);
  }
  return s;
}

describe('measureSize', () => {
  it('gzips the library at level 9 against the R21 limit of 20,480 B', () => {
    expect(LIBRARY_LIMIT_GZIP).toBe(20_480);
    const lib = 'export const a = 1;\n'.repeat(100);
    const r = measureSize({ library: lib, libraryModules: ['src/core/typeset/index.ts'], page: '<html></html>', pageModules: ['src/web/main.ts'] });
    expect(r.library.gzip9).toBe(gzipSync(lib, { level: 9 }).length);
    expect(r.library.pass).toBe(true);
    expect(r.pass).toBe(true);
  });

  it('fails a library over the limit', () => {
    const r = measureSize({ library: noise(LIBRARY_LIMIT_GZIP + 2000), libraryModules: [], page: '', pageModules: [] });
    expect(r.library.gzip9).toBeGreaterThan(LIBRARY_LIMIT_GZIP);
    expect(r.library.pass).toBe(false);
    expect(r.pass).toBe(false);
  });

  it('measures the whole page with gzip 9 and brotli 11 against its provisional budget', () => {
    const r = measureSize({ library: '', libraryModules: [], page: noise(PAGE_LIMIT_GZIP + 4000), pageModules: [] });
    expect(r.page.brotli11).toBeGreaterThan(0);
    expect(r.page.pass).toBe(false);
    expect(r.pass).toBe(false);
  });

  it("the page's provisional budget is 61.5 KB, 62,976 B, raised from 60 KB at the user's answer for a page that would cross it: a page between the two passes; the library's limit is never raised", () => {
    expect(PAGE_LIMIT_GZIP).toBe(62_976);
    expect(LIBRARY_LIMIT_GZIP).toBe(20_480);
    // About 62,150 B gzipped, with room either side: over the old 61,440 B and under the new limit.
    const page = noise(40_000).slice(0, 75_900);
    const r = measureSize({ library: '', libraryModules: [], page, pageModules: [] });
    expect(r.page.gzip9, 'over the old 60 KB').toBeGreaterThan(60 * 1024);
    expect(r.page.gzip9, 'under 61.5 KB').toBeLessThanOrEqual(62_976);
    expect(r.page).toMatchObject({ limit: 62_976, pass: true });
    expect(r.pass).toBe(true);
  });

  it('fails when either bundle includes a module from node_modules', () => {
    const r = measureSize({ library: '', libraryModules: ['src/core/typeset/index.ts', 'node_modules/lodash/lodash.js'], page: '', pageModules: ['\0vite/preload-helper.js'] });
    expect(r.nodeModules).toEqual(['node_modules/lodash/lodash.js']);
    expect(r.pass).toBe(false);
  });
});

describe('tools/size.ts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'size-'));
  const f = (name: string, text: string): string => {
    const p = join(dir, name);
    writeFileSync(p, text);
    return p;
  };
  const lib = f('typeset.js', 'export const x = 1;\n');
  const libMods = f('typeset.modules.json', JSON.stringify(['src/core/typeset/index.ts']));
  const page = f('index.html', '<!doctype html><title>t</title>');
  const pageMods = f('page.modules.json', JSON.stringify(['src/web/main.ts']));
  const big = f('big.js', noise(LIBRARY_LIMIT_GZIP + 2000));
  const exec = (...args: string[]): { code: number; out: string } => {
    try {
      return { code: 0, out: execFileSync(process.execPath, [TOOL, '--no-build', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
    } catch (err) {
      const e = err as { status: number; stdout: string };
      return { code: e.status, out: e.stdout };
    }
  };
  const files = (library: string) => ['--library', library, '--library-modules', libMods, '--page', page, '--page-modules', pageMods];

  it('exits 0 within budget, 1 over it, 2 for missing inputs', () => {
    expect(exec(...files(lib)).code).toBe(0);
    expect(exec(...files(big)).code).toBe(1);
    expect(exec('--library', join(dir, 'missing.js'), '--library-modules', libMods, '--page', page, '--page-modules', pageMods).code).toBe(2);
  });

  it('--json prints both measurements', () => {
    const r = JSON.parse(exec(...files(lib), '--json').out);
    expect(r).toMatchObject({ ok: true, pass: true, library: { limit: LIBRARY_LIMIT_GZIP, pass: true }, page: { pass: true }, nodeModules: [] });
  });
});
