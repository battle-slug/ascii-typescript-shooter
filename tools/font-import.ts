// Font import: vendored Spleen 6x12 BDF → src/core/font/glyphs.gen.ts.
//
// 1. Verify the BDF's sha256 against vendor/spleen/SHA256SUMS (never fetches).
// 2. Parse the BDF and render each 0x20–0x7E glyph through its BBX offsets into
//    an explicit 6×12 cell with ascent 9: bitmap row r of a glyph with
//    `BBX w h xo yo` lands on cell row 9 − yo − h + r, bitmap column c on x = xo + c.
//    A missing glyph or an ink pixel outside the cell fails the import.
// 3. Apply tools/font-patches.ts (whole-cell replacements).
// 4. Emit 12 row-bytes per glyph, glyph index = code − 0x20, bit (7 − x) = pixel x.
//
// Usage: node tools/font-import.ts [--json]   (writes the file; `npm run gen` runs every generator)
// Exit codes: 0 written, 2 input error (hash, missing glyph, out-of-cell pixel, I/O).

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fnv1a32, hex32 } from '../src/core/math/hash.ts';
import { FONT_PATCHES, type FontPatch } from './font-patches.ts';

export const TOOL = 'tools/font-import.ts';
export const TOOL_VERSION = 1;
export const CELL_W = 6;
export const CELL_H = 12;
export const CELL_ASCENT = 9;
export const FIRST_CODE = 0x20;
export const LAST_CODE = 0x7e;
export const GLYPH_COUNT = LAST_CODE - FIRST_CODE + 1;

export const BDF_PATH = 'vendor/spleen/spleen-6x12.bdf';
export const SUMS_PATH = 'vendor/spleen/SHA256SUMS';
export const OUT_PATH = 'src/core/font/glyphs.gen.ts';
const PATCHES_PATH = 'tools/font-patches.ts';

export const FontErrorCode = { hash: 'hash', parse: 'parse', missing: 'missing', outOfCell: 'out-of-cell', patch: 'patch' } as const;
export type FontErrorCode = (typeof FontErrorCode)[keyof typeof FontErrorCode];

export class FontImportError extends Error {
  readonly code: FontErrorCode;
  constructor(code: FontErrorCode, message: string) {
    super(message);
    this.name = 'FontImportError';
    this.code = code;
  }
}

export const sha256Hex = (data: Uint8Array | string): string => createHash('sha256').update(data).digest('hex');

/** Parses `sha256sum` output: "<hex>  <name>" per line. */
export function readSha256Sums(text: string): Map<string, string> {
  const sums = new Map<string, string>();
  for (const line of text.split('\n')) {
    const m = /^([0-9a-f]{64}) [ *]?(.+)$/.exec(line.trim());
    if (m !== null && m[1] !== undefined && m[2] !== undefined) sums.set(m[2], m[1]);
  }
  return sums;
}

export type BdfGlyph = { readonly bbx: readonly [number, number, number, number]; readonly bitmap: readonly string[] };

/** Reads the glyphs of a BDF by encoding (ENCODING −1 entries are skipped). */
export function readBdfGlyphs(text: string): Map<number, BdfGlyph> {
  const glyphs = new Map<number, BdfGlyph>();
  const lines = text.split(/\r?\n/);
  let code = -1;
  let bbx: [number, number, number, number] | null = null;
  let bitmap: string[] | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? '').trim();
    const [key = '', ...args] = line.split(/\s+/);
    if (key === 'STARTCHAR') [code, bbx, bitmap] = [-1, null, null];
    else if (key === 'ENCODING') code = Number(args[0]);
    else if (key === 'BBX') {
      const n = args.map(Number);
      if (n.length !== 4 || !n.every(Number.isInteger)) throw new FontImportError('parse', `line ${i + 1}: bad BBX "${line}"`);
      bbx = [n[0]!, n[1]!, n[2]!, n[3]!];
    } else if (key === 'BITMAP') bitmap = [];
    else if (key === 'ENDCHAR') {
      if (bbx === null || bitmap === null) throw new FontImportError('parse', `line ${i + 1}: glyph ${code} lacks BBX or BITMAP`);
      if (bitmap.length !== bbx[1]) throw new FontImportError('parse', `glyph ${code}: ${bitmap.length} bitmap rows, BBX says ${bbx[1]}`);
      if (code >= 0) {
        if (glyphs.has(code)) throw new FontImportError('parse', `glyph ${code}: duplicate ENCODING`);
        glyphs.set(code, { bbx, bitmap });
      }
      bitmap = null;
    } else if (bitmap !== null) {
      if (!/^[0-9A-Fa-f]+$/.test(line) || line.length < 2 * Math.ceil((bbx?.[0] ?? 0) / 8)) {
        throw new FontImportError('parse', `line ${i + 1}: bad bitmap row "${line}"`);
      }
      bitmap.push(line);
    }
  }
  return glyphs;
}

const label = (code: number): string => `0x${code.toString(16)} '${String.fromCharCode(code)}'`;

/** Renders glyphs 0x20–0x7E into packed 6×12 cells (unpatched). */
export function parseBdf(text: string): Uint8Array {
  const glyphs = readBdfGlyphs(text);
  const missing: string[] = [];
  for (let c = FIRST_CODE; c <= LAST_CODE; c++) if (!glyphs.has(c)) missing.push(label(c));
  if (missing.length > 0) throw new FontImportError('missing', `missing glyph(s): ${missing.join(', ')}`);
  const rows = new Uint8Array(GLYPH_COUNT * CELL_H);
  for (let c = FIRST_CODE; c <= LAST_CODE; c++) {
    const { bbx, bitmap } = glyphs.get(c)!;
    const [w, h, xo, yo] = bbx;
    for (let r = 0; r < h; r++) {
      const hex = bitmap[r]!;
      const bits = BigInt(`0x${hex}`);
      const width = hex.length * 4;
      for (let col = 0; col < w; col++) {
        if (((bits >> BigInt(width - 1 - col)) & 1n) === 0n) continue;
        const x = xo + col;
        const y = CELL_ASCENT - yo - h + r;
        if (x < 0 || x >= CELL_W || y < 0 || y >= CELL_H) {
          throw new FontImportError('out-of-cell', `glyph ${label(c)}: ink at cell (${x}, ${y}) outside ${CELL_W}×${CELL_H}`);
        }
        const at = (c - FIRST_CODE) * CELL_H + y;
        rows[at] = (rows[at] ?? 0) | (0x80 >> x);
      }
    }
  }
  return rows;
}

/** Verifies the BDF bytes against `expectedSha256`, then parses them. */
export function importFont(bdf: Uint8Array, expectedSha256: string): Uint8Array {
  const actual = sha256Hex(bdf);
  if (actual !== expectedSha256) throw new FontImportError('hash', `BDF sha256 ${actual} does not match expected ${expectedSha256}`);
  return parseBdf(new TextDecoder('utf-8', { fatal: true }).decode(bdf));
}

/** Returns a copy of `rows` with each patch's 12×6 drawing replacing its glyph. */
export function applyPatches(rows: Uint8Array, patches: readonly FontPatch[]): Uint8Array {
  const out = rows.slice();
  for (const p of patches) {
    const code = p.char.charCodeAt(0);
    if (p.char.length !== 1 || code < FIRST_CODE || code > LAST_CODE) throw new FontImportError('patch', `patch for "${p.char}" is not one 0x20–0x7E char`);
    if (p.rows.length !== CELL_H || !p.rows.every((r) => /^[.#]{6}$/.test(r))) throw new FontImportError('patch', `patch "${p.char}": need ${CELL_H} rows of 6 '.'/'#'`);
    p.rows.forEach((r, y) => {
      let byte = 0;
      for (let x = 0; x < CELL_W; x++) if (r[x] === '#') byte |= 0x80 >> x;
      out[(code - FIRST_CODE) * CELL_H + y] = byte;
    });
  }
  return out;
}

/** Ink at (x, y) of the glyph for `ch` in packed rows. */
export function inkAt(rows: Uint8Array, ch: string, x: number, y: number): boolean {
  if (x < 0 || x >= CELL_W || y < 0 || y >= CELL_H) return false;
  const byte = rows[(ch.charCodeAt(0) - FIRST_CODE) * CELL_H + y] ?? 0;
  return (byte & (0x80 >> x)) !== 0;
}

/** Ink pixel count of glyph index `g`. */
export function inkCount(rows: Uint8Array, g: number): number {
  let n = 0;
  for (let y = 0; y < CELL_H; y++) for (let b = rows[g * CELL_H + y] ?? 0; b !== 0; b &= b - 1) n++;
  return n;
}

/** The text golden of every glyph: header, then per glyph a label line and 12 rows. */
export function dumpGlyphs(rows: Uint8Array, hash: string): string {
  const out = [`font-dump=1 font=${hash} cell=${CELL_W}x${CELL_H} ascent=${CELL_ASCENT} ink=# blank=.`];
  for (let c = FIRST_CODE; c <= LAST_CODE; c++) {
    out.push('', `0x${c.toString(16)} '${String.fromCharCode(c)}'`);
    for (let y = 0; y < CELL_H; y++) {
      let line = '';
      for (let x = 0; x < CELL_W; x++) line += inkAt(rows, String.fromCharCode(c), x, y) ? '#' : '.';
      out.push(line);
    }
  }
  return `${out.join('\n')}\n`;
}

export type FontGeneration = { readonly path: string; readonly content: string; readonly rows: Uint8Array; readonly hash: string };

const hex2 = (b: number): string => `0x${b.toString(16).padStart(2, '0')}`;

/** Reads the vendored inputs under `root` and produces glyphs.gen.ts in memory. */
export function generateFont(root: string): FontGeneration {
  const bdf = new Uint8Array(readFileSync(resolve(root, BDF_PATH)));
  const expected = readSha256Sums(readFileSync(resolve(root, SUMS_PATH), 'utf8')).get('spleen-6x12.bdf');
  if (expected === undefined) throw new FontImportError('hash', `${SUMS_PATH} has no entry for spleen-6x12.bdf`);
  const rows = applyPatches(importFont(bdf, expected), FONT_PATCHES);
  const bdfSha = sha256Hex(bdf);
  const patchSha = sha256Hex(JSON.stringify(FONT_PATCHES));
  const inputSha = sha256Hex(`${bdfSha}\n${patchSha}\n`);
  const hash = hex32(fnv1a32(rows));
  const patched = new Set(FONT_PATCHES.map((p) => p.char.charCodeAt(0)));
  const body: string[] = [];
  for (let c = FIRST_CODE; c <= LAST_CODE; c++) {
    const bytes = Array.from(rows.subarray((c - FIRST_CODE) * CELL_H, (c - FIRST_CODE + 1) * CELL_H), hex2).join(', ');
    body.push(`  ${bytes}, // ${hex2(c)} ${JSON.stringify(String.fromCharCode(c))}${patched.has(c) ? ' patched' : ''}`);
  }
  const content = [
    `// @generated by ${TOOL} v${TOOL_VERSION} from sha256:${inputSha} — do not edit`,
    `// inputs: ${BDF_PATH} sha256:${bdfSha}`,
    `//         ${PATCHES_PATH} sha256:${patchSha} (canonical JSON of FONT_PATCHES)`,
    '// Spleen 6x12 2.2.0 by Frederic Cambus, BSD-2-Clause, glyphs modified (see font/credits.ts).',
    '',
    `export const GEN_HASH = '${hash}';`,
    `export const FONT_ID = 'spleen-6x12-2.2.0+p${FONT_PATCHES.length}';`,
    `export const FONT_CELL_W = ${CELL_W};`,
    `export const FONT_CELL_H = ${CELL_H};`,
    `export const FONT_ASCENT = ${CELL_ASCENT};`,
    `export const FONT_FIRST = ${hex2(FIRST_CODE)};`,
    `export const FONT_GLYPHS = ${GLYPH_COUNT};`,
    '',
    '/** 12 row-bytes per glyph (index = code − 0x20), top row first; bit (7 − x) is pixel x, bits 1–0 are 0. */',
    'export const FONT_ROWS: Uint8Array = Uint8Array.of(',
    ...body,
    ');',
    '',
  ].join('\n');
  return { path: OUT_PATH, content, rows, hash };
}

function main(argv: readonly string[]): number {
  const json = argv.includes('--json');
  const root = fileURLToPath(new URL('../', import.meta.url));
  try {
    const gen = generateFont(root);
    writeFileSync(resolve(root, gen.path), gen.content);
    process.stdout.write(json ? `${JSON.stringify({ ok: true, path: gen.path, hash: gen.hash })}\n` : `font-import: wrote ${gen.path} (${gen.hash})\n`);
    return 0;
  } catch (err) {
    const code = err instanceof FontImportError ? err.code : 'io';
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(json ? `${JSON.stringify({ ok: false, code, message })}\n` : `font-import: ${message}\n`);
    return 2;
  }
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
