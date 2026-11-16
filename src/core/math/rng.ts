// Deterministic random numbers: sfc32 (PractRand's small fast counting RNG) and
// hash128 (bryc's cyrb128) for seeding named streams:
//   stream(seed, 'L1/ai') = sfc32(...hash128(seed, 'L1/ai'))
// Each sim system draws from its own stream, so adding draws to one never shifts
// another. All state is a Uint32Array of 4, so snapshot and restore are a copy.
// Integer-only (Math.imul, shifts, stores into Uint32Array): bit-identical everywhere.

export interface Sfc32 {
  /** [a, b, c, counter]. */
  readonly state: Uint32Array;
}

export type Hash128 = readonly [number, number, number, number];

export function sfc32(a: number, b: number, c: number, d: number): Sfc32 {
  return { state: Uint32Array.of(a, b, c, d) };
}

/** Next output as a uint32. Stores into the Uint32Array wrap mod 2^32. */
export function nextU32(r: Sfc32): number {
  const s = r.state;
  const a = s[0] ?? 0;
  const b = s[1] ?? 0;
  const c = s[2] ?? 0;
  const d = s[3] ?? 0;
  const t = (a + b + d) >>> 0;
  s[3] = d + 1;
  s[0] = b ^ (b >>> 9);
  s[1] = c + (c << 3);
  s[2] = ((c << 21) | (c >>> 11)) + t;
  return t;
}

/** Uniform in [0, 1), 32 bits of resolution. */
export const nextFloat = (r: Sfc32): number => nextU32(r) / 4294967296;

/** Uniform integer in [0, n), 1 ≤ n ≤ 2^21 (the product stays exact in float64). */
export function nextBelow(r: Sfc32, n: number): number {
  if (!Number.isInteger(n) || n < 1 || n > 2097152) throw new RangeError(`nextBelow: n must be an integer in 1..2^21, got ${n}`);
  return Math.floor((nextU32(r) * n) / 4294967296);
}

/** cyrb128 over [seed bytes 0..3 (little-endian), ...name UTF-16 code units]. */
export function hash128(seed: number, name: string): Hash128 {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  const s = seed >>> 0;
  const n = name.length;
  for (let i = 0; i < 4 + n; i++) {
    const k = i < 4 ? (s >>> (8 * i)) & 255 : name.charCodeAt(i - 4);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

/** A named stream: sfc32(...hash128(seed, name)). */
export const stream = (seed: number, name: string): Sfc32 => sfc32(...hash128(seed, name));
