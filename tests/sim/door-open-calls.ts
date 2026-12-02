// Door openings (src/core/sim/world.ts useCell, then tickWorld to the door's full travel, where it is open for good),
// RUNS times OPENINGS of them, measured as tools/alloc-check.ts measures a case: after a warm-up, gc() twice, then a
// PerformanceObserver on gc entries and heapUsed around the openings. It runs in its own process, never in the
// Vitest worker (tests/sim/world.test.ts starts it):
//
//   node --expose-gc tests/sim/door-open-calls.ts [--control]
//
// It prints { doors, opened, latched, keyDoors, keysLeft, runs, baseline } on one line: runs holds { minorGc,
// otherGc, heapGrowth } for each measured run; opened counts the openings, warm-up and measured, that reached their
// door's full travel in span / DOOR_SPEED ticks; latched the doors open (MoverPhase.open) at their full travel at the
// end. No alloc-check case presses use in its measured window, so this is the openings' allocation check. The doors
// are single cells of a checkerboard in a room of 90 by 90 cells (each its own mover: no two share a side), opened
// one after another, each once; every tickWorld call advances all of them, the open ones doing nothing. Three in
// four are locked doors, `!`, `?` and `&` in turn after a plain `=`, each opened with its key: every opening holds
// all three keys, so keyDoors counts the openings of a locked door, and keysLeft those whose use returned the keys
// held without the door's own key and with every other (a plain door's: all three), the key its opening takes. V8
// compiles code into the heap the first time or two a long run goes through, so the test judges the run that grew
// least; baseline is the growth the same measurement shows around no openings at all. --control is the negative
// control: each opening keeps a fresh object alive.
//
// The openings run in a function called many times in the warm-up, as a frame function is, under alloc-check's V8
// flags, so the measured ones run optimised; the counts live in an Int32Array, so the driver itself boxes no double.

import { constants, PerformanceObserver } from 'node:perf_hooks';
import { setFlagsFromString } from 'node:v8';
import { parseLevel } from '../../src/core/level/format.ts';
import { Tag } from '../../src/core/render/contracts.ts';
import { createWorld, MoverPhase, tickWorld, useCell } from '../../src/core/sim/world.ts';
import { DOOR_SPEED } from '../../src/core/tuning.ts';
import { V8_FLAGS } from '../../tools/alloc-check.ts';

/** The measured openings in each run, the runs, and the warm-up's openings, in batches of WARMUP_BATCH. */
const OPENINGS = 1_000;
const RUNS = 3;
const WARMUP_OPENINGS = 1_000;
const WARMUP_BATCH = 2;
/** The room's inside, in cells: a checkerboard of doors, ceiling 8 digits (span 32), floor 0. */
const SIDE = 90;
/** The door glyphs, in turn along the checkerboard: a plain door, then the locked doors of keys 1, 2 and 3. */
const GLYPHS = '=!?&';
/** The keys held at every opening: all three. */
const HELD = Tag.key1 | Tag.key2 | Tag.key3;

for (const f of V8_FLAGS) setFlagsFromString(f);
const gc = (globalThis as { gc?: () => void }).gc;
if (typeof gc !== 'function') {
  process.stderr.write('run with node --expose-gc\n');
  process.exit(2);
}
const control = process.argv.includes('--control');

const rows = (f: (x: number, y: number) => string): string[] => Array.from({ length: SIDE + 2 }, (_, y) => Array.from({ length: SIDE + 2 }, (_, x) => (x === 0 || y === 0 || x === SIDE + 1 || y === SIDE + 1 ? '#' : f(x, y))).join(''));
const text = [
  '#level format=v1 id=door-open-calls',
  '[plan]',
  ...rows(() => '.'),
  '[floor]',
  ...rows(() => '0').map((r) => r.replaceAll('#', '0')),
  '[ceil]',
  ...rows(() => '8').map((r) => r.replaceAll('#', '0')),
  '[tags]',
  // The k-th door in row order (SIDE / 2 a row, at the cells where x + y is even) is GLYPHS[k % 4].
  ...rows((x, y) => ((x + y) % 2 === 0 ? (GLYPHS[(((y - 1) * SIDE) / 2 + ((x - 1) >> 1)) % GLYPHS.length] ?? '=') : '.')).map((r) => r.replaceAll('#', '.')),
  '[things]',
  'player 1.5 2.5',
  '',
].join('\n');
const parsed = parseLevel(text);
if (!parsed.ok) throw new Error(`door-open-calls: ${parsed.line}:${parsed.col}: ${parsed.reason}`);
const world = createWorld(parsed.level);
const movers = world.movers;
const doors = movers.length;
if (doors < WARMUP_OPENINGS + RUNS * OPENINGS) throw new Error(`door-open-calls: ${doors} doors, fewer than the openings`);
const cells = Int32Array.from(movers, (m) => m.cells[0] ?? 0);
const NOBODY: readonly never[] = [];

/**
 * [0] the next door to open, [1] the openings that reached their full travel in span / DOOR_SPEED ticks, [2] the
 * openings of a locked door, [3] the openings that returned HELD without the door's own key and with every other.
 */
const count = new Int32Array(4);
const keep: unknown[] = [];

function openAll(n: number): void {
  for (let k = 0; k < n; k++) {
    const d = count[0] ?? 0;
    const m = movers[d];
    if (m === undefined) return;
    const left = useCell(world, cells[d] ?? 0, HELD);
    if (m.key !== 0) count[2] = (count[2] ?? 0) + 1;
    if (left === (HELD ^ m.key)) count[3] = (count[3] ?? 0) + 1;
    const steps = m.span / DOOR_SPEED;
    for (let t = 0; t < steps; t++) tickWorld(world, NOBODY);
    if (m.travel === m.span) count[1] = (count[1] ?? 0) + 1;
    if (control) keep.push({ door: d });
    count[0] = d + 1;
  }
}

for (let c = 0; c < WARMUP_OPENINGS / WARMUP_BATCH; c++) openAll(WARMUP_BATCH);

/** heapUsed growth and gc entries across openAll(n), after gc() twice. */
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
  openAll(n);
  const heap1 = process.memoryUsage().heapUsed;
  await new Promise((r) => setTimeout(r, 50)); // gc entries are delivered asynchronously
  obs.disconnect();
  return { minor, other, growth: heap1 - heap0 };
}

// The measurement's own cost (the observer, the heap reads), then the openings.
const baseline = await measure(0);
const runs: { minorGc: number; otherGc: number; heapGrowth: number }[] = [];
for (let r = 0; r < RUNS; r++) {
  const m = await measure(OPENINGS);
  runs.push({ minorGc: m.minor, otherGc: m.other, heapGrowth: m.growth });
}
let latched = 0;
for (let d = 0; d < (count[0] ?? 0); d++) {
  const m = movers[d];
  if (m !== undefined && m.phase === MoverPhase.open && m.travel === m.span) latched++;
}
process.stdout.write(`${JSON.stringify({ doors, opened: count[1], latched, keyDoors: count[2], keysLeft: count[3], runs, baseline: baseline.growth })}\n`);
