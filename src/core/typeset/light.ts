// The light pass (plan: "Lighting and visibility", "Typesetter passes" order 0).
// It writes SampleBuffer.light (0–255) for every sample of the cast frame; the
// caster has no light inputs.
//
//   light = min(255, static + dynamic) · FOG[depthQ] / 255
//
// - static: the staticLight of the surface's lit side (a wall face's open
//   neighbour, a floor's or ceiling's own cell); fog: FOG[min(255, depth·8)].
// - dynamic: up to LIGHTS_PER_FRAME LightEvents (the nearest to the eye), each
//   intensity · FALLOFF[min(255, (d²·FALLOFF_SIZE/r²) | 0)] / 255 at the
//   sample's world point, d in 3D (a light hangs EYE_HEIGHT above its cell's
//   floor). No divide and no pow per sample.
// - Per-ray culling: rayMask[ray] has bit i when light i's radius reaches the
//   ray's segment [0, rayEnd] (2D, conservative); a ray with no bits does no
//   dynamic work.
// - Wall spans: lit at their top and bottom sample and interpolated in 8.8
//   fixed point between them (static light and fog are constant on a span). A
//   face is never lit from behind. Floor and ceiling samples are lit one by one.
// - degrade.cellLight (perCell): samples take static light and fog only; then
//   each cell whose rays have a light computes the dynamic light once, at its
//   left ray's second sample row, fogged there, and adds it to its 8 samples.
// No allocation: the pass state lives on the LightPass (one per layout).

import { FALLOFF, FOG } from '../math/trig-table.gen.ts';
import { BEYOND, Face, SpanKind, type Pose, type WorldGrid } from '../render/contracts.ts';
import type { Caster } from '../render/caster.ts';
import { bearingOf } from '../render/projection.ts';
import type { RenderYaw } from '../math/angle.ts';
import type { LightEvent } from '../sim/lights.ts';
import { EYE_HEIGHT, FALLOFF_SIZE, FOG_SIZE, FOG_STEPS_PER_CELL, LIGHTS_PER_FRAME, NEAR } from '../tuning.ts';

/** WorldGrid heights are in 1/16 cell. */
const HEIGHT_UNITS = 16;
const LIGHT_Z = EYE_HEIGHT / HEIGHT_UNITS;

export interface LightPass {
  readonly rays: number;
  /** Per ray: bit i set when light i reaches the ray segment. */
  readonly rayMask: Uint8Array;
  /** Per ray: the unit direction of this frame. */
  readonly dx: Float64Array;
  readonly dy: Float64Array;
  /** The kept lights (n of them): position, height, r², FALLOFF_SIZE / r², intensity, distance² to the eye. */
  readonly lx: Float64Array;
  readonly ly: Float64Array;
  readonly lz: Float64Array;
  readonly lr2: Float64Array;
  readonly lscale: Float64Array;
  readonly lint: Float64Array;
  readonly lkey: Float64Array;
  n: number;
  /** Scratch: the world point (x, y, z) for dynamicAt and its depth, passed through a typed array (no boxed doubles). */
  readonly p: Float64Array;
}

export function createLightPass(rays: number): LightPass {
  const L = () => new Float64Array(LIGHTS_PER_FRAME);
  return { rays, rayMask: new Uint8Array(rays), dx: new Float64Array(rays), dy: new Float64Array(rays), lx: L(), ly: L(), lz: L(), lr2: L(), lscale: L(), lint: L(), lkey: L(), n: 0, p: new Float64Array(4) };
}

const fogAt = (depth: number): number => FOG[Math.min(FOG_SIZE - 1, depth * FOG_STEPS_PER_CELL) | 0] ?? 0;

/** The open cell a wall face looks out to (its lit side), or −1 off the grid. */
function litSide(g: WorldGrid, cell: number, face: number): number {
  const x = cell % g.w;
  const y = (cell - x) / g.w;
  const nx = face === Face.west ? x - 1 : face === Face.east ? x + 1 : x;
  const ny = face === Face.north ? y - 1 : face === Face.south ? y + 1 : y;
  return nx < 0 || ny < 0 || nx >= g.w || ny >= g.h ? -1 : ny * g.w + nx;
}

/** Keeps event e in slot i (its distance key is written by the caller: a double argument would be boxed). */
function setLight(lp: LightPass, i: number, g: WorldGrid, e: LightEvent): void {
  const cx = Math.floor(e.x);
  const cy = Math.floor(e.y);
  const floor = cx < 0 || cy < 0 || cx >= g.w || cy >= g.h ? 0 : (g.floorH[cy * g.w + cx] ?? 0) / HEIGHT_UNITS;
  const r2 = e.radius * e.radius;
  lp.lx[i] = e.x;
  lp.ly[i] = e.y;
  lp.lz[i] = floor + LIGHT_Z;
  lp.lr2[i] = r2;
  lp.lscale[i] = FALLOFF_SIZE / r2;
  lp.lint[i] = e.intensity;
}

/** Keeps the LIGHTS_PER_FRAME events nearest the eye (with a positive radius and intensity). */
function selectLights(lp: LightPass, g: WorldGrid, pose: Pose, events: readonly LightEvent[], count: number): void {
  lp.n = 0;
  for (let k = 0; k < count; k++) {
    const e = events[k] as LightEvent;
    if (!(e.radius > 0) || !(e.intensity > 0)) continue;
    const vx = e.x - pose.x;
    const vy = e.y - pose.y;
    const key = vx * vx + vy * vy;
    if (lp.n < LIGHTS_PER_FRAME) {
      lp.lkey[lp.n] = key;
      setLight(lp, lp.n++, g, e);
      continue;
    }
    let far = 0;
    for (let i = 1; i < lp.n; i++) if ((lp.lkey[i] ?? 0) > (lp.lkey[far] ?? 0)) far = i;
    if (key < (lp.lkey[far] ?? 0)) {
      lp.lkey[far] = key;
      setLight(lp, far, g, e);
    }
  }
}

/** Ray directions for this frame, and each ray's light bits. */
function cullRays(lp: LightPass, c: Caster, pose: Pose, ry: RenderYaw): void {
  const p = c.proj;
  const t = c.spans;
  for (let r = 0; r < lp.rays; r++) {
    const gi = 2 * bearingOf(p, ry.col0, (r >> 1) - 1) + (r & 1);
    const dx = p.dir[2 * gi] ?? 0;
    const dy = p.dir[2 * gi + 1] ?? 0;
    lp.dx[r] = dx;
    lp.dy[r] = dy;
    const n = t.count[r] ?? 0;
    const end = n > 0 ? (t.depth[r * t.maxSpans + n - 1] ?? 0) : 0;
    let mask = 0;
    for (let i = 0; i < lp.n; i++) {
      const vx = (lp.lx[i] ?? 0) - pose.x;
      const vy = (lp.ly[i] ?? 0) - pose.y;
      let s = vx * dx + vy * dy;
      if (s < 0) s = 0;
      else if (s > end) s = end;
      const ex = vx - s * dx;
      const ey = vy - s * dy;
      if (ex * ex + ey * ey <= (lp.lr2[i] ?? 0)) mask |= 1 << i;
    }
    lp.rayMask[r] = mask;
  }
}

/**
 * The dynamic light (0..LIGHTS_PER_FRAME·255) at the world point in lp.p from
 * the lights in `bits`, for a surface facing `face`: a wall face only takes
 * light from its open side, a floor from above, a ceiling from below.
 */
function dynamicAt(lp: LightPass, bits: number, face: number): number {
  const p = lp.p;
  const wx = p[0] ?? 0;
  const wy = p[1] ?? 0;
  const wz = p[2] ?? 0;
  let sum = 0;
  for (let i = 0; i < lp.n; i++) {
    if (((bits >> i) & 1) === 0) continue;
    const lx = lp.lx[i] ?? 0;
    const ly = lp.ly[i] ?? 0;
    const lz = lp.lz[i] ?? 0;
    if (face === Face.west ? lx >= wx : face === Face.east ? lx <= wx : face === Face.north ? ly >= wy : face === Face.south ? ly <= wy : face === Face.floor ? lz <= wz : lz >= wz) continue;
    const ddx = lx - wx;
    const ddy = ly - wy;
    const ddz = lz - wz;
    const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
    if (d2 >= (lp.lr2[i] ?? 0)) continue;
    const f = FALLOFF[Math.min(FALLOFF_SIZE - 1, (d2 * (lp.lscale[i] ?? 0)) | 0)] ?? 0;
    sum += (((lp.lint[i] ?? 0) * f + 127) / 255) | 0;
  }
  return sum;
}

/**
 * Completes lp.p: the point at depth lp.p[3] along ray r from the eye (its
 * height already in lp.p[2]). Doubles go through lp.p, not call arguments.
 */
function pointAt(lp: LightPass, pose: Pose, r: number): void {
  const p = lp.p;
  const depth = p[3] ?? 0;
  p[0] = pose.x + depth * (lp.dx[r] ?? 0);
  p[1] = pose.y + depth * (lp.dy[r] ?? 0);
}

/** Lights the samples of ray r (dynamic light only when `dyn`). */
function lightRay(lp: LightPass, c: Caster, g: WorldGrid, pose: Pose, r: number, dyn: boolean): void {
  const { SR, horizon, Fs, K } = c.proj;
  const t = c.spans;
  const light = c.samples.light;
  const s0 = r * SR;
  light.fill(0, s0, s0 + SR);
  const bits = dyn ? (lp.rayMask[r] ?? 0) : 0;
  const n = t.count[r] ?? 0;
  for (let i = 0; i < n; i++) {
    const k = r * t.maxSpans + i;
    const from = Math.max(0, Math.ceil((t.top[k] ?? 0) - 0.5));
    const to = Math.min(SR, Math.ceil((t.bot[k] ?? 0) - 0.5));
    if (from >= to) continue;
    const surf = t.surf[k] ?? 0;
    const kind = t.kind[k] ?? 0;
    if (surf === 0 || kind === SpanKind.fog) {
      light.fill(0, s0 + from, s0 + to);
      continue;
    }
    const cell = surf >>> 3;
    const face = surf & 7;
    const src = kind === SpanKind.wall ? litSide(g, cell, face) : cell;
    if (src < 0) {
      light.fill(0, s0 + from, s0 + to);
      continue;
    }
    const st = g.staticLight[src] ?? 0;
    if (kind === SpanKind.wall) {
      const depth = t.depth[k] ?? 0;
      const fog = fogAt(depth);
      let a = 0;
      let b = 0;
      if (bits !== 0) {
        lp.p[3] = depth;
        lp.p[2] = c.eyeZ + ((horizon - (from + 0.5)) * depth) / Fs;
        pointAt(lp, pose, r);
        a = dynamicAt(lp, bits, face);
        lp.p[3] = depth;
        lp.p[2] = c.eyeZ + ((horizon - (to - 0.5)) * depth) / Fs;
        pointAt(lp, pose, r);
        b = dynamicAt(lp, bits, face);
      }
      // 8.8 fixed point from a (top) to b (bottom); the bottom sample takes b exactly.
      const last = to - 1;
      const step = last > from ? (((b - a) << 8) / (last - from)) | 0 : 0;
      let acc = a << 8;
      for (let sr = from; sr < to; sr++) {
        const d = sr === last ? b : acc >> 8;
        const v = st + d;
        light[s0 + sr] = (((v > 255 ? 255 : v) * fog + 127) / 255) | 0;
        acc += step;
      }
      continue;
    }
    const planeZ = t.planeZ[k] ?? 0;
    const h = c.eyeZ - planeZ;
    for (let sr = from; sr < to; sr++) {
      const depth = Math.fround(Math.max(NEAR, Math.abs(h * (K[sr] ?? 0))));
      let v = st;
      if (bits !== 0) {
        lp.p[3] = depth;
        lp.p[2] = planeZ;
        pointAt(lp, pose, r);
        v += dynamicAt(lp, bits, face);
      }
      light[s0 + sr] = (((v > 255 ? 255 : v) * fogAt(depth) + 127) / 255) | 0;
    }
  }
}

/** The fogged dynamic light at sample (r, sr), for the per-cell lever; 0 when no surface is lit there. */
function cellDynamic(lp: LightPass, c: Caster, g: WorldGrid, pose: Pose, r: number, sr: number, bits: number): number {
  const { SR, horizon, Fs, K } = c.proj;
  const si = c.samples.spanIdx[r * SR + sr] ?? BEYOND;
  if (si === BEYOND) return 0;
  const t = c.spans;
  const k = r * t.maxSpans + si;
  const surf = t.surf[k] ?? 0;
  const kind = t.kind[k] ?? 0;
  if (surf === 0 || kind === SpanKind.fog) return 0;
  const face = surf & 7;
  if (kind === SpanKind.wall && litSide(g, surf >>> 3, face) < 0) return 0;
  let depth: number;
  if (kind === SpanKind.wall) {
    depth = t.depth[k] ?? 0;
    lp.p[3] = depth;
    lp.p[2] = c.eyeZ + ((horizon - (sr + 0.5)) * depth) / Fs;
    pointAt(lp, pose, r);
  } else {
    const planeZ = t.planeZ[k] ?? 0;
    depth = Math.fround(Math.max(NEAR, Math.abs((c.eyeZ - planeZ) * (K[sr] ?? 0))));
    lp.p[3] = depth;
    lp.p[2] = planeZ;
    pointAt(lp, pose, r);
  }
  const d = dynamicAt(lp, bits, face);
  return (((d > 255 ? 255 : d) * fogAt(depth) + 127) / 255) | 0;
}

/**
 * The light pass: writes c.samples.light for the frame cast from `pose` at
 * `ry`, with the first `count` of `events`. perCell is the degrade.cellLight lever.
 */
export function lightFrame(lp: LightPass, c: Caster, g: WorldGrid, pose: Pose, ry: RenderYaw, events: readonly LightEvent[], count: number, perCell: boolean): void {
  selectLights(lp, g, pose, events, count);
  cullRays(lp, c, pose, ry);
  for (let r = 0; r < lp.rays; r++) lightRay(lp, c, g, pose, r, !perCell);
  if (!perCell || lp.n === 0) return;
  const SR = c.proj.SR;
  const light = c.samples.light;
  const spanIdx = c.samples.spanIdx;
  const cols = lp.rays >> 1;
  for (let col = 0; col < cols; col++) {
    const r0 = 2 * col;
    const bits = (lp.rayMask[r0] ?? 0) | (lp.rayMask[r0 + 1] ?? 0);
    if (bits === 0) continue;
    for (let row = 0; row < c.proj.rows; row++) {
      const inc = cellDynamic(lp, c, g, pose, r0, 4 * row + 1, bits);
      if (inc === 0) continue;
      for (let s = 0; s < 2; s++) {
        const base = (r0 + s) * SR + 4 * row;
        for (let q = base; q < base + 4; q++) {
          if (spanIdx[q] === BEYOND) continue;
          const v = (light[q] ?? 0) + inc;
          light[q] = v > 255 ? 255 : v;
        }
      }
    }
  }
}
