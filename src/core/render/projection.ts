// Projection and turning math (plan: "Projection and turning math", origin R12).
//
// A layout has N visible columns and `rows` cell rows. Columns are angular:
//   M  = round(N · 360 / FOV_target) columns per turn, dθ = 2π / M,
//   real FOV = N · 360 / M degrees.
// Each column has 2 rays and each cell 4 sample rows, so samples are square at
//   F_s = M / π samples per radian.
// Rows are linear in height over Euclidean distance r:
//   y = horizon − F_s · (z − eye) / r          (fractional sample rows, 0 at the top)
// and a floor or ceiling at height h seen at sample row y lies at
//   r = (eye − h) · K[y],   K[y] = F_s / (y − horizon + 0.5)   (the sample centre).
// Ray g (0..2M−1) points at angle 2π·(2g+1)/(4M), x east and y south, so a growing
// angle turns clockwise on the map, which is screen-right. Directions come from
// math/detrig.ts at layout time: no trig per frame and none anywhere in src/core.
// M never enters the sim: the sim keeps a SimYaw (BAM), and a layout maps it to
// a RenderYaw (col0, frac) with math/angle.ts.

import { bamForCol256 as bamForCol256M, col256Of, renderYaw, renderYawInto, type RenderYaw, type RenderYawSlot, type SimYaw } from '../math/angle.ts';
import { dirTable } from '../math/detrig.ts';

const PI = 3.141592653589793;
const TWO_PI = 6.283185307179586;

export interface Projection {
  /** Visible columns. Rays are cast for the spares too: columns −1..N. */
  readonly N: number;
  /** Cell rows. */
  readonly rows: number;
  /** Sample rows per ray (4 per cell row). */
  readonly SR: number;
  /** Columns per turn. */
  readonly M: number;
  /** The real horizontal field of view, N·360/M degrees. */
  readonly fovDeg: number;
  /** Radians per column, 2π/M. */
  readonly dtheta: number;
  /** Samples per radian, M/π. */
  readonly Fs: number;
  /** The horizon in fractional sample rows (SR/2, a sample boundary). */
  readonly horizon: number;
  /** K[y] = F_s / (y − horizon + 0.5), Float32, one per sample row. */
  readonly K: Float32Array;
  /** Ray directions [cos, sin] at [2g, 2g+1], 2M rays (math/detrig.ts dirTable). */
  readonly dir: Float64Array;
}

/** Columns per turn for N visible columns and a target FOV in degrees. */
export const columnsPerTurn = (N: number, fovTargetDeg: number): number => Math.round((N * 360) / fovTargetDeg);

/** Builds the per-layout tables. Called on a layout change, never per frame. */
export function createProjection(N: number, rows: number, fovTargetDeg: number): Projection {
  if (!Number.isInteger(N) || N < 1) throw new RangeError(`N must be a positive integer, got ${N}`);
  if (!Number.isInteger(rows) || rows < 1) throw new RangeError(`rows must be a positive integer, got ${rows}`);
  const M = columnsPerTurn(N, fovTargetDeg);
  if (N > 2 * M) throw new RangeError(`N (${N}) must be at most 2M (${2 * M})`);
  const SR = 4 * rows;
  const horizon = SR / 2;
  const Fs = M / PI;
  const K = new Float32Array(SR);
  for (let y = 0; y < SR; y++) K[y] = Fs / (y - horizon + 0.5);
  return { N, rows, SR, M, fovDeg: (N * 360) / M, dtheta: TWO_PI / M, Fs, horizon, K, dir: dirTable(M) };
}

/** Writes the unit direction of ray g (any integer, taken mod 2M) to out[0], out[1]. */
export function rayDir(p: Projection, g: number, out: Float64Array): void {
  const n = 2 * p.M;
  const i = ((g % n) + n) % n;
  out[0] = p.dir[2 * i] ?? 0;
  out[1] = p.dir[2 * i + 1] ?? 0;
}

/** The bearing (1/256 column) of the screen centre, which faces the sim yaw. */
export const yawToCol256 = (p: Projection, yaw: SimYaw): number => col256Of(yaw, p.M);

/** The bearing (1/256 column) of the left edge of screen column 0. */
export const colLeft256 = (p: Projection, yaw: SimYaw): number => renderYaw(yaw, p.M, p.N).colLeft256;

/** SimYaw → RenderYaw (col0, frac) for this layout. */
export const renderYawFor = (p: Projection, yaw: SimYaw): RenderYaw => renderYaw(yaw, p.M, p.N);

/** The frame path's renderYawFor: the yaw read from its holder, the result written into `out` (math/angle.ts renderYawInto). */
export const renderYawOf = (p: Projection, of: { readonly yaw: SimYaw }, out: RenderYawSlot): RenderYaw => renderYawInto(of, p.M, p.N, out);

/** The smallest yaw whose col256 is c: tests use it to pick exact poses. */
export const bamForCol256 = (p: Projection, c: number): SimYaw => bamForCol256M(c, p.M);

/** The bearing of screen column j (−1..N) when screen column 0 has bearing col0. */
export const bearingOf = (p: Projection, col0: number, j: number): number => (((col0 + j) % p.M) + p.M) % p.M;
