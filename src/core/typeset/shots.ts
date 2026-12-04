// The shot trace and impact marks (the user's "the trace of player's shot
// should also be shown every time the player shoots"): overlay cells from the
// weapon's muzzle on screen to where each recent player shot went, drawn on
// every typeset from the OverlayFrame's ShotView (the Session's shot record,
// render/shot-record.ts fillShotView) and the ProjectileView's player shells.
//
// - World-anchored: each end point is projected afresh from the frame's pose
//   (actor-pass.ts projectPoint) to overlay column F_OCOL − frac/256 (the
//   overlay is unpanned, the scene pans by frac: render/pixel-map.ts) and row
//   F_OSR / 4, so a turn or a step after a shot moves the trace with the
//   world. A point within PLAYER_RADIUS draws nothing (projectPoint refuses
//   it). The projection is by angle, so a point beside or behind the eye lands
//   off the grid on its own side (its bearing is taken about the view's
//   centre, never wrapped past the other edge) and a line to it runs from the
//   muzzle to that edge: a trace still points where the shot went after a turn
//   of any size.
// - The muzzle: the drawn art's top in the centre column, row
//   rows − h + min(h − 2, wait) (typeset/weapon.ts muzzleRow; the bottom edge
//   with no art). Each line runs from (cols / 2, that row) to its end point,
//   clipped to the grid, sampled every half cell, one glyph a cell, never in
//   columns 0 and cols − 1 (the edge marks').
// - What draws, in order: each rifle trace (ShotKind hit, wall, far: ages 0
//   to TRACE_TICKS − 1), `'`, but a far trace's last third `.`, so it fades
//   out and leaves no mark; a streak to each of the player's shells in flight
//   within MAX_RANGE of the eye, on every frame of its flight (its `*` head is
//   a scene actor and wins its cell); then each impact within MAX_RANGE of the
//   eye, `:` over `"` at its end point (a kill's too: the record keeps the
//   point after the creature has gone).
// - Over the weapon art and the aim mark (typeset/shot-cells.ts shotKept): a
//   shot cell never covers a weapon texel but a rifle trace's first cell, the
//   muzzle cell, where `'` replaces the barrel's top (or a kick's blank top
//   cell), so a near target cannot hide that cue unless its body covers the
//   muzzle too. While the art is drawn no other shot cell takes the muzzle
//   cell, so no impact or streak replaces that `'`; and none takes the aim
//   mark's two cells, which the aim pass draws over the shots.
// - A hit's impact moves beside what blocks it (shot-cells.ts shotBlocked):
//   when a scene actor holds either of its cells (mostly the target's body, at
//   its mid-height), or the overlay keeps one (the art, the muzzle cell, the
//   aim mark), it takes the nearest columns on the same rows where neither
//   cell is blocked, left first at equal distance, within 1..cols − 2 (often
//   the creature's outline cells, which lose to the overlay); with none free
//   it stays. So on a 9-row grid, where the tiny art's top row lies right under
//   the aim mark's, a near hit whose trace is one cell under the target's
//   letter still shows its mark. A wall's or a burst's impact never moves.
//   It reads only the scene's actor flags and the overlay's own cells, which
//   no option changes.
// - Tone: role shotTrace or shotImpact, the marker family's white (shade 3,
//   the aim mark's), Flag.overlay, never reverse: at most 0.0833 in every
//   palette row (`"`), below FLASH_DELTA, so no cell the pass covers or
//   reveals can span a flash on any display.
// - Who wins (cells/buffer.ts overlayWins): every scene actor shows through
//   it, creature bodies included (R5); walls, floors and sky never do. The aim
//   mark is drawn after it, over it.
//
// A bomb's BOOM balloon (R9) is the page's, not this pass's: render/boom-look.ts
// draws it after the typeset, through project here, and lists its cells
// (Role.boom) in this frame's written list as put does, so they are cleared
// with the shot marks before the next frame's; it never takes a cell the
// overlay keeps. put itself is left as it was: the balloon's writer is its own.
//
// Allocation-free per frame: last frame's cells are cleared by index (only
// those that still hold a shot role or the balloon's, so the weapon art
// redrawn over last frame's muzzle cell stays), and doubles go through
// Float64Array slots (ShotPass.f, ActorPass.f), never as call arguments or
// results.

import { FG, FLAGS, GLYPH, ROLE, TEXEL_BYTES, type CellBuffer, type OverlayBuffer } from '../cells/buffer.ts';
import { Flag, Role } from '../cells/roles.ts';
import type { RenderYaw } from '../math/angle.ts';
import type { Caster } from '../render/caster.ts';
import { ShotKind, type Pose, type ProjectileView } from '../render/contracts.ts';
import { MAX_RANGE } from '../tuning.ts';
import { F_OCOL, F_OD, F_OSR, F_PX, F_PY, F_PZ, projectPoint, type ActorPass } from './actor-pass.ts';
import { Family, SHADES } from './palette.gen.ts';
import { shotBlocked, shotKept, type ShotKeep } from './shot-cells.ts';
import type { OverlayFrame } from './typesetter.ts';
import { muzzleRow } from './weapon.ts';

/** A trace cell `'`, a far trace's fading last third `.`, an impact's upper cell `:` and its cell `"`. */
export const SHOT_TRACE_GLYPH = "'".charCodeAt(0) - 0x20;
export const SHOT_FADE_GLYPH = '.'.charCodeAt(0) - 0x20;
export const SHOT_IMPACT_TOP_GLYPH = ':'.charCodeAt(0) - 0x20;
export const SHOT_IMPACT_GLYPH = '"'.charCodeAt(0) - 0x20;
/** Every glyph the pass writes. */
export const SHOT_GLYPHS: readonly number[] = Object.freeze([SHOT_TRACE_GLYPH, SHOT_FADE_GLYPH, SHOT_IMPACT_TOP_GLYPH, SHOT_IMPACT_GLYPH]);
/** The marker family's brightest shade (the aim mark's). */
export const SHOT_FG = Family.marker * SHADES + SHADES - 1;
export const SHOT_FLAGS = Flag.overlay;

// ShotPass.f: a line's end points (cells), x0, y0, x1, y1; project() puts a point's overlay position in x1, y1.
const S_X0 = 0;
const S_Y0 = 1;
export const S_X1 = 2;
export const S_Y1 = 3;

export interface ShotPass extends ShotKeep {
  /** The overlay texel indices written this frame (n of them), cleared before the next frame's. */
  readonly written: Int32Array;
  n: number;
  /** A line's end points, in cells: x0, y0, x1, y1. */
  readonly f: Float64Array;
  /** This frame's muzzle cell's texel index while the art is drawn, −1 with none (shot-cells.ts). */
  muzzle: number;
  /** 1 when this frame draws the aim mark (OverlayFrame.aim), so its cells are kept. */
  mark: number;
}

/** The pass for a cols × rows overlay (the typesetter builds one per layout). */
export const createShotPass = (cols: number, rows: number): ShotPass => ({ written: new Int32Array(cols * rows), n: 0, f: new Float64Array(4), muzzle: -1, mark: 0 });

/**
 * Writes one shot texel at (c, r): never in the edge columns or off the grid, and never on a cell the overlay keeps (the
 * art, the muzzle cell, the aim mark: shot-cells.ts shotKept) but with `first` 1, a rifle trace's first cell, the muzzle cell.
 */
function put(sp: ShotPass, ov: OverlayBuffer, c: number, r: number, glyph: number, role: number, first: number): void {
  if (c < 1 || c > ov.cols - 2 || r < 0 || r >= ov.rows) return;
  if (first === 0 && shotKept(ov, sp, c, r)) return;
  const i = r * ov.cols + c;
  const o = i * TEXEL_BYTES;
  const gpu = ov.gpu;
  const was = gpu[o + ROLE];
  if (was !== Role.shotTrace && was !== Role.shotImpact) sp.written[sp.n++] = i;
  gpu[o + GLYPH] = glyph;
  gpu[o + FG] = SHOT_FG;
  gpu[o + ROLE] = role;
  gpu[o + FLAGS] = SHOT_FLAGS;
}

/**
 * The line from (f[S_X0], f[S_Y0]) to (f[S_X1], f[S_Y1]) of sp.f, clipped to the grid (its near end, the muzzle, is
 * inside it or on its bottom edge), one cell per half-cell sample: `'`, or `.` past two thirds of it when `fade` is 1.
 * With `muzzle` 1 its first cell may take the muzzle cell, over the weapon art (a rifle trace's); a streak's may not.
 */
function line(sp: ShotPass, ov: OverlayBuffer, fade: number, muzzle: number): void {
  const f = sp.f;
  const x0 = f[S_X0] ?? 0;
  const y0 = f[S_Y0] ?? 0;
  const dx = (f[S_X1] ?? 0) - x0;
  const dy = (f[S_Y1] ?? 0) - y0;
  let t1 = 1;
  if (dx > 0) {
    const t = (ov.cols - x0) / dx;
    if (t < t1) t1 = t;
  } else if (dx < 0) {
    const t = -x0 / dx;
    if (t < t1) t1 = t;
  }
  if (dy > 0) {
    const t = (ov.rows - y0) / dy;
    if (t < t1) t1 = t;
  } else if (dy < 0) {
    const t = -y0 / dy;
    if (t < t1) t1 = t;
  }
  if (!(t1 > 0)) return;
  const ax = dx * t1 < 0 ? -dx * t1 : dx * t1;
  const ay = dy * t1 < 0 ? -dy * t1 : dy * t1;
  const steps = Math.ceil(2 * (ax > ay ? ax : ay));
  let lc = -1;
  let lr = -1;
  for (let s = 0; s <= steps; s++) {
    const t = steps === 0 ? 0 : (s / steps) * t1;
    const c = Math.floor(x0 + t * dx);
    const r = Math.floor(y0 + t * dy);
    if (c === lc && r === lr) continue;
    lc = c;
    lr = r;
    put(sp, ov, c, r, fade === 1 && 3 * s > 2 * steps ? SHOT_FADE_GLYPH : SHOT_TRACE_GLYPH, Role.shotTrace, muzzle === 1 && s === 0 ? 1 : 0);
  }
}

/**
 * Projects the world point (x, y, z) already in ap.f's F_PX..F_PZ, and puts its overlay position in sp.f's
 * S_X1, S_Y1 (and its distance in ap.f's F_OD). False when it is within PLAYER_RADIUS.
 */
export function project(sp: ShotPass, ap: ActorPass, c: Caster, pose: Pose, ry: RenderYaw, cols: number): boolean {
  if (!projectPoint(ap, c, pose, ry.col0)) return false;
  const af = ap.f;
  const M = c.proj.M;
  // Its bearing past the view's centre, in (−M/2, M/2] columns: projectPoint wraps it about column 0, which would put a
  // point 180° − fov/2 to 180° right of the centre past the left edge.
  let off = (af[F_OCOL] ?? 0) - ry.frac / 256 - cols / 2;
  if (off > M / 2) off -= M;
  else if (off <= -M / 2) off += M;
  sp.f[S_X1] = cols / 2 + off;
  sp.f[S_Y1] = (af[F_OSR] ?? 0) / 4;
  return true;
}

/** The nearest column to `ec` within 1..cols − 2 where neither (c, er − 1) nor (c, er) is blocked (shot-cells.ts shotBlocked), left first; `ec` when none. */
function beside(sp: ShotPass, ov: OverlayBuffer, scene: CellBuffer, ec: number, er: number): number {
  const cols = ov.cols;
  for (let dc = 1; dc < cols; dc++) {
    const l = ec - dc;
    if (l >= 1 && l <= cols - 2 && !shotBlocked(scene, ov, sp, l, er - 1) && !shotBlocked(scene, ov, sp, l, er)) return l;
    const r = ec + dc;
    if (r >= 1 && r <= cols - 2 && !shotBlocked(scene, ov, sp, r, er - 1) && !shotBlocked(scene, ov, sp, r, er)) return r;
  }
  return ec;
}

/**
 * Clears last frame's shot cells from `ov` and draws this frame's (see the header): the traces and impacts of
 * view.shots and a streak to each of `pv`'s player shells, from this frame's `pose` and `ry` (the frame's cast, `c`;
 * `ap` is the actor pass that has just resolved `scene`, the frame's scene cells, whose projection scratch it reuses).
 * Nothing is drawn without a view. Runs after the weapon pass (the muzzle row is its art's) and before the aim mark.
 */
export function drawShots(sp: ShotPass, ap: ActorPass, c: Caster, pose: Pose, ry: RenderYaw, pv: ProjectileView, view: Readonly<OverlayFrame> | null, ov: OverlayBuffer, scene: CellBuffer): void {
  const gpu = ov.gpu;
  for (let k = 0; k < sp.n; k++) {
    const o = (sp.written[k] ?? 0) * TEXEL_BYTES;
    const role = gpu[o + ROLE];
    if (role !== Role.shotTrace && role !== Role.shotImpact && role !== Role.boom) continue;
    gpu[o + GLYPH] = 0;
    gpu[o + FG] = 0;
    gpu[o + ROLE] = Role.empty;
    gpu[o + FLAGS] = 0;
  }
  sp.n = 0;
  if (view === null) return;
  const cols = ov.cols;
  const rows = ov.rows;
  const m = muzzleRow(cols, rows, view);
  sp.muzzle = m < rows ? m * cols + (cols >> 1) : -1;
  sp.mark = view.aim === 1 ? 1 : 0;
  const f = sp.f;
  const af = ap.f;
  const v = view.shots;
  // The rifle traces, oldest first, so a newer one is drawn over an older one.
  for (let k = 0; k < v.count; k++) {
    const kind = v.kind[k] ?? 0;
    if (kind !== ShotKind.hit && kind !== ShotKind.wall && kind !== ShotKind.far) continue;
    af[F_PX] = v.x[k] ?? 0;
    af[F_PY] = v.y[k] ?? 0;
    af[F_PZ] = v.z[k] ?? 0;
    if (!project(sp, ap, c, pose, ry, cols)) continue;
    f[S_X0] = cols / 2;
    f[S_Y0] = m;
    line(sp, ov, kind === ShotKind.far ? 1 : 0, 1);
  }
  // The launcher's streaks: to each of the player's shells in flight.
  for (let k = 0; k < pv.count; k++) {
    if (pv.fromPlayer[k] !== 1 || (pv.entity[k] ?? 0) === 0) continue;
    af[F_PX] = pv.x[k] ?? 0;
    af[F_PY] = pv.y[k] ?? 0;
    af[F_PZ] = pv.z[k] ?? 0;
    if (!project(sp, ap, c, pose, ry, cols) || !((af[F_OD] ?? 0) <= MAX_RANGE)) continue;
    f[S_X0] = cols / 2;
    f[S_Y0] = m;
    line(sp, ov, 0, 0);
  }
  // The impact marks, over the traces (a bomb's BOOM balloon is the page's: render/boom-look.ts).
  for (let k = 0; k < v.count; k++) {
    const kind = v.kind[k] ?? 0;
    if (kind !== ShotKind.impact && kind !== ShotKind.hitImpact) continue;
    af[F_PX] = v.x[k] ?? 0;
    af[F_PY] = v.y[k] ?? 0;
    af[F_PZ] = v.z[k] ?? 0;
    if (!project(sp, ap, c, pose, ry, cols) || !((af[F_OD] ?? 0) <= MAX_RANGE)) continue;
    let ec = Math.floor(f[S_X1] ?? 0);
    const er = Math.floor(f[S_Y1] ?? 0);
    if (kind === ShotKind.hitImpact && (shotBlocked(scene, ov, sp, ec, er - 1) || shotBlocked(scene, ov, sp, ec, er))) ec = beside(sp, ov, scene, ec, er);
    put(sp, ov, ec, er - 1, SHOT_IMPACT_TOP_GLYPH, Role.shotImpact, 0);
    put(sp, ov, ec, er, SHOT_IMPACT_GLYPH, Role.shotImpact, 0);
  }
}
