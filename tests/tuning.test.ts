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

  it('pins the input contract values from the plan', () => {
    expect(T.EDGE_GUARD_PX).toBe(20);
    expect(T.MOUSE_MAX_COUNTS).toBe(200);
  });

  it('a warning lasts long enough to be presented WARN_MIN_PRESENTED times at maximum catch-up', () => {
    expect(Math.floor(T.WARN_TICKS / T.MAX_TICKS_PER_FRAME)).toBeGreaterThanOrEqual(T.WARN_MIN_PRESENTED);
  });

  it('keeps sim durations in whole ticks and BAM rates in whole units', () => {
    for (const v of [T.WARN_TICKS, T.KEY_TURN_BAM_PER_TICK, T.MAX_TICKS_PER_FRAME, T.TIER30_MIN_TICKS]) expect(Number.isInteger(v)).toBe(true);
  });

  it('TUNING collects every exported constant and is frozen', () => {
    const { TUNING, ...rest } = T;
    expect(TUNING).toEqual(rest);
    expect(Object.isFrozen(TUNING)).toBe(true);
  });
});
