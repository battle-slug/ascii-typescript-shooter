import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FONT_ROWS, GEN_HASH, FONT_CELL_W, FONT_CELL_H, FONT_FIRST, FONT_GLYPHS } from '../../src/core/font/glyphs.gen.ts';
import { fnv1a32, hex32 } from '../../src/core/math/hash.ts';
import { FontImportError, importFont, inkAt, parseBdf, readBdfGlyphs, readSha256Sums } from '../../tools/font-import.ts';

const at = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));
const BDF_PATH = at('../../vendor/spleen/spleen-6x12.bdf');
const SUMS_PATH = at('../../vendor/spleen/SHA256SUMS');
const GEN_PATH = at('../../src/core/font/glyphs.gen.ts');

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

type FixtureGlyph = { code: number; bbx: readonly [number, number, number, number]; bitmap: readonly string[] };

/** A minimal BDF: every 0x20–0x7E glyph is blank 6×12 unless overridden. */
function fixtureBdf(overrides: readonly FixtureGlyph[] = [], omit: readonly number[] = []): string {
  const byCode = new Map<number, FixtureGlyph>();
  for (let c = 0x20; c <= 0x7e; c++) byCode.set(c, { code: c, bbx: [6, 12, 0, -3], bitmap: Array<string>(12).fill('00') });
  for (const g of overrides) byCode.set(g.code, g);
  for (const c of omit) byCode.delete(c);
  const glyphs = [...byCode.values()];
  const out = ['STARTFONT 2.1', 'FONT -fixture-6x12', 'SIZE 12 72 72', 'FONTBOUNDINGBOX 6 12 0 -3', `CHARS ${glyphs.length}`];
  for (const g of glyphs) {
    out.push(`STARTCHAR U+${g.code.toString(16).padStart(4, '0')}`, `ENCODING ${g.code}`, 'SWIDTH 500 0', 'DWIDTH 6 0');
    out.push(`BBX ${g.bbx.join(' ')}`, 'BITMAP', ...g.bitmap, 'ENDCHAR');
  }
  out.push('ENDFONT', '');
  return out.join('\n');
}

const codeOf = (e: unknown): string => (e instanceof FontImportError ? e.code : `not a FontImportError: ${String(e)}`);
const failure = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return codeOf(e);
  }
  return 'did not throw';
};

describe('vendored Spleen 6x12', () => {
  const bytes = new Uint8Array(readFileSync(BDF_PATH));

  it('matches vendor/spleen/SHA256SUMS', () => {
    const sums = readSha256Sums(readFileSync(SUMS_PATH, 'utf8'));
    expect(sums.get('spleen-6x12.bdf')).toBe(sha(bytes));
  });

  it('has all 95 glyphs 0x20–0x7E, each inside the 6×12 cell', () => {
    const glyphs = readBdfGlyphs(new TextDecoder().decode(bytes));
    for (let c = 0x20; c <= 0x7e; c++) {
      const g = glyphs.get(c);
      expect(g, `glyph 0x${c.toString(16)}`).toBeDefined();
    }
    const rows = importFont(bytes, sha(bytes));
    expect(rows.length).toBe(95 * 12);
  });

  it('renders known Spleen shapes at their cell positions', () => {
    const rows = importFont(bytes, sha(bytes));
    // '|' is a single stroke at x = 2, rows 0–9; the descender rows 10–11 are empty.
    for (let y = 0; y < 12; y++) expect(inkAt(rows, '|', 2, y), `| y=${y}`).toBe(y <= 9);
    // '_' sits on cell row 9, one below the baseline row 8.
    expect([0, 1, 2, 3, 4].every((x) => inkAt(rows, '_', x, 9))).toBe(true);
    expect(inkAt(rows, '_', 0, 8)).toBe(false);
    // Space is blank.
    for (let y = 0; y < 12; y++) for (let x = 0; x < 6; x++) expect(inkAt(rows, ' ', x, y)).toBe(false);
  });
});

describe('BDF importer on synthetic fixtures', () => {
  it('accepts a complete blank fixture', () => {
    const text = fixtureBdf();
    expect(parseBdf(text).length).toBe(95 * 12);
  });

  it('renders through BBX offsets (x offset, y offset from the baseline, ascent 9)', () => {
    // A 2×2 box at x offset 3, sitting on the baseline (y offset 0): cell rows 7–8, cols 3–4.
    const rows = parseBdf(fixtureBdf([{ code: 0x41, bbx: [2, 2, 3, 0], bitmap: ['C0', '80'] }]));
    const lit: string[] = [];
    for (let y = 0; y < 12; y++) for (let x = 0; x < 6; x++) if (inkAt(rows, 'A', x, y)) lit.push(`${x},${y}`);
    expect(lit).toEqual(['3,7', '4,7', '3,8']);
  });

  it('renders a descender below the baseline (negative y offset)', () => {
    const rows = parseBdf(fixtureBdf([{ code: 0x67, bbx: [1, 3, 0, -3], bitmap: ['80', '80', '80'] }]));
    expect([9, 10, 11].every((y) => inkAt(rows, 'g', 0, y))).toBe(true);
    expect(inkAt(rows, 'g', 0, 8)).toBe(false);
  });

  it('fails on a bad hash before parsing', () => {
    const bytes = utf8(fixtureBdf());
    expect(failure(() => importFont(bytes, '0'.repeat(64)))).toBe('hash');
    expect(importFont(bytes, sha(bytes)).length).toBe(95 * 12);
  });

  it('fails on a missing glyph', () => {
    expect(failure(() => parseBdf(fixtureBdf([], [0x7e])))).toBe('missing');
    expect(failure(() => parseBdf(fixtureBdf([], [0x20])))).toBe('missing');
  });

  it('fails on an ink pixel right of the cell', () => {
    expect(failure(() => parseBdf(fixtureBdf([{ code: 0x41, bbx: [2, 1, 5, 0], bitmap: ['40'] }])))).toBe('out-of-cell');
  });

  it('fails on an ink pixel below the cell', () => {
    expect(failure(() => parseBdf(fixtureBdf([{ code: 0x41, bbx: [1, 1, 0, -4], bitmap: ['80'] }])))).toBe('out-of-cell');
  });

  it('fails on an ink pixel above the cell', () => {
    expect(failure(() => parseBdf(fixtureBdf([{ code: 0x41, bbx: [1, 1, 0, 9], bitmap: ['80'] }])))).toBe('out-of-cell');
  });

  it('allows a bounding box larger than the cell when its ink stays inside', () => {
    const rows = parseBdf(fixtureBdf([{ code: 0x41, bbx: [8, 1, -1, 0], bitmap: ['40'] }]));
    expect(inkAt(rows, 'A', 0, 8)).toBe(true);
  });

  it('fails on a malformed bitmap row', () => {
    expect(failure(() => parseBdf(fixtureBdf([{ code: 0x41, bbx: [6, 2, 0, 0], bitmap: ['F8'] }])))).toBe('parse');
  });
});

describe('src/core/font/glyphs.gen.ts', () => {
  it('starts with the @generated header and its input hashes', () => {
    const src = readFileSync(GEN_PATH, 'utf8');
    const first = src.split('\n')[0] ?? '';
    expect(first).toMatch(/^\/\/ @generated by tools\/font-import\.ts v\d+ from sha256:[0-9a-f]{64} — do not edit$/);
    const bdfSha = sha(new Uint8Array(readFileSync(BDF_PATH)));
    expect(src).toContain(`vendor/spleen/spleen-6x12.bdf sha256:${bdfSha}`);
    expect(src).toMatch(/tools\/font-patches\.ts sha256:[0-9a-f]{64}/);
  });

  it('holds 12 row-bytes for each of the 95 glyphs, 6 pixels wide', () => {
    expect(FONT_CELL_W).toBe(6);
    expect(FONT_CELL_H).toBe(12);
    expect(FONT_FIRST).toBe(0x20);
    expect(FONT_GLYPHS).toBe(95);
    expect(FONT_ROWS.length).toBe(95 * 12);
    for (const b of FONT_ROWS) expect(b & 0b11).toBe(0);
  });

  it('exports GEN_HASH as the fnv1a32 of the rows', () => {
    expect(GEN_HASH).toBe(hex32(fnv1a32(FONT_ROWS)));
  });
});
