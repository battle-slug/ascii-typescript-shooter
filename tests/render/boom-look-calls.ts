// drawBooms (src/core/render/boom-look.ts) called CALLS times, measured as tools/alloc-check.ts measures a case and as
// tests/render/door-look-calls.ts measures drawDoors: after a warm-up, gc() twice, then a PerformanceObserver on gc
// entries and heapUsed around the calls. It runs in its own process, never in the Vitest worker
// (tests/render/boom-look.test.ts starts it):
//
//   node --expose-gc tests/render/boom-look-calls.ts [--control]
//
// It prints { calls, drawn, top, runs, baseline } on one line: runs holds { minorGc, otherGc, heapGrowth } for each of
// RUNS measured runs of CALLS calls, and the test judges the run that grew least (V8 compiles code into the heap the
// first time or two a long run goes through the calls; an allocation in the calls shows in every run, in proportion to
// the calls). The frames are levels/typesetter-test.txt's on pixel4a-portrait, from the lit room facing east: a burst 6
// cells ahead, one off the view's left side, one behind the eye, one within PLAYER_RADIUS (point-blank) and one past
// MAX_RANGE, each typeset once beforehand (the weapon, the shots, the aim mark) into an overlay of its own, with a
// ShotView of one boom row. Each call restores its frame's overlay (one typed-array copy) and the shot pass's written
// count, and draws the balloon again; drawn counts the calls whose overlay then holds the balloon's every cell, top
// those whose balloon stands at the top centre; baseline is the growth the same measurement shows around no calls at
// all. --control is the negative control: each call keeps a fresh view of its overlay alive, as a per-call subarray
// would.
//
// The calls run in a function called many times in the warm-up, as a frame function is, under alloc-check's V8 flags,
// so the measured calls run optimised; the counts live in an Int32Array, so the driver itself boxes no double.

import { constants, PerformanceObserver } from 'node:perf_hooks';
import { setFlagsFromString } from 'node:v8';
import { BALLOON_ART } from '../../src/core/art/balloon.ts';
import { createCellBuffer, createOverlayBuffer, type OverlayBuffer } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { presetLayout } from '../../src/core/layout/presets.ts';
import { fovFor } from '../../src/core/layout/solve.ts';
import { simYaw, type RenderYaw } from '../../src/core/math/angle.ts';
import { drawBooms } from '../../src/core/render/boom-look.ts';
import { castFrame, createCaster } from '../../src/core/render/caster.ts';
import { createActorView, createShotView, ShotKind, type Pose, type ShotView } from '../../src/core/render/contracts.ts';
import { createProjection, renderYawFor } from '../../src/core/render/projection.ts';
import { createSim } from '../../src/core/sim/state.ts';
import { MAX_RANGE } from '../../src/core/tuning.ts';
import { createTypesetter, typesetFrame, type OverlayFrame } from '../../src/core/typeset/typesetter.ts';
import { V8_FLAGS } from '../../tools/alloc-check.ts';
import { readLevel } from '../../tools/lib/files.ts';

const CALLS = 10_000;
const RUNS = 3;
const WARMUP_CALLS = 400;
const WARMUP_BATCH = 10;

for (const f of V8_FLAGS) setFlagsFromString(f);
const gc = (globalThis as { gc?: () => void }).gc;
if (typeof gc !== 'function') {
  process.stderr.write('run with node --expose-gc\n');
  process.exit(2);
}
const control = process.argv.includes('--control');
const parsed = parseLevel(readLevel('typesetter-test'));
if (!parsed.ok) throw new Error(`typesetter-test: ${parsed.reason}`);
const sim = createSim(parsed.level, 0);
const grid = sim.world.grid;
const L = presetLayout('pixel4a-portrait');
if (L === undefined) throw new Error('no pixel4a-portrait');
const proj = createProjection(L.cols, L.rows, fovFor(L));
const c = createCaster(proj);
const ts = createTypesetter(c);
const pose: Pose = { x: 4.5, y: 6.5, eyeZ: 0.625 };
const ry: RenderYaw = renderYawFor(proj, simYaw(0));
castFrame(c, grid, pose, ry, MAX_RANGE);
/** The balloon's cells: each row's from its first glyph on. */
const CELLS = BALLOON_ART.split('\n').reduce((n, row) => n + row.trimStart().length, 0);

/** The bursts, as (bearing in degrees, distance in cells): ahead, off the left side, behind, point-blank, past MAX_RANGE. */
const BURSTS: readonly (readonly [number, number])[] = [
  [0, 6],
  [70, 5],
  [180, 4],
  [0, 0.1],
  [0, MAX_RANGE + 10],
];

interface Frame {
  readonly ov: OverlayBuffer;
  readonly twin: Uint8Array;
  readonly n: number;
  readonly shots: ShotView;
}

const NO_ACTORS = createActorView(0);
const frames: Frame[] = BURSTS.map(([deg, d]) => {
  const shots = createShotView(1);
  const a = (deg / 360) * 2 * Math.PI;
  shots.kind[0] = ShotKind.boom;
  shots.x[0] = pose.x + d * Math.cos(a);
  shots.y[0] = pose.y + d * Math.sin(a);
  shots.z[0] = 0;
  shots.count = 1;
  const ov = createOverlayBuffer(L.cols, L.rows);
  const buf = createCellBuffer({ cols: L.cols, rows: L.rows, M: proj.M });
  const view: OverlayFrame = { weapon: 1, sinceShot: -1, wait: 0, aim: 1, shots };
  typesetFrame(ts, c, grid, pose, ry, sim.lights.events, sim.lights.count, 0, 0, buf, 0, 0, NO_ACTORS, undefined, undefined, undefined, ov, view);
  return { ov, twin: Uint8Array.from(ov.gpu), n: ts.shots.n, shots };
});

/** The call count; the calls whose overlay holds every balloon cell after the pass; those at the top centre. */
const count = new Int32Array(3);
const keep: unknown[] = [null, null];
/** The texel of the point-blank balloon's tail's tip, the `|` of its sixth row, in the centre column. */
const TIP_TEXEL = 5 * L.cols + (L.cols >> 1);

function callAll(n: number): void {
  for (let k = 0; k < n; k++) {
    const i = count[0] ?? 0;
    const f = frames[i % frames.length] as Frame;
    const gpu = f.ov.gpu;
    gpu.set(f.twin);
    ts.shots.n = f.n;
    drawBooms(ts.shots, ts.actors, c, pose, ry, f.shots, f.ov);
    if (control) keep[k & 1] = gpu.subarray(0, 8);
    count[0] = i + 1;
    let cells = 0;
    for (let o = 2; o < gpu.length; o += 4) if (gpu[o] === Role.boom) cells++;
    if (cells === CELLS) count[1] = (count[1] ?? 0) + 1;
    if (gpu[TIP_TEXEL * 4 + 2] === Role.boom) count[2] = (count[2] ?? 0) + 1;
  }
}

for (let w = 0; w < WARMUP_CALLS; w++) callAll(WARMUP_BATCH);

/** heapUsed growth and gc entries across callAll(n), after gc() twice. */
async function measure(n: number): Promise<{ minor: number; other: number; growth: number }> {
  gc?.();
  gc?.();
  let minor = 0;
  let other = 0;
  const obs = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      const kind = (e as unknown as { detail?: { kind?: number } }).detail?.kind;
      if (kind === constants.NODE_PERFORMANCE_GC_MINOR) minor++;
      else other++;
    }
  });
  obs.observe({ entryTypes: ['gc'] });
  const heap0 = process.memoryUsage().heapUsed;
  callAll(n);
  const heap1 = process.memoryUsage().heapUsed;
  await new Promise((r) => setTimeout(r, 50)); // gc entries are delivered asynchronously
  obs.disconnect();
  return { minor, other, growth: heap1 - heap0 };
}

// The measurement's own cost (the observer, the heap reads), then the calls.
const baseline = await measure(0);
count.fill(0);
const runs: { minorGc: number; otherGc: number; heapGrowth: number }[] = [];
for (let r = 0; r < RUNS; r++) {
  const m = await measure(CALLS);
  runs.push({ minorGc: m.minor, otherGc: m.other, heapGrowth: m.growth });
}
process.stdout.write(`${JSON.stringify({ calls: count[0], drawn: count[1], top: count[2], runs, baseline: baseline.growth })}\n`);
