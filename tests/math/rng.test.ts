import { describe, expect, it } from 'vitest';
import { hash128, nextBelow, nextFloat, nextU32, sfc32, stream } from '../../src/core/math/rng.ts';

const take = (r: ReturnType<typeof sfc32>, n: number): number[] => Array.from({ length: n }, () => nextU32(r));

// Where the vectors come from (no network was available on 2026-11-16):
// - sfc32: an independent Python transcription of PractRand's sfc32 by
//   Chris Doty-Humphrey (tmp = a + b + counter++; a = b ^ (b >> 9);
//   b = c + (c << 3); c = rotl(c, 21) + tmp; return tmp), with d as the counter
//   and no warm-up rounds. The first three outputs were also traced by hand:
//   1+2+4 = 7; then a=2, b=27, c=(3<<21)+7, d=5 gives 2+27+5 = 34 (0x22);
//   then a=27, b=9·6291463 = 56623167, d=6 gives 56623200 (0x3600060).
// - hash128: the same Python script's transcription of bryc's cyrb128 over the
//   units [seed byte 0..3 (little-endian), ...name char codes].
// The script was run by the test-writing step and is not committed.
describe('sfc32', () => {
  it('sfc32(1, 2, 3, 4) reproduces the reference sequence for its first 8 outputs', () => {
    expect(take(sfc32(1, 2, 3, 4), 8)).toEqual([
      0x00000007, 0x00000022, 0x03600060, 0x0b421d78, 0xcc849c75, 0x17ce4c72, 0x2ed5fa36, 0xe51a5f05,
    ]);
  });

  it('keeps its whole state in a Uint32Array, so a copy resumes the same sequence', () => {
    const r = sfc32(1, 2, 3, 4);
    take(r, 5);
    const copy = sfc32(r.state[0]!, r.state[1]!, r.state[2]!, r.state[3]!);
    expect(take(copy, 3)).toEqual(take(r, 3));
  });

  it('nextFloat is in [0, 1) and nextBelow(n) in [0, n)', () => {
    const r = sfc32(9, 8, 7, 6);
    for (let i = 0; i < 2000; i++) {
      const f = nextFloat(r);
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(1);
      const k = nextBelow(r, 7);
      expect(Number.isInteger(k) && k >= 0 && k < 7).toBe(true);
    }
    expect(() => nextBelow(r, 0)).toThrow();
    expect(() => nextBelow(r, 2 ** 21 + 1)).toThrow();
  });
});

describe('hash128 and named streams', () => {
  it('reproduces the reference vectors', () => {
    expect(hash128(42, 'L1/ai')).toEqual([0x122c1704, 0xccc428f3, 0x7cdcf677, 0x052e4762]);
    expect(hash128(42, 'L1/loot')).toEqual([0x2a273bc5, 0x8f1e1fa8, 0x852b5dd2, 0x1e621716]);
    expect(hash128(0, '')).toEqual([0xf4d4bd7e, 0xdea22b9a, 0xaf7bfef3, 0xf6ec70d3]);
    expect(hash128(1, 'L1/ai')).toEqual([0x4657da91, 0x3977603b, 0x1ca5a866, 0xf7ec54ce]);
  });

  it("'L1/ai' and 'L1/loot' give different streams from the same seed", () => {
    expect(hash128(42, 'L1/ai')).not.toEqual(hash128(42, 'L1/loot'));
    expect(take(stream(42, 'L1/ai'), 4)).not.toEqual(take(stream(42, 'L1/loot'), 4));
  });

  it('stream(seed, name) is sfc32(...hash128(seed, name))', () => {
    // Python reference: sfc32(*hash128(42, 'L1/ai')) first 4 outputs.
    expect(take(stream(42, 'L1/ai'), 4)).toEqual([0xe41e8759, 0x35953c79, 0xb4a2ca8d, 0x89715cbc]);
    expect(take(stream(42, 'L1/ai'), 4)).toEqual(take(sfc32(...hash128(42, 'L1/ai')), 4));
  });

  it('treats the seed as a uint32', () => {
    expect(hash128(-1, 'x')).toEqual(hash128(0xffffffff, 'x'));
  });
});
