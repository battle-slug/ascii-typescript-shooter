// The BOOM balloon (R9, at the user's request of 2026-12-03: "when thrown it explodes when hits the floor, and then it
// draws a baloon saying BOOM"): a page-only pass after the typeset, beside the door look, so its art and its drawing stay
// out of the library (tools/size.ts rule 5). session.ts render() runs it on the frame's overlay after typesetFrame.
//
// - Each ShotView row of kind boom (render/shot-record.ts: ages 0 to BOOM_TICKS − 1 from the burst, 1 s) draws
//   art/balloon.ts in the overlay by the shot pass's rules (typeset/shots.ts put): never in the edge columns, never
//   over the weapon art, its muzzle cell or the aim mark (shot-cells.ts shotKept), and each cell listed once in the shot
//   pass's written list, so the shot pass clears it with the shot marks before the next frame's. Scene actors win over
//   it, as over every overlay cell; architecture never does, so it shows through walls, as a sound carries. A burst
//   beyond MAX_RANGE of the eye draws none, as its impact mark draws none. Its writer is its own rather than put:
//   widening put to take the balloon (a colour, its role) moved when the frame path's code reaches its optimised tier,
//   as tools/alloc-check.ts's layout-change case measured, so put keeps its bytes.
// - Its tail's tip (the bottom row's last glyph, column BALLOON_TIP) lies on the point a cell over the burst, above a
//   creature's head, and the whole balloon is kept inside the grid: at the edge on the side of a burst out of view.
// - It is kept in the rows over the aim mark's row, (rows − 1) >> 1, so over the weapon's footprint too (its top row is
//   below the aim cells at every size, typeset/weapon.ts weaponSize): no kept cell takes one of its cells. A burst that
//   projects lower (thrown down from a ledge) gets its balloon just over that row, its tail down towards the burst.
//   Only a grid of fewer than 13 rows (twice its 6, and the aim mark's) has no room for it there: it stands at the top,
//   and where it meets the aim mark or the art those keep their cells.
// - A point-blank burst, within PLAYER_RADIUS of the eye, where project() draws nothing (a bomb thrown at the wall or
//   the shut door the player stands against drops at its foot, a fifth of a cell out): the top centre, its tail down,
//   as for any near burst. Its floor mark is below the view's bottom edge, as the floor at one's feet is.
// - `.`, `-`, `'` and its blanks are the marker white, the rest fresh splatter's orange: every cell under the flash
//   step in every palette row, so it cannot flash, and reducedFlash, reducedMotion and mono draw it the same (it has
//   no light, no shake and no motion of its own, and reads by shape).
//
// Allocation-free per frame: the art is walked as its string, and the point's doubles go through the passes'
// Float64Array slots (ActorPass.f, ShotPass.f), as the shot pass's do.

import { BALLOON_ART } from '../art/balloon.ts';
import { FG, FLAGS, GLYPH, ROLE, TEXEL_BYTES, type OverlayBuffer } from '../cells/buffer.ts';
import { Role } from '../cells/roles.ts';
import type { RenderYaw } from '../math/angle.ts';
import { MAX_RANGE } from '../tuning.ts';
import { F_OD, F_PX, F_PY, F_PZ, type ActorPass } from '../typeset/actor-pass.ts';
import { Family, SHADES } from '../typeset/palette.gen.ts';
import { shotKept } from '../typeset/shot-cells.ts';
import { project, S_X1, S_Y1, SHOT_FG, SHOT_FLAGS, type ShotPass } from '../typeset/shots.ts';
import type { Caster } from './caster.ts';
import { ShotKind, type Pose, type ShotView } from './contracts.ts';

const BALLOON_ROWS = BALLOON_ART.split('\n');
const BALLOON_H = BALLOON_ROWS.length;
const BALLOON_W = Math.max(...BALLOON_ROWS.map((row) => row.length));
const BALLOON_TIP = (BALLOON_ROWS[BALLOON_H - 1] ?? '').length - 1;
/** Fresh splatter's orange, the splatter family's brightest shade: the word's, the sides' and the tail's. */
export const BOOM_FG = Family.splatter * SHADES + SHADES - 1;

/**
 * Writes one balloon texel at (c, r) by the shot pass's rules (typeset/shots.ts put): never in the edge columns or off
 * the grid, never on a cell the overlay keeps (shot-cells.ts shotKept), and listed once in sp.written, unless a shot
 * mark or a balloon took the cell this frame and listed it already, so the shot pass clears it before the next frame's.
 */
function putBoom(sp: ShotPass, ov: OverlayBuffer, c: number, r: number, glyph: number, fg: number): void {
  if (c < 1 || c > ov.cols - 2 || r < 0 || r >= ov.rows) return;
  if (shotKept(ov, sp, c, r)) return;
  const i = r * ov.cols + c;
  const o = i * TEXEL_BYTES;
  const gpu = ov.gpu;
  const was = gpu[o + ROLE];
  if (was !== Role.shotTrace && was !== Role.shotImpact && was !== Role.boom) sp.written[sp.n++] = i;
  gpu[o + GLYPH] = glyph;
  gpu[o + FG] = fg;
  gpu[o + ROLE] = Role.boom;
  gpu[o + FLAGS] = SHOT_FLAGS;
}

/**
 * Draws each burst's BOOM balloon of `v` in `ov`, a cell over its point (see the header), from this frame's `pose` and
 * `ry` (its cast, `c`). `sp` is the shot pass that drew this frame's shots (its kept cells, its written list) and `ap`
 * the actor pass whose projection scratch it reuses. Allocates nothing.
 */
export function drawBooms(sp: ShotPass, ap: ActorPass, c: Caster, pose: Pose, ry: RenderYaw, v: ShotView, ov: OverlayBuffer): void {
  const af = ap.f;
  const f = sp.f;
  for (let k = 0; k < v.count; k++) {
    if (v.kind[k] !== ShotKind.boom) continue;
    af[F_PX] = v.x[k] ?? 0;
    af[F_PY] = v.y[k] ?? 0;
    af[F_PZ] = (v.z[k] ?? 0) + 1;
    if (!project(sp, ap, c, pose, ry, ov.cols)) {
      f[S_X1] = ov.cols >> 1;
      f[S_Y1] = 0;
    } else if (!((af[F_OD] ?? 0) <= MAX_RANGE)) continue;
    const c0 = Math.max(1, Math.min(ov.cols - 1 - BALLOON_W, Math.round(f[S_X1] ?? 0) - BALLOON_TIP));
    let r = Math.max(0, Math.min(((ov.rows - 1) >> 1) - BALLOON_H, Math.floor(f[S_Y1] ?? 0) - BALLOON_H + 1));
    let col = c0 - 1;
    let ink = 0;
    // Each row's cells from its first glyph on are the balloon's, its blanks drawn blank.
    for (let i = 0; i < BALLOON_ART.length; i++) {
      const ch = BALLOON_ART.charCodeAt(i);
      col++;
      if (ch === 10) {
        r++;
        col = c0 - 1;
        ink = 0;
      } else if ((ink |= ch - 32) !== 0) putBoom(sp, ov, col, r, ch - 32, ch === 46 || ch === 45 || ch === 39 || ch === 32 ? SHOT_FG : BOOM_FG);
    }
  }
}
