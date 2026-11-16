import { describe, expect, it } from 'vitest';
import { FIX16_ONE, FIX8_ONE, fromFix8, lerpFix8, mulFix16, toFix16, toFix8 } from '../../src/core/math/fixed.ts';
import { schmitt, schmittBand } from '../../src/core/math/schmitt.ts';

describe('fixed point', () => {
  it('converts 8.8 and 16.16', () => {
    expect(FIX8_ONE).toBe(256);
    expect(FIX16_ONE).toBe(65536);
    expect(toFix8(1.5)).toBe(384);
    expect(fromFix8(384)).toBe(1.5);
    expect(toFix16(-0.25)).toBe(-16384);
  });

  it('lerpFix8 hits both ends exactly and floors in between', () => {
    expect(lerpFix8(100, 200, 0)).toBe(100);
    expect(lerpFix8(100, 200, 256)).toBe(200);
    expect(lerpFix8(100, 200, 128)).toBe(150);
    expect(lerpFix8(200, 100, 1)).toBe(199); // 200 + floor(-100/256)
  });

  it('mulFix16 multiplies and floors', () => {
    expect(mulFix16(toFix16(1.5), toFix16(2))).toBe(toFix16(3));
    expect(mulFix16(toFix16(-1.5), toFix16(0.5))).toBe(toFix16(-0.75));
    expect(mulFix16(1, 1)).toBe(0);
  });
});

describe('schmitt', () => {
  const band = schmittBand(2, 2.5);

  it('turns on at ≥ hi, off at ≤ lo, and holds in between', () => {
    expect(schmitt(false, 2.4, band)).toBe(false);
    expect(schmitt(false, 2.5, band)).toBe(true);
    expect(schmitt(true, 2.1, band)).toBe(true);
    expect(schmitt(true, 2, band)).toBe(false);
    expect(schmitt(false, 2.1, band)).toBe(false);
  });

  it('a value oscillating inside the band never toggles', () => {
    let on = true;
    for (let i = 0; i < 100; i++) on = schmitt(on, i % 2 === 0 ? 2.01 : 2.49, band);
    expect(on).toBe(true);
  });

  it('rejects an empty band', () => {
    expect(() => schmittBand(2, 2)).toThrow();
  });
});
