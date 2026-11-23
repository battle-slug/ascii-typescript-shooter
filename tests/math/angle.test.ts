import { describe, expect, it } from 'vitest';
import {
  addYaw,
  BAM_HALF,
  BAM_QUARTER,
  BAM_TURN,
  bamForCol256,
  col256Of,
  MAX_M,
  createRenderYawSlot,
  renderYaw,
  renderYawInto,
  simYaw,
  yawDiff,
} from '../../src/core/math/angle.ts';

describe('SimYaw (BAM, 2^32 per turn)', () => {
  it('has 2^32 units per turn', () => {
    expect(BAM_TURN).toBe(2 ** 32);
    expect(BAM_HALF).toBe(2 ** 31);
    expect(BAM_QUARTER).toBe(2 ** 30);
  });

  it('wraps across 0 / 360° in both directions', () => {
    expect(addYaw(simYaw(0xffffffff), 1)).toBe(0);
    expect(addYaw(simYaw(0), -1)).toBe(0xffffffff);
    expect(addYaw(simYaw(BAM_HALF), -BAM_HALF)).toBe(0);
    expect(simYaw(-1)).toBe(0xffffffff);
    expect(simYaw(BAM_TURN + 5)).toBe(5);
  });

  it('four quarter turns return to the start, exactly', () => {
    let y = simYaw(123456789);
    for (let i = 0; i < 4; i++) y = addYaw(y, BAM_QUARTER);
    expect(y).toBe(123456789);
  });

  it('accepts the full Int32 delta range', () => {
    expect(addYaw(simYaw(0), -(2 ** 31))).toBe(BAM_HALF);
    expect(addYaw(simYaw(0), 2 ** 31 - 1)).toBe(BAM_HALF - 1);
  });

  it('yawDiff is the signed shortest difference', () => {
    expect(yawDiff(simYaw(10), simYaw(4))).toBe(-6);
    expect(yawDiff(simYaw(0xfffffff0), simYaw(0x10))).toBe(0x20);
    expect(yawDiff(simYaw(0x10), simYaw(0xfffffff0))).toBe(-0x20);
  });
});

describe('RenderYaw (col0 + frac from SimYaw)', () => {
  it('bamForCol256 maps back to the same col256, for every c (M = 309) and sampled c (M = 1024)', () => {
    for (let c = 0; c < 309 * 256; c++) expect(col256Of(bamForCol256(c, 309), 309)).toBe(c);
    for (let c = 0; c < MAX_M * 256; c += 97) expect(col256Of(bamForCol256(c, MAX_M), MAX_M)).toBe(c);
  });

  it('colLeft256 === (c − N·128 + M·256) mod (M·256), with col0 and frac split from it', () => {
    for (const [M, N] of [[309, 40], [563, 64], [640, 160]] as const) {
      for (let c = 0; c < M * 256; c += 61) {
        const r = renderYaw(simYaw(bamForCol256(c, M)), M, N);
        const left = (c - N * 128 + M * 256) % (M * 256);
        expect(r.colLeft256).toBe(left);
        expect(r.col0).toBe(left >> 8);
        expect(r.frac).toBe(left & 255);
      }
    }
  });

  it('rejects M outside 1..MAX_M (exactness bound)', () => {
    expect(() => col256Of(simYaw(0), MAX_M + 1)).toThrow();
    expect(() => col256Of(simYaw(0), 0)).toThrow();
  });
});

describe('renderYawInto (the frame path: no RenderYaw allocated, the yaw read from its holder)', () => {
  it('writes renderYaw into one slot, for yaws across the turn and above 2^30', () => {
    const slot = createRenderYawSlot();
    for (const M of [1, 7, 360, MAX_M]) {
      for (const N of [1, Math.min(M, 60), Math.min(2 * M, 130)]) {
        for (let k = 0; k < 64; k++) {
          const yaw = simYaw(Math.floor((k * BAM_TURN) / 64) + k * 977);
          const out = renderYawInto({ yaw }, M, N, slot);
          expect(out).toBe(slot);
          expect({ ...out }).toEqual({ ...renderYaw(yaw, M, N) });
        }
      }
    }
  });

  it('rejects an M outside 1..MAX_M, as renderYaw does', () => {
    expect(() => renderYawInto({ yaw: simYaw(0) }, MAX_M + 1, 1, createRenderYawSlot())).toThrow(RangeError);
  });
});
