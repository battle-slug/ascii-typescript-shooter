// The presented-frames invariant (task 1.5; plan: "Render cadence", Catch-up
// cap; "Actor channel": every warning is presented for ≥ WARN_MIN_PRESENTED
// frames before its shot). Real sim warnings driven through pace() with a fake
// clock, at sustained maximum catch-up, in every tier and phase alignment; a
// warning counts as presented on a frame that typesets and presents while it
// is active. The negative control drops the catch-up cap and must fail.

import { describe, expect, it } from 'vitest';
import { createLoopState, pace, type PacingTier } from '../../src/core/sim/loop.ts';
import { IDLE_INTENT } from '../../src/core/sim/input.ts';
import { createSim, stepSim, type Sim } from '../../src/core/sim/state.ts';
import { Warn } from '../../src/core/sim/warn.ts';
import { DT_MS, MAX_TICKS_PER_FRAME, WARN_MAX, WARN_MIN_PRESENTED } from '../../src/core/tuning.ts';
import { level } from '../render/scene.ts';

const wall = '#'.repeat(14);

/** A room with WARN_MAX + 1 gunners that all see the player: warnings back to back, with a queue. */
function gunnerSim(): Sim {
  const things = ['player 1.5 3.5 0'];
  for (let k = 0; k <= WARN_MAX; k++) things.push(`gunner ${8.5 + (k % 2)} ${1.5 + k} 180`);
  const s = createSim(level({ plan: [wall, ...Array.from({ length: 5 }, () => `#${'.'.repeat(12)}#`), wall], things }), 1);
  s.act.health = 1_000_000;
  return s;
}

/** Active warning ids. */
function active(s: Sim): number[] {
  const out: number[] = [];
  for (let i = 0; i < s.act.n; i++) if (s.act.warn.state[i] === Warn.warning) out.push(s.act.warn.id[i]!);
  return out;
}

interface Tally {
  /** Presented frames per warning id. */
  readonly presented: Map<number, number>;
  /** Warning ids whose shot landed. */
  readonly fired: Set<number>;
}

/**
 * Runs `lead` plain ticks (the phase alignment), then frames: `ticksOf(frame)`
 * ticks each, typeset and presented as `show(frame)` says.
 */
function tally(lead: number, frames: number, ticksOf: (f: number) => { ticks: number; shown: boolean }): Tally {
  const s = gunnerSim();
  const presented = new Map<number, number>();
  const fired = new Set<number>();
  const idOf = new Map<number, number>(); // attacker entity → its current warning id
  for (let t = 0; t < lead; t++) stepSim(s, IDLE_INTENT);
  for (let f = 0; f < frames; f++) {
    const { ticks, shown } = ticksOf(f);
    for (let t = 0; t < ticks; t++) {
      stepSim(s, IDLE_INTENT);
      for (let h = 0; h < s.act.hitN; h++) fired.add(idOf.get(s.act.hitBy[h]!)!);
      for (let i = 0; i < s.act.n; i++) if (s.act.warn.state[i] === Warn.warning) idOf.set(s.act.cId[i]!, s.act.warn.id[i]!);
    }
    if (shown) for (const id of active(s)) presented.set(id, (presented.get(id) ?? 0) + 1);
  }
  return { presented, fired };
}

/** pace() at a fake clock with every frame `late` ms after the last. */
function paced(tier: PacingTier, P: number, late: number): (f: number) => { ticks: number; shown: boolean } {
  const st = createLoopState();
  pace(st, 0, P, tier); // primed
  return (f) => {
    const r = pace(st, (f + 1) * late, P, tier);
    return { ticks: r.ticks, shown: r.typeset && r.present };
  };
}

const minPresented = (t: Tally): number => Math.min(...[...t.fired].map((id) => t.presented.get(id) ?? 0));

describe('every warning is presented ≥ WARN_MIN_PRESENTED frames before its shot', () => {
  it.each([
    [60, DT_MS],
    [120, 1000 / 120],
    [30, DT_MS],
    ['acc', 1000 / 144],
  ] as const)('tier %s at sustained maximum catch-up, every phase alignment', (tier, P) => {
    for (let lead = 0; lead < MAX_TICKS_PER_FRAME; lead++) {
      const t = tally(lead, 400, paced(tier, P, 50)); // every frame is late enough for the cap
      expect(t.fired.size, `lead ${lead}`).toBeGreaterThan(2 * WARN_MAX);
      expect(minPresented(t), `tier ${tier} lead ${lead}`).toBeGreaterThanOrEqual(WARN_MIN_PRESENTED);
    }
  });

  it('a single 300 ms hitch during warnings still leaves every warning ≥ WARN_MIN_PRESENTED presents', () => {
    for (let lead = 0; lead < 3; lead++) {
      const st = createLoopState();
      pace(st, 0, DT_MS, 60);
      let t = 0;
      const tl = tally(lead, 300, (f) => {
        t += f === 2 || f === 150 ? 300 : DT_MS;
        const r = pace(st, t, DT_MS, 60);
        return { ticks: r.ticks, shown: r.typeset && r.present };
      });
      expect(minPresented(tl), `lead ${lead}`).toBeGreaterThanOrEqual(WARN_MIN_PRESENTED);
    }
  });

  it('negative control: without the catch-up cap (300 ms frames owed in full), a warning is presented fewer times', () => {
    const uncapped = (): { ticks: number; shown: boolean } => ({ ticks: Math.round(300 / DT_MS), shown: true });
    const t = tally(0, 60, uncapped);
    expect(t.fired.size).toBeGreaterThan(0);
    expect(minPresented(t)).toBeLessThan(WARN_MIN_PRESENTED);
  });
});
