import { describe, expect, it } from 'vitest';
import * as T from '../src/core/tuning.ts';

describe('tuning', () => {
  it('pins the cadence contract values from the plan', () => {
    expect(T.TICK_HZ).toBe(60);
    expect(T.DT_MS).toBe(1000 / 60);
    expect(T.MAX_TICKS_PER_FRAME).toBe(3);
    expect(T.WARN_MIN_PRESENTED).toBe(4);
    expect(T.WARN_TICKS).toBe(15);
  });

  it('a warning lasts long enough to be presented WARN_MIN_PRESENTED times at maximum catch-up', () => {
    expect(Math.floor(T.WARN_TICKS / T.MAX_TICKS_PER_FRAME)).toBeGreaterThanOrEqual(T.WARN_MIN_PRESENTED);
  });

  it('keeps sim durations in whole ticks and BAM rates in whole units', () => {
    for (const v of [T.WARN_TICKS, T.KEY_TURN_BAM_PER_TICK, T.MAX_TICKS_PER_FRAME, T.TIER30_MIN_TICKS, T.FIST_PERIOD_TICKS, T.REFILL_TICKS]) expect(Number.isInteger(v)).toBe(true);
  });

  it('pins the slow refill the user asked for: REFILL_AMMO 5 rounds once the player has been out of ammo for 5 s of sim time', () => {
    expect(T.REFILL_TICKS).toBe(5 * T.TICK_HZ);
    expect(T.REFILL_AMMO).toBe(5);
  });

  it('pins the fist as settled for the playtest: a strike every 20 ticks, 10 a blow, a reach of 1 cell along the aim; so a gunner falls to 2 blows and a spitter to 3', () => {
    expect([T.FIST_PERIOD_TICKS, T.FIST_DAMAGE, T.FIST_REACH]).toEqual([20, 10, 1]);
    expect([Math.ceil(T.GUNNER_HEALTH / T.FIST_DAMAGE), Math.ceil(T.SPITTER_HEALTH / T.FIST_DAMAGE)]).toEqual([2, 3]);
  });

  it('a refill brings at most a launcher shot of rounds, so the out-of-ammo signal never blinks off', () => {
    expect(
      T.REFILL_AMMO,
      'REFILL_AMMO <= LAUNCHER_AMMO: the signal shows LOW AMMO at 1 to LAUNCHER_AMMO rounds, so a refill turns OUT OF AMMO into LOW AMMO in place; more rounds would hide the box until the next shots bring LOW and OUT back, a blink every refill with fire held',
    ).toBeLessThanOrEqual(T.LAUNCHER_AMMO);
  });

  it('TUNING collects every exported constant and is frozen', () => {
    const { TUNING, ...rest } = T;
    expect(TUNING).toEqual(rest);
    expect(Object.isFrozen(TUNING)).toBe(true);
  });
});
