// The size gate (plan: "Size (origin R21) and build").
//
// 1. Library: `vite build --config vite.typeset.config.ts` builds the typesetter
//    barrel (src/core/typeset/index.ts) to dist-size/typeset.js; gzip -9 of it
//    must be at most LIBRARY_LIMIT_GZIP (20,480 B, origin R21).
// 2. Page: dist/index.html (run `npm run build` first), gzip -9 and brotli 11,
//    against the provisional whole-page budget for Stage 1 (#6, 62 KB
//    gzipped: 60 KB, then 61.5 KB, each raised at the user's answer when a
//    page would cross it).
// 3. Neither bundle may include a module from node_modules (module lists written
//    by tools/vite-modules.ts during both builds).
// 4. The library may include no module of the map in the view's lower-right
//    corner (src/core/render/map-*.ts): the page bundles them, the library
//    must not, so no typeset module or shared shader constant pulls them in.
// 5. Nor the door look (src/core/render/door-look.ts, origin R7), the pass
//    after typesetFrame that reads the grid's tags and each door's open
//    height, nor the BOOM balloon's (src/core/render/boom-look.ts, R9), the
//    pass after it that draws a bomb's burst, nor the balloon's art that pass
//    draws (src/core/art/balloon.ts): the page bundles them, the library must
//    not.
//
// Usage: node tools/size.ts [--no-build] [--library f] [--library-modules f] [--page f] [--page-modules f] [--json]
// Exit codes: 0 within budget, 1 over budget, a node_modules module, or a map,
// door or balloon module in the library, 2 usage, a missing input or a failed
// build.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { emit, parseArgs, runTool, ToolError } from './lib/cli.ts';
import { ROOT } from './lib/files.ts';

export const LIBRARY_LIMIT_GZIP = 20_480;
/**
 * Provisional (#6): 62 KB gzipped (63,488 B) for the Stage 1 page. It was 60 KB (61,440 B), then 61.5 KB (62,976 B),
 * each until a page would cross it, and each raised at the user's answer then: to 61.5 KB for the keyboard's Shift,
 * to 62 KB for the bomb (R9). The library's limit is never raised.
 */
export const PAGE_LIMIT_GZIP = 63_488;

export interface SizeInput {
  readonly library: string;
  readonly libraryModules: readonly string[];
  readonly page: string;
  readonly pageModules: readonly string[];
}

export interface SizeReport {
  readonly library: { readonly bytes: number; readonly gzip9: number; readonly limit: number; readonly pass: boolean };
  readonly page: { readonly bytes: number; readonly gzip9: number; readonly brotli11: number; readonly limit: number; readonly pass: boolean };
  /** Bundled modules from node_modules (must be empty). */
  readonly nodeModules: readonly string[];
  /** The map's modules (src/core/render/map-*.ts) in the library (must be empty; the page may hold them). */
  readonly mapModules: readonly string[];
  /** The door look's and the BOOM balloon's modules (src/core/render/door-look*.ts, boom-look*.ts, src/core/art/balloon*.ts) in the library (must be empty; the page may hold them). */
  readonly doorModules: readonly string[];
  readonly pass: boolean;
}

/** A module of the map in the view's lower-right corner, which the library never bundles. */
const MAP_MODULE = /(^|\/)src\/core\/render\/map-[^/]*$/;
/** The door look, and the BOOM balloon's pass and its art, which the library never bundles either. */
const DOOR_MODULE = /(^|\/)src\/core\/(render\/(door|boom)-look|art\/balloon)[^/]*$/;

const gzip9 = (text: string): number => gzipSync(text, { level: 9 }).length;
const brotli11 = (text: string): number => brotliCompressSync(text, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length;

export function measureSize(input: SizeInput): SizeReport {
  const lib = gzip9(input.library);
  const page = gzip9(input.page);
  const nodeModules = [...input.libraryModules, ...input.pageModules].filter((id) => /(^|\/)node_modules\//.test(id));
  const mapModules = input.libraryModules.filter((id) => MAP_MODULE.test(id));
  const doorModules = input.libraryModules.filter((id) => DOOR_MODULE.test(id));
  const library = { bytes: input.library.length, gzip9: lib, limit: LIBRARY_LIMIT_GZIP, pass: lib <= LIBRARY_LIMIT_GZIP };
  const whole = { bytes: input.page.length, gzip9: page, brotli11: brotli11(input.page), limit: PAGE_LIMIT_GZIP, pass: page <= PAGE_LIMIT_GZIP };
  return { library, page: whole, nodeModules, mapModules, doorModules, pass: library.pass && whole.pass && nodeModules.length === 0 && mapModules.length === 0 && doorModules.length === 0 };
}

function read(path: string, what: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    throw new ToolError(`missing ${what}: ${path}${what.startsWith('page') ? ' (run `npm run build` first)' : ''}`, 2);
  }
}

function readModules(path: string, what: string): string[] {
  const v: unknown = JSON.parse(read(path, what));
  if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) throw new ToolError(`${path} is not a module list`, 2);
  return v;
}

function main(argv: readonly string[]): number {
  const args = parseArgs(argv, ['library', 'library-modules', 'page', 'page-modules'], ['no-build']);
  if (args.positional.length > 0) throw new ToolError('usage: node tools/size.ts [--no-build] [--json]', 2);
  const at = (key: string, fallback: string): string => resolve(args.values.get(key) ?? resolve(ROOT, fallback));
  if (!args.flags.has('no-build')) {
    try {
      execFileSync(process.execPath, [resolve(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--config', 'vite.typeset.config.ts', '--logLevel', 'warn'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (err) {
      throw new ToolError(`library build failed: ${String((err as { stderr?: unknown }).stderr ?? err).slice(0, 2000)}`, 2);
    }
  }
  const r = measureSize({
    library: read(at('library', 'dist-size/typeset.js'), 'library build'),
    libraryModules: readModules(at('library-modules', 'dist-size/typeset.modules.json'), 'library module list'),
    page: read(at('page', 'dist/index.html'), 'page build'),
    pageModules: readModules(at('page-modules', 'dist-size/page.modules.json'), 'page module list'),
  });
  const mark = (ok: boolean): string => (ok ? 'ok  ' : 'FAIL');
  emit(
    args.json,
    { ok: true, ...r },
    [
      `${mark(r.library.pass)} typeset library  ${r.library.gzip9} B gzip -9 (limit ${r.library.limit} B, R21), ${r.library.bytes} B raw`,
      `${mark(r.page.pass)} dist/index.html  ${r.page.gzip9} B gzip -9, ${r.page.brotli11} B brotli 11 (provisional limit ${r.page.limit} B), ${r.page.bytes} B raw`,
      `${mark(r.nodeModules.length === 0)} node_modules in bundles: ${r.nodeModules.length === 0 ? 'none' : r.nodeModules.join(', ')}`,
      `${mark(r.mapModules.length === 0)} map modules in the library: ${r.mapModules.length === 0 ? 'none' : r.mapModules.join(', ')}`,
      `${mark(r.doorModules.length === 0)} door or balloon modules in the library: ${r.doorModules.length === 0 ? 'none' : r.doorModules.join(', ')}`,
    ].join('\n'),
  );
  return r.pass ? 0 : 1;
}

runTool(import.meta.url, main);
