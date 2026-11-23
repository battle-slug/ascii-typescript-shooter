// The Stage 1 debug edge mark (plan: "Actor channel", Hitscan warning
// lifecycle; "Cell buffer contract": the OverlayBuffer holds debug edge marks).
// #4's bearing ring replaces it later.
//
// A hitscan warning whose attacker letter is not drawn in a visible column —
// off-grid (behind the player, beside the view, above or below it, or hidden),
// in the left spare column, or in the partial pan column: column 0 or the
// right spare column N, whichever the sub-cell pan shows half of or less —
// gets one overlay cell at the screen edge on the side of the attacker's
// bearing: `<` in column 0 or `>` in column cols − 1, in the marker role
// (ROLE_RULES.marker owns `< >`, so the R3 lint holds) at the marker family's
// brightest shade, flagged overlay | debug. Its row is its warn slot's
// (edgeMarkRow), so a slot keeps one row for the warning's whole life and
// up to WARN_MAX marks never share a cell. The overlay never pans, so the
// mark does not either; the layer composite (cells/buffer.ts overlayWins)
// lets an actor in the scene cell beneath show through.
//
// It runs after the actor pass every typeset, in every build: the mark is
// frame content (goldens, copy text and the flash checker read the overlay).
// A warning's mark is drawn from the typeset of its grant tick to the last
// typeset before its cancel or shot, because ActorView.warn follows the sim.
// Allocation-free: last frame's marks are cleared by index.

import { FG, FLAGS, Flag, GLYPH, overlayIndex, ROLE, TEXEL_BYTES, type OverlayBuffer } from '../cells/buffer.ts';
import { Role } from '../cells/roles.ts';
import type { RenderYaw } from '../math/angle.ts';
import type { Caster } from '../render/caster.ts';
import type { ActorView, Pose } from '../render/contracts.ts';
import { WARN_MAX } from '../tuning.ts';
import type { ActorPass } from './actor-pass.ts';
import { Family, SHADES } from './palette.gen.ts';

export const EDGE_MARK_LEFT = '<'.charCodeAt(0) - 0x20;
export const EDGE_MARK_RIGHT = '>'.charCodeAt(0) - 0x20;
/** The marker family's brightest shade. */
export const EDGE_MARK_FG = Family.marker * SHADES + SHADES - 1;
export const EDGE_MARK_FLAGS = Flag.overlay | Flag.debug;

/** The overlay row of warn slot `slot`'s mark: the slots stacked around the middle row, clamped to the grid. */
export function edgeMarkRow(rows: number, slot: number): number {
  const r = ((rows - WARN_MAX) >> 1) + slot;
  return r < 0 ? 0 : r >= rows ? rows - 1 : r;
}

export interface EdgeMarks {
  /** Overlay texel indices written last frame (cleared before this frame's). */
  readonly written: Int32Array;
  n: number;
}

export const createEdgeMarks = (): EdgeMarks => ({ written: new Int32Array(WARN_MAX), n: 0 });

/**
 * Whether entity ent's warning letter holds a visible scene cell: logical
 * columns 1..N−2, column 0 while the pan cuts less than half of it off
 * (frac < 128), column N−1 always, and column N once the pan shows more than
 * half of it (frac > 128). The pan shows cellW − panPx of column 0 and panPx
 * of column N (render/pixel-map.ts), panPx ≈ frac · cellW / 256.
 */
function letterOnGrid(ap: ActorPass, ent: number, frac: number): boolean {
  const cb = ap.claims;
  const stride = ap.stride;
  for (let k = 0; k < cb.n; k++) {
    const i = cb.touched[k] ?? 0;
    if (cb.ent[i] !== ent || cb.role[i] !== Role.creatureLetter) continue;
    const col = (i % stride) - 1;
    if (col > 0 ? col < ap.N || (col === ap.N && frac > 128) : col === 0 && frac < 128) return true;
  }
  return false;
}

/**
 * Clears last frame's marks and writes this frame's into `ov` (cols = c.proj.N),
 * after actorPass resolved the claims in `ap` for the same frame.
 */
export function drawEdgeMarks(em: EdgeMarks, ap: ActorPass, c: Caster, pose: Pose, ry: RenderYaw, actors: ActorView, ov: OverlayBuffer): void {
  const gpu = ov.gpu;
  const cells = ov.cols * ov.rows;
  for (let k = 0; k < em.n; k++) {
    const i = em.written[k] ?? 0;
    if (i >= cells) continue;
    const o = i * TEXEL_BYTES;
    gpu[o + GLYPH] = 0;
    gpu[o + FG] = 0;
    gpu[o + ROLE] = Role.empty;
    gpu[o + FLAGS] = 0;
  }
  em.n = 0;
  const p = c.proj;
  const n2 = 2 * p.M;
  // The ray nearest the screen centre (ray g's centre is at bearing (2g + 1)·64 in 1/256 column).
  const centre256 = ry.colLeft256 + p.N * 128;
  const gc = ((Math.round((centre256 - 64) / 128) % n2) + n2) % n2;
  const cx = p.dir[2 * gc] ?? 1;
  const cy = p.dir[2 * gc + 1] ?? 0;
  for (let k = 0; k < actors.count && em.n < WARN_MAX; k++) {
    if (actors.warn[k] !== 1) continue;
    const ent = actors.entity[k] ?? 0;
    if (ent === 0 || letterOnGrid(ap, ent, ry.frac)) continue;
    // The side of the attacker's bearing, from the cross product with the
    // view direction (bearings grow to screen-right); dead behind goes left.
    const dx = (actors.x[k] ?? 0) - pose.x;
    const dy = (actors.y[k] ?? 0) - pose.y;
    const cross = cx * dy - cy * dx;
    const right = cross > 0 || (cross === 0 && cx * dx + cy * dy > 0);
    const col = right ? ov.cols - 1 : 0;
    const row = edgeMarkRow(ov.rows, actors.warnSlot[k] ?? 0);
    const i = overlayIndex(ov.cols, col, row);
    const o = i * TEXEL_BYTES;
    gpu[o + GLYPH] = right ? EDGE_MARK_RIGHT : EDGE_MARK_LEFT;
    gpu[o + FG] = EDGE_MARK_FG;
    gpu[o + ROLE] = Role.marker;
    gpu[o + FLAGS] = EDGE_MARK_FLAGS;
    em.written[em.n++] = i;
  }
}
