// Projection and turning math (plan: "Projection and turning math").
// Tests may use Math.sin and Math.cos to cross-check; src/core never does.

import { describe, expect, it } from 'vitest';
import { BAM_TURN, simYaw } from '../../src/core/math/angle.ts';
import { bamForCol256, bearingOf, colLeft256, createProjection, rayDir, renderYawFor, yawToCol256 } from '../../src/core/render/projection.ts';

const dirOf = (p: ReturnType<typeof createProjection>, g: number): [number, number] => {
  const out = new Float64Array(2);
  rayDir(p, g, out);
  return [out[0] ?? NaN, out[1] ?? NaN];
};

describe('task 0.6 test 1: columns per turn and the direction table', () => {
  const p = createProjection(60, 20, 70);

  it('M = round(N·360/FOV), dθ = 2π/M, F_s = M/π', () => {
    expect(p.M).toBe(Math.round((60 * 360) / 70));
    expect(p.M).toBe(309);
    expect(p.dtheta).toBe((2 * Math.PI) / p.M);
    expect(p.Fs).toBe(p.M / Math.PI);
    expect(p.fovDeg).toBe((60 * 360) / p.M);
  });

  it('rayDir(g + 2k) is rayDir(g) rotated by k·dθ, across the wrap (g + 2k ≥ 2M)', () => {
    const twoM = 2 * p.M;
    for (const g of [0, 1, 2, 57, 300, twoM - 3, twoM - 1]) {
      for (const k of [1, 2, 5, 154, p.M - 1, p.M, p.M + 7, 3 * p.M + 2]) {
        const [x0, y0] = dirOf(p, g);
        const [x1, y1] = dirOf(p, g + 2 * k);
        const a = k * p.dtheta;
        expect(x1).toBeCloseTo(x0 * Math.cos(a) - y0 * Math.sin(a), 12);
        expect(y1).toBeCloseTo(x0 * Math.sin(a) + y0 * Math.cos(a), 12);
      }
    }
    expect(dirOf(p, twoM + 3)).toEqual(dirOf(p, 3));
    expect(dirOf(p, -1)).toEqual(dirOf(p, twoM - 1));
  });

  it('ray g points at angle 2π·(2g+1)/(4M) (x east, y south)', () => {
    for (const g of [0, 1, 100, 617]) {
      const [x, y] = dirOf(p, g);
      const a = (2 * Math.PI * (2 * g + 1)) / (4 * p.M);
      expect(x).toBeCloseTo(Math.cos(a), 14);
      expect(y).toBeCloseTo(Math.sin(a), 14);
    }
  });
});

describe('task 0.6 test 9: colLeft256 centring', () => {
  const p = createProjection(60, 20, 70);
  const { M, N } = p;

  it('at yaw 0, screen column N/2 faces the sim yaw and bearing increases to screen-right', () => {
    const ry = renderYawFor(p, simYaw(0));
    expect(yawToCol256(p, simYaw(0))).toBe(0);
    expect(ry.col0).toBe(M - N / 2);
    expect(ry.frac).toBe(0);
    expect(bearingOf(p, ry.col0, N / 2)).toBe(0);
    // Column N/2 holds rays 0 and 1, just right of the yaw (+x); column N/2 − 1 is just left.
    const [x0, y0] = dirOf(p, 2 * bearingOf(p, ry.col0, N / 2));
    const [xl, yl] = dirOf(p, 2 * bearingOf(p, ry.col0, N / 2 - 1) + 1);
    expect(x0).toBeGreaterThan(0.99);
    expect(y0).toBeGreaterThan(0); // +y is clockwise on the map: screen-right
    expect(xl).toBeGreaterThan(0.99);
    expect(yl).toBeLessThan(0);
    for (let j = -1; j < N; j++) expect(bearingOf(p, ry.col0, j + 1)).toBe((bearingOf(p, ry.col0, j) + 1) % M);
  });

  it('a quarter turn right puts +y (south) at the centre column', () => {
    const ry = renderYawFor(p, simYaw(BAM_TURN / 4));
    const b = bearingOf(p, ry.col0, N / 2);
    const [x, y] = dirOf(p, 2 * b);
    expect(Math.abs(x)).toBeLessThan(p.dtheta);
    expect(y).toBeGreaterThan(0.99);
  });

  it('bamForCol256 round-trips on colLeft256, across the seam', () => {
    const turn = M * 256;
    const cs = [0, 1, 127, 128, 255, 256, N * 128 - 1, N * 128, N * 128 + 1, turn - 257, turn - 256, turn - 1];
    for (let c = 0; c < turn; c += 37) cs.push(c);
    for (const c of cs) {
      const yaw = bamForCol256(p, c);
      expect(yawToCol256(p, yaw)).toBe(c);
      expect(colLeft256(p, yaw)).toBe((c - N * 128 + turn) % turn);
    }
  });

  it('with odd N the screen centre (N/2 columns in) still faces the yaw', () => {
    const q = createProjection(61, 20, 70);
    const ry = renderYawFor(q, simYaw(0));
    expect(ry.frac).toBe(128);
    expect((ry.colLeft256 + 61 * 128) % (q.M * 256)).toBe(0);
  });
});
