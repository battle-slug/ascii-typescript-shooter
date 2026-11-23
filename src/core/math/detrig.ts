// Deterministic sin and cos of 2π·num/den, from IEEE + − × ÷ only.
//
// Math.sin and Math.cos differ across engines (Node, Chromium, WebKit, Firefox
// in 2026), so src/core never calls them. Basic IEEE operations are correctly
// rounded everywhere, so these results are bit-identical on every engine.
//
// Range reduction is exact: r = num mod den is an integer, t4 = 4r/den is one
// correctly rounded division, and t4 − k (k = round(t4)) is exact by Sterbenz.
// Then x = (t4 − k)·π/2 lies in [−π/4, π/4], where degree-15/14 Taylor
// polynomials in Horner form are accurate to about 1e-16 (next term < 5e-17).
// The quadrant k picks the signs; `0 − s` keeps exact zeros positive.

const HALF_PI = 1.5707963267948966;

/** Writes sin and cos of 2π·num/den to out[0] and out[1]. num, den: integers, den > 0. */
export function detSinCos(num: number, den: number, out: Float64Array): void {
  out[0] = num;
  detSinCosIn(out, den);
}

/**
 * detSinCos(io[0], den, io): the numerator comes in io[0], sin and cos go out
 * in io[0] and io[1]. The per-tick form for a uint32 yaw (2^32 per turn): a
 * JIT boxes a number above 2^30 passed to a call it does not inline, a
 * Float64Array slot never.
 */
export function detSinCosIn(io: Float64Array, den: number): void {
  const num = io[0] ?? 0;
  const out = io;
  const r = ((num % den) + den) % den;
  const t4 = (4 * r) / den;
  const k = Math.round(t4);
  const x = (t4 - k) * HALF_PI;
  const x2 = x * x;
  const s = x * (1 - (x2 / 6) * (1 - (x2 / 20) * (1 - (x2 / 42) * (1 - (x2 / 72) * (1 - (x2 / 110) * (1 - (x2 / 156) * (1 - x2 / 210)))))));
  const c = 1 - (x2 / 2) * (1 - (x2 / 12) * (1 - (x2 / 30) * (1 - (x2 / 56) * (1 - (x2 / 90) * (1 - (x2 / 132) * (1 - x2 / 182))))));
  switch (k & 3) {
    case 0:
      out[0] = s;
      out[1] = c;
      break;
    case 1:
      out[0] = c;
      out[1] = 0 - s;
      break;
    case 2:
      out[0] = 0 - s;
      out[1] = 0 - c;
      break;
    default:
      out[0] = 0 - c;
      out[1] = s;
  }
}

/** sin(2π·num/den). Allocates a scratch pair; use detSinCos in loops. */
export function detSin(num: number, den: number): number {
  const out = new Float64Array(2);
  detSinCos(num, den, out);
  return out[0] ?? 0;
}

/** cos(2π·num/den). Allocates a scratch pair; use detSinCos in loops. */
export function detCos(num: number, den: number): number {
  const out = new Float64Array(2);
  detSinCos(num, den, out);
  return out[1] ?? 0;
}

/**
 * Ray directions for M columns per turn: 2 rays per column, ray g at angle
 * 2π·(2g+1)/(4M), stored as [cos, sin] at [2g, 2g+1] (length 4M). x is east and
 * y is south (grid rows), so a growing angle turns clockwise on the map, which
 * is screen-right. Built at layout time, never per frame.
 */
export function dirTable(M: number): Float64Array {
  const table = new Float64Array(4 * M);
  const out = new Float64Array(2);
  for (let g = 0; g < 2 * M; g++) {
    detSinCos(2 * g + 1, 4 * M, out);
    table[2 * g] = out[1] ?? 0;
    table[2 * g + 1] = out[0] ?? 0;
  }
  return table;
}
