// drawMap (src/core/render/map-plate.ts) called CALLS times, measured as tools/alloc-check.ts measures a case:
// after a warm-up, gc() twice, then a PerformanceObserver on gc entries and heapUsed around the calls. It runs in its
// own process, never in the Vitest worker (tests/render/map-plate.test.ts starts it):
//
//   node --expose-gc tests/render/map-plate-calls.ts [--control]
//
// It prints { calls, drawn, runs, baseline } on one line: runs holds { minorGc, otherGc, heapGrowth } for each of
// RUNS measured runs of CALLS calls. V8 compiles code into the heap the first time or two a long run goes through
// the calls (the same few KB for 10,000, 20,000 or 40,000 calls; a later run is flat), so the test judges the run
// that grew least: an allocation in the calls shows in every run, in proportion to the calls. The calls take spots on
// levels/typesetter-test.txt in turn (the start, the corridor, the keys room, the crowd room), so the room search
// runs again on most of them, turning 7° a call, with the level's pickups and a crowd of creatures, on the 108-px
// plate; drawn counts the calls of the runs whose plate holds the arrowhead's tip, a wall pixel and a mark's pixel;
// baseline is the growth the same measurement shows around no calls at all. --control is the negative control: each call keeps a
// fresh view of the plate alive, as a per-call subarray would.
//
// The calls run in a function called many times in the warm-up, as a frame function is, under alloc-check's V8
// flags, so the measured calls run optimised; the counts live in an Int32Array and the poses in Float64Arrays, so
// the driver itself boxes no double.

import { constants, PerformanceObserver } from 'node:perf_hooks';
import { setFlagsFromString } from 'node:v8';
import { parseLevel } from '../../src/core/level/format.ts';
import { createActorView, createPickupView, PickupKind } from '../../src/core/render/contracts.ts';
import { createMapPlate, drawMap, MAP_DOOR, MAP_PLAYER, MAP_RIM, MAP_WALL } from '../../src/core/render/map-plate.ts';
import { roomKinds } from '../../src/core/render/map-rooms.ts';
import { createWorld } from '../../src/core/sim/world.ts';
import { V8_FLAGS } from '../../tools/alloc-check.ts';
import { readLevel } from '../../tools/lib/files.ts';

const CALLS = 10_000;
const RUNS = 3;
const WARMUP_CALLS = 400;
const WARMUP_BATCH = 10;
const SIZE = 108;

for (const f of V8_FLAGS) setFlagsFromString(f);
const gc = (globalThis as { gc?: () => void }).gc;
if (typeof gc !== 'function') {
  process.stderr.write('run with node --expose-gc\n');
  process.exit(2);
}
const control = process.argv.includes('--control');
const parsed = parseLevel(readLevel('typesetter-test'));
if (!parsed.ok) throw new Error(`typesetter-test: ${parsed.reason}`);
const level = parsed.level;
const kinds = roomKinds(level.grid);
const grid = createWorld(level).grid;
const plate = createMapPlate(kinds.length);
plate.size = SIZE;

/** The spots, x then y. */
const SPOTS = Float64Array.of(3.5, 6.5, 40.5, 14.5, 41.5, 24.5, 37.5, 26.5, 54.5, 26.5, 20.5, 22.5);
/** Each call's yaw, 7° on from the last call's, as a uint32 (2^32 a turn). */
const YAWS = Float64Array.from({ length: 360 }, (_, d) => Math.round(((7 * d) % 360) * (4294967296 / 360)) >>> 0);
const pose = { x: 3.5, y: 6.5, eyeZ: 0.5 };
const yawOf = { yaw: 0 };

const KIND: Readonly<Record<string, number>> = { health: PickupKind.health, ammo: PickupKind.ammo, armor: PickupKind.armor, key1: PickupKind.key1, key2: PickupKind.key2, key3: PickupKind.key3 };
const pickups = createPickupView(16);
for (const t of level.things) {
  const kind = KIND[t.kind];
  if (kind === undefined) continue;
  const j = pickups.count++;
  pickups.x[j] = t.x;
  pickups.y[j] = t.y;
  pickups.kind[j] = kind;
  pickups.entity[j] = 200 + j;
}
const actors = createActorView(64);
for (const t of level.things) {
  if (t.kind !== 'gunner' && t.kind !== 'spitter') continue;
  const j = actors.count++;
  actors.x[j] = t.x;
  actors.y[j] = t.y;
  actors.species[j] = t.kind === 'gunner' ? 0 : 1;
  actors.entity[j] = 1 + j;
}

/** The call count, and the calls that drew a wall, a mark and the arrowhead's tip. */
const count = new Int32Array(2);
const keep: unknown[] = [null, null];
/** The arrowhead's tip: column size/2, row size/2 − 2. */
const TIP = (SIZE / 2 - 2) * SIZE + SIZE / 2;

function callAll(n: number): void {
  const px = plate.px;
  for (let k = 0; k < n; k++) {
    const c = count[0] ?? 0;
    const s = (c % (SPOTS.length >> 1)) << 1;
    pose.x = SPOTS[s] ?? 0;
    pose.y = SPOTS[s + 1] ?? 0;
    yawOf.yaw = YAWS[c % YAWS.length] ?? 0;
    drawMap(plate, kinds, grid, pose, yawOf, actors, pickups);
    if (control) keep[k & 1] = px.subarray(0, 8);
    count[0] = c + 1;
    let wall = 0;
    let mark = 0;
    for (let i = 0; i < SIZE * SIZE; i++) {
      const v = px[i] ?? 0;
      if (v === MAP_WALL) wall = 1;
      else if (v !== 0 && v !== MAP_DOOR && v !== MAP_RIM && v !== MAP_PLAYER) mark = 1;
    }
    if (px[TIP] === MAP_PLAYER && wall === 1 && mark === 1) count[1] = (count[1] ?? 0) + 1;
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
count[0] = 0;
count[1] = 0;
const runs: { minorGc: number; otherGc: number; heapGrowth: number }[] = [];
for (let r = 0; r < RUNS; r++) {
  const m = await measure(CALLS);
  runs.push({ minorGc: m.minor, otherGc: m.other, heapGrowth: m.growth });
}
process.stdout.write(`${JSON.stringify({ calls: count[0], drawn: count[1], runs, baseline: baseline.growth })}\n`);
