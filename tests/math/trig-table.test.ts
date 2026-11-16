import { describe, expect, it } from 'vitest';
import { FALLOFF, FOG, TUNING_INPUTS } from '../../src/core/math/trig-table.gen.ts';
import * as T from '../../src/core/tuning.ts';
import { expNeg } from '../../tools/gen-trig.ts';

describe('FALLOFF table (light falloff by d²/r²)', () => {
  it('has FALLOFF_SIZE entries, full at the centre and dark at the radius', () => {
    expect(FALLOFF.length).toBe(T.FALLOFF_SIZE);
    expect(FALLOFF[0]).toBe(255);
    expect(FALLOFF[T.FALLOFF_SIZE - 1]).toBe(0);
  });

  it('never increases', () => {
    for (let i = 1; i < FALLOFF.length; i++) expect(FALLOFF[i]!, `i=${i}`).toBeLessThanOrEqual(FALLOFF[i - 1]!);
  });

  it('is 255·(1 − u)² / (1 + K·u) at u = i / FALLOFF_SIZE, rounded', () => {
    for (let i = 0; i < FALLOFF.length; i++) {
      const u = i / T.FALLOFF_SIZE;
      expect(FALLOFF[i]).toBe(Math.round((255 * (1 - u) * (1 - u)) / (1 + T.FALLOFF_KNEE * u)));
    }
  });
});

describe('FOG table (visibility by depth)', () => {
  it('has FOG_SIZE entries, clear at depth 0, and never increases', () => {
    expect(FOG.length).toBe(T.FOG_SIZE);
    expect(FOG[0]).toBe(255);
    for (let i = 1; i < FOG.length; i++) expect(FOG[i]!, `i=${i}`).toBeLessThanOrEqual(FOG[i - 1]!);
  });

  it('follows exp(−FOG_DENSITY · depth) within one step (cross-checked with Math.exp)', () => {
    for (let i = 0; i < FOG.length; i++) {
      const depth = i / T.FOG_STEPS_PER_CELL;
      expect(Math.abs(FOG[i]! - 255 * Math.exp(-T.FOG_DENSITY * depth)), `i=${i}`).toBeLessThanOrEqual(0.5 + 1e-9);
    }
  });

  it('the generator uses a basic-ops exp that agrees with Math.exp', () => {
    for (let x = 0; x <= 40; x += 0.37) expect(Math.abs(expNeg(x) - Math.exp(-x))).toBeLessThan(1e-14);
    expect(() => expNeg(-1)).toThrow();
  });

  it('records the tuning inputs it was generated from', () => {
    expect(TUNING_INPUTS).toEqual({
      FALLOFF_SIZE: T.FALLOFF_SIZE,
      FALLOFF_KNEE: T.FALLOFF_KNEE,
      FOG_SIZE: T.FOG_SIZE,
      FOG_STEPS_PER_CELL: T.FOG_STEPS_PER_CELL,
      FOG_DENSITY: T.FOG_DENSITY,
    });
  });
});
