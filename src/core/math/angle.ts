// Binary angles (BAM): 2^32 units per turn, so yaw wraps for free with `>>> 0`.
//
// SimYaw is the sim's Uint32 yaw. TickIntent.turnBam is an Int32 delta.
// RenderYaw is the layout-dependent view of a SimYaw: the bearing of screen
// column 0 (col0) and the sub-cell pan (frac, 1/256 column), from
//   col256     = floor(yawBam · (M·256) / 2^32)        (exact for M ≤ MAX_M)
//   colLeft256 = (col256 − N·128 + M·256) mod (M·256)
//   col0 = colLeft256 >> 8, frac = colLeft256 & 255.
// M never enters the sim.

import type { Brand } from './brand.ts';

export const BAM_TURN = 4294967296;
export const BAM_HALF = 2147483648;
export const BAM_QUARTER = 1073741824;
export const INT32_MIN = -2147483648;
export const INT32_MAX = 2147483647;
/** Largest columns-per-turn for which col256 is exact in float64 (yawBam·M·256 < 2^53). */
export const MAX_M = 1024;

export type SimYaw = Brand<number, 'SimYaw'>;

export type RenderYaw = Brand<{ readonly col0: number; readonly frac: number; readonly colLeft256: number }, 'RenderYaw'>;

/** Reduces any integer to a SimYaw (mod 2^32). */
export const simYaw = (bam: number): SimYaw => (bam >>> 0) as SimYaw;

/** Adds an Int32 BAM delta (reduced to Int32 first) and wraps. */
export const addYaw = (yaw: SimYaw, deltaBam: number): SimYaw => ((yaw + (deltaBam | 0)) >>> 0) as SimYaw;

/** The signed shortest difference `to − from`, as an Int32. */
export const yawDiff = (from: SimYaw, to: SimYaw): number => (to - from) | 0;

/** Clamps a finite number to the Int32 range (no wrap). */
export const clampInt32 = (x: number): number => (x < INT32_MIN ? INT32_MIN : x > INT32_MAX ? INT32_MAX : x);

function checkM(M: number): void {
  if (!Number.isInteger(M) || M < 1 || M > MAX_M) throw new RangeError(`M must be an integer in 1..${MAX_M}, got ${M}`);
}

/** Bearing of the screen centre in 1/256 column. */
export function col256Of(yaw: SimYaw, M: number): number {
  checkM(M);
  return Math.floor((yaw * (M * 256)) / BAM_TURN);
}

/** The smallest yaw whose col256 is c (tests use it to pick exact poses). */
export function bamForCol256(c: number, M: number): SimYaw {
  checkM(M);
  return (Math.ceil((c * BAM_TURN) / (256 * M)) >>> 0) as SimYaw;
}

/** SimYaw → RenderYaw for M columns per turn and N visible columns (N ≤ 2M). */
export function renderYaw(yaw: SimYaw, M: number, N: number): RenderYaw {
  const turn256 = M * 256;
  const colLeft256 = (col256Of(yaw, M) - N * 128 + turn256) % turn256;
  return { col0: colLeft256 >> 8, frac: colLeft256 & 255, colLeft256 } as RenderYaw;
}

/** A RenderYaw the frame path rewrites in place (renderYawInto). */
export interface RenderYawSlot {
  col0: number;
  frac: number;
  colLeft256: number;
}

export const createRenderYawSlot = (): RenderYawSlot => ({ col0: 0, frac: 0, colLeft256: 0 });

/**
 * renderYaw(of.yaw, M, N), written into `out` and returned as the RenderYaw:
 * the frame path's form. The yaw is read from its holder (the sim's player),
 * so no uint32 crosses a call (a JIT boxes one above 2^30 at a call it does
 * not inline), and no RenderYaw is allocated.
 */
export function renderYawInto(of: { readonly yaw: SimYaw }, M: number, N: number, out: RenderYawSlot): RenderYaw {
  checkM(M);
  const turn256 = M * 256;
  const colLeft256 = (Math.floor((of.yaw * turn256) / BAM_TURN) - N * 128 + turn256) % turn256;
  out.col0 = colLeft256 >> 8;
  out.frac = colLeft256 & 255;
  out.colLeft256 = colLeft256;
  return out as unknown as RenderYaw;
}
