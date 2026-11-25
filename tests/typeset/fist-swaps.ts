// The dry run (tests/replays/dry-run.replay.txt) with a manual swap to the fist after each of its rifle shots, for the
// on-screen trace checks with the fist drawn (tests/typeset/shots-fist.test.ts and its control): k ticks after a shot
// (k = 1, 2, 3 in turn) the stream presses 3, and presses 1 again on the tick before the shared cooldown lets the
// rifle fire, so the fist is drawn, lowered and rising after the gun's shot (typeset/weapon.ts), for the rest of the
// shot's trace. A swap changes only the weapon in hand while the cooldown runs down (sim/actors.ts selectWeapon,
// playerFire), so no strike, shot or step moves: the stream's sim runs as the dry run's. A shot after whose tick the
// dry run presses a weapon itself before its cooldown runs out keeps the dry run's presses: its 3rd (the 2 that
// selects the launcher) and its 5th (the refused 2, then the dry run's own 3, two ticks after the shot).

import { parseLevel } from '../../src/core/level/format.ts';
import { compressIntents, expandReplay, type Replay } from '../../src/core/replay/format.ts';
import type { TickIntent } from '../../src/core/sim/input.ts';
import { createSim, stepSim } from '../../src/core/sim/state.ts';
import { RIFLE_PERIOD_TICKS } from '../../src/core/tuning.ts';
import { level, replay } from '../determinism/shared.ts';

/** A rifle shot and, when the fist is drawn through the rest of its trace, the age (ticks after it) from which it is. */
export interface FistShot {
  readonly tick: number;
  readonly fistFrom: number | null;
}

export interface FistSwaps {
  readonly stream: Replay;
  /** The dry run's rifle shots, in order. */
  readonly shots: readonly FistShot[];
}

/** The dry run with the swaps. */
export function fistSwaps(): FistSwaps {
  const rp = replay('dry-run');
  const intents = expandReplay(rp);
  const lv = parseLevel(level(rp.header.level));
  if (!lv.ok) throw new Error(lv.reason);
  const sim = createSim(lv.level, rp.header.seed);
  const ticks: number[] = [];
  const weapon: number[] = [sim.act.weapon];
  for (const x of intents) {
    stepSim(sim, x);
    weapon.push(sim.act.weapon);
    if (sim.act.shotWeapon === 1) ticks.push(sim.tick);
  }
  // Tick t's intent is intents[t − 1]; the next rifle shot can come at T + RIFLE_PERIOD_TICKS at the earliest.
  const back = RIFLE_PERIOD_TICKS - 1;
  const out: TickIntent[] = intents.slice();
  const shots: FistShot[] = [];
  let n = 0;
  for (const T of ticks) {
    const pressed = intents.slice(T, T + back).some((x) => x.weapon !== 0);
    if (pressed || T + back > intents.length) {
      // The dry run's own presses: the fist drawn from the tick it is in hand, if within the trace.
      const own = weapon.slice(T, T + 4).indexOf(3);
      shots.push({ tick: T, fistFrom: own < 0 ? null : own });
      continue;
    }
    const k = 1 + (n++ % 3);
    out[T + k - 1] = { ...out[T + k - 1]!, weapon: 3 };
    out[T + back - 1] = { ...out[T + back - 1]!, weapon: 1 };
    shots.push({ tick: T, fistFrom: k });
  }
  return { stream: { ...rp, runs: compressIntents(out) }, shots };
}
