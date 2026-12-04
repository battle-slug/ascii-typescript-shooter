// The first-person weapon (requirement R9; plan task 2.5 in part): the
// selected weapon's art in the overlay, at the bottom centre of the view, so
// its barrel axis is the aim column.
//
// - The art (art/weapons/*.ts) is compiled once at module load: per weapon and
//   size, glyph (ASCII − 0x20) and fg planes and each column's first ink row.
//   A size is stored as one string, a row a line, each row without the spaces
//   that centre it; compile pads every row back to the widest with as many
//   blanks on each side. Paint: the rifle in the metal family, the launcher in
//   tech, the fist in wood, the bomb in stone; `: ; #` take shade 1, every other
//   glyph shade 3 (fg = family·4 + shade); a blank fg 0.
// - The size (weaponSize): the first of large, medium, small and tiny within a
//   third of the rows and 2/5 of the columns; failing those, tiny while its top
//   row stays below the aim cells (9-11 rows); none on fewer rows, or under
//   `#hint` (fewer than LAYOUT_HINT_COLS columns). A size's box is the tallest
//   and widest piece of every weapon at it (WEAPON_SIZES).
// - The fixed footprint: in each column, every cell from its first ink row down
//   to the bottom row is a weapon texel (a space there is an opaque blank: the
//   shader draws non-ink pixels black), the cells above it are left to the
//   scene. A kick of k rows (WEAPON_KICK, by frames since the shot or strike)
//   moves the art down inside that footprint, so the set of weapon cells never
//   changes during a kick (the headroom flash check never sees a cell switch
//   between the art and a lit surface). With no kick the art sits WEAPON_REST
//   rows down: the guns 0, the fist 1 (the top footprint cell of each column
//   an opaque blank, a dark rim above its knuckles), so its blow can rise to
//   the top, at full height, and its recoil drop 2 rows, all inside the one
//   footprint; the bomb 1 too, its throw being the fist's blow. A
//   lowered weapon (OverlayFrame.wait: the shared cooldown above the weapon's
//   period, shown as a lower and raise) moves down by min(h − 2, wait) and
//   lets the scene show above it, a subset of the footprint; its top 2 rows
//   always show (the fist's: the blank above its knuckles, and the knuckles).
// - Every texel is Role.weapon with Flag.overlay, never reverse or debug, and
//   at gain 1 below FLASH_DELTA in every palette row (tests/typeset/weapon.test.ts).
//
// The pass reads only its OverlayFrame (the Session fills it from encoded sim
// state), so a re-render, a restore or a layout change draws the same frame.
// Allocation-free per frame: last frame's rectangle is cleared, then the piece
// is copied. Module-level `const` only.

import { BOMB_ART } from '../art/weapons/bomb.ts';
import { FIST_ART } from '../art/weapons/fist.ts';
import { LAUNCHER_ART } from '../art/weapons/launcher.ts';
import { RIFLE_ART } from '../art/weapons/rifle.ts';
import { FG, FLAGS, GLYPH, ROLE, TEXEL_BYTES, type OverlayBuffer } from '../cells/buffer.ts';
import { Flag, Role } from '../cells/roles.ts';
import { LAYOUT_HINT_COLS } from '../tuning.ts';
import { Family, SHADES } from './palette.gen.ts';
import type { OverlayFrame } from './typesetter.ts';

/** One weapon at one size, compiled: h rows × w columns, row-major. */
export interface WeaponPiece {
  readonly h: number;
  readonly w: number;
  /** Glyph index (ASCII − 0x20) per cell; 0 is a blank. */
  readonly glyph: Uint8Array;
  /** fg per cell (family·4 + shade); 0 for a blank. */
  readonly fg: Uint8Array;
  /** Per column: its first row with ink (the top of the footprint). */
  readonly top: Uint8Array;
}

export interface WeaponSize {
  readonly name: 'large' | 'medium' | 'small' | 'tiny';
  /** The size's height, and the widest weapon's width at it. */
  readonly h: number;
  readonly w: number;
}

/** Glyphs painted at shade 1; every other inked glyph takes shade 3. */
const DIM = ':;#';
const SIZE_NAMES = ['large', 'medium', 'small', 'tiny'] as const;

/** One size's art (its rows a line each, stored trimmed), padded back to its widest row, centred, and compiled. */
function compile(art: string, family: number): WeaponPiece {
  const rows = art.split('\n');
  const h = rows.length;
  const w = Math.max(...rows.map((row) => row.length));
  const glyph = new Uint8Array(h * w);
  const fg = new Uint8Array(h * w);
  const top = new Uint8Array(w).fill(h);
  for (let r = 0; r < h; r++) {
    const row = rows[r] ?? '';
    const pad = w - row.length;
    if (pad & 1) throw new RangeError(`weapon art row ${r} cannot be centred in ${w} columns`);
    for (let c = 0; c < w; c++) {
      // As many blanks left of the ink as right of it.
      const ch = row[c - (pad >> 1)] ?? ' ';
      const g = ch.charCodeAt(0) - 0x20;
      if (g < 0 || g > 94) throw new RangeError(`weapon art glyph ${JSON.stringify(ch)} is not printable ASCII`);
      glyph[r * w + c] = g;
      if (g === 0) continue;
      fg[r * w + c] = family * SHADES + (DIM.includes(ch) ? 1 : SHADES - 1);
      if (r < (top[c] ?? h)) top[c] = r;
    }
  }
  return Object.freeze({ h, w, glyph, fg, top });
}

const compileAll = (art: Readonly<Record<WeaponSize['name'], string>>, family: number): readonly WeaponPiece[] => Object.freeze(SIZE_NAMES.map((s) => compile(art[s], family)));

/** The compiled pieces by weapon id (1 the rifle, 2 the launcher, 3 the fist, 4 the bomb; 0 has none) and size index (WEAPON_SIZES). */
export const WEAPON_PIECES: readonly (readonly WeaponPiece[])[] = Object.freeze([
  Object.freeze([]),
  compileAll(RIFLE_ART, Family.metal),
  compileAll(LAUNCHER_ART, Family.tech),
  compileAll(FIST_ART, Family.wood),
  compileAll(BOMB_ART, Family.stone),
]);

/** The sizes, largest first: each (height, the widest weapon's width), over every weapon's piece at it. */
export const WEAPON_SIZES: readonly WeaponSize[] = Object.freeze(
  SIZE_NAMES.map((name, i) => {
    let h = 0;
    let w = 0;
    for (const pieces of WEAPON_PIECES) {
      const p = pieces[i];
      if (p === undefined) continue;
      h = Math.max(h, p.h);
      w = Math.max(w, p.w);
    }
    return Object.freeze({ name, h, w });
  }),
);
const TINY = SIZE_NAMES.length - 1;

/** The fist's blow: at full height for 8 frames, then its recoil 2 rows down for 4. */
const BLOW = Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 0, 2, 2, 2, 2);
/**
 * Rows the art moves down, by frames since the weapon's shot, strike or throw (index sinceShot; past the end, or −1, it
 * sits WEAPON_REST rows down). By weapon id. The fist: its blow; every pose lasts more than MAX_TICKS_PER_FRAME ticks
 * of its FIST_PERIOD_TICKS (tuning.ts), so each shows on a frame of every strike. The bomb's throw is the same blow,
 * one table, its poses lasting as long within the longer BOMB_PERIOD_TICKS.
 */
export const WEAPON_KICK: readonly Uint8Array[] = Object.freeze([new Uint8Array(0), Uint8Array.of(1, 1), Uint8Array.of(2, 2, 1, 1), BLOW, BLOW]);
/** Rows the art sits down when it does not kick, by weapon id: the guns 0, at the top of their footprint; the fist and the bomb 1, so the blow can rise. */
export const WEAPON_REST: Uint8Array = Uint8Array.of(0, 0, 0, 1, 1);

/** Every weapon texel's flags. */
export const WEAPON_FLAGS = Flag.overlay;

/**
 * The size index (WEAPON_SIZES) the weapon is drawn at on a cols × rows grid, or −1 for none: the first size within
 * floor(rows / 3) rows and floor(2·cols / 5) columns; failing those, tiny while its top row lies below the aim cells
 * (rows − h > rows >> 1: 9 rows or more); never under #hint (cols < LAYOUT_HINT_COLS).
 */
export function weaponSize(cols: number, rows: number): number {
  if (cols < LAYOUT_HINT_COLS) return -1;
  const hMax = Math.floor(rows / 3);
  const wMax = Math.floor((2 * cols) / 5);
  for (let i = 0; i < WEAPON_SIZES.length; i++) {
    const s = WEAPON_SIZES[i] as WeaponSize;
    if (s.h <= hMax && s.w <= wMax) return i;
  }
  const tiny = WEAPON_SIZES[TINY] as WeaponSize;
  return rows - tiny.h > rows >> 1 && tiny.w <= wMax ? TINY : -1;
}

/** Rows a piece of height h is lowered by for `wait` ticks of the shared cooldown above its period: min(h − 2, wait), at least 0. */
const dropOf = (h: number, wait: number): number => (wait < h - 2 ? (wait > 0 ? wait : 0) : h - 2);

/**
 * The muzzle's row, where a shot leaves the drawn art (typeset/shots.ts): its top in the centre column cols >> 1,
 * rows − h + min(h − 2, f.wait) (every piece has ink at the top of its centre column; a kick, or the fist at rest,
 * blanks that cell but keeps it the art's). The bottom edge, rows, when no art is drawn: no frame, weapon 0 or no size.
 */
export function muzzleRow(cols: number, rows: number, f: Readonly<OverlayFrame> | null): number {
  if (f === null || f.weapon === 0) return rows;
  const p = WEAPON_PIECES[f.weapon]?.[weaponSize(cols, rows)];
  return p === undefined ? rows : rows - p.h + dropOf(p.h, f.wait);
}

export interface WeaponPass {
  /** Last frame's drawn rectangle: top row, left column, height, width (height 0: nothing drawn). */
  readonly drawn: Int32Array;
}

export const createWeaponPass = (): WeaponPass => ({ drawn: new Int32Array(4) });

/**
 * Clears last frame's weapon texels from `ov` and draws this frame's: the weapon `f.weapon` at weaponSize, at rows
 * rows − h.., columns (cols − w) >> 1.., kicked by WEAPON_KICK[weapon][f.sinceShot] (past its end, or −1,
 * WEAPON_REST[weapon]) and lowered by min(h − 2, f.wait). Nothing when `f` is null, f.weapon is 0 (the dev bakeoff)
 * or no size fits. Only Role.weapon texels are cleared: the aim mark and the edge marks are never touched.
 */
export function drawWeapon(wp: WeaponPass, ov: OverlayBuffer, f: Readonly<OverlayFrame> | null): void {
  const gpu = ov.gpu;
  const cols = ov.cols;
  const d = wp.drawn;
  const r1 = Math.min((d[0] ?? 0) + (d[2] ?? 0), ov.rows);
  const c1 = Math.min((d[1] ?? 0) + (d[3] ?? 0), cols);
  for (let r = d[0] ?? 0; r < r1; r++) {
    for (let c = d[1] ?? 0; c < c1; c++) {
      const o = (r * cols + c) * TEXEL_BYTES;
      if (gpu[o + ROLE] !== Role.weapon) continue;
      gpu[o + GLYPH] = 0;
      gpu[o + FG] = 0;
      gpu[o + ROLE] = Role.empty;
      gpu[o + FLAGS] = 0;
    }
  }
  d[2] = 0;
  if (f === null || f.weapon === 0) return;
  const size = weaponSize(cols, ov.rows);
  const p = WEAPON_PIECES[f.weapon]?.[size];
  if (p === undefined) return;
  const { h, w } = p;
  const kick = WEAPON_KICK[f.weapon]?.[f.sinceShot] ?? WEAPON_REST[f.weapon] ?? 0;
  const drop = dropOf(h, f.wait);
  const r0 = ov.rows - h;
  const c0 = (cols - w) >> 1;
  for (let c = 0; c < w; c++) {
    const top = p.top[c] ?? h;
    for (let r = top + drop; r < h; r++) {
      const src = r - kick - drop;
      const o = ((r0 + r) * cols + c0 + c) * TEXEL_BYTES;
      if (src >= top) {
        gpu[o + GLYPH] = p.glyph[src * w + c] ?? 0;
        gpu[o + FG] = p.fg[src * w + c] ?? 0;
      } else {
        gpu[o + GLYPH] = 0;
        gpu[o + FG] = 0;
      }
      gpu[o + ROLE] = Role.weapon;
      gpu[o + FLAGS] = WEAPON_FLAGS;
    }
  }
  d[0] = r0;
  d[1] = c0;
  d[2] = h;
  d[3] = w;
}
