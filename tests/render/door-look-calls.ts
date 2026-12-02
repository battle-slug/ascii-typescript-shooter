// drawDoors (src/core/render/door-look.ts) called CALLS times, measured as tools/alloc-check.ts measures a case:
// after a warm-up, gc() twice, then a PerformanceObserver on gc entries and heapUsed around the calls. It runs in its
// own process, never in the Vitest worker (tests/render/door-look.test.ts starts it):
//
//   node --expose-gc tests/render/door-look-calls.ts [--control]
//
// It prints { calls, drawn, switches, lifts, runs, baseline } on one line: runs holds { minorGc, otherGc, heapGrowth }
// for each of RUNS measured runs of CALLS calls, and the test judges the run that grew least (V8 compiles code into
// the heap the first time or two a long run goes through the calls; an allocation in the calls shows in every run, in
// proportion to the calls). The frames are levels/typesetter-test.txt's on pixel4a-portrait: the keys room's three
// locked doors from 9 and 4 cells and at a slant, the mech door from the corridor and from the mech room, the switch
// from the mech room, the lift's riser from the mech room's floor, and the lift lowered, its top on that floor, each
// cast and typeset once beforehand into a frame of its own. Each call restores its frame's typeset texels (one
// typed-array copy) and draws it again; drawn counts the calls whose frame then holds a door, switch or lift cell,
// switches and lifts those that hold a switch's and a lift's; baseline is the growth the same measurement shows
// around no calls at all. --control is the negative control: each call keeps a fresh view of its frame alive, as a
// per-call subarray would.
//
// The calls run in a function called many times in the warm-up, as a frame function is, under alloc-check's V8
// flags, so the measured calls run optimised; the counts live in an Int32Array, so the driver itself boxes no double.

import { constants, PerformanceObserver } from 'node:perf_hooks';
import { setFlagsFromString } from 'node:v8';
import { createCellBuffer, type CellBuffer } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { presetLayout } from '../../src/core/layout/presets.ts';
import { fovFor } from '../../src/core/layout/solve.ts';
import { BAM_TURN, simYaw } from '../../src/core/math/angle.ts';
import { castFrame, createCaster, type Caster } from '../../src/core/render/caster.ts';
import { createActorView, type Pose, type WorldGrid } from '../../src/core/render/contracts.ts';
import { createDoorLook, drawDoors } from '../../src/core/render/door-look.ts';
import { createProjection, renderYawFor } from '../../src/core/render/projection.ts';
import { createSim } from '../../src/core/sim/state.ts';
import { MoverPhase, tickWorld, useCell } from '../../src/core/sim/world.ts';
import { MAX_RANGE } from '../../src/core/tuning.ts';
import { createTypesetter, typesetFrame } from '../../src/core/typeset/typesetter.ts';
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
const open = sim.level.grid.ceilH;
/** The level with its lift, (10,21)-(11,21), lowered to the mech room's floor. */
const low = createSim(parsed.level, 0);
const liftCell = 21 * low.world.grid.w + 10;
useCell(low.world, liftCell, 0);
if (low.world.movers[low.world.moverOf[liftCell] ?? -1]?.phase !== MoverPhase.active) throw new Error('no lift at (10,21)');
while ((low.world.grid.floorH[liftCell] ?? 0) > 0) tickWorld(low.world, []);
const L = presetLayout('pixel4a-portrait');
if (L === undefined) throw new Error('no pixel4a-portrait');
const proj = createProjection(L.cols, L.rows, fovFor(L));

/** The spots: x, y, the facing in degrees, and whether the lift is lowered. */
const SPOTS: readonly (readonly [number, number, number, boolean])[] = [
  [41.5, 19, 90, false],
  [41.5, 24, 90, false],
  [39.3, 24.3, 85, false],
  [44, 21.5, 100, false],
  [7.5, 14.6, 90, false],
  [7.5, 21.5, 270, false],
  [3.5, 25.5, 90, false],
  [10.5, 24.5, 270, false],
  [10.5, 23.5, 270, true],
];

interface Frame {
  readonly c: Caster;
  readonly g: WorldGrid;
  readonly buf: CellBuffer;
  readonly twin: Uint8Array;
  readonly pose: Pose;
}

const NO_ACTORS = createActorView(0);
const frames: Frame[] = SPOTS.map(([x, y, deg, lowered]) => {
  const s = lowered ? low : sim;
  const g = s.world.grid;
  const c = createCaster(proj);
  const ts = createTypesetter(c);
  const buf = createCellBuffer({ cols: L.cols, rows: L.rows, M: proj.M });
  const pose: Pose = { x, y, eyeZ: 0.625 };
  const ry = renderYawFor(proj, simYaw(Math.round((deg / 360) * BAM_TURN)));
  castFrame(c, g, pose, ry, MAX_RANGE);
  typesetFrame(ts, c, g, pose, ry, s.lights.events, s.lights.count, 0, 0, buf, 0, 0, NO_ACTORS);
  return { c, g, buf, twin: Uint8Array.from(buf.gpu), pose };
});
const dl = createDoorLook(frames[0]!.c);

/** The call count; the calls whose frame holds a door, switch or lift cell after the pass; a switch cell; a lift cell. */
const count = new Int32Array(4);
const keep: unknown[] = [null, null];

function callAll(n: number): void {
  for (let k = 0; k < n; k++) {
    const c = count[0] ?? 0;
    const f = frames[c % frames.length] as Frame;
    const gpu = f.buf.gpu;
    gpu.set(f.twin);
    drawDoors(dl, f.c, f.g, open, f.pose, f.buf);
    if (control) keep[k & 1] = gpu.subarray(0, 8);
    count[0] = c + 1;
    let seen = 0;
    for (let o = 2; o < gpu.length; o += 4) {
      const role = gpu[o] ?? 0;
      if (role >= Role.door && role <= Role.keyDoor) seen |= 1 << role;
    }
    if (seen !== 0) count[1] = (count[1] ?? 0) + 1;
    if ((seen & (1 << Role.switch)) !== 0) count[2] = (count[2] ?? 0) + 1;
    if ((seen & (1 << Role.lift)) !== 0) count[3] = (count[3] ?? 0) + 1;
  }
}

for (let c = 0; c < WARMUP_CALLS; c++) callAll(WARMUP_BATCH);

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
process.stdout.write(`${JSON.stringify({ calls: count[0], drawn: count[1], switches: count[2], lifts: count[3], runs, baseline: baseline.growth })}\n`);
