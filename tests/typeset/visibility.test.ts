// The visibility rule (origin R8; plan: "Lighting and visibility"), written
// before the function: every constant is used by name, never by value.

import { describe, expect, it } from 'vitest';
import { Family, SHADES } from '../../src/core/typeset/palette.gen.ts';
import { ALERT_SHADE_OFFSET } from '../../src/core/typeset/palette.spec.ts';
import { creatureVisibility, pickupVisible, VIS_HIDDEN, visShade, visUpper } from '../../src/core/typeset/visibility.ts';
import { ALERT_STEP, D_CLOSE, FLOOR_LEVEL, L_DARK, MAX_RANGE, MAX_RANGE_CUT } from '../../src/core/tuning.ts';
import { COLOR_META } from '../palette/palette.meta.gen.ts';

/** The species families (the creatures' own colours; hurt is the hit cue's, with no alert step). */
const SPECIES = [Family.threatA, Family.threatB];
const Y = (family: number, shade: number): number => COLOR_META[family * SHADES + shade]!.Y;
const LIGHTS = [0, L_DARK - 1, L_DARK, 64, 128, 200, 255];
const DISTS = [0, 1, D_CLOSE, D_CLOSE + 1, MAX_RANGE_CUT, MAX_RANGE, MAX_RANGE * 2, Infinity];

describe('creatureVisibility', () => {
  it('an unaware creature at D_CLOSE + 1 in L_DARK − 1 is absent', () => {
    expect(creatureVisibility(false, D_CLOSE + 1, L_DARK - 1)).toBe(VIS_HIDDEN);
  });

  it('an unaware creature in the dark is still drawn within D_CLOSE, and in L_DARK at any range', () => {
    expect(creatureVisibility(false, D_CLOSE, L_DARK - 1)).not.toBe(VIS_HIDDEN);
    expect(creatureVisibility(false, D_CLOSE + 1, L_DARK)).not.toBe(VIS_HIDDEN);
    expect(creatureVisibility(false, MAX_RANGE, L_DARK)).not.toBe(VIS_HIDDEN);
  });

  it('an alerted creature at max range (and beyond the cast range) is uppercase at ≥ FLOOR_LEVEL, even in total darkness', () => {
    for (const d of [MAX_RANGE_CUT, MAX_RANGE, MAX_RANGE * 2, Infinity]) {
      for (const light of [0, L_DARK - 1]) {
        const v = creatureVisibility(true, d, light);
        expect(v, `d=${d} light=${light}`).not.toBe(VIS_HIDDEN);
        expect(visShade(v)).toBeGreaterThanOrEqual(FLOOR_LEVEL);
        expect(visUpper(v)).toBe(true);
      }
    }
  });

  it('alerting shows uppercase on the same tick: the case follows the tick’s alert input, with no history', () => {
    const alertAt = 5;
    for (let tick = 0; tick < 10; tick++) {
      const alerted = tick >= alertAt;
      const v = creatureVisibility(alerted, D_CLOSE + 1, 128);
      expect(visUpper(v), `tick ${tick}`).toBe(alerted);
    }
  });

  it('every visible shade is at least FLOOR_LEVEL; unaware creatures are lowercase', () => {
    for (const d of DISTS) {
      for (const light of LIGHTS) {
        for (const alerted of [false, true]) {
          const v = creatureVisibility(alerted, d, light);
          if (v === VIS_HIDDEN) continue;
          expect(visShade(v)).toBeGreaterThanOrEqual(FLOOR_LEVEL);
          expect(visShade(v)).toBeLessThan(SHADES);
          expect(visUpper(v)).toBe(alerted);
        }
      }
    }
  });

  it('the alerted shade is the unaware shade + ALERT_SHADE_OFFSET and meets the ALERT_STEP ratio under identical light', () => {
    let checked = 0;
    for (const d of DISTS) {
      for (const light of LIGHTS) {
        const u = creatureVisibility(false, d, light);
        if (u === VIS_HIDDEN) continue;
        const a = creatureVisibility(true, d, light);
        expect(visShade(a)).toBe(visShade(u) + ALERT_SHADE_OFFSET);
        for (const f of SPECIES) expect(Y(f, visShade(a)) / Y(f, visShade(u))).toBeGreaterThanOrEqual(ALERT_STEP);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('a brighter cell never makes a creature dimmer', () => {
    for (const d of DISTS) {
      for (const alerted of [false, true]) {
        let prev = -1;
        for (let light = 0; light < 256; light++) {
          const v = creatureVisibility(alerted, d, light);
          const s = v === VIS_HIDDEN ? -1 : visShade(v);
          expect(s).toBeGreaterThanOrEqual(prev);
          prev = s;
        }
      }
    }
  });
});

describe('pickupVisible', () => {
  it('a pickup keeps a dim floor within D_CLOSE and may be hidden beyond it in total darkness', () => {
    expect(pickupVisible(D_CLOSE, 0)).toBe(true);
    expect(pickupVisible(D_CLOSE + 1, L_DARK - 1)).toBe(false);
    expect(pickupVisible(D_CLOSE + 1, L_DARK)).toBe(true);
  });
});
