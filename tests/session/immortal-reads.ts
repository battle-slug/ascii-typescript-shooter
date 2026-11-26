// Immortal mode's ledger kept and read READS times, measured as
// tools/alloc-check.ts measures a case: after a warm-up, gc() twice, then a
// PerformanceObserver on gc entries and heapUsed around the calls. It runs in
// its own process, never in the Vitest worker (tests/session/session.test.ts
// starts it):
//
//   node --expose-gc tests/session/immortal-reads.ts [--control]
//
// Each call keeps a 3-hit immortal tick in a hit record (render/hit-record.ts
// recordHits, on stress-arena's tick 16 with the mode on from tick 2: three
// gunner shots, 18 damage through armor 100, 6 of it the armor's share) and
// reads both of the Session's ledger getters, Session.immortalHits and
// Session.wouldHealth, at that tick. It prints { reads, ledger, getters,
// counted, minorGc, otherGc, heapGrowth, baseline } on one line: ledger is the
// record's hits, health kept and armor kept after the READS calls (each run of
// calls starts from an empty ledger, so neither count saturates), getters the
// two getters' values, counted the sum of every read, and baseline the growth
// the same measurement shows around no calls at all (its observer and heap
// reads). --control is the negative control: each read keeps a fresh object
// alive.
//
// The Session is the production page's kind, made without the dev formats.
// The calls run in a function called many times in the warm-up, as a frame
// function is, under alloc-check's V8 flags, so the measured call runs
// optimised; and they sum into an Int32Array, so the summing boxes no double
// in any tier.

import { constants, PerformanceObserver } from 'node:perf_hooks';
import { setFlagsFromString } from 'node:v8';
import { parseLevel } from '../../src/core/level/format.ts';
import { createHitRecord, hitBeforeTick, recordHits } from '../../src/core/render/hit-record.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { createSession } from '../../src/core/session.ts';
import type { TickIntent } from '../../src/core/sim/input.ts';
import { createSim, stepSim } from '../../src/core/sim/state.ts';
import { V8_FLAGS } from '../../tools/alloc-check.ts';
import { readLevel, readReplay, replayPath } from '../../tools/lib/files.ts';

const READS = 10_000;
const WARMUP_CALLS = 2_000;
/** stress-arena's first hit tick: three gunner shots land on it together. */
const TICK = 16;

for (const f of V8_FLAGS) setFlagsFromString(f);
const gc = (globalThis as { gc?: () => void }).gc;
if (typeof gc !== 'function') {
  process.stderr.write('run with node --expose-gc\n');
  process.exit(2);
}
const control = process.argv.includes('--control');
const rp = readReplay(replayPath('stress-arena'));
const text = readLevel(rp.header.level);
// The mode on from tick 2, after tick 1 takes the armor pickups underfoot (armor 100), mortal.
const intents: TickIntent[] = expandReplay(rp)
  .slice(0, TICK)
  .map((x, t) => (t === 1 ? { ...x, toggleImmortal: 1 } : x));
const s = createSession({ level: text, seed: rp.header.seed, layout: rp.header.layout });
s.step(intents, { render: 'none' });
// The same tick in a bare sim and a hit record of its own, so the calls below keep it again and again.
const lv = parseLevel(text);
if (!lv.ok) throw new Error(lv.reason);
const sim = createSim(lv.level, rp.header.seed);
const r = createHitRecord(sim.act.n);
for (const x of intents) {
  hitBeforeTick(r, sim);
  stepSim(sim, x);
  recordHits(r, sim);
}
if (sim.act.immortal !== 1 || sim.act.hurtN !== 3 || sim.act.hurtDamage !== 18 || sim.act.hurtAbsorb !== 6 || sim.act.armor !== 100) {
  process.stderr.write(`tick ${sim.tick} is not the 3-hit immortal tick through armor 100\n`);
  process.exit(1);
}
/** The sum of every read. */
const counted = new Int32Array(1);
const keep: unknown[] = [null, null];

function readAll(n: number): void {
  r.immHits = 0;
  r.keptHealth = 0;
  r.keptArmor = 0;
  for (let k = 0; k < n; k++) {
    recordHits(r, sim);
    if (control) {
      const o = { hits: s.immortalHits, health: s.wouldHealth };
      keep[k & 1] = o;
      counted[0] = (counted[0] ?? 0) + o.hits + o.health;
    } else counted[0] = (counted[0] ?? 0) + s.immortalHits + s.wouldHealth;
  }
}

for (let c = 0; c < WARMUP_CALLS; c++) readAll(100);

/** heapUsed growth and gc entries across readAll(n), after gc() twice. */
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
  readAll(n);
  const heap1 = process.memoryUsage().heapUsed;
  await new Promise((r) => setTimeout(r, 50)); // gc entries are delivered asynchronously
  obs.disconnect();
  return { minor, other, growth: heap1 - heap0 };
}

// The measurement's own cost (the observer, the heap reads), then the calls.
const baseline = await measure(0);
counted[0] = 0;
const reads = await measure(READS);
process.stdout.write(
  `${JSON.stringify({ reads: READS, ledger: [r.immHits, r.keptHealth, r.keptArmor], getters: [s.immortalHits, s.wouldHealth], counted: counted[0], minorGc: reads.minor, otherGc: reads.other, heapGrowth: reads.growth, baseline: baseline.growth })}\n`,
);
