// The first-person weapon art (requirement R9): src/core/art/weapons/*.ts hold
// each weapon's four sizes as text, one string a size: its rows top to bottom,
// one to a line, each stored without the spaces that centre it. typeset/
// weapon.ts pads every row back to the piece's width, its widest row, with as
// many spaces on each side. These tests pin the stored strings and the rows
// they pad back to: the sizes, R3's glyphs for the weapon role, the centring,
// and the footprint the kick moves inside (tests/typeset/weapon.test.ts holds
// the compiled pieces to a frozen fixture).
//
// Four weapons: the rifle, the launcher, the fist (requirement R24's
// inventory, at the user's request: "a melee attack (use a fist, moving during
// a strike)") and the bomb (R24, at the user's request: "Design explosive
// weapon, when thrown it explodes when hits the floor, and then it draws a
// baloon saying BOOM, and all creatures are wiped in a reasonable distance").
// Every rule runs over all four, and the fist and the bomb fit the two guns'
// size boxes, so no size moves. Each per-piece rule is a function over a
// size's stored string that names what is wrong, so it also runs on a planted
// bad row, its negative control.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BOMB_ART } from '../../src/core/art/weapons/bomb.ts';
import { FIST_ART } from '../../src/core/art/weapons/fist.ts';
import { LAUNCHER_ART } from '../../src/core/art/weapons/launcher.ts';
import { RIFLE_ART } from '../../src/core/art/weapons/rifle.ts';
import { Role, ROLE_RULES } from '../../src/core/cells/roles.ts';
import { isAllowed, RESERVED_GLYPHS } from '../../src/core/typeset/classes.ts';

const SIZES = ['large', 'medium', 'small', 'tiny'] as const;
type Size = (typeof SIZES)[number];
type Art = Readonly<Record<Size, string>>;
type Dims = Readonly<Record<Size, readonly [w: number, h: number]>>;

const WEAPONS: readonly (readonly [name: string, art: Art, dims: Dims])[] = [
  ['rifle', RIFLE_ART, { large: [20, 12], medium: [16, 8], small: [12, 6], tiny: [8, 4] }],
  ['launcher', LAUNCHER_ART, { large: [22, 12], medium: [24, 8], small: [18, 6], tiny: [12, 4] }],
  ['fist', FIST_ART, { large: [20, 12], medium: [16, 8], small: [14, 6], tiny: [12, 4] }],
  ['bomb', BOMB_ART, { large: [20, 12], medium: [16, 8], small: [14, 6], tiny: [12, 4] }],
];

/** The two guns, whose widest piece at each size sets that size's box. */
const GUNS = ['rifle', 'launcher'];

/** Today's size boxes, (width, height): each size's height and the wider gun's width (typeset/weapon.ts WEAPON_SIZES). */
const BOXES: Dims = { large: [22, 12], medium: [24, 8], small: [18, 6], tiny: [12, 4] };

/** The only glyphs the art uses: shared strokes and helpers (R3), no letter, digit or reserved glyph. */
const ART_GLYPHS = ",|[]:_#/\\.-()';";

/**
 * The fist as designed, every size padded back: four knuckles `(_)` over the fingers folded under them, and a forearm
 * in a seamed sleeve (`;;`) widening toward the viewer, seen from behind.
 */
const FIST_ROWS: Readonly<Record<Size, readonly string[]>> = {
  large: [
    '    (_)(_)(_)(_)    ',
    '   / |  |  |  | \\   ',
    "   |  '  '  '   |   ",
    '   |_          _|   ',
    '   (____________)   ',
    '    \\          /    ',
    '     |   ;;   |     ',
    '    /    ;;    \\    ',
    '   /     ;;     \\   ',
    '  /      ;;      \\  ',
    ' /       ;;       \\ ',
    '/________;;________\\',
  ],
  medium: [
    '  (_)(_)(_)(_)  ',
    ' / |  |  |  | \\ ',
    ' |_          _| ',
    ' (____________) ',
    '   \\   ;;   /   ',
    '  /    ;;    \\  ',
    ' /     ;;     \\ ',
    '/______;;______\\',
  ],
  small: [
    ' (_)(_)(_)(_) ',
    ' |_        _| ',
    ' (__________) ',
    '   \\  ;;  /   ',
    ' /    ;;    \\ ',
    '/_____;;_____\\',
  ],
  tiny: [
    '(_)(_)(_)(_)',
    '(__________)',
    '  \\  ;;  /  ',
    '/____;;____\\',
  ],
};

/**
 * The bomb as designed, every size padded back: a round bomb, its top `.-;;-.` and its fuse `;'` rising from it (no
 * fuse at the tiny size), gripped in the fist's hand, the four knuckles `(_)` in front of its lower half, over the
 * fist's seamed sleeve.
 */
const BOMB_ROWS: Readonly<Record<Size, readonly string[]>> = {
  large: [
    "         ;'         ",
    '       .-;;-.       ',
    '      /      \\      ',
    '     |        |     ',
    '    (_)(_)(_)(_)    ',
    '   / |  |  |  | \\   ',
    '   |_          _|   ',
    '   (____________)   ',
    '    \\          /    ',
    '    /    ;;    \\    ',
    '  /      ;;      \\  ',
    '/________;;________\\',
  ],
  medium: [
    "       ;'       ",
    '     .-;;-.     ',
    '    (      )    ',
    '  (_)(_)(_)(_)  ',
    ' |_          _| ',
    ' (____________) ',
    '  /    ;;    \\  ',
    '/______;;______\\',
  ],
  small: [
    "      ;'      ",
    '    .-;;-.    ',
    ' (_)(_)(_)(_) ',
    ' (__________) ',
    '   \\  ;;  /   ',
    '/_____;;_____\\',
  ],
  tiny: [
    '   .-;;-.   ',
    '(_)(_)(_)(_)',
    '(__________)',
    '/____;;____\\',
  ],
};

/** A size's stored rows, top to bottom. */
const stored = (text: string): string[] => text.split('\n');
/** A size's rows padded back to w columns with as many spaces on each side: the rule typeset/weapon.ts compiles by (a row wider than w is left as it is). */
const padded = (text: string, w: number): string[] =>
  stored(text).map((row) => {
    const side = ' '.repeat(Math.max(0, (w - row.length) / 2));
    return side + row + side;
  });

// ---------------------------------------------------------------------------
// The rules, each over one size's stored string: the failures it finds, named (none when the art holds it).

/** Its height in rows, one to a line, each stored trimmed: none empty, none starting or ending with a space. */
function rowFailures(name: string, text: string, h: number): string[] {
  const out: string[] = [];
  const rows = stored(text);
  if (rows.length !== h) out.push(`${name}: ${rows.length} rows, not ${h}`);
  rows.forEach((row, r) => {
    if (row.length === 0) out.push(`${name} row ${r}: empty`);
    else if (row !== row.trim()) out.push(`${name} row ${r}: ${JSON.stringify(row)} is not stored trimmed`);
  });
  return out;
}

/** Its width is its widest row, and every row is narrower by an even count, so it pads back centred. */
function widthFailures(name: string, text: string, w: number): string[] {
  const out: string[] = [];
  const rows = stored(text);
  const widest = Math.max(...rows.map((row) => row.length));
  if (widest !== w) out.push(`${name}: its widest row is ${widest} columns, not ${w}`);
  rows.forEach((row, r) => {
    if ((w - row.length) % 2 !== 0) out.push(`${name} row ${r}: ${row.length} columns, an odd count from ${w}: it cannot pad back centred`);
  });
  return out;
}

/** No wider than its size's box: a wider piece would widen WEAPON_SIZES, and move every weaponSize result and golden with it. */
function boxFailures(name: string, text: string, size: Size): string[] {
  const [bw] = BOXES[size];
  const widest = Math.max(...stored(text).map((row) => row.length));
  return widest > bw ? [`${name}: ${widest} columns, wider than the ${size} box's ${bw}`] : [];
}

/** Printable ASCII from the art list only, every glyph allowed in the weapon role; no letter, digit or reserved glyph (columns as stored). */
function glyphFailures(name: string, text: string): string[] {
  const out: string[] = [];
  stored(text).forEach((row, r) => {
    [...row].forEach((ch, c) => {
      const at = `${name} row ${r}, column ${c}: ${JSON.stringify(ch)}`;
      if (ch !== ' ' && !ART_GLYPHS.includes(ch)) out.push(`${at} is not an art glyph`);
      if (!isAllowed(Role.weapon, ch.charCodeAt(0) - 0x20)) out.push(`${at} is not the weapon role's to draw`);
      if (RESERVED_GLYPHS.includes(ch)) out.push(`${at} is a reserved glyph`);
      if (/[A-Za-z]/.test(ch)) out.push(`${at} is a letter`);
      if (/[0-9]/.test(ch)) out.push(`${at} is a digit`);
    });
  });
  return out;
}

/** Padded back, every row is exactly its width, with as many spaces left of its ink as right of it. */
function centringFailures(name: string, text: string, w: number): string[] {
  const out: string[] = [];
  padded(text, w).forEach((row, r) => {
    if (row.length !== w) out.push(`${name} row ${r}: ${row.length} columns padded back, not ${w}`);
    const left = row.length - row.trimStart().length;
    const right = row.length - row.trimEnd().length;
    if (left !== right) out.push(`${name} row ${r}: ${left} spaces left of its ink, ${right} right of it`);
  });
  return out;
}

/** The footprint: every column has ink, down to a fully inked bottom row. */
function footprintFailures(name: string, text: string, w: number, h: number): string[] {
  const out: string[] = [];
  const rows = padded(text, w);
  for (let c = 0; c < w; c++) {
    const top = rows.findIndex((row) => row[c] !== ' ');
    if (top < 0 || top >= h) out.push(`${name} column ${c}: no ink`);
  }
  const bottom = rows[h - 1];
  if (bottom === undefined || bottom.includes(' ')) out.push(`${name}: its bottom row is not fully inked`);
  return out;
}

/** The muzzle cell: an even width, with ink at the top of both centre columns, w/2 − 1 and w/2. */
function muzzleFailures(name: string, text: string, w: number): string[] {
  const out: string[] = [];
  const top = padded(text, w)[0] ?? '';
  if (w % 2 !== 0) out.push(`${name}: ${w} columns, an odd width with no centre pair`);
  for (const c of [w / 2 - 1, w / 2]) if ((top[c] ?? ' ') === ' ') out.push(`${name}: no ink at the top of centre column ${c}`);
  return out;
}

/** Every per-piece rule's failures for one size's stored string, in the order above. */
const allFailures = (name: string, text: string, size: Size, [w, h]: readonly [number, number]): string[] => [
  ...rowFailures(name, text, h),
  ...widthFailures(name, text, w),
  ...boxFailures(name, text, size),
  ...glyphFailures(name, text),
  ...centringFailures(name, text, w),
  ...footprintFailures(name, text, w, h),
  ...muzzleFailures(name, text, w),
];

const PIECES = WEAPONS.flatMap(([name, art, dims]) => SIZES.map((size) => [`${name} ${size}`, art[size], dims[size], size] as const));

describe('the weapon art', () => {
  it('has the four sizes, in that order, each one string; the art is frozen', () => {
    expect(WEAPONS.map(([name]) => name)).toEqual(['rifle', 'launcher', 'fist', 'bomb']);
    for (const [name, art] of WEAPONS) {
      expect(Object.keys(art), name).toEqual([...SIZES]);
      expect(Object.isFrozen(art), name).toBe(true);
      for (const size of SIZES) expect(typeof art[size], `${name} ${size}`).toBe('string');
    }
  });

  it.each(PIECES)('%s: its height in rows, one to a line, each stored trimmed: none empty, none starting or ending with a space', (name, text, [, h]) => {
    expect(rowFailures(name, text, h)).toEqual([]);
  });

  it.each(PIECES)('%s: its width is its widest row, and every row is narrower by an even count, so it pads back centred', (name, text, [w]) => {
    expect(widthFailures(name, text, w)).toEqual([]);
  });

  it('each size has one height for every weapon: large 12, medium 8, small 6, tiny 4', () => {
    for (const size of SIZES) for (const [name, art] of WEAPONS) expect(stored(art[size]).length, `${name} ${size}`).toBe(stored(RIFLE_ART[size]).length);
    expect(SIZES.map((s) => stored(RIFLE_ART[s]).length)).toEqual([12, 8, 6, 4]);
  });

  it.each(PIECES)('%s: printable ASCII from the art list only, every glyph allowed in the weapon role; no letter, digit or reserved glyph', (name, text) => {
    expect(glyphFailures(name, text)).toEqual([]);
    expect(ROLE_RULES.weapon.glyphs.includes(' ')).toBe(true);
  });

  it.each(PIECES)('%s: padded back, every row is exactly its width, with as many spaces left of its ink as right of it', (name, text, [w]) => {
    expect(centringFailures(name, text, w)).toEqual([]);
  });

  it.each(PIECES)('%s: the footprint: every column has ink, down to a fully inked bottom row', (name, text, [w, h]) => {
    expect(footprintFailures(name, text, w, h)).toEqual([]);
  });

  it.each(PIECES)('%s: ink at the top of its centre column (the muzzle cell, column w/2 of an even width)', (name, text, [w]) => {
    expect(muzzleFailures(name, text, w)).toEqual([]);
  });

  it.each(PIECES)('%s: no wider than its size box, the two guns’ (12×22, 8×24, 6×18, 4×12), so no size moves', (name, text, _dims, size) => {
    expect(boxFailures(name, text, size)).toEqual([]);
  });

  it('the size boxes are the two guns’: each size’s height, and the wider gun’s width', () => {
    for (const size of SIZES) {
      const guns = WEAPONS.filter(([name]) => GUNS.includes(name)).map(([, , dims]) => dims[size]);
      expect(guns, size).toHaveLength(2);
      expect(BOXES[size], size).toEqual([Math.max(...guns.map(([w]) => w)), guns[0]![1]]);
    }
  });

  it('the weapons tell apart at every size: different rows, pair by pair', () => {
    for (const size of SIZES) {
      WEAPONS.forEach(([a, artA], i) => {
        for (const [b, artB] of WEAPONS.slice(i + 1)) expect(artA[size], `${a} and ${b} ${size}`).not.toEqual(artB[size]);
      });
    }
  });

  it('the fist is the art as designed, row for row, at every size: 20×12, 16×8, 14×6 and 12×4', () => {
    for (const size of SIZES) expect(padded(FIST_ART[size], FIST_ROWS[size][0]!.length), size).toEqual(FIST_ROWS[size]);
    expect(SIZES.map((size) => [FIST_ROWS[size][0]!.length, FIST_ROWS[size].length])).toEqual([[20, 12], [16, 8], [14, 6], [12, 4]]);
  });

  it('the bomb is the art as designed, row for row, at every size: 20×12, 16×8, 14×6 and 12×4, the fist’s', () => {
    for (const size of SIZES) expect(padded(BOMB_ART[size], BOMB_ROWS[size][0]!.length), size).toEqual(BOMB_ROWS[size]);
    expect(SIZES.map((size) => [BOMB_ROWS[size][0]!.length, BOMB_ROWS[size].length])).toEqual([[20, 12], [16, 8], [14, 6], [12, 4]]);
    // Held in the fist's hand: at every size the knuckles span the fist's own, and the bottom row is the fist's sleeve.
    for (const size of SIZES) {
      expect(BOMB_ROWS[size], size).toContain(FIST_ROWS[size][0]);
      expect(BOMB_ROWS[size].at(-1), size).toBe(FIST_ROWS[size].at(-1));
    }
  });

  it.each(['rifle', 'launcher', 'fist', 'bomb'])('art/weapons/%s.ts opens with its originality note, imports nothing and names no other game', (name) => {
    const text = readFileSync(new URL(`../../src/core/art/weapons/${name}.ts`, import.meta.url), 'utf8');
    const head = text.slice(0, text.indexOf('\n\n')).replace(/\n\/\/ ?/g, ' ');
    expect(head).toContain("an original design traced from no game's sprites");
    expect(text).not.toMatch(/^\s*import\b/m);
    expect(text.toLowerCase()).not.toContain('doom');
  });
});

/** One size's stored string with its row r replaced. */
const plant = (text: string, r: number, row: string): string => stored(text).map((x, k) => (k === r ? row : x)).join('\n');
const FIST_DIMS = WEAPONS[2]![2];

describe('the art rules name each planted defect in the fist (negative controls)', () => {
  it('the fist itself names no failure under every rule at once, at every size', () => {
    for (const size of SIZES) expect(allFailures(`fist ${size}`, FIST_ART[size], size, FIST_DIMS[size]), size).toEqual([]);
  });

  it('a row one column wider, inside the piece: it cannot pad back centred', () => {
    // Large row 6, `|   ;;   |` (10 columns), planted 11 wide.
    expect(stored(FIST_ART.large)[6]).toBe('|   ;;   |');
    expect(allFailures('fist large', plant(FIST_ART.large, 6, '|   ;;    |'), 'large', FIST_DIMS.large)).toEqual([
      'fist large row 6: 11 columns, an odd count from 20: it cannot pad back centred',
      'fist large row 6: 19 columns padded back, not 20',
    ]);
  });

  it('a row one column wider, its widest: wider than the piece, and than the tiny box', () => {
    // Tiny row 3, `/____;;____\` (12 columns), planted 13 wide.
    expect(stored(FIST_ART.tiny)[3]).toBe('/____;;____\\');
    expect(allFailures('fist tiny', plant(FIST_ART.tiny, 3, '/____;;_____\\'), 'tiny', FIST_DIMS.tiny)).toEqual([
      'fist tiny: its widest row is 13 columns, not 12',
      'fist tiny row 3: 13 columns, an odd count from 12: it cannot pad back centred',
      "fist tiny: 13 columns, wider than the tiny box's 12",
      'fist tiny row 3: 13 columns padded back, not 12',
    ]);
  });

  it('a letter: not an art glyph, not the weapon role’s to draw, a creature’s reserved letter', () => {
    // Medium row 4, `\   ;;   /`: its first `;` planted `o`.
    expect(stored(FIST_ART.medium)[4]).toBe('\\   ;;   /');
    expect(allFailures('fist medium', plant(FIST_ART.medium, 4, '\\   o;   /'), 'medium', FIST_DIMS.medium)).toEqual([
      'fist medium row 4, column 4: "o" is not an art glyph',
      'fist medium row 4, column 4: "o" is not the weapon role\'s to draw',
      'fist medium row 4, column 4: "o" is a reserved glyph',
      'fist medium row 4, column 4: "o" is a letter',
    ]);
  });

  it('a `"`: not an art glyph (the weapon role may draw it, but it is the impact mark’s)', () => {
    // Large row 2, `|  '  '  '   |`: its first `'` planted `"`.
    expect(stored(FIST_ART.large)[2]).toBe("|  '  '  '   |");
    expect(allFailures('fist large', plant(FIST_ART.large, 2, "|  \"  '  '   |"), 'large', FIST_DIMS.large)).toEqual(['fist large row 2, column 3: "\\"" is not an art glyph']);
  });

  it('a `*`: not an art glyph, not the weapon role’s to draw, the projectile head’s reserved glyph', () => {
    // Small row 0, `(_)(_)(_)(_)`: its second knuckle's `_` planted `*`.
    expect(stored(FIST_ART.small)[0]).toBe('(_)(_)(_)(_)');
    expect(allFailures('fist small', plant(FIST_ART.small, 0, '(_)(*)(_)(_)'), 'small', FIST_DIMS.small)).toEqual([
      'fist small row 0, column 4: "*" is not an art glyph',
      'fist small row 0, column 4: "*" is not the weapon role\'s to draw',
      'fist small row 0, column 4: "*" is a reserved glyph',
    ]);
  });
});
