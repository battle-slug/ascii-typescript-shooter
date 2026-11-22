// The light pass (task 1.3; plan: "Lighting and visibility", "Typesetter
// passes" order 0): static cell light, fog, and dynamic lights with per-ray
// culling, the FALLOFF table, wall spans lit at their ends and interpolated in
// 8.8 fixed point, per sample or (degrade.cellLight) per cell.

import { describe, expect, it } from 'vitest';
import { simYaw } from '../../src/core/math/angle.ts';
import { FOG } from '../../src/core/math/trig-table.gen.ts';
import { castFrame, createCaster, type Caster } from '../../src/core/render/caster.ts';
import { BEYOND, Face, SpanKind, type Pose, type WorldGrid } from '../../src/core/render/contracts.ts';
import { depthAt } from '../../src/core/render/depth.ts';
import { bearingOf, createProjection, renderYawFor } from '../../src/core/render/projection.ts';
import { LightKind, type LightEvent } from '../../src/core/sim/lights.ts';
import { createLightPass, lightFrame, type LightPass } from '../../src/core/typeset/light.ts';
import { FOG_SIZE, FOG_STEPS_PER_CELL, LIGHTS_PER_FRAME, MAX_RANGE } from '../../src/core/tuning.ts';
import { level } from '../render/scene.ts';

const COLS = 16;
const ROWS = 8;
/** A 30-cell hall, 5 cells wide, lit at digit `d` everywhere. */
function hall(d = 'i'): WorldGrid {
  const w = 32;
  const wall = '#'.repeat(w);
  const open = `#${'.'.repeat(w - 2)}#`;
  const plan = [wall, open, open, open, open, open, wall];
  const lv = level({ plan, light: plan.map(() => d.repeat(w)), things: ['player 1.5 3.5'] });
  return lv.grid;
}

const light = (x: number, y: number, radius: number, intensity: number, kind: number = LightKind.point): LightEvent => ({ tick: 0, x, y, radius, intensity, kind: kind as LightEvent['kind'] });

interface Frame {
  c: Caster;
  lp: LightPass;
  pose: Pose;
}

function frame(g: WorldGrid, events: readonly LightEvent[], perCell = false, yaw = 0, pose: Pose = { x: 1.5, y: 3.5, eyeZ: 0.625 }): Frame {
  const proj = createProjection(COLS, ROWS, 70);
  const c = createCaster(proj);
  const ry = renderYawFor(proj, simYaw(yaw));
  castFrame(c, g, pose, ry, MAX_RANGE);
  const lp = createLightPass(c.samples.rays);
  lightFrame(lp, c, g, pose, ry, events, events.length, perCell);
  return { c, lp, pose };
}

/** The open cell a wall face looks out to. */
function litSide(g: WorldGrid, cell: number, face: number): number {
  const x = cell % g.w;
  const y = (cell - x) / g.w;
  const nx = face === Face.west ? x - 1 : face === Face.east ? x + 1 : x;
  const ny = face === Face.north ? y - 1 : face === Face.south ? y + 1 : y;
  return nx < 0 || ny < 0 || nx >= g.w || ny >= g.h ? -1 : ny * g.w + nx;
}

/** Static light × fog, the reference for a frame with no dynamic light. */
function staticRef(c: Caster, g: WorldGrid, ray: number, sr: number): number {
  const si = c.samples.spanIdx[ray * c.proj.SR + sr]!;
  if (si === BEYOND) return 0;
  const k = ray * c.spans.maxSpans + si;
  const surf = c.spans.surf[k]!;
  const kind = c.spans.kind[k]!;
  if (surf === 0 || kind === SpanKind.fog) return 0;
  const cell = surf >>> 3;
  const src = kind === SpanKind.wall ? litSide(g, cell, surf & 7) : cell;
  if (src < 0) return 0;
  const fog = FOG[Math.min(FOG_SIZE - 1, (depthAt(c, ray, sr) * FOG_STEPS_PER_CELL) | 0)]!;
  return ((g.staticLight[src]! * fog + 127) / 255) | 0;
}

const lightAt = (f: Frame, ray: number, sr: number): number => f.c.samples.light[ray * f.c.proj.SR + sr]!;

describe('static light and fog', () => {
  it('with no dynamic light, every sample is its lit side’s static light times FOG[depthQ]', () => {
    const g = hall();
    for (const yaw of [0, 2 ** 30, 2 ** 31, 3 * 2 ** 30]) {
      const f = frame(g, [], false, yaw);
      for (let ray = 0; ray < f.c.samples.rays; ray++) for (let sr = 0; sr < f.c.proj.SR; sr++) expect(lightAt(f, ray, sr), `ray ${ray} sr ${sr}`).toBe(staticRef(f.c, g, ray, sr));
    }
  });

  it('fog: in the same light, the near wall is brighter than the far one', () => {
    const g = hall('z');
    const mid = (yaw: number): number => {
      const f = frame(g, [], false, yaw);
      return lightAt(f, COLS + 2, f.c.proj.SR >> 1);
    };
    expect(mid(2 ** 31)).toBeGreaterThan(mid(0)); // west wall 1.5 cells away vs east wall 29.5
  });

  it('per-cell mode is the same as per-sample mode when no dynamic light reaches the view', () => {
    const g = hall();
    expect(frame(g, [], true).c.samples.light).toEqual(frame(g, [], false).c.samples.light);
  });
});

describe('dynamic lights', () => {
  const g = hall('3');

  it('per-ray culling: a ray’s bit is set exactly when the light’s radius reaches the ray segment [0, rayEnd]', () => {
    const events = [light(20.5, 1.5, 3, 200), light(10.5, 5.5, 2, 200)];
    const f = frame(g, events);
    const p = f.c.proj;
    let set = 0;
    for (let ray = 0; ray < f.c.samples.rays; ray++) {
      const gi = 2 * bearingOf(p, renderYawFor(p, simYaw(0)).col0, (ray >> 1) - 1) + (ray & 1);
      const dx = p.dir[2 * gi]!;
      const dy = p.dir[2 * gi + 1]!;
      const n = f.c.spans.count[ray]!;
      const end = f.c.spans.depth[ray * f.c.spans.maxSpans + n - 1]!;
      for (let i = 0; i < events.length; i++) {
        const e = events[i]!;
        let near = Infinity;
        for (let s = 0; s <= 2000; s++) {
          const t = (end * s) / 2000;
          near = Math.min(near, Math.hypot(f.pose.x + t * dx - e.x, f.pose.y + t * dy - e.y));
        }
        const bit = (f.lp.rayMask[ray]! >> i) & 1;
        if (Math.abs(near - e.radius) > 0.02) expect(bit, `ray ${ray} light ${i}`).toBe(near <= e.radius ? 1 : 0);
        set += bit;
      }
    }
    expect(set).toBeGreaterThan(0);
  });

  it('a light only adds: samples it reaches get brighter, rays it misses are unchanged', () => {
    const dark = frame(g, []);
    const lit = frame(g, [light(12.5, 3.5, 4, 255)]);
    let brighter = 0;
    for (let ray = 0; ray < dark.c.samples.rays; ray++) {
      for (let sr = 0; sr < dark.c.proj.SR; sr++) {
        const a = lightAt(dark, ray, sr);
        const b = lightAt(lit, ray, sr);
        expect(b).toBeGreaterThanOrEqual(a);
        if (lit.lp.rayMask[ray] === 0) expect(b).toBe(a);
        if (b > a) brighter++;
      }
    }
    expect(brighter).toBeGreaterThan(0);
  });

  it('a light out of reach of every ray changes nothing', () => {
    expect(frame(g, [light(25.5, 3.5, 2, 255)], false, 2 ** 31).c.samples.light).toEqual(frame(g, [], false, 2 ** 31).c.samples.light);
  });

  it('a wall face is never lit from behind', () => {
    // A light past the east wall's face (inside it): its radius reaches the face, but from the solid side.
    const w = frame(g, [light(31.4, 3.5, 3, 255)]);
    const base = frame(g, []);
    let walls = 0;
    for (let ray = 0; ray < w.c.samples.rays; ray++) {
      for (let sr = 0; sr < w.c.proj.SR; sr++) {
        const si = w.c.samples.spanIdx[ray * w.c.proj.SR + sr]!;
        if (si === BEYOND || w.c.spans.kind[ray * w.c.spans.maxSpans + si] !== SpanKind.wall || w.lp.rayMask[ray] === 0) continue;
        expect(lightAt(w, ray, sr)).toBe(lightAt(base, ray, sr));
        walls++;
      }
    }
    expect(walls).toBeGreaterThan(0);
  });

  it('wall spans: each sample of a wall span lies between the span’s two end samples (8.8 interpolation)', () => {
    // Facing the north wall 2.5 cells away, the light near it at eye height: the
    // wall runs from 0.625 below the eye to 1.375 above, so its ends differ.
    const f = frame(g, [light(1.5, 2, 3, 255)], false, 3 * 2 ** 30);
    let spans = 0;
    for (let ray = 0; ray < f.c.samples.rays; ray++) {
      for (let i = 0; i < f.c.spans.count[ray]!; i++) {
        const k = ray * f.c.spans.maxSpans + i;
        if (f.c.spans.kind[k] !== SpanKind.wall) continue;
        const from = Math.max(0, Math.ceil(f.c.spans.top[k]! - 0.5));
        const to = Math.min(f.c.proj.SR, Math.ceil(f.c.spans.bot[k]! - 0.5));
        if (to - from < 3) continue;
        const a = lightAt(f, ray, from);
        const b = lightAt(f, ray, to - 1);
        for (let sr = from; sr < to; sr++) {
          expect(lightAt(f, ray, sr)).toBeGreaterThanOrEqual(Math.min(a, b));
          expect(lightAt(f, ray, sr)).toBeLessThanOrEqual(Math.max(a, b));
        }
        if (a !== b) spans++;
      }
    }
    expect(spans).toBeGreaterThan(0); // the light is off-centre in height, so the ends differ
  });

  it('floor and ceiling samples are lit per sample: the floor brightens toward the light', () => {
    const f = frame(g, [light(4.5, 3.5, 5, 255)]);
    const ray = COLS + 2; // the centre column
    const SR = f.c.proj.SR;
    const floor: number[] = [];
    for (let sr = SR - 1; sr >= SR / 2; sr--) {
      const si = f.c.samples.spanIdx[ray * SR + sr]!;
      if (si !== BEYOND && f.c.spans.kind[ray * f.c.spans.maxSpans + si] === SpanKind.floor) floor.push(lightAt(f, ray, sr));
    }
    // From the feet (1.5) out: rising toward the light at 4.5, then falling past it.
    const peak = floor.indexOf(Math.max(...floor));
    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeLessThan(floor.length - 1);
  });

  it('per-cell mode (degrade.cellLight) gives a cell’s samples one shared dynamic increment', () => {
    const events = [light(6.5, 3.5, 5, 255)];
    const base = frame(g, []);
    const f = frame(g, events, true);
    const SR = f.c.proj.SR;
    let lit = 0;
    for (let col = -1; col <= COLS; col++) {
      for (let row = 0; row < ROWS; row++) {
        const inc = new Set<number>();
        for (const ray of [2 * (col + 1), 2 * (col + 1) + 1]) {
          for (let sr = 4 * row; sr < 4 * row + 4; sr++) {
            if (f.c.samples.spanIdx[ray * SR + sr] === BEYOND || lightAt(f, ray, sr) === 255) continue;
            inc.add(lightAt(f, ray, sr) - lightAt(base, ray, sr));
          }
        }
        expect(inc.size, `cell (${col}, ${row})`).toBeLessThanOrEqual(1);
        if ([...inc][0]! > 0) lit++;
      }
    }
    expect(lit).toBeGreaterThan(0);
  });

  it(`keeps at most LIGHTS_PER_FRAME lights, the nearest to the eye`, () => {
    const many = Array.from({ length: LIGHTS_PER_FRAME + 4 }, (_, i) => light(2.5 + 2 * i, 3.5, 1, 100));
    const f = frame(g, [...many].reverse());
    expect(f.lp.n).toBe(LIGHTS_PER_FRAME);
    const kept = Array.from(f.lp.lx.subarray(0, f.lp.n)).sort((a, b) => a - b);
    expect(kept).toEqual(many.slice(0, LIGHTS_PER_FRAME).map((e) => e.x));
  });
});
