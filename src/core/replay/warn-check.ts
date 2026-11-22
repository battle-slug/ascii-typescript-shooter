// The unwarned-hit detector (task 1.5; plan: "Actor channel"; origin R6: "No
// hitscan attack ever lands without its warning"). Fed one tick at a time
// with the attackers whose warning is on after that tick and the attackers
// whose hitscan shot hit the player on it (Session.state() warnings and hits,
// or the sim directly). A hit at tick t by attacker A is warned when A's
// warning was on for each of the WARN_TICKS ticks before t; anything less
// (no warning, a short one, a gap) is an unwarned hit. Pure; for replay
// checks and the stage gate, not the frame path.

import { WARN_TICKS } from '../tuning.ts';

export interface WarnCheck {
  /** Consecutive ticks each attacker's warning has been on, up to the last tick observed. */
  readonly run: Map<number, number>;
  hits: number;
  unwarned: number;
  /** The first unwarned hit, or null. */
  first: { readonly tick: number; readonly attacker: number } | null;
}

export const createWarnCheck = (): WarnCheck => ({ run: new Map(), hits: 0, unwarned: 0, first: null });

/** Observes one tick: `on[0..nOn)` warning after it, `hitBy[0..nHits)` hit the player on it. */
export function observeWarnTick(c: WarnCheck, tick: number, on: ArrayLike<number>, nOn: number, hitBy: ArrayLike<number>, nHits: number): void {
  for (let h = 0; h < nHits; h++) {
    const a = hitBy[h] ?? 0;
    c.hits++;
    if ((c.run.get(a) ?? 0) < WARN_TICKS) {
      c.unwarned++;
      if (c.first === null) c.first = { tick, attacker: a };
    }
  }
  const next = new Map<number, number>();
  for (let k = 0; k < nOn; k++) {
    const a = on[k] ?? 0;
    next.set(a, (c.run.get(a) ?? 0) + 1);
  }
  c.run.clear();
  for (const [a, n] of next) c.run.set(a, n);
}
