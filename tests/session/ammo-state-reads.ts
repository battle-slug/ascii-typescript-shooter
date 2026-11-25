// Session.ammoState read READS times, measured as tools/alloc-check.ts measures
// a case: after a warm-up, gc() twice, then a PerformanceObserver on gc entries
// and heapUsed around the reads. It runs in its own process, never in the
// Vitest worker (tests/session/ammo-state.test.ts starts it):
//
//   node --expose-gc tests/session/ammo-state-reads.ts [--control]
//
// It prints { reads, counted, states, minorGc, otherGc, heapGrowth, baseline }
// on one line: states is each Session's state, read once (the signal off, low,
// out with a gun in hand, out with the fist, and a dead player's), counted the
// sum of every read (the reads take the five in turn), and baseline the growth
// the same measurement shows around no reads at all (its observer and heap
// reads). --control is the negative control: each read keeps a fresh object
// alive.
//
// The Sessions are the production page's kind, made without the dev formats.
// The reads run in a function called many times in the warm-up, as a frame
// function is, under alloc-check's V8 flags, so the measured call runs
// optimised; and they sum into an Int32Array, so the summing boxes no double
// in any tier.

import { constants, PerformanceObserver } from 'node:perf_hooks';
import { setFlagsFromString } from 'node:v8';
import { createSession, type Session } from '../../src/core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { V8_FLAGS } from '../../tools/alloc-check.ts';
import { readLevel } from '../../tools/lib/files.ts';

const READS = 10_000;
const WARMUP_CALLS = 2_000;

for (const f of V8_FLAGS) setFlagsFromString(f);
const gc = (globalThis as { gc?: () => void }).gc;
if (typeof gc !== 'function') {
  process.stderr.write('run with node --expose-gc\n');
  process.exit(2);
}
const control = process.argv.includes('--control');
const level = readLevel('typesetter-test');
const TOGGLE: TickIntent = { ...IDLE_INTENT, toggleImmortal: 1 };
const FIRE: TickIntent = { ...IDLE_INTENT, fire: 1 };
const run = (...parts: (readonly [number, TickIntent])[]): TickIntent[] => parts.flatMap(([n, x]) => Array.from({ length: n }, () => x));
/** A Session at seed 0 after `ticks`. */
function at(ticks: readonly TickIntent[]): Session {
  const s = createSession({ level, seed: 0, layout: 'pixel4a-portrait' });
  if (ticks.length > 0) s.step(ticks, { render: 'none' });
  return s;
}
// Immortal, fire held from tick 2: 5 rounds from tick 266, none from 296; the fist pressed at 0; mortal with fire held, dead on tick 683.
const sessions: readonly Session[] = [
  at([]),
  at(run([1, TOGGLE], [269, FIRE])),
  at(run([1, TOGGLE], [319, FIRE])),
  at(run([1, TOGGLE], [319, FIRE], [1, { ...IDLE_INTENT, weapon: 3 }])),
  at(run([1, IDLE_INTENT], [699, FIRE])),
];
const n = sessions.length;
/** The sum of every read. */
const counted = new Int32Array(1);
const keep: unknown[] = [null, null];

function readAll(reads: number): void {
  for (let k = 0; k < reads; k++) {
    const s = sessions[k % n] as Session;
    if (control) {
      const o = { state: s.ammoState };
      keep[k & 1] = o;
      counted[0] = (counted[0] ?? 0) + o.state;
    } else counted[0] = (counted[0] ?? 0) + s.ammoState;
  }
}

for (let c = 0; c < WARMUP_CALLS; c++) readAll(100);

/** heapUsed growth and gc entries across readAll(reads), after gc() twice. */
async function measure(reads: number): Promise<{ minor: number; other: number; growth: number }> {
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
  readAll(reads);
  const heap1 = process.memoryUsage().heapUsed;
  await new Promise((r) => setTimeout(r, 50)); // gc entries are delivered asynchronously
  obs.disconnect();
  return { minor, other, growth: heap1 - heap0 };
}

// The measurement's own cost (the observer, the heap reads), then the reads.
const baseline = await measure(0);
counted[0] = 0;
const reads = await measure(READS);
const states = sessions.map((s) => s.ammoState);
process.stdout.write(`${JSON.stringify({ reads: READS, counted: counted[0], states, minorGc: reads.minor, otherGc: reads.other, heapGrowth: reads.growth, baseline: baseline.growth })}\n`);
