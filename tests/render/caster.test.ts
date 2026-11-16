// Column caster: hand-computed span assertions (task 0.6 tests 2-8).

import { describe, expect, it } from 'vitest';
import { castFrame, castRay, createCaster, depthAt, rasterRay } from '../../src/core/render/caster.ts';
import { bearingOf, createProjection, rayDir, renderYawFor } from '../../src/core/render/projection.ts';
import { simYaw } from '../../src/core/math/angle.ts';
import { BEYOND, Face, MAX_SPANS, SpanKind, type WorldGrid } from '../../src/core/render/contracts.ts';
import { MAX_RANGE, MAX_RANGE_CUT, NEAR } from '../../src/core/tuning.ts';
import { corridor, grid, spansOf, walls } from './scene.ts';

const EYE = 0.625;
const proj = createProjection(60, 20, 70);
const near = (a: number, b: number, eps = 1e-4): boolean => Math.abs(a - b) <= eps;

describe('task 0.6 test 2: a solid wall straight ahead at distance 4', () => {
  it('spans rows horizon − F_s·(ceil−eye)/4 to horizon − F_s·(floor−eye)/4', () => {
    const g = grid(corridor('....'));
    const c = createCaster(proj);
    castRay(c, g, 0, 1, 1.5, EYE, 1, 0, MAX_RANGE);
    const ws = walls(c, 0);
    expect(ws).toHaveLength(1);
    const w = ws[0]!;
    const { horizon, Fs } = proj;
    expect(w.depth).toBe(4);
    expect(w.cell).toBe(1 * g.w + 5);
    expect(near(w.top, horizon - (Fs * (2 - EYE)) / 4)).toBe(true);
    expect(near(w.bot, horizon - (Fs * (0 - EYE)) / 4)).toBe(true);
  });
});

describe('task 0.6 test 3: a ray through a cell corner exactly', () => {
  it('steps x first on a tie (explicit <), so the x-side wall wins', () => {
    // (2,1) and (1,2) are solid, (2,2) open: the ray from the centre of (1,1)
    // at 45° meets the corner (2,2) with sideX === sideY.
    const g = grid({ plan: ['#####', '#.#.#', '##..#', '#...#', '#####'] });
    const c = createCaster(proj);
    const s = Math.SQRT1_2;
    castRay(c, g, 0, 1.5, 1.5, EYE, s, s, MAX_RANGE);
    const ws = walls(c, 0);
    expect(ws).toHaveLength(1);
    expect(ws[0]!.cell).toBe(1 * g.w + 2);
    expect(ws[0]!.face).toBe(Face.west);
    expect(ws[0]!.depth).toBe(Math.fround(0.5 / s));
  });
});

describe('task 0.6 test 4: a wall at distance 0.05', () => {
  it('clamps depth to NEAR and every span to the window', () => {
    const g = grid(corridor('....'));
    const c = createCaster(proj);
    castRay(c, g, 0, 4.95, 1.5, EYE, 1, 0, MAX_RANGE);
    const ws = walls(c, 0);
    expect(ws).toHaveLength(1);
    expect(ws[0]!.depth).toBe(Math.fround(NEAR));
    expect(ws[0]!.top).toBe(0);
    expect(ws[0]!.bot).toBe(proj.SR);
    for (const sp of spansOf(c, 0)) {
      expect(sp.top).toBeGreaterThanOrEqual(0);
      expect(sp.bot).toBeLessThanOrEqual(proj.SR);
      expect(sp.top).toBeLessThan(sp.bot);
    }
  });

  it('a ray starting exactly on a boundary, moving back across it, stays finite', () => {
    const g = grid(corridor('....'));
    const c = createCaster(proj);
    castRay(c, g, 0, 1, 1.5, EYE, -1, 0, MAX_RANGE);
    const ws = walls(c, 0);
    expect(ws).toHaveLength(1);
    expect(ws[0]!.depth).toBe(Math.fround(NEAR));
    expect([ws[0]!.top, ws[0]!.bot]).toEqual([0, proj.SR]);
  });
});

describe('task 0.6 test 5: a floor above the eye', () => {
  it('comes out as an empty span through min/max clamping; its riser is drawn', () => {
    // Floors 0, 0, 1, 1 cells (digit 4); the eye is at 0.625.
    const g = grid(corridor('....', '0044', 'cccc'));
    const c = createCaster(proj);
    castRay(c, g, 0, 1, 1.5, EYE, 1, 0, MAX_RANGE);
    const sp = spansOf(c, 0);
    expect(sp.filter((s) => s.kind === SpanKind.floor && s.planeZ === 1)).toEqual([]);
    const ws = walls(c, 0);
    expect(ws.map((w) => [w.cell, w.face, w.depth])).toEqual([
      [1 * g.w + 3, Face.west, 2],
      [1 * g.w + 5, Face.west, 4],
    ]);
    const riser = ws[0]!;
    expect(near(riser.top, proj.horizon - (proj.Fs * (1 - EYE)) / 2)).toBe(true);
    expect(near(riser.bot, proj.horizon - (proj.Fs * (0 - EYE)) / 2)).toBe(true);
  });
});

describe('task 0.6 test 6: a pillar in front of a ledge', () => {
  // y = 1: floor 0 for x = 1..2, a ledge (0.5 cells, below the eye) from x = 3, back wall at x = 8.
  // y = 2: a pillar at x = 2.
  const g = grid({
    plan: ['#########', '#.......#', '#.#.....#', '#########'],
    floor: ['000000000', '000222220', '000000000', '000000000'],
  });
  const c = createCaster(proj);
  castRay(c, g, 0, 1, 2.5, EYE, 1, 0, MAX_RANGE); // into the pillar
  castRay(c, g, 1, 1, 1.5, EYE, 1, 0, MAX_RANGE); // past it, onto the ledge
  const mid = (s: { top: number; bot: number }): number => Math.floor((s.top + s.bot) / 2);

  it('depthAt for a sill row is the ledge distance, not the far wall behind it', () => {
    const [riser, back] = walls(c, 1);
    expect(riser!.depth).toBe(2);
    expect(back!.depth).toBe(7);
    expect(depthAt(c, 1, mid(riser!))).toBe(2);
    expect(depthAt(c, 1, mid(back!))).toBe(7);
  });

  it('depthAt on the pillar ray is the pillar distance', () => {
    const [pillar] = walls(c, 0);
    expect(depthAt(c, 0, mid(pillar!))).toBe(1);
  });

  it('depthAt on a floor row is (eye − planeZ)·K[sr]', () => {
    const ledgeTop = spansOf(c, 1).find((s) => s.kind === SpanKind.floor && s.planeZ === 0.5)!;
    const sr = mid(ledgeTop);
    expect(depthAt(c, 1, sr)).toBe(Math.fround((EYE - 0.5) * proj.K[sr]!));
    expect(depthAt(c, 1, sr)).toBeGreaterThan(2);
    expect(depthAt(c, 1, sr)).toBeLessThan(7);
  });
});

describe('task 0.6 test 7: sample coverage', () => {
  /** Hand-sets ray 0's spans (as [top, bot) windows) and rasterizes them. */
  function raster(edges: number[]): number[] {
    const c = createCaster(proj);
    const t = c.spans;
    t.count[0] = edges.length - 1;
    for (let i = 0; i + 1 < edges.length; i++) {
      t.kind[i] = SpanKind.wall;
      t.top[i] = edges[i]!;
      t.bot[i] = edges[i + 1]!;
      t.depth[i] = 1;
    }
    rasterRay(c, 0);
    return Array.from(c.samples.spanIdx.subarray(0, proj.SR));
  }

  it('a span edge exactly on a sample centre goes to the lower span (half-open)', () => {
    const idx = raster([0, 10.5, proj.SR]);
    expect(idx[9]).toBe(0);
    expect(idx[10]).toBe(1);
    expect(idx.filter((i) => i === 0)).toHaveLength(10);
  });

  it('an edge between centres splits there; a span holding no centre gets no sample', () => {
    expect(raster([0, 11, proj.SR])[10]).toBe(0);
    const idx = raster([0, 10.6, 11.4, proj.SR]);
    expect(idx.includes(1)).toBe(false);
    expect([idx[10], idx[11]]).toEqual([0, 2]);
  });
});

describe('task 0.6 test 8: beyond-range samples clip against farOccluderDepth', () => {
  // y = 1: a wall at 30 cells from the eye. y = 2: open to a wall at 59 cells.
  const W = 61;
  const row = (open: number): string => `#${'.'.repeat(open)}${'#'.repeat(W - 1 - open)}`;
  const g = grid({ plan: ['#'.repeat(W), row(30), row(59), '#'.repeat(W)] });
  const sr = proj.horizon; // the sample just below the horizon: far away on both rays
  /** An actor at `depth` covering sample (ray, sr) is drawn when it is nearer than the scene there. */
  const present = (c: ReturnType<typeof createCaster>, ray: number, depth: number): boolean => depth < depthAt(c, ray, sr);

  it('with the range cut active, an actor at 32 cells behind a wall at 30 is absent', () => {
    const c = createCaster(proj);
    castRay(c, g, 0, 1, 1.5, EYE, 1, 0, MAX_RANGE_CUT);
    expect(c.samples.spanIdx[0 * proj.SR + sr]).toBe(BEYOND);
    expect(c.samples.farOccluderDepth[0]).toBe(30);
    expect(depthAt(c, 0, sr)).toBe(30);
    expect(present(c, 0, 32)).toBe(false);
    expect(present(c, 0, 29)).toBe(true);
  });

  it('with the range cut active, an alerted actor at 32 cells in open line of sight is present', () => {
    const c = createCaster(proj);
    castRay(c, g, 1, 1, 2.5, EYE, 1, 0, MAX_RANGE_CUT);
    expect(c.samples.spanIdx[1 * proj.SR + sr]).toBe(BEYOND);
    expect(c.samples.farOccluderDepth[1]).toBe(59);
    expect(present(c, 1, 32)).toBe(true);
  });

  it('beyond range, no spans are emitted past MAX_RANGE_CUT', () => {
    const c = createCaster(proj);
    castRay(c, g, 1, 1, 2.5, EYE, 1, 0, MAX_RANGE_CUT);
    for (const s of spansOf(c, 1)) {
      if (s.kind === SpanKind.wall) expect(s.depth).toBeLessThanOrEqual(MAX_RANGE_CUT);
    }
    const far = spansOf(c, 1).filter((s) => s.kind === SpanKind.floor);
    expect(near(far.at(-1)!.top, proj.horizon + (proj.Fs * EYE) / MAX_RANGE_CUT)).toBe(true);
  });

  it('without the cut, the wall at 30 is a span and the actor behind it is still absent', () => {
    const c = createCaster(proj);
    castRay(c, g, 0, 1, 1.5, EYE, 1, 0, MAX_RANGE);
    expect(c.samples.spanIdx[0 * proj.SR + sr]).not.toBe(BEYOND);
    expect(depthAt(c, 0, sr)).toBe(30);
    expect(present(c, 0, 32)).toBe(false);
  });

  it('farOccluderDepth is +Infinity when the occlusion-only DDA leaves the grid', () => {
    const n = 40;
    const open: WorldGrid = {
      w: n,
      h: 1,
      floorH: new Int16Array(n),
      ceilH: new Int16Array(n).fill(32),
      wallMat: new Uint8Array(n),
      floorMat: new Uint8Array(n),
      ceilMat: new Uint8Array(n),
      staticLight: new Uint8Array(n),
      tags: new Uint8Array(n),
    };
    const c = createCaster(proj);
    castRay(c, open, 0, 0.5, 0.5, EYE, 1, 0, MAX_RANGE_CUT);
    expect(c.samples.farOccluderDepth[0]).toBe(Infinity);
    expect(depthAt(c, 0, sr)).toBe(Infinity);
  });
});

describe('span merging and overflow', () => {
  it('equal floors and ceilings merge across cells: a plain corridor is 3 spans', () => {
    const g = grid(corridor('.'.repeat(20)));
    const c = createCaster(proj);
    castRay(c, g, 0, 1, 1.5, EYE, 1, 0, MAX_RANGE);
    expect(spansOf(c, 0).map((s) => s.kind)).toEqual([SpanKind.floor, SpanKind.ceil, SpanKind.wall]);
    // A merged span keeps its nearest visible cell (cell 1's floor lies below the screen).
    expect(spansOf(c, 0)[0]!.cell).toBe(1 * g.w + 2);
  });

  it('floors and ceilings never merge across a staticLight boundary (the light pass reads it through surf)', () => {
    // A flat corridor: x = 1..3 lit 255 (z), x = 4..8 dark (0). Same heights and materials throughout.
    const spec = corridor('........');
    spec.light = ['0'.repeat(10), '0zzz000000', '0'.repeat(10)];
    const g = grid(spec);
    expect([g.staticLight[1 * g.w + 3], g.staticLight[1 * g.w + 4]]).toEqual([255, 0]);
    const c = createCaster(proj);
    castRay(c, g, 0, 1.5, 1.5, EYE, 1, 0, MAX_RANGE);
    const sp = spansOf(c, 0);
    let checked = 0;
    for (let sr = 0; sr < proj.SR; sr++) {
      const si = c.samples.spanIdx[sr]!;
      if (si === BEYOND) continue;
      const s = sp[si]!;
      if (s.kind !== SpanKind.floor && s.kind !== SpanKind.ceil) continue;
      // The cell the sample actually hits on its plane.
      const hx = 1.5 + depthAt(c, 0, sr);
      if (Math.abs(hx - Math.round(hx)) < 1e-3) continue;
      const hit = 1 * g.w + Math.floor(hx);
      expect(g.staticLight[s.cell], `row ${sr}: span cell ${s.cell}, hit cell ${hit}`).toBe(g.staticLight[hit]);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(0);
    // Both lit and dark floor cells are visible, so the floor needs at least two spans.
    expect(sp.filter((s) => s.kind === SpanKind.floor).length).toBeGreaterThanOrEqual(2);
  });

  it('on overflow the window closes with a fog span and stats.spanOverflow counts it', () => {
    // A staircase rising a digit per cell under a ceiling alternating between two
    // heights: a riser, an unmergeable ceiling and every other cell an upper wall.
    const steps = '0123456789abcdefghijklmnopqrstuvwx';
    const g = grid(corridor('.'.repeat(steps.length), steps, 'zy'.repeat(steps.length / 2)));
    const c = createCaster(proj);
    castRay(c, g, 0, 1, 1.5, EYE, 1, 0, MAX_RANGE);
    const sp = spansOf(c, 0);
    expect(sp).toHaveLength(MAX_SPANS);
    expect(sp.at(-1)!.kind).toBe(SpanKind.fog);
    expect(c.stats.spanOverflow).toBe(1);
    expect(Array.from(c.samples.spanIdx.subarray(0, proj.SR)).includes(BEYOND)).toBe(false);
  });
});

describe('castFrame', () => {
  it('casts ray r = 2(j+1)+s of screen column j (−1..N) at bearing (col0 + j) mod M', () => {
    const g = grid({ plan: ['#######', '#.....#', '#..#..#', '#.....#', '#######'] });
    const pose = { x: 2.3, y: 2.6, eyeZ: EYE };
    const ry = renderYawFor(proj, simYaw(0x9abcdef0));
    const frame = createCaster(proj);
    castFrame(frame, g, pose, ry, MAX_RANGE);
    expect(frame.samples.rays).toBe(2 * (proj.N + 2));
    const one = createCaster(proj);
    const d = new Float64Array(2);
    for (const r of [0, 1, 2, 61, frame.samples.rays - 1]) {
      const j = (r >> 1) - 1;
      rayDir(proj, 2 * bearingOf(proj, ry.col0, j) + (r & 1), d);
      castRay(one, g, r, pose.x, pose.y, pose.eyeZ, d[0]!, d[1]!, MAX_RANGE);
      expect(spansOf(frame, r)).toEqual(spansOf(one, r));
      const SR = proj.SR;
      expect(frame.samples.spanIdx.subarray(r * SR, r * SR + SR)).toEqual(one.samples.spanIdx.subarray(r * SR, r * SR + SR));
    }
  });
});
