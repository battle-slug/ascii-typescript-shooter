import { describe, expect, it } from 'vitest';
import { FNV1A32_OFFSET, fnv1a32, fnv1a32U16, hex32 } from '../../src/core/math/hash.ts';

const ascii = (s: string): Uint8Array => Uint8Array.from(s, (ch) => ch.charCodeAt(0));

describe('fnv1a32', () => {
  it('matches the published FNV-1a 32-bit reference vectors', () => {
    expect(fnv1a32(ascii(''))).toBe(0x811c9dc5);
    expect(fnv1a32(ascii('a'))).toBe(0xe40c292c);
    expect(fnv1a32(ascii('foobar'))).toBe(0xbf9cf968);
    expect(FNV1A32_OFFSET).toBe(0x811c9dc5);
  });

  it('returns an unsigned 32-bit integer', () => {
    const h = fnv1a32(ascii('the quick brown fox'));
    expect(Number.isInteger(h)).toBe(true);
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThan(2 ** 32);
  });

  it('chains: hashing in two parts equals hashing the whole', () => {
    const whole = ascii('foobar');
    expect(fnv1a32(whole.subarray(3), fnv1a32(whole.subarray(0, 3)))).toBe(fnv1a32(whole));
  });

  it('hashes 16-bit planes as little-endian bytes, independent of host byte order', () => {
    const plane = Uint16Array.of(0x6261, 0x0063); // bytes 'a' 'b' 'c' 0
    expect(fnv1a32U16(plane)).toBe(fnv1a32(Uint8Array.of(0x61, 0x62, 0x63, 0x00)));
  });

  it('formats as 8 lowercase hex digits', () => {
    expect(hex32(0x811c9dc5)).toBe('811c9dc5');
    expect(hex32(0x2c)).toBe('0000002c');
  });
});
