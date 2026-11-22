// Projectile spawners (task 1.8, for the stress arena): each `spawner` thing
// throws a creature-side projectile along its facing every SPAWNER_PERIOD_TICKS
// (staggered by SPAWNER_STAGGER_TICKS per spawner) while the player is alive,
// within SPAWNER_RANGE and in its line of sight. They hold no state: whether
// one fires is a function of the tick and the player, so a level whose
// spawners never see the player runs exactly as before.

import { describe, expect, it } from 'vitest';
import { liveProjectiles } from '../../src/core/sim/actors.ts';
import { IDLE_INTENT } from '../../src/core/sim/input.ts';
import { createSim, encodeSim, stepSim, type Sim } from '../../src/core/sim/state.ts';
import { PLAYER_MAX_HEALTH, SPAWNER_DAMAGE, SPAWNER_PERIOD_TICKS, SPAWNER_RANGE, SPAWNER_SPEED, SPAWNER_STAGGER_TICKS } from '../../src/core/tuning.ts';
import { level } from '../render/scene.ts';

const run = (s: Sim, n: number): void => {
  for (let t = 0; t < n; t++) stepSim(s, IDLE_INTENT);
};

/** A corridor `len` cells long inside, 3 rows. */
const corridor = (len: number, things: string[], wallAt = -1) => {
  const wall = '#'.repeat(len + 2);
  const mid = [...`#${'.'.repeat(len)}#`].map((c, i) => (i === wallAt ? '#' : c)).join('');
  return level({ plan: [wall, `#${'.'.repeat(len)}#`, mid, `#${'.'.repeat(len)}#`, wall], things });
};

/** The tick (1-based, after stepSim) on which spawner k fires first. */
const firstShotTick = (k: number): number => {
  for (let t = 1; t <= SPAWNER_PERIOD_TICKS; t++) if ((t + k * SPAWNER_STAGGER_TICKS) % SPAWNER_PERIOD_TICKS === 0) return t;
  return -1;
};

describe('projectile spawners', () => {
  it('a spawner that sees the player throws one projectile along its facing every SPAWNER_PERIOD_TICKS, at SPAWNER_SPEED', () => {
    // The spawner faces south (90°) across the corridor; the player stands east of it, out of the projectile's lane.
    const s = createSim(corridor(12, ['player 9.5 2.5 180', 'spawner 2.5 1.5 90']), 1);
    const t0 = firstShotTick(0);
    run(s, t0 - 1);
    expect(liveProjectiles(s.act)).toBe(0);
    stepSim(s, IDLE_INTENT);
    expect(liveProjectiles(s.act)).toBe(1);
    const a = s.act;
    const k = a.pAlive.indexOf(1);
    expect(a.pFromPlayer[k]).toBe(0);
    const y0 = a.pY[k]!;
    stepSim(s, IDLE_INTENT);
    expect(a.pX[k]).toBeCloseTo(2.5, 9);
    expect(a.pY[k]! - y0).toBeCloseTo(SPAWNER_SPEED, 9);
    // The next shot comes one period after the first (the first one has hit the south wall by then).
    run(s, SPAWNER_PERIOD_TICKS - 2);
    expect(liveProjectiles(s.act)).toBe(0);
    stepSim(s, IDLE_INTENT);
    expect(liveProjectiles(s.act)).toBe(1);
  });

  it('spawners are staggered by SPAWNER_STAGGER_TICKS, in thing order', () => {
    const s = createSim(corridor(12, ['player 11.5 2.5 180', 'spawner 2.5 1.5 90', 'spawner 4.5 1.5 90']), 1);
    const t0 = firstShotTick(0);
    const t1 = firstShotTick(1);
    expect(t0).not.toBe(t1);
    const counts: number[] = [];
    for (let t = 1; t <= Math.max(t0, t1); t++) {
      stepSim(s, IDLE_INTENT);
      counts.push(liveProjectiles(s.act));
    }
    expect(counts[Math.min(t0, t1) - 1]).toBe(1);
    expect(counts[Math.max(t0, t1) - 1]).toBe(2);
  });

  it('its projectile hits a player in its lane for SPAWNER_DAMAGE', () => {
    const s = createSim(corridor(12, ['player 6.5 2.5 180', 'spawner 2.5 2.5 0']), 1);
    run(s, firstShotTick(0) + Math.ceil(5 / SPAWNER_SPEED));
    expect(s.act.health).toBe(PLAYER_MAX_HEALTH - SPAWNER_DAMAGE);
  });

  it('out of SPAWNER_RANGE, behind a wall, or with the player dead, a spawner never fires; and it adds no sim state', () => {
    const far = Math.ceil(SPAWNER_RANGE) + 4;
    const cases = [
      corridor(far + 2, [`player ${far + 1.5} 2.5 180`, 'spawner 1.5 1.5 90']),
      corridor(12, ['player 9.5 2.5 180', 'spawner 2.5 2.5 90'], 6),
    ];
    for (const lv of cases) {
      const s = createSim(lv, 1);
      const quiet = createSim({ ...lv, things: lv.things.filter((t) => t.kind !== 'spawner') }, 1);
      for (let t = 0; t < 2 * SPAWNER_PERIOD_TICKS; t++) {
        stepSim(s, IDLE_INTENT);
        stepSim(quiet, IDLE_INTENT);
        expect(liveProjectiles(s.act)).toBe(0);
      }
      expect(encodeSim(s)).toEqual(encodeSim(quiet));
    }
    const dead = createSim(corridor(12, ['player 9.5 2.5 180', 'spawner 2.5 1.5 90']), 1);
    dead.act.health = 0;
    run(dead, 2 * SPAWNER_PERIOD_TICKS);
    expect(liveProjectiles(dead.act)).toBe(0);
  });
});
