// The creature art's allocation case (plan: "Performance", Node gates; R4's
// creature art). The committed replays' measured windows never hold one
// creature drawn at every size, so this drives the typesetter directly, with
// tools/alloc-check.ts's own measurement (measureAlloc: the warm-up, gc()
// twice, the gc observer, and both criteria: zero minor GCs and heapUsed
// growth within HEAP_GROWTH_LIMIT) under the same V8 flags. It runs as its own
// process, never inside Vitest (tests/tools/bench-alloc.test.ts runs it in a
// child process):
//
//   node --expose-gc tools/alloc-typeset.ts [--warmup N] [--typesets N] [--inject-bytes N] [--json]
//
// The case: at pixel4a-portrait (60 × 65), an alerted gunner walks along the
// view's centre line from 12 cells to 0.7 cells and back, over and over, one
// typeset a tick (WARMUP_FRAMES of them, then TYPESETS measured): it is drawn
// as its letter alone and at every slot up to the 16-row figure, its size
// latch moving on the size epochs and both walk frames alternating, each
// typeset cast and typeset as the Session does it, with the rifle, the aim
// mark and the edge marks on the overlay. The view faces 90° (down the room's
// y axis): a caster facing along x allocates, a finding of its own left out
// of this case. The typeset is a function called once a frame, as
// alloc-check's raf() is, so the measured frames run code the warm-up has
// optimized. The hit cues (R9) run through the frames on a scripted HurtView,
// as the Session's fillHurtView fills it, a 60-tick cycle over the warm-up and
// the measured typesets alike: the walker hit for 12 ticks of every 24 (its
// tint, and its pain pose unless attacking), warning for 15 ticks of every 30
// (attacking, its letter reversed: a hit warning while both), and a second
// creature, killed, held as a dying row for 31 ticks of every 60 where it fell.
// The JSON reports how many measured typesets drew each size and each walk
// frame, and the size changes, and how many drew the walker in the tint, a hit
// warning's letter and the dying row.
// `--inject-bytes N` (the negative control) allocates N bytes of garbage a
// typeset.
//
// Exit codes: 0 the case passes, 1 it fails, 2 usage (including a missing --expose-gc).

import { setFlagsFromString } from 'node:v8';
import { createCellBuffer, createOverlayBuffer, FG, Flag, FLAGS, TEXEL_BYTES } from '../src/core/cells/buffer.ts';
import { presetLayout } from '../src/core/layout/presets.ts';
import { fovFor } from '../src/core/layout/solve.ts';
import { parseLevel } from '../src/core/level/format.ts';
import { simYaw } from '../src/core/math/angle.ts';
import { castFrame, createCaster } from '../src/core/render/caster.ts';
import { AlertState, createActorView, createHurtView, createPickupView, createProjectileView, createShotView, HURT_NONE, Species } from '../src/core/render/contracts.ts';
import { createProjection, renderYawFor } from '../src/core/render/projection.ts';
import type { LightEvent } from '../src/core/sim/lights.ts';
import { SHOT_VIEW_ROWS } from '../src/core/render/shot-record.ts';
import { NO_PROBES } from '../src/core/typeset/actor-pass.ts';
import { STRIDE } from '../src/core/typeset/creature-art.ts';
import { HURT_TINT, HURT_WARN } from '../src/core/typeset/palette.gen.ts';
import { createTypesetter, typesetFrame, type OverlayFrame } from '../src/core/typeset/typesetter.ts';
import { CREATURE_HEIGHT, CREATURE_RADIUS, EYE_HEIGHT, MAX_RANGE } from '../src/core/tuning.ts';
import { HEAP_GROWTH_LIMIT, measureAlloc, V8_FLAGS, WARMUP_FRAMES } from './alloc-check.ts';
import { emit, intValue, parseArgs, runTool, ToolError } from './lib/cli.ts';

/** Typesets measured: ten walks in and out. */
export const TYPESETS = 20_000;
/** The layout: the floor device's portrait grid. */
export const LAYOUT = 'pixel4a-portrait';
/** The walk: from FAR cells to NEAR cells in WALK typesets, then back. */
const FAR = 12;
const NEAR = 0.7;
const WALK = 1000;

/** A lit 48 × 21 room, the eye at (24.5, 1.5) facing 90° down its middle column. */
function roomLevel(): string {
  const plan = ['#'.repeat(48)];
  for (let y = 1; y < 20; y++) plan.push(`#${'.'.repeat(46)}#`);
  plan.push('#'.repeat(48));
  const fill = (d: string): string[] => plan.map((r) => [...r].map((c) => (c === '#' ? '0' : d)).join(''));
  return ['#level format=v1 id=alloc-typeset', '[plan]', ...plan, '[floor]', ...fill('0'), '[ceil]', ...fill('8'), '[things]', 'player 24.5 1.5 90', ''].join('\n');
}

interface Result {
  readonly minorGc: number;
  readonly otherGc: number;
  readonly heapGrowth: number;
  readonly pass: boolean;
  /** Measured typesets by the gunner's latched size (0 the letter alone, 1..6 the slots). */
  readonly sizes: readonly number[];
  /** Measured typesets drawn as art in walkA and in walkB (alerted, neither hit nor warning; by the stride parity of its position). */
  readonly walk: readonly [number, number];
  /** Measured typesets whose size differs from the last one's. */
  readonly sizeChanges: number;
  /** Measured typesets that drew the walker in the tint, a hit warning's letter (reversed, in HURT_WARN) and the dying row. */
  readonly cues: { readonly tinted: number; readonly hitWarning: number; readonly dying: number };
}

async function runCase(warmup: number, typesets: number, inject: number, gc: () => void): Promise<Result> {
  const L = presetLayout(LAYOUT);
  if (L === undefined) throw new ToolError(`unknown layout ${LAYOUT}`, 2);
  const lv = parseLevel(roomLevel());
  if (!lv.ok) throw new ToolError(`the room: ${lv.reason}`, 2);
  const g = lv.level.grid;
  g.staticLight.fill(255);
  const proj = createProjection(L.cols, L.rows, fovFor(L));
  const caster = createCaster(proj);
  const ts = createTypesetter(caster);
  const buf = createCellBuffer({ cols: L.cols, rows: L.rows, M: proj.M });
  const overlay = createOverlayBuffer(L.cols, L.rows);
  const view: OverlayFrame = { weapon: 1, sinceShot: -1, wait: 0, aim: 1, shots: createShotView(SHOT_VIEW_ROWS) };
  const pose = { x: 24.5, y: 1.5, eyeZ: EYE_HEIGHT / 16 };
  const ry = renderYawFor(proj, simYaw(2 ** 30));
  const actors = createActorView();
  const projectiles = createProjectileView(0);
  const pickups = createPickupView(0);
  /** No dynamic lights; made once, as the Session's list is. */
  const events: LightEvent[] = [];
  actors.count = 1;
  actors.entity[0] = 1;
  actors.species[0] = Species.hitscan;
  actors.alert[0] = AlertState.alerted;
  actors.radius[0] = CREATURE_RADIUS;
  actors.height[0] = CREATURE_HEIGHT / 16;
  actors.x[0] = pose.x;
  actors.warnSlot[0] = 0;
  // The scripted hit cues: the walker's age (by entity), and a dying row, a spitter where it fell beside the walk.
  const hurt = createHurtView(2);
  hurt.x[0] = 22.5;
  hurt.y[0] = 6.5;
  hurt.radius[0] = CREATURE_RADIUS;
  hurt.height[0] = CREATURE_HEIGHT / 16;
  hurt.species[0] = Species.projectile;
  hurt.entity[0] = 2;
  const cues = new Float64Array(3);
  const sizes = new Float64Array(7);
  const walk = new Float64Array(2);
  const junk: unknown[] = [];
  let last = -1;
  let changes = 0;
  let tick = 0;

  /** One typeset of the walk at the next tick: a function of its own, called once a frame, as alloc-check's raf() is. */
  const frame = (): void => {
    const phase = tick % (2 * WALK);
    const u = phase < WALK ? phase / WALK : 2 - phase / WALK;
    actors.y[0] = pose.y + FAR + (NEAR - FAR) * u;
    const warn = tick % 30 < 15;
    const hit = tick % 24 < 12;
    actors.warn[0] = warn ? 1 : 0;
    actors.alert[0] = warn ? AlertState.attacking : AlertState.alerted;
    hurt.age[1] = hit ? tick % 12 : HURT_NONE;
    hurt.killAge[0] = tick % 60;
    hurt.count = tick % 60 < 31 ? 1 : 0;
    castFrame(caster, g, pose, ry, MAX_RANGE);
    typesetFrame(ts, caster, g, pose, ry, events, 0, tick, 0, buf, 0, 0, actors, projectiles, pickups, NO_PROBES, overlay, view, hurt);
    if (inject > 0) junk[0] = new Array<number>(inject >> 3).fill(0);
    // Counted from the first typeset, so the measured frames run no code the warm-up did not.
    let tinted = 0;
    let hitWarning = 0;
    let dying = 0;
    for (let i = 0, o = 0; o < buf.gpu.length; i++, o += TEXEL_BYTES) {
      const e = buf.entity[i];
      const fg = buf.gpu[o + FG];
      if (e === 1 && fg === HURT_TINT) tinted = 1;
      else if (e === 1 && fg === HURT_WARN && ((buf.gpu[o + FLAGS] ?? 0) & Flag.reverse) !== 0) hitWarning = 1;
      else if (e === 2) dying = 1;
    }
    cues[0] = (cues[0] ?? 0) + tinted;
    cues[1] = (cues[1] ?? 0) + hitWarning;
    cues[2] = (cues[2] ?? 0) + dying;
    const sz = ts.actors.size;
    let size = 0;
    for (let k = 0; k < sz.n; k++) if (sz.ent[k] === 1) size = sz.on[k] ?? 0;
    sizes[size] = (sizes[size] ?? 0) + 1;
    if (size > 0 && !hit && !warn) {
      const w = (Math.floor((actors.x[0] ?? 0) / STRIDE) + Math.floor((actors.y[0] ?? 0) / STRIDE)) & 1;
      walk[w] = (walk[w] ?? 0) + 1;
    }
    if (last >= 0 && size !== last) changes++;
    last = size;
    tick++;
  };
  const run = (n: number): void => {
    for (let k = 0; k < n; k++) frame();
  };

  const m = await measureAlloc(
    () => run(warmup),
    () => {
      sizes.fill(0);
      walk.fill(0);
      cues.fill(0);
      changes = 0;
      run(typesets);
    },
    gc,
  );
  return { ...m, sizes: [...sizes], walk: [walk[0] ?? 0, walk[1] ?? 0], sizeChanges: changes, cues: { tinted: cues[0] ?? 0, hitWarning: cues[1] ?? 0, dying: cues[2] ?? 0 } };
}

async function main(argv: readonly string[]): Promise<number> {
  for (const f of V8_FLAGS) setFlagsFromString(f);
  const args = parseArgs(argv, ['warmup', 'typesets', 'inject-bytes']);
  if (args.positional.length > 0) throw new ToolError('usage: node --expose-gc tools/alloc-typeset.ts [--warmup N] [--typesets N] [--inject-bytes N] [--json]', 2);
  const gc = (globalThis as { gc?: () => void }).gc;
  if (typeof gc !== 'function') throw new ToolError('run with node --expose-gc', 2);
  const warmup = intValue(args, 'warmup', WARMUP_FRAMES);
  const typesets = intValue(args, 'typesets', TYPESETS, 1);
  const inject = intValue(args, 'inject-bytes', 0);
  const r = await runCase(warmup, typesets, inject, gc);
  emit(
    args.json,
    { ok: true, layout: LAYOUT, warmup, typesets, limit: HEAP_GROWTH_LIMIT, ...r },
    `${r.pass ? 'ok  ' : 'FAIL'} alloc-typeset ${LAYOUT}: ${typesets} typesets after ${warmup} warm-up, ${r.minorGc} minor GC, heapUsed ${r.heapGrowth >= 0 ? '+' : ''}${r.heapGrowth} B (limit ${HEAP_GROWTH_LIMIT} B); sizes ${r.sizes.join('/')}, walk frames ${r.walk.join('/')}, ${r.sizeChanges} size changes; tinted ${r.cues.tinted}, hit warning ${r.cues.hitWarning}, dying ${r.cues.dying}`,
  );
  return r.pass ? 0 : 1;
}

runTool(import.meta.url, main);
