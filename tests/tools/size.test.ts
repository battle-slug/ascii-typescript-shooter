import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { LIBRARY_LIMIT_GZIP, measureSize, PAGE_LIMIT_GZIP } from '../../tools/size.ts';

const TOOL = fileURLToPath(new URL('../../tools/size.ts', import.meta.url));
const ROOT = fileURLToPath(new URL('../../', import.meta.url));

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

  it("the page's provisional budget is 62 KB, 63,488 B, raised from 61.5 KB at the user's answer for the bomb, a page that would cross it: a page between the two passes; the library's limit is never raised", () => {
    expect(PAGE_LIMIT_GZIP).toBe(63_488);
    expect(LIBRARY_LIMIT_GZIP).toBe(20_480);
    // About 63,215 B gzipped, with room either side: over the old 62,976 B and under the new limit.
    const page = noise(40_000).slice(0, 77_200);
    const r = measureSize({ library: '', libraryModules: [], page, pageModules: [] });
    expect(r.page.gzip9, 'over the old 61.5 KB').toBeGreaterThan(62_976);
    expect(r.page.gzip9, 'under 62 KB').toBeLessThanOrEqual(62 * 1024);
    expect(r.page).toMatchObject({ limit: 63_488, pass: true });
    expect(r.pass).toBe(true);
  });

  it('fails when either bundle includes a module from node_modules', () => {
    const r = measureSize({ library: '', libraryModules: ['src/core/typeset/index.ts', 'node_modules/lodash/lodash.js'], page: '', pageModules: ['\0vite/preload-helper.js'] });
    expect(r.nodeModules).toEqual(['node_modules/lodash/lodash.js']);
    expect(r.pass).toBe(false);
  });

  // The map in the view's lower-right corner lives in render/map-*.ts, which the page bundles and the size-gated
  // typesetter library must not: a typeset module importing one would pull the map's code into the library.
  it('fails a library whose module list holds a render/map- module; the page may hold them', () => {
    const lib = ['src/core/typeset/index.ts', 'src/core/render/gpu-layout.ts'];
    const planted = measureSize({ library: '', libraryModules: [...lib, 'src/core/render/map-plate.ts'], page: '', pageModules: [] });
    expect(planted.mapModules).toEqual(['src/core/render/map-plate.ts']);
    expect(planted.pass).toBe(false);
    const clean = measureSize({ library: '', libraryModules: lib, page: '', pageModules: ['src/core/render/map-plate.ts', 'src/core/render/map-rooms.ts', 'src/core/render/map-pierce.ts'] });
    expect(clean.mapModules).toEqual([]);
    expect(clean.pass).toBe(true);
    for (const m of ['src/core/render/map-rooms.ts', 'src/core/render/map-pierce.ts']) expect(measureSize({ library: '', libraryModules: [...lib, m], page: '', pageModules: [] }).mapModules, m).toEqual([m]);
  });

  // The door look lives in render/door-look.ts, which the page bundles and the size-gated typesetter library must
  // not: a typeset module importing it would pull the pass into the library.
  it('fails a library whose module list holds the door look (src/core/render/door-look.ts); the page may hold it', () => {
    const lib = ['src/core/typeset/index.ts', 'src/core/render/gpu-layout.ts', 'src/core/render/contracts.ts'];
    const planted = measureSize({ library: '', libraryModules: [...lib, 'src/core/render/door-look.ts'], page: '', pageModules: [] });
    expect(planted.doorModules).toEqual(['src/core/render/door-look.ts']);
    expect(planted.mapModules).toEqual([]);
    expect(planted.pass).toBe(false);
    const clean = measureSize({ library: '', libraryModules: lib, page: '', pageModules: ['src/core/render/door-look.ts', 'src/core/render/map-plate.ts'] });
    expect(clean.doorModules).toEqual([]);
    expect(clean.pass).toBe(true);
  });

  // The BOOM balloon (R9) is drawn by render/boom-look.ts, a page-only pass after typesetFrame as the door look is, and
  // its art (art/balloon.ts) comes with it: a typeset module importing the pass would pull both into the library. R21
  // keeps both out, so rule 5 refuses each, the art alone too.
  it('fails a library whose module list holds the BOOM balloon’s pass (src/core/render/boom-look.ts) and its art (src/core/art/balloon.ts), as the door look, naming both; the page may hold them', () => {
    const lib = ['src/core/typeset/index.ts', 'src/core/typeset/shots.ts', 'src/core/render/contracts.ts'];
    const planted = measureSize({ library: '', libraryModules: [...lib, 'src/core/art/balloon.ts', 'src/core/render/boom-look.ts'], page: '', pageModules: [] });
    expect(planted.doorModules).toEqual(['src/core/art/balloon.ts', 'src/core/render/boom-look.ts']);
    expect(planted.mapModules).toEqual([]);
    expect(planted.pass).toBe(false);
    const both = measureSize({ library: '', libraryModules: [...lib, 'src/core/render/door-look.ts', 'src/core/render/boom-look.ts'], page: '', pageModules: [] });
    expect(both.doorModules).toEqual(['src/core/render/door-look.ts', 'src/core/render/boom-look.ts']);
    const clean = measureSize({ library: '', libraryModules: lib, page: '', pageModules: ['src/core/render/boom-look.ts', 'src/core/art/balloon.ts', 'src/core/render/door-look.ts'] });
    expect(clean.doorModules).toEqual([]);
    expect(clean.pass).toBe(true);
    // Only the passes and the art: a module that merely starts alike is not one.
    expect(measureSize({ library: '', libraryModules: [...lib, 'src/core/render/boomerang.ts', 'src/core/typeset/boom-look.ts'], page: '', pageModules: [] }).doorModules).toEqual([]);
  });

  it('fails a library whose module list holds the BOOM balloon’s art alone (src/core/art/balloon.ts), without its pass; the bomb in the hand (src/core/art/weapons/bomb.ts) is the library’s own', () => {
    const lib = ['src/core/typeset/index.ts', 'src/core/typeset/weapon.ts', 'src/core/art/weapons/bomb.ts'];
    const planted = measureSize({ library: '', libraryModules: [...lib, 'src/core/art/balloon.ts'], page: '', pageModules: [] });
    expect(planted.doorModules).toEqual(['src/core/art/balloon.ts']);
    expect(planted.mapModules).toEqual([]);
    expect(planted.pass).toBe(false);
    const clean = measureSize({ library: '', libraryModules: lib, page: '', pageModules: ['src/core/art/balloon.ts'] });
    expect(clean.doorModules).toEqual([]);
    expect(clean.pass).toBe(true);
  });

  const builds: string[] = [];
  afterAll(() => {
    for (const dir of builds.splice(0)) {
      // Retries: on Windows a scanner may still hold a file of the build (EBUSY, EPERM).
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
      rmSync(`${dir}.modules.json`, { force: true });
    }
  });

  it('the real library, built as the gate builds it, bundles no render/map- module, no door look and no BOOM balloon, and passes', () => {
    const out = mkdtempSync(join(tmpdir(), 'glyph-library-'));
    builds.push(out);
    execFileSync(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--config', 'vite.typeset.config.ts', '--outDir', out, '--logLevel', 'error'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'pipe'] });
    const libraryModules = JSON.parse(readFileSync(`${out}.modules.json`, 'utf8')) as string[];
    expect(libraryModules).toContain('src/core/typeset/index.ts');
    expect(libraryModules).toContain('src/core/render/gpu-layout.ts');
    const r = measureSize({ library: readFileSync(join(out, 'typeset.js'), 'utf8'), libraryModules, page: '', pageModules: [] });
    expect(r.mapModules).toEqual([]);
    expect(r.doorModules).toEqual([]);
    expect(libraryModules.filter((m) => m.includes('door-look') || m.includes('boom-look') || m.includes('art/balloon'))).toEqual([]);
    // The shot pass it draws through is the library's own.
    expect(libraryModules).toContain('src/core/typeset/shots.ts');
    expect(r.library.pass).toBe(true);
    expect(r.pass).toBe(true);
  }, 60_000);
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
    expect(r).toMatchObject({ ok: true, pass: true, library: { limit: LIBRARY_LIMIT_GZIP, pass: true }, page: { pass: true }, nodeModules: [], mapModules: [], doorModules: [] });
  });

  it('a library module list holding a render/map- module: a FAIL line naming it, beside the node_modules line, and exit 1', () => {
    const mapMods = f('typeset-map.modules.json', JSON.stringify(['src/core/typeset/index.ts', 'src/core/render/map-plate.ts']));
    const planted = exec('--library', lib, '--library-modules', mapMods, '--page', page, '--page-modules', pageMods);
    expect(planted.code).toBe(1);
    expect(planted.out).toMatch(/^FAIL map modules in the library: src\/core\/render\/map-plate\.ts$/m);
    const ok = exec(...files(lib));
    expect(ok.code).toBe(0);
    expect(ok.out).toMatch(/^ok   map modules in the library: none$/m);
    expect(ok.out.split('\n').findIndex((l) => l.includes('map modules'))).toBe(ok.out.split('\n').findIndex((l) => l.includes('node_modules in bundles')) + 1);
  });

  it('a library module list holding the door look: a FAIL line naming it, after the map line, and exit 1', () => {
    const doorMods = f('typeset-door.modules.json', JSON.stringify(['src/core/typeset/index.ts', 'src/core/render/door-look.ts']));
    const planted = exec('--library', lib, '--library-modules', doorMods, '--page', page, '--page-modules', pageMods);
    expect(planted.code).toBe(1);
    expect(planted.out).toMatch(/^FAIL door or balloon modules in the library: src\/core\/render\/door-look\.ts$/m);
    expect(planted.out).toMatch(/^ok   map modules in the library: none$/m);
    const ok = exec(...files(lib));
    expect(ok.code).toBe(0);
    expect(ok.out).toMatch(/^ok   door or balloon modules in the library: none$/m);
    const lines = ok.out.split('\n');
    expect(lines.findIndex((l) => l.includes('door or balloon modules'))).toBe(lines.findIndex((l) => l.includes('map modules')) + 1);
  });

  it('a library module list holding the BOOM balloon’s pass and its art: the same FAIL line, naming both, and exit 1', () => {
    const boomMods = f('typeset-boom.modules.json', JSON.stringify(['src/core/typeset/index.ts', 'src/core/art/balloon.ts', 'src/core/render/boom-look.ts']));
    const planted = exec('--library', lib, '--library-modules', boomMods, '--page', page, '--page-modules', pageMods);
    expect(planted.code).toBe(1);
    expect(planted.out).toMatch(/^FAIL door or balloon modules in the library: src\/core\/art\/balloon\.ts, src\/core\/render\/boom-look\.ts$/m);
    expect(planted.out).toMatch(/^ok   map modules in the library: none$/m);
  });
});
