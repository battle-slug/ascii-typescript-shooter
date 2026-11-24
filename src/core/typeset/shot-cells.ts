// Which overlay cells a shot mark may take (typeset/shots.ts): the one
// definition behind the user's "the trace of player's shot should also be
// shown every time the player shoots" on every grid that draws the weapon,
// the 9-row grids too, where the tiny art's top row lies right under the aim
// mark's row (typeset/weapon.ts weaponSize; typeset/aim.ts).
//
// - The overlay keeps three kinds of cell from every shot texel but a rifle
//   trace's own first cell, the muzzle cell (requirement R5a: a shot covers
//   the weapon art only there; shotKept):
//   - a weapon texel (the weapon pass runs before the shots);
//   - the muzzle cell while the art is drawn, whatever holds it by then (the
//     art, or that trace's `'`), so no impact or streak replaces the trace's
//     first cell there;
//   - the aim mark's two cells while the mark is drawn (the aim pass runs
//     after the shots, over them).
// - A hit's impact may not take a cell a scene actor holds (mostly the
//   target's body) or a cell the overlay keeps (shotBlocked). When either of
//   its two cells is blocked it moves to the nearest column where neither is
//   (shots.ts beside); the condition that moves it and beside() both ask
//   shotBlocked, so on a 9-row grid a near hit's mark never lands under the
//   aim mark or on the art, where nothing of it would show. A wall's or a
//   burst's impact keeps its column, where the shot struck; there the kept
//   cells only refuse its texels.
//
// It reads the scene's actor flags and the overlay's roles, never an option
// bit, so the overlay stays option-invariant. Allocation-free.

import { cellIndex, FLAGS, ROLE, TEXEL_BYTES, type CellBuffer, type OverlayBuffer } from '../cells/buffer.ts';
import { Flag, Role } from '../cells/roles.ts';
import { isAimMarkCell } from './aim.ts';

/** What the shot pass knows of this frame's overlay: the muzzle cell's texel index while the art is drawn (−1 with none), and 1 when the aim mark is drawn. */
export interface ShotKeep {
  readonly muzzle: number;
  readonly mark: number;
}

/** Whether scene cell (c, r) of a cols × rows logical window holds an actor (false off the window). */
export function sceneActorAt(scene: CellBuffer, cols: number, rows: number, c: number, r: number): boolean {
  if (c < 0 || c >= cols || r < 0 || r >= rows) return false;
  return ((scene.gpu[cellIndex(cols + 2, c, r) * TEXEL_BYTES + FLAGS] ?? 0) & Flag.actor) !== 0;
}

/**
 * Whether the overlay keeps (c, r) from every shot texel but a rifle trace's first cell: a weapon texel, the muzzle cell
 * while the art is drawn, or one of the aim mark's cells while the mark is drawn. False off the grid.
 */
export function shotKept(ov: OverlayBuffer, keep: ShotKeep, c: number, r: number): boolean {
  const { cols, rows } = ov;
  if (c < 0 || c >= cols || r < 0 || r >= rows) return false;
  const i = r * cols + c;
  return ov.gpu[i * TEXEL_BYTES + ROLE] === Role.weapon || i === keep.muzzle || (keep.mark === 1 && isAimMarkCell(cols, rows, c, r));
}

/** Whether a hit's impact may not take (c, r), so moves beside it: a scene actor holds it, or the overlay keeps it. False off the grid. */
export function shotBlocked(scene: CellBuffer, ov: OverlayBuffer, keep: ShotKeep, c: number, r: number): boolean {
  return sceneActorAt(scene, ov.cols, ov.rows, c, r) || shotKept(ov, keep, c, r);
}
