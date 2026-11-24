// The aim mark: two overlay cells either side of the aim point, the exact
// centre of the 3D view, where every shot goes (render/projection.ts: the
// yaw's bearing at column cols/2, the horizon at row rows/2).
//
// - Cells: row (rows − 1) >> 1, columns ((cols − 1) >> 1) − 1 and
//   (cols >> 1) + 1, each only inside 1..cols − 2 (the edge-mark columns stay
//   free). The aim cells, columns (cols − 1) >> 1..cols >> 1 by rows
//   (rows − 1) >> 1..rows >> 1, stay free too, so a creature at the aim
//   point stays readable and a straight shot (column cols >> 1) never meets the
//   mark.
// - Glyphs: `-` on a grid with an odd row count (its ink sits half a font
//   pixel above the horizon, the aim row's middle), `_` on an even one (the
//   bottom edge of the upper aim row, just above the horizon). Original, shared
//   ASCII: neither the lock-on marker's `> <` nor the wall shading's `+`.
// - Tone: Role.aim, the marker family's white (fg shade 3), Flag.overlay, never
//   reverse. An overlay cell's non-ink pixels are black (gl/shader.ts), so the
//   mark reads on any background and in mono; at most 0.0694 in every palette
//   row, below FLASH_DELTA.
// - Who wins (cells/buffer.ts overlayWins): the composite's one exception to
//   R5 lets the mark beat a creature body as well as walls, floors and sky, so
//   it stays on screen whatever passes behind it. A creature's letter, a
//   warning, a projectile head or trail, the lock-on marker and a pickup still
//   show through it.
//
// It reads no sim value, so it is drawn alive or dead, paused or behind the
// dialog, and after every setOptions, setLayout and restore; only the dev
// bakeoff (OverlayFrame.aim 0: its own `> <` reticle stands in) and
// textScreen() hide it. Static and option-invariant; allocation-free.

import { FG, FLAGS, GLYPH, ROLE, TEXEL_BYTES, type OverlayBuffer } from '../cells/buffer.ts';
import { Flag, Role } from '../cells/roles.ts';
import { Family, SHADES } from './palette.gen.ts';
import type { OverlayFrame } from './typesetter.ts';

/** The mark's glyph on a grid with an odd row count, `-`, and an even one, `_`. */
export const AIM_GLYPH_ODD = '-'.charCodeAt(0) - 0x20;
export const AIM_GLYPH_EVEN = '_'.charCodeAt(0) - 0x20;
/** The marker family's brightest shade. */
export const AIM_FG = Family.marker * SHADES + SHADES - 1;
export const AIM_FLAGS = Flag.overlay;

/** The mark's cells on a cols × rows grid, [column, row], left first (those inside columns 1..cols − 2). Allocates: not for the frame path. */
export function aimMarkCells(cols: number, rows: number): [number, number][] {
  const row = (rows - 1) >> 1;
  return [((cols - 1) >> 1) - 1, (cols >> 1) + 1].filter((c) => c >= 1 && c <= cols - 2).map((c) => [c, row]);
}

/** Whether (c, r) is one of the mark's cells on a cols × rows grid (aimMarkCells), allocation-free for the frame path. */
export function isAimMarkCell(cols: number, rows: number, c: number, r: number): boolean {
  return r === (rows - 1) >> 1 && (c === ((cols - 1) >> 1) - 1 || c === (cols >> 1) + 1) && c >= 1 && c <= cols - 2;
}

/** Writes (on) or clears (off, only a texel of the mark's own role) one arm at column `col`. */
function arm(ov: OverlayBuffer, col: number, row: number, on: boolean, glyph: number): void {
  if (col < 1 || col > ov.cols - 2) return;
  const gpu = ov.gpu;
  const o = (row * ov.cols + col) * TEXEL_BYTES;
  if (on) {
    gpu[o + GLYPH] = glyph;
    gpu[o + FG] = AIM_FG;
    gpu[o + ROLE] = Role.aim;
    gpu[o + FLAGS] = AIM_FLAGS;
  } else if (gpu[o + ROLE] === Role.aim) {
    gpu[o + GLYPH] = 0;
    gpu[o + FG] = 0;
    gpu[o + ROLE] = Role.empty;
    gpu[o + FLAGS] = 0;
  }
}

/** Draws the mark into `ov` when view.aim is 1; otherwise clears it. Over whatever the earlier overlay passes wrote there. */
export function drawAim(ov: OverlayBuffer, view: Readonly<OverlayFrame> | null): void {
  const { cols, rows } = ov;
  const row = (rows - 1) >> 1;
  const on = view !== null && view.aim === 1;
  const glyph = (rows & 1) === 1 ? AIM_GLYPH_ODD : AIM_GLYPH_EVEN;
  arm(ov, ((cols - 1) >> 1) - 1, row, on, glyph);
  arm(ov, (cols >> 1) + 1, row, on, glyph);
}
