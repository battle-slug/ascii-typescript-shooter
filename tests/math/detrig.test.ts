import { describe, expect, it } from 'vitest';
import { detCos, detSin, detSinCos, detSinCosIn, dirTable } from '../../src/core/math/detrig.ts';
import { fnv1a32, hex32 } from '../../src/core/math/hash.ts';

/** Little-endian float64 bytes, independent of host byte order. */
function f64le(values: Float64Array): Uint8Array {
  const bytes = new Uint8Array(values.length * 8);
  const view = new DataView(bytes.buffer);
  values.forEach((v, i) => view.setFloat64(i * 8, v, true));
  return bytes;
}

// Worst error seen against libm and V8 for these inputs is about 1.3e-15.
const TOL = 3e-15;

describe('detSinCos', () => {
  it('matches Math.sin / Math.cos within a tight tolerance', () => {
    const out = new Float64Array(2);
    let worst = 0;
    for (const den of [1, 2, 3, 7, 360, 1236, 2252, 2560, 4096, 65536]) {
      for (let num = -2 * den; num <= 2 * den; num += Math.max(1, (den / 97) | 0)) {
        detSinCos(num, den, out);
        const a = (2 * Math.PI * num) / den;
        worst = Math.max(worst, Math.abs(out[0]! - Math.sin(a)), Math.abs(out[1]! - Math.cos(a)));
      }
    }
    expect(worst).toBeLessThan(TOL);
  });

  it('is exact at the quarter turns, with no negative zero', () => {
    const cases: [number, number, number, number][] = [
      [0, 1, 0, 1],
      [1, 4, 1, 0],
      [2, 4, 0, -1],
      [3, 4, -1, 0],
      [4, 4, 0, 1],
      [-1, 4, -1, 0],
    ];
    for (const [num, den, s, c] of cases) {
      expect(detSin(num, den), `sin ${num}/${den}`).toBe(s);
      expect(detCos(num, den), `cos ${num}/${den}`).toBe(c);
    }
  });

  it('stays on the unit circle', () => {
    for (let g = 0; g < 2000; g++) {
      const s = detSin(2 * g + 1, 8000);
      const c = detCos(2 * g + 1, 8000);
      expect(Math.abs(s * s + c * c - 1)).toBeLessThan(TOL);
    }
  });
});

describe('dirTable (per-M ray directions)', () => {
  it('holds [cos, sin] for each of the 2M rays at angle 2π·(2g+1)/(4M)', () => {
    const M = 309;
    const t = dirTable(M);
    expect(t.length).toBe(4 * M);
    for (let g = 0; g < 2 * M; g++) {
      const a = (2 * Math.PI * (2 * g + 1)) / (4 * M);
      expect(Math.abs(t[2 * g]! - Math.cos(a))).toBeLessThan(TOL);
      expect(Math.abs(t[2 * g + 1]! - Math.sin(a))).toBeLessThan(TOL);
    }
  });

  // Pinned hashes (fnv1a32 over little-endian float64 bytes). They were first
  // computed by an independent Python transcription of the same polynomial
  // (IEEE double + − × ÷ give the same bits), run by the test-writing step and
  // not committed. The browser projects compare the same hashes in Chromium and WebKit.
  it('direction-table hashes for M ∈ {309, 563, 640} are pinned', () => {
    expect(hex32(fnv1a32(f64le(dirTable(309))))).toBe('a6deb24f');
    expect(hex32(fnv1a32(f64le(dirTable(563))))).toBe('7e53b71c');
    expect(hex32(fnv1a32(f64le(dirTable(640))))).toBe('fe496ce2');
  });
});

describe('detSinCosIn (the per-tick form: the numerator comes in io[0])', () => {
  it('is detSinCos bit for bit, for uint32 yaws over 2^32 and small denominators', () => {
    const a = new Float64Array(2);
    const b = new Float64Array(2);
    for (const den of [360, 4 * 97, 2 ** 32]) {
      for (let k = 0; k < 257; k++) {
        const num = den === 2 ** 32 ? (k * 16_777_259 + 3) >>> 0 : k * 7 - 100;
        detSinCos(num, den, a);
        b[0] = num;
        detSinCosIn(b, den);
        expect(Object.is(b[0], a[0]) && Object.is(b[1], a[1]), `${num}/${den}`).toBe(true);
      }
    }
  });
});
