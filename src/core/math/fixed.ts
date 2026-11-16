// Fixed-point helpers: 8.8 (light interpolation along wall spans) and 16.16.
// Products are formed in float64 and floored, which is exact while |a·b| < 2^53.

export const FIX8_ONE = 256;
export const FIX16_ONE = 65536;

export const toFix8 = (x: number): number => Math.round(x * FIX8_ONE);
export const fromFix8 = (f: number): number => f / FIX8_ONE;
export const toFix16 = (x: number): number => Math.round(x * FIX16_ONE);
export const fromFix16 = (f: number): number => f / FIX16_ONE;

/** a + (b − a)·t8/256, floored; t8 in 0..256 (256 gives b exactly). */
export const lerpFix8 = (a: number, b: number, t8: number): number => a + Math.floor(((b - a) * t8) / FIX8_ONE);

/** 16.16 × 16.16 → 16.16, floored. */
export const mulFix16 = (a: number, b: number): number => Math.floor((a * b) / FIX16_ONE);

export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
