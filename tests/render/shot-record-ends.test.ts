// The shot record's end points against independent sources: over every rifle
// shot of the three firing replays at three layouts, a Session renders each
// frame while a bare sim with its own shot record steps beside it.
// - A hit on a creature that survives it ends on or next to the creature's
//   cells (its entity id) in the scene's entity plane: the end point projected
//   into that frame with Math.atan2 here, not the actor pass's projection. The
//   creature's art fills less than its projected box (its holes, and its size
//   latch, which may draw it a size smaller for up to an epoch while it nears):
//   where the drawn cells miss the end point, it must lie in or next to the
//   creature's projected box, its body circle's edges and its height, from the
//   sim's body by the same projection.
// - A wall shot ends within a cell of the caster's depth on the two rays
//   nearest the aim, at the horizon's sample rows (eye height).
// Controls: the same checks against a creature the shot did not hit (the live
// one farthest from the end point), and with the wall's end 1.5 cells short,
// fail on every shot. Each run has both kinds of shot (per layout: 65 hits on
// survivors and 55 wall shots over the three replays).

import { describe, expect, it } from 'vitest';
import { cellIndex, type CellView } from '../../src/core/cells/buffer.ts';
import { fovFor } from '../../src/core/layout/solve.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { castFrame, createCaster } from '../../src/core/render/caster.ts';
import type { Pose } from '../../src/core/render/contracts.ts';
import { depthAt } from '../../src/core/render/depth.ts';
import { createProjection, renderYawFor, type Projection } from '../../src/core/render/projection.ts';
import { createShotRecord, recordShots, RecordKind, SHOT_RING } from '../../src/core/render/shot-record.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { sessionForReplay } from '../../src/core/replay/run.ts';
import { CreatureState } from '../../src/core/sim/actors.ts';
import { createSim, simHash, stepSim } from '../../src/core/sim/state.ts';
import { EYE_HEIGHT, MAX_RANGE } from '../../src/core/tuning.ts';
import { level, replay } from '../determinism/shared.ts';

/** The replays' own layout, a landscape phone with an odd column count, and a desktop. */
const LAYOUTS = ['pixel4a-portrait', 'iphonese2-landscape', 'desktop-1920'] as const;
const TURN = 2 * Math.PI;

/** The fractional scene column of a world bearing (radians), from the frame's col0, wrapped into (−M/2, M/2]. */
function columnOf(proj: Projection, col0: number, angle: number): number {
  const a = ((angle % TURN) + TURN) % TURN;
  const c = (((a / proj.dtheta - col0) % proj.M) + proj.M) % proj.M;
  return c > proj.M / 2 ? c - proj.M : c;
}

/** The entity ids of the 3 × 3 scene cells around the projection of (x, y, z) (z in cells). */
function idsNear(frame: CellView, proj: Projection, pose: Pose, x: number, y: number, z: number): Set<number> {
  const d = Math.hypot(x - pose.x, y - pose.y);
  const col = Math.floor(columnOf(proj, frame.meta.col0, Math.atan2(y - pose.y, x - pose.x)));
  const row = Math.floor((proj.horizon - (proj.Fs * (z - pose.eyeZ)) / d) / 4);
  const out = new Set<number>();
  for (let dc = -1; dc <= 1; dc++) {
    for (let dr = -1; dr <= 1; dr++) {
      const c = col + dc;
      const r = row + dr;
      if (c >= -1 && c <= proj.N && r >= 0 && r < proj.rows) out.add(frame.entity[cellIndex(frame.meta.stride, c, r)]!);
    }
  }
  return out;
}

/** Whether the projection of (x, y, z) (z in cells) is in or next to the projected box of `body` (its sim units: z and height in sixteenths). */
function nearBox(frame: CellView, proj: Projection, pose: Pose, x: number, y: number, z: number, body: { readonly x: number; readonly y: number; readonly z: number; readonly radius: number; readonly height: number }): boolean {
  const row = (wz: number, d: number): number => Math.floor((proj.horizon - (proj.Fs * (wz - pose.eyeZ)) / d) / 4);
  const d = Math.hypot(x - pose.x, y - pose.y);
  const col = Math.floor(columnOf(proj, frame.meta.col0, Math.atan2(y - pose.y, x - pose.x)));
  const bd = Math.hypot(body.x - pose.x, body.y - pose.y);
  const th = Math.atan2(body.y - pose.y, body.x - pose.x);
  const half = Math.atan(body.radius / bd);
  const c0 = Math.floor(columnOf(proj, frame.meta.col0, th - half));
  const c1 = Math.floor(columnOf(proj, frame.meta.col0, th + half));
  const r = row(z, d);
  return col >= c0 - 1 && col <= c1 + 1 && r >= row((body.z + body.height) / 16, bd) - 1 && r <= row(body.z / 16, bd) + 1;
}

interface Tally {
  hits: number;
  hitsFound: number;
  /** Of those, the hits found only in the target's projected box (its drawn cells a size behind it, or a hole). */
  hitsInBox: number;
  /** Hits where another live creature's id was found there instead (the control: must stay under hits). */
  othersFound: number;
  walls: number;
  wallsNear: number;
  /** Wall shots whose end, 1.5 cells short, is still within a cell of the depth (the control: must stay under walls). */
  shortNear: number;
}

function check(name: string, layout: string): Tally {
  const rp = replay(name);
  const text = level(rp.header.level);
  const s = sessionForReplay(rp, text, { name, layout });
  const lv = parseLevel(text);
  if (!lv.ok) throw new Error(lv.reason);
  const sim = createSim(lv.level, rp.header.seed);
  const r = createShotRecord();
  const proj = createProjection(s.layout.cols, s.layout.rows, fovFor(s.layout));
  const caster = createCaster(proj);
  const t: Tally = { hits: 0, hitsFound: 0, hitsInBox: 0, othersFound: 0, walls: 0, wallsNear: 0, shortNear: 0 };
  for (const i of expandReplay(rp)) {
    s.step(i, { render: 'every' });
    stepSim(sim, i);
    recordShots(r, sim);
    const k = (r.head + SHOT_RING - 1) % SHOT_RING;
    if (r.kind[k] === RecordKind.empty || r.tick[k] !== sim.tick) continue;
    expect(s.simHash(), `${name} at ${layout}: the twin sim at tick ${sim.tick}`).toBe(simHash(sim));
    const [ox, oy, , ex, ey, ez] = [...r.at.subarray(6 * k, 6 * k + 6)] as [number, number, number, number, number, number];
    const b = sim.player.body;
    const pose: Pose = { x: b.x, y: b.y, eyeZ: (b.z + EYE_HEIGHT) / 16 };
    const a = sim.act;
    if (r.kind[k] === RecordKind.hit && a.cState[a.shotTarget] !== CreatureState.dead) {
      t.hits++;
      const near = idsNear(s.frame('cells'), proj, pose, ex, ey, ez);
      if (near.has(a.cId[a.shotTarget]!)) t.hitsFound++;
      else if (nearBox(s.frame('cells'), proj, pose, ex, ey, ez, a.cBody[a.shotTarget]!)) {
        t.hitsFound++;
        t.hitsInBox++;
      }
      // The control: the live creature the shot did not hit that stands farthest from the end point.
      let other = -1;
      let far = -1;
      for (let c = 0; c < a.n; c++) {
        if (c === a.shotTarget || a.cState[c] === CreatureState.dead) continue;
        const cb = a.cBody[c]!;
        const dd = Math.hypot(cb.x - ex, cb.y - ey);
        if (dd > far) {
          far = dd;
          other = c;
        }
      }
      if (other >= 0 && (near.has(a.cId[other]!) || nearBox(s.frame('cells'), proj, pose, ex, ey, ez, a.cBody[other]!))) t.othersFound++;
    } else if (r.kind[k] === RecordKind.wall) {
      t.walls++;
      const d = Math.hypot(ex - ox, ey - oy);
      castFrame(caster, sim.world.grid, pose, renderYawFor(proj, sim.player.yaw), MAX_RANGE);
      // The two rays nearest the aim (ray 2(j + 1) + sub is centred on scene column j + 0.25 + 0.5·sub).
      const aim = columnOf(proj, renderYawFor(proj, sim.player.yaw).col0, (sim.player.yaw / 2 ** 32) * TURN);
      const rays = Array.from({ length: 2 * (proj.N + 2) }, (_, ray) => ray)
        .sort((p, q) => Math.abs((p >> 1) - 1 + 0.25 + 0.5 * (p & 1) - aim) - Math.abs((q >> 1) - 1 + 0.25 + 0.5 * (q & 1) - aim))
        .slice(0, 2);
      const depths = rays.flatMap((ray) => [proj.SR / 2 - 1, proj.SR / 2].map((sr) => depthAt(caster, ray, sr)));
      if (depths.some((x) => Math.abs(x - d) <= 1)) t.wallsNear++;
      if (depths.some((x) => Math.abs(x - (d - 1.5)) <= 1)) t.shortNear++;
    }
  }
  return t;
}

describe.each(['crowd-alert', 'stress-arena', 'weapon-switch'])('%s: every rifle shot’s end point', (name) => {
  it.each(LAYOUTS)('at %s: a hit on a survivor is on or next to its cells; a wall shot within a cell of the depth on the rays nearest the aim', (layout) => {
    const t = check(name, layout);
    const all = JSON.stringify(t);
    expect(t.hits, `hits on survivors (${all})`).toBeGreaterThan(0);
    expect(t.walls, `wall shots (${all})`).toBeGreaterThan(0);
    expect(t.hitsFound, `hits found on the target's cells (${all})`).toBe(t.hits);
    // Most hits land on the drawn cells themselves.
    expect(t.hitsInBox, `hits found only in the target's projected box (${all})`).toBeLessThanOrEqual(t.hits / 10);
    expect(t.wallsNear, `wall shots within a cell (${all})`).toBe(t.walls);
    // The controls fail on every shot: another creature's id is never there, and no end 1.5 cells short is near.
    expect(t.othersFound, `the control: another creature's cells there (${all})`).toBe(0);
    expect(t.shortNear, `the control: 1.5 cells short (${all})`).toBe(0);
  }, 120_000);
});
