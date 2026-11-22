// Degrade-step invariants (plan: "Performance", Invariants): a step change
// never changes R3–R6, R12 or the column count. Each committed replay runs at
// every step; at each tick the steps agree on the grid and the turn (cols, rows,
// stride, M, col0, frac), the actor channel (the entity plane), the sim, and the
// R3 lint passes. Switching steps mid-run is render-only and leaves no state.

import { describe, expect, it } from 'vitest';
import { findR3Violation, formatR3Violation } from '../../src/core/typeset/classes.ts';
import { DEGRADE_MAX } from '../../src/core/options.ts';
import { runReplay, sessionForReplay } from '../../src/core/replay/run.ts';
import type { Session } from '../../src/core/session.ts';
import { readLevel, readReplay, replayPath } from '../../tools/lib/files.ts';

const LEVEL = readLevel('typesetter-test');
const NAMES = ['turn-sweep', 'walk-route', 'door-use'];
const STEPS = Array.from({ length: DEGRADE_MAX + 1 }, (_, i) => i);

interface TickView {
  readonly grid: readonly number[];
  readonly entity: number;
  readonly sim: number;
  readonly semantic: number;
}

function view(s: Session): TickView {
  const m = s.frame('cells').meta;
  const v = findR3Violation(s.frame('cells'), s.overlay);
  if (v !== null) throw new Error(formatR3Violation(v));
  return { grid: [m.cols, m.rows, m.stride, m.M, m.col0, m.frac], entity: s.planeHashes().entity, sim: s.simHash(), semantic: s.planeHashes().semantic };
}

function runAt(name: string, step: number): TickView[] {
  const replay = readReplay(replayPath(name));
  const out: TickView[] = [];
  const s = sessionForReplay(replay, LEVEL, { name });
  s.setOptions({ degradeStep: step });
  out.push(view(s));
  for (const run of replay.runs) {
    for (let i = 0; i < run.count; i++) {
      s.step(run.intent, { render: 'every' });
      out.push(view(s));
    }
  }
  return out;
}

describe.each(NAMES)('%s at every degrade step', (name) => {
  const runs = STEPS.map((step) => runAt(name, step));

  it('keeps the grid, the turn (R12), the actor channel (R4–R6) and the sim identical, with R3 clean (checked per tick)', () => {
    for (const r of runs.slice(1)) {
      expect(r.length).toBe(runs[0]!.length);
      for (let t = 0; t < r.length; t++) {
        expect(r[t]!.grid, `tick ${t}`).toEqual(runs[0]![t]!.grid);
        expect(r[t]!.entity, `tick ${t}`).toBe(runs[0]![t]!.entity);
        expect(r[t]!.sim, `tick ${t}`).toBe(runs[0]![t]!.sim);
      }
    }
  });
});

describe('switching steps mid-run', () => {
  it('is render-only: the frame at step 0 after a round trip through every step is the step-0 frame', () => {
    const replay = readReplay(replayPath('walk-route'));
    const ref = runReplay(replay, LEVEL, { to: 120 }).session;
    const s = runReplay(replay, LEVEL, { to: 120 }).session;
    const before = s.frame('cells').meta;
    for (const step of [...STEPS, 0]) {
      s.setOptions({ degradeStep: step });
      const m = s.frame('cells').meta;
      expect([m.cols, m.rows, m.M, m.col0, m.frac]).toEqual([before.cols, before.rows, before.M, before.col0, before.frac]);
      expect(s.simHash()).toBe(ref.simHash());
    }
    expect(s.frame('golden')).toBe(ref.frame('golden'));
  });

  it('the range cut lever is live: past MAX_RANGE_CUT the far rooms of the start view are beyond the cast', () => {
    const at = (step: number): TickView => {
      const s = sessionForReplay(readReplay(replayPath('turn-sweep')), LEVEL, { name: 'turn-sweep' });
      s.setOptions({ degradeStep: step });
      return view(s);
    };
    expect(at(1).semantic).not.toBe(at(0).semantic);
  });
});
