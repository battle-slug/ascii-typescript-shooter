import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FONT_CELL_H, FONT_FIRST, FONT_GLYPHS } from '../../src/core/font/glyphs.gen.ts';
import { ROLE_RULES } from '../../src/core/cells/roles.ts';
import { IDENTITY_LETTERS, SPECIES_LETTERS } from '../../src/core/typeset/classes.ts';
import { CANDIDATES, caseDistance, distance, EXCLUDED, RESERVED, screen, SHARED } from '../../tools/letter-screen.ts';

const TOOL = fileURLToPath(new URL('../../tools/letter-screen.ts', import.meta.url));

/** A synthetic font: every glyph blank except the ones drawn here (row bytes, bit 7 − x = pixel x). */
function font(glyphs: Record<string, readonly number[]>): Uint8Array {
  const rows = new Uint8Array(FONT_GLYPHS * FONT_CELL_H);
  for (const [ch, bytes] of Object.entries(glyphs)) rows.set(bytes, (ch.charCodeAt(0) - FONT_FIRST) * FONT_CELL_H);
  return rows;
}

const BAR_X2 = Array.from({ length: 12 }, (_, r) => (r >= 1 && r <= 9 ? 0x20 : 0));
const BAR_X3 = Array.from({ length: 12 }, (_, r) => (r >= 1 && r <= 9 ? 0x10 : 0));
const BAR_X5 = Array.from({ length: 12 }, (_, r) => (r >= 1 && r <= 9 ? 0x04 : 0));
const BAR_H = Array.from({ length: 12 }, (_, r) => (r === 5 ? 0xfc : 0));

describe('distance (blurred bitmaps)', () => {
  it('is 0 for a glyph against itself and symmetric', () => {
    for (const ch of 'aBp{|=') expect(distance(ch, ch)).toBe(0);
    expect(distance('p', 'q')).toBeCloseTo(distance('q', 'p'), 12);
  });

  it('scores a 1-px shift closer than a rotated stroke or a 3-px shift (synthetic font)', () => {
    const rows = font({ a: BAR_X2, b: BAR_X3, c: BAR_H, d: BAR_X5 });
    const near = distance('a', 'b', { rows });
    expect(near).toBeGreaterThan(0);
    expect(near).toBeLessThan(distance('a', 'c', { rows }));
    expect(near).toBeLessThan(distance('a', 'd', { rows }));
  });

  it('without blur, two disjoint strokes of equal ink score sqrt(2); the blur pulls a 1-px shift well below that', () => {
    const rows = font({ a: BAR_X2, b: BAR_X3 });
    expect(distance('a', 'b', { rows, sigma: 0.01 })).toBeCloseTo(Math.SQRT2, 6);
    expect(distance('a', 'b', { rows })).toBeLessThan(Math.SQRT2 / 2);
  });

  it('on the shipped font, known-similar pairs score below every known-different pair', () => {
    const similar = [distance('O', '0'), distance('l', '|'), distance('1', 'l'), distance(',', ';')];
    const different = [distance('.', '#'), distance('-', '|'), distance('_', '"'), distance('o', '/')];
    expect(Math.max(...similar)).toBeLessThan(Math.min(...different));
  });

  it('on the shipped font, b and h have a smaller case distance than p, r and y (the plan observed "b h f k q read poorly")', () => {
    const poor = Math.max(caseDistance('b'), caseDistance('h'));
    const good = Math.min(caseDistance('p'), caseDistance('r'), caseDistance('y'));
    expect(poor).toBeLessThan(good);
  });
});

describe('screen', () => {
  it('screens every candidate identity letter and none of the excluded ones', () => {
    const r = screen();
    expect(r.letters.map((l) => l.letter).sort().join('')).toBe(CANDIDATES);
    expect(CANDIDATES).toBe('abdefghjkmnpqrty');
    for (const ch of EXCLUDED) expect(CANDIDATES.includes(ch)).toBe(false);
    for (const l of r.letters) {
      expect(l.caseDist).toBeGreaterThan(0);
      expect(SHARED.includes(l.nearestShared.glyph)).toBe(true);
      expect(RESERVED.includes(l.nearestReserved.glyph)).toBe(true);
    }
    // every unordered species pair, scored by its closest pair of forms
    expect(r.pairs.length).toBe((CANDIDATES.length * (CANDIDATES.length - 1)) / 2);
  });

  it('scores each reserved glyph against its named shared look-alikes and its nearest shared glyph', () => {
    const r = screen();
    expect(r.reserved.map((x) => x.glyph).join('')).toBe(RESERVED);
    const brace = r.reserved.find((x) => x.glyph === '{');
    expect(brace?.lookalikes.map((x) => x.glyph)).toContain('(');
    const bang = r.reserved.find((x) => x.glyph === '!');
    expect(bang?.lookalikes.map((x) => x.glyph)).toContain('|');
    for (const x of r.reserved) expect(x.nearestShared.d).toBeLessThanOrEqual(Math.min(...x.lookalikes.map((y) => y.d)));
  });

  it('gates only a chosen letter set, and fails one that contains a poor case pair', () => {
    expect(screen().chosen).toBeNull();
    const poor = screen({ letters: 'b' });
    expect(poor.chosen?.pass).toBe(false);
    expect(poor.chosen?.failures.some((f) => f.gate === 'caseDist' && f.letter === 'b')).toBe(true);
  });

  it('rejects an excluded or unknown letter', () => {
    expect(() => screen({ letters: 'o' })).toThrow(/not a candidate/);
    expect(() => screen({ letters: 'p1' })).toThrow(/not a candidate/);
  });
});

// The letter-screen CI gate (task 1.1): the shipped identity letters must pass
// every provisional gate on the shipped font (FONT_ROWS, the default).
describe('letter-screen gate: the chosen identity letters', () => {
  it('one letter per Stage 1 stand-in species (one hitscan, one projectile), all distinct and allowed for creatureLetter', () => {
    expect(Object.keys(SPECIES_LETTERS).sort()).toEqual(['hitscan', 'projectile']);
    expect(IDENTITY_LETTERS).toBe(Object.values(SPECIES_LETTERS).join(''));
    expect(new Set(IDENTITY_LETTERS).size).toBe(IDENTITY_LETTERS.length);
    for (const ch of IDENTITY_LETTERS) {
      expect(CANDIDATES.includes(ch), ch).toBe(true);
      expect(ROLE_RULES.creatureLetter.glyphs.includes(ch) && ROLE_RULES.creatureLetter.glyphs.includes(ch.toUpperCase()), ch).toBe(true);
    }
  });

  it('pass every provisional gate on the shipped font', () => {
    const r = screen({ letters: IDENTITY_LETTERS });
    expect(r.chosen?.failures ?? []).toEqual([]);
    expect(r.chosen?.pass).toBe(true);
  });

  it('the gate can fail: p+r fails speciesForms (P/R)', () => {
    expect(screen({ letters: 'pr' }).chosen?.failures.map((f) => f.gate)).toContain('speciesForms');
  });
});

describe('tools/letter-screen.ts', () => {
  const run = (...args: string[]): { code: number; out: string } => {
    try {
      return { code: 0, out: execFileSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
    } catch (err) {
      const e = err as { status: number; stdout: string };
      return { code: e.status, out: e.stdout };
    }
  };

  it('prints a text report and exits 0 in screen mode', () => {
    const r = run();
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/case distance/i);
    expect(r.out).toMatch(/reserved/i);
  });

  it('--chosen gates the shipped identity letters and exits 0; it cannot be combined with --letters', () => {
    const r = run('--chosen', '--json');
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toMatchObject({ ok: true, chosen: { letters: IDENTITY_LETTERS, pass: true } });
    expect(run('--chosen', '--letters', 'p').code).toBe(2);
  });

  it('--json prints one JSON object; a failing chosen set exits 1, a bad letter 2', () => {
    const ok = run('--json');
    expect(JSON.parse(ok.out)).toMatchObject({ ok: true, sigma: 1, pad: 4 });
    expect(run('--letters', 'b').code).toBe(1);
    const bad = run('--letters', 'o', '--json');
    expect(bad.code).toBe(2);
    expect(JSON.parse(bad.out)).toMatchObject({ ok: false });
  });
});
