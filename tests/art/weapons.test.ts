// The first-person weapon art (requirement R9): src/core/art/weapons/*.ts hold
// each weapon's rows in four sizes, as text. These tests pin the data the
// weapon pass (typeset/weapon.ts) compiles: the sizes, R3's glyphs for the
// weapon role, the centring, and the footprint the kick moves inside.

import { describe, expect, it } from 'vitest';
import { LAUNCHER_ART } from '../../src/core/art/weapons/launcher.ts';
import { RIFLE_ART } from '../../src/core/art/weapons/rifle.ts';
import { Role, ROLE_RULES } from '../../src/core/cells/roles.ts';
import { isAllowed, RESERVED_GLYPHS } from '../../src/core/typeset/classes.ts';

const SIZES = ['large', 'medium', 'small', 'tiny'] as const;
type Size = (typeof SIZES)[number];
type Art = Readonly<Record<Size, readonly string[]>>;

const WEAPONS: readonly (readonly [name: string, art: Art, dims: Readonly<Record<Size, readonly [w: number, h: number]>>])[] = [
  ['rifle', RIFLE_ART, { large: [20, 12], medium: [16, 8], small: [12, 6], tiny: [8, 4] }],
  ['launcher', LAUNCHER_ART, { large: [22, 12], medium: [24, 8], small: [18, 6], tiny: [12, 4] }],
];

/** The only glyphs the art uses: shared strokes and helpers (R3), no letter, digit or reserved glyph. */
const ART_GLYPHS = ",|[]:_#/\\.-()';";

const PIECES = WEAPONS.flatMap(([name, art, dims]) => SIZES.map((size) => [`${name} ${size}`, art[size], dims[size]] as const));

describe('the weapon art', () => {
  it('has the four sizes, each frozen, in that order', () => {
    for (const [name, art] of WEAPONS) {
      expect(Object.keys(art), name).toEqual([...SIZES]);
      expect(Object.isFrozen(art), name).toBe(true);
      for (const size of SIZES) expect(Object.isFrozen(art[size]), `${name} ${size}`).toBe(true);
    }
  });

  it.each(PIECES)('%s: its rows are exactly its width, and it has its height', (_name, rows, [w, h]) => {
    expect(rows).toHaveLength(h);
    for (const row of rows) expect(row).toHaveLength(w);
  });

  it('each size has one height for both weapons: large 12, medium 8, small 6, tiny 4', () => {
    for (const size of SIZES) expect(RIFLE_ART[size].length, size).toBe(LAUNCHER_ART[size].length);
    expect(SIZES.map((s) => RIFLE_ART[s].length)).toEqual([12, 8, 6, 4]);
  });

  it.each(PIECES)('%s: printable ASCII from the art list only, every glyph allowed in the weapon role; no letter, digit or reserved glyph', (_name, rows) => {
    for (const row of rows) {
      for (const ch of row) {
        expect(ch === ' ' || ART_GLYPHS.includes(ch), JSON.stringify(ch)).toBe(true);
        expect(isAllowed(Role.weapon, ch.charCodeAt(0) - 0x20), JSON.stringify(ch)).toBe(true);
        expect(RESERVED_GLYPHS.includes(ch), `reserved ${JSON.stringify(ch)}`).toBe(false);
      }
      expect(row).not.toMatch(/[A-Za-z0-9]/);
    }
    expect(ROLE_RULES.weapon.glyphs.includes(' ')).toBe(true);
  });

  it.each(PIECES)('%s: centred, with as many spaces left of its ink as right of it on every row', (_name, rows) => {
    for (const row of rows) {
      const left = row.length - row.trimStart().length;
      const right = row.length - row.trimEnd().length;
      expect(left, JSON.stringify(row)).toBe(right);
    }
  });

  it.each(PIECES)('%s: the footprint: every column has ink, down to a fully inked bottom row', (_name, rows, [w, h]) => {
    for (let c = 0; c < w; c++) {
      const top = rows.findIndex((row) => row[c] !== ' ');
      expect(top, `column ${c}`).toBeGreaterThanOrEqual(0);
      expect(top, `column ${c}`).toBeLessThan(h);
    }
    expect(rows[h - 1]).not.toContain(' ');
  });

  it.each(PIECES)('%s: ink at the top of its centre column (the muzzle cell, column w/2 of an even width)', (_name, rows, [w]) => {
    expect(w % 2).toBe(0);
    expect(rows[0]![w / 2]).not.toBe(' ');
    expect(rows[0]![w / 2 - 1]).not.toBe(' ');
  });

  it('the two weapons tell apart at every size: different rows', () => {
    for (const size of SIZES) expect(RIFLE_ART[size]).not.toEqual(LAUNCHER_ART[size]);
  });
});
