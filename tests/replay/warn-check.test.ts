// The unwarned-hit detector (task 1.5; plan: "Actor channel": "A replay
// asserts zero unwarned hits. An unwarned-hit detector must catch a
// deliberately planted unwarned shot"). Its negative controls come first: a
// detector that cannot fail proves nothing. A hitscan hit is warned when its
// attacker's warning was on for each of the WARN_TICKS ticks before the hit.

import { describe, expect, it } from 'vitest';
import { parseLevel } from '../../src/core/level/format.ts';
import type { Replay } from '../../src/core/replay/format.ts';
import { runReplay } from '../../src/core/replay/run.ts';
import { createWarnCheck, observeWarnTick, type WarnCheck } from '../../src/core/replay/warn-check.ts';
import type { Session } from '../../src/core/session.ts';
import { createSim, stepSim, type Sim } from '../../src/core/sim/state.ts';
import { Warn } from '../../src/core/sim/warn.ts';
import { WARN_TICKS } from '../../src/core/tuning.ts';
import { level, REPLAY_NAMES, REPLAY_TIMEOUT_MS, replay } from '../determinism/shared.ts';

const LEVEL = level('typesetter-test');

/** Feeds one tick of a Session's debug state. */
function observeSession(c: WarnCheck, s: Session): void {
  const st = s.state();
  const on = st.warnings.map((w) => w.attacker);
  observeWarnTick(c, s.tick, on, on.length, st.hits, st.hits.length);
}

/** Feeds one tick read straight from the sim (for a sim the Session cannot build: the planted control). */
function observeSim(c: WarnCheck, s: Sim): void {
  const a = s.act;
  const on: number[] = [];
  for (let i = 0; i < a.n; i++) if (a.warn.state[i] === Warn.warning) on.push(a.cId[i]!);
  observeWarnTick(c, s.tick, on, on.length, a.hitBy, a.hitN);
}

/** Runs a replay's intents through a bare sim. */
function runSim(rp: Replay, warnTicks: number): WarnCheck {
  const lv = parseLevel(LEVEL);
  if (!lv.ok) throw new Error(lv.reason);
  const sim = createSim(lv.level, rp.header.seed, { warnTicks });
  const c = createWarnCheck();
  observeSim(c, sim);
  for (const run of rp.runs) {
    for (let i = 0; i < run.count; i++) {
      stepSim(sim, run.intent);
      observeSim(c, sim);
    }
  }
  return c;
}

describe('the detector: negative controls', () => {
  it('flags a hit with no warning, a warning one tick short, and a warning with a gap; passes a full one', () => {
    const cases: [string, number[], number][] = [
      ['none', [], 1],
      ['short', Array.from({ length: WARN_TICKS - 1 }, (_, k) => k), 1],
      ['gap', Array.from({ length: WARN_TICKS }, (_, k) => k).filter((k) => k !== 5), 1],
      ['full', Array.from({ length: WARN_TICKS }, (_, k) => k), 0],
    ];
    for (const [name, onTicks, unwarned] of cases) {
      const c = createWarnCheck();
      for (let t = 0; t < WARN_TICKS; t++) observeWarnTick(c, t, onTicks.includes(t) ? [7] : [], onTicks.includes(t) ? 1 : 0, [], 0);
      observeWarnTick(c, WARN_TICKS, [], 0, [7], 1);
      expect(c.unwarned, name).toBe(unwarned);
      expect(c.hits, name).toBe(1);
      if (unwarned > 0) expect(c.first, name).toEqual({ tick: WARN_TICKS, attacker: 7 });
    }
  });

  it('another attacker’s warning does not cover a hit', () => {
    const c = createWarnCheck();
    for (let t = 0; t < WARN_TICKS; t++) observeWarnTick(c, t, [3], 1, [], 0);
    observeWarnTick(c, WARN_TICKS, [], 0, [4], 1);
    expect(c.unwarned).toBe(1);
  });

  it.each(['warn-at-tick-100', 'crowd-alert'])('%s with WARN_TICKS = 0 (a planted unwarned shot) reports at least 1 unwarned hit', (name) => {
    const c = runSim(replay(name), 0);
    expect(c.hits).toBeGreaterThan(0);
    expect(c.unwarned).toBeGreaterThanOrEqual(1);
  }, REPLAY_TIMEOUT_MS);
});

describe('zero unwarned hits on the committed replays', () => {
  it('the same bare-sim run with the real WARN_TICKS is clean (the control differs only in warnTicks)', () => {
    const c = runSim(replay('warn-at-tick-100'), WARN_TICKS);
    expect(c.hits).toBeGreaterThan(0);
    expect(c.unwarned).toBe(0);
  });

  it.each(REPLAY_NAMES)('%s', (name) => {
    const c = createWarnCheck();
    const rp = replay(name);
    const { session } = runReplay(rp, level(rp.header.level), { to: 0 });
    observeSession(c, session);
    runReplay(rp, level(rp.header.level), { onTick: (s) => observeSession(c, s) });
    expect(c.unwarned, c.first === null ? '' : `tick ${c.first.tick}, attacker ${c.first.attacker}`).toBe(0);
    expect(c.hits).toBeGreaterThan(0); // the test level's creatures shoot in every replay: the check is not vacuous
  }, REPLAY_TIMEOUT_MS);
});
