// FNV-1a 32-bit: a small, deterministic, non-cryptographic hash for per-plane
// frame hashes (glyph, fg, semantic, entity, depth) and content hashes in golden
// headers. Integer-only (Math.imul), so it is bit-identical on every engine.

export const FNV1A32_OFFSET = 0x811c9dc5;
export const FNV1A32_PRIME = 0x01000193;

/** Hashes `bytes`, continuing from `h` (pass a previous result to chain). */
export function fnv1a32(bytes: Uint8Array, h: number = FNV1A32_OFFSET): number {
  let x = h >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    x = Math.imul(x ^ (bytes[i] ?? 0), FNV1A32_PRIME) >>> 0;
  }
  return x;
}

/** Hashes a 16-bit plane as little-endian bytes, independent of host byte order. */
export function fnv1a32U16(values: Uint16Array, h: number = FNV1A32_OFFSET): number {
  let x = h >>> 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i] ?? 0;
    x = Math.imul(x ^ (v & 0xff), FNV1A32_PRIME) >>> 0;
    x = Math.imul(x ^ (v >>> 8), FNV1A32_PRIME) >>> 0;
  }
  return x;
}

/** Formats a 32-bit hash as 8 lowercase hex digits. */
export const hex32 = (h: number): string => (h >>> 0).toString(16).padStart(8, '0');
