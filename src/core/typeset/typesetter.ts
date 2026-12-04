// The Stage 1 typesetter (plan: "Typesetter passes"). Stage 1 sends every
// surface cell to the tone path; the actor pass runs after the surfaces.
//
//   0. Light (typeset/light.ts): SampleBuffer.light for every sample, static
//      light, fog and the frame's LightEvents; per sample, or per cell while
//      the degrade.cellLight lever is engaged.
//   2. Tone (typeset/tone.ts): a cell's mean light over its 8 samples (2 rays ×
//      4 sample rows) picks its family's ladder step, a glyph and a shade.
//   6. Colour: the family is the surface most of its samples see (walls stone,
//      floors floor, ceilings ceiling; ties go to the wall, then the floor), so
//      fg = family·4 + the step's shade.
//   7–8. Claims and composite (typeset/actor-pass.ts): the ActorView's
//      creatures (warnings in reverse video), the projectiles (heads and
//      trails) and the pickups claim their cells through claim(), crowd
//      letters spread, outlines are drawn, and the claimed texels replace the
//      surface result. The creatures' size latch moves only on the frame
//      ticks of a size epoch, so the frame's tick is passed on. A dev-only
//      ProbeView (the font-trial harness) claims its glyphs there too, and
//      blanks the view outside its reveal.
//   Overlay, with an OverlayBuffer, in order: with an OverlayFrame, the
//      selected weapon (typeset/weapon.ts), the shot traces and impact marks
//      (typeset/shots.ts) and the aim mark (typeset/aim.ts), each over the
//      last; then the Stage 1 debug edge marks of the warnings whose letter is
//      off-grid or in a spare column (typeset/edge-mark.ts). Each pass clears
//      only its own texels, so none displaces another's.
// The spare columns are written too. A cell no span covers is an empty space.
// Allocation-free per frame: buf.meta is rewritten in place (cells/buffer.ts setFrameMeta).
// typeset/* never imports sim/* or render/caster.ts values (the R21 library build).

import { setFrameMeta, writeCell, type CellBuffer, type OverlayBuffer } from '../cells/buffer.ts';
import { Role } from '../cells/roles.ts';
import type { RenderYaw } from '../math/angle.ts';
import { leverActive } from '../options.ts';
import type { Caster } from '../render/caster.ts';
import { BEYOND, createPickupView, createProjectileView, MAX_ACTORS, SpanKind, type ActorView, type HurtView, type PickupView, type Pose, type ProbeView, type ProjectileView, type ShotView, type WorldGrid } from '../render/contracts.ts';
import type { LightEvent } from '../sim/lights.ts';
import { actorPass, createActorPass, NO_PROBES, type ActorPass } from './actor-pass.ts';
import { drawAim } from './aim.ts';
import { createEdgeMarks, drawEdgeMarks, type EdgeMarks } from './edge-mark.ts';
import { createLightPass, lightFrame, type LightPass } from './light.ts';
import { Family } from './palette.gen.ts';
import { createShotPass, drawShots, type ShotPass } from './shots.ts';
import { TONE_FG, TONE_GLYPH } from './tone.ts';
import { createWeaponPass, drawWeapon, type WeaponPass } from './weapon.ts';
import { MAX_PROJECTILES } from '../tuning.ts';

const LEVELS = 256;
/** No projectiles or pickups (callers that draw only creatures). */
const NO_PROJECTILES: ProjectileView = createProjectileView(0);
const NO_PICKUPS: PickupView = createPickupView(0);

export interface Typesetter {
  readonly light: LightPass;
  /** The claim buffer, footprint scratch and the crowd's sticky offsets (render state). */
  readonly actors: ActorPass;
  /** The overlay cells the edge marks wrote last frame. */
  readonly edge: EdgeMarks;
  /** The overlay rectangle the weapon art covered last frame. */
  readonly weapon: WeaponPass;
  /** The overlay cells the shot traces and impact marks wrote last frame, and the page's BOOM balloons (render/boom-look.ts). */
  readonly shots: ShotPass;
}

/**
 * The overlay passes' input for one typeset, filled by the Session from sim state that is already encoded (the
 * selected weapon, the shared fire cooldown, the muzzle count, the strike bit) and from its shot record (in the
 * snapshot), so a re-render or a restore draws the same frame:
 * - weapon: the selected weapon, 1 the rifle, 2 the launcher, 3 the fist or 4 the bomb; 0 draws none (the dev bakeoff);
 * - sinceShot: frames since the weapon's own shot, strike or throw, the kick's index (typeset/weapon.ts WEAPON_KICK); −1
 *   for none (the weapon at rest, WEAPON_REST);
 * - wait: ticks of the shared fire cooldown above the selected weapon's period (lowered by up to h − 2 rows);
 * - aim: 1 draws the aim mark (typeset/aim.ts); 0 in the dev bakeoff, whose reticle stands in;
 * - shots: the player's recent shots for this typeset (render/shot-record.ts fillShotView), which the shot pass
 *   draws (typeset/shots.ts) with the frame's player shells.
 */
export interface OverlayFrame {
  weapon: 0 | 1 | 2 | 3 | 4;
  sinceShot: number;
  wait: number;
  aim: 0 | 1;
  readonly shots: ShotView;
}

/** The rows of the views a typesetter draws (ActorView, ProjectileView, PickupView capacities). */
export interface ViewCapacities {
  readonly actors: number;
  readonly projectiles: number;
  readonly pickups: number;
}

/**
 * The typesetter's per-layout state, sized for the caster's rays and cells and
 * for views of `caps` rows (at least MAX_ACTORS creatures and pickups and
 * MAX_PROJECTILES projectiles), so no frame grows it.
 */
export const createTypesetter = (c: Caster, caps?: ViewCapacities): Typesetter => ({
  light: createLightPass(c.samples.rays),
  actors: createActorPass(c.proj.N, c.proj.rows, Math.max(MAX_ACTORS, caps?.actors ?? 0), Math.max(MAX_PROJECTILES, caps?.projectiles ?? 0), Math.max(MAX_ACTORS, caps?.pickups ?? 0)),
  edge: createEdgeMarks(),
  weapon: createWeaponPass(),
  shots: createShotPass(c.proj.N, c.proj.rows),
});

/** The palette family of a cell from its sample counts per surface kind. */
const surfaceFamily = (walls: number, floors: number, ceils: number): number =>
  walls >= floors && walls >= ceils ? Family.stone : floors >= ceils ? Family.floor : Family.ceiling;

/**
 * Typesets the cast frame in `c` (cast from `pose` at `ry`) into `buf`
 * (cols = c.proj.N, rows = c.proj.rows), spares included, with the first
 * `count` of `events` as the frame's dynamic lights, `actors` as its
 * creatures and `projectiles` and `pickups` (and the font-trial harness's
 * `probes`, dev only), and rewrites buf.meta in place. `options` is FrameMeta.options
 * (core/options.ts optionBits). With `overlay` (cols = c.proj.N, rows =
 * c.proj.rows) it also draws the overlay passes there: with `view`, the
 * weapon, the shots and the aim mark; always, the warnings' edge marks.
 * Without `view` none of the three is drawn (each is cleared if drawn before).
 * `tick` is the frame's sim tick (FrameMeta.tick), which the actor pass's size
 * latch reads for its epochs (typeset/creature-art.ts SIZE_EPOCH_TICKS).
 * `hurt` is the frame's hit cues (render/contracts.ts HurtView, the Session's),
 * which the actor pass draws: the hit tint, the pain pose and the dying hold
 * (R9; null: none).
 */
export function typesetFrame(
  ts: Typesetter,
  c: Caster,
  g: WorldGrid,
  pose: Pose,
  ry: RenderYaw,
  events: readonly LightEvent[],
  count: number,
  tick: number,
  layoutId: number,
  buf: CellBuffer,
  options: number,
  degradeStep: number,
  actors: ActorView,
  projectiles: ProjectileView = NO_PROJECTILES,
  pickups: PickupView = NO_PICKUPS,
  probes: ProbeView = NO_PROBES,
  overlay: OverlayBuffer | null = null,
  view: Readonly<OverlayFrame> | null = null,
  hurt: HurtView | null = null,
): void {
  const { N, rows, SR, M } = c.proj;
  lightFrame(ts.light, c, g, pose, ry, events, count, leverActive(degradeStep, 'degrade.cellLight'));
  const light = c.samples.light;
  const spanIdx = c.samples.spanIdx;
  const t = c.spans;
  for (let col = -1; col <= N; col++) {
    const ra = 2 * (col + 1);
    const r0 = ra * SR;
    const r1 = r0 + SR;
    for (let row = 0; row < rows; row++) {
      let sum = 0;
      let walls = 0;
      let floors = 0;
      let ceils = 0;
      for (let k = 4 * row; k < 4 * row + 4; k++) {
        sum += (light[r0 + k] ?? 0) + (light[r1 + k] ?? 0);
        const sa = spanIdx[r0 + k] ?? BEYOND;
        const sb = spanIdx[r1 + k] ?? BEYOND;
        if (sa !== BEYOND) {
          const kind = t.kind[ra * t.maxSpans + sa];
          if (kind === SpanKind.wall) walls++;
          else if (kind === SpanKind.floor) floors++;
          else if (kind === SpanKind.ceil) ceils++;
        }
        if (sb !== BEYOND) {
          const kind = t.kind[(ra + 1) * t.maxSpans + sb];
          if (kind === SpanKind.wall) walls++;
          else if (kind === SpanKind.floor) floors++;
          else if (kind === SpanKind.ceil) ceils++;
        }
      }
      // A fog span covers samples without a surface kind: they still count as covered.
      const covered = walls + floors + ceils > 0 || anyCovered(spanIdx, r0, r1, row);
      const i = surfaceFamily(walls, floors, ceils) * LEVELS + (sum >> 3);
      writeCell(buf, col, row, TONE_GLYPH[i] ?? 0, TONE_FG[i] ?? 0, covered ? Role.architecture : Role.empty, 0);
    }
  }
  actorPass(ts.actors, c, g, pose, ry, actors, projectiles, pickups, buf, probes, tick, hurt);
  if (overlay !== null) {
    drawWeapon(ts.weapon, overlay, view);
    drawShots(ts.shots, ts.actors, c, pose, ry, projectiles, view, overlay, buf);
    drawAim(overlay, view);
    drawEdgeMarks(ts.edge, ts.actors, c, pose, ry, actors, overlay);
  }
  setFrameMeta(buf, N, rows, M, ry.col0, ry.frac, tick, layoutId, options);
}

/** Whether any of a cell's 8 samples is covered by a span (fog spans included). */
function anyCovered(spanIdx: Uint8Array, r0: number, r1: number, row: number): boolean {
  for (let k = 4 * row; k < 4 * row + 4; k++) if (spanIdx[r0 + k] !== BEYOND || spanIdx[r1 + k] !== BEYOND) return true;
  return false;
}
