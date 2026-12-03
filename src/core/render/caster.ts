// Column caster (plan: "Column caster (#5 slice)", "Caster contracts").
//
// Geometry only: it reads the WorldGrid and the pose, never light, and writes a
// per-ray span table and the SampleBuffer (render/contracts.ts).
// - Traversal: a near-to-far grid DDA per ray with an open window [top, bot) in
//   fractional sample rows, clipped like Build and the classic 1990s shooters
//   (the five-step boundary rule in traceRay). Distances are Euclidean along
//   the unit ray, so rows are linear in height over distance
//   (render/projection.ts).
// - Fixed rules: DDA ties step x first (explicit `<`); depths and row
//   projections clamp at NEAR; floors above the eye and ceilings below it come
//   out empty through min/max clamping; window edges are stored as Float32 and
//   the samples are assigned from those stored values, the same in game and tests.
// - Range: past maxRange (MAX_RANGE, or MAX_RANGE_CUT under degrade.rangeCut)
//   no spans are made; an occlusion-only DDA finds farOccluderDepth instead,
//   which depthAt() returns for samples beyond range, so actors behind far walls
//   stay clipped (R5) and alerted ones in line of sight stay visible (R8).
// - Spans: floors and ceilings merge across cells with the same plane height,
//   material and staticLight (a merged span keeps its first cell in `surf`, and
//   the light pass reads per-cell attributes through it), floors only with the
//   same lift-ness too: a lift's top never merges with a floor that is not a
//   lift's, so a floor span names a lift cell exactly where it is a lift's top
//   (render/door-look.ts draws it, origin R7). On MAX_SPANS overflow a fog span
//   closes the window and stats.spanOverflow counts it.
// - Samples: each covers the span containing its centre, half-open.
// No allocation per ray or per frame: the walk state lives on the caster.

import { BEYOND, createSampleBuffer, createSpanTable, Face, isClosed, MAX_SPANS, SpanKind, Tag, type Pose, type SampleBuffer, type SpanTable, type WorldGrid } from './contracts.ts';
import { bearingOf, type Projection } from './projection.ts';
import type { RenderYaw } from '../math/angle.ts';
import { NEAR } from '../tuning.ts';

export type { Pose } from './contracts.ts';
export { depthAt } from './depth.ts';

/** WorldGrid heights are in 1/16 cell. */
const HEIGHT_UNITS = 16;

export interface CasterStats {
  spanOverflow: number;
}

export interface Caster {
  readonly proj: Projection;
  readonly samples: SampleBuffer;
  readonly spans: SpanTable;
  readonly stats: CasterStats;
  /** The eye height (cells) of the last cast, for depthAt. */
  eyeZ: number;
  readonly walk: Walk;
}

export function createCaster(proj: Projection): Caster {
  const rays = 2 * (proj.N + 2);
  const walk: Walk = { ray: 0, top: 0, bot: 0, lastFloor: -1, lastCeil: -1, f: new Float64Array(F_SLOTS) };
  return { proj, samples: createSampleBuffer(rays, proj.SR), spans: createSpanTable(rays, MAX_SPANS), stats: { spanOverflow: 0 }, eyeZ: 0, walk };
}

/** Per-ray walk state, kept on the caster so a cast allocates nothing. */
interface Walk {
  ray: number;
  /** The open window [top, bot) in fractional sample rows. */
  top: number;
  bot: number;
  /** The table index of this ray's latest floor and ceiling spans (−1 if none), for merging. */
  lastFloor: number;
  lastCeil: number;
  /**
   * Double arguments of the helpers (emit, floorStep, ceilStep, traceRay, occlusionDepth),
   * passed through this array: an optimizing JIT boxes a double passed as a call
   * argument to a call it does not inline (one heap allocation each), and
   * whether it inlines depends on the caller's inlining budget; a Float64Array
   * slot never allocates. No helper on the cast path takes or returns a double.
   */
  readonly f: Float64Array;
}

// Slots of Walk.f.
const F_A = 0;
const F_B = 1;
const F_DEPTH = 2;
const F_PLANEZ = 3;
const F_PX = 4;
const F_PY = 5;
const F_EYE = 6;
const F_DX = 7;
const F_DY = 8;
const F_RANGE = 9;
const F_SIDEX = 10;
const F_SIDEY = 11;
const F_DELTAX = 12;
const F_DELTAY = 13;
const F_DIST = 14;
/** floorStep's and ceilStep's plane height, sample row and depth. */
const F_STEPZ = 15;
const F_STEPY = 16;
const F_STEPD = 17;
const F_SLOTS = 18;

/**
 * Appends a span [a, b) at `depth` (and `planeZ`) to the walk's ray, unless it
 * is empty. When only the fog slot is left, it instead closes the whole window
 * with a fog span at `depth`, counts the overflow and returns false: the ray
 * must stop. The four doubles come in w.f (F_A, F_B, F_DEPTH, F_PLANEZ).
 */
function emit(c: Caster, w: Walk, kind: number, surf: number, face: number, u: number): boolean {
  const f = w.f;
  const a = f[F_A] ?? 0;
  const b = f[F_B] ?? 0;
  const depth = f[F_DEPTH] ?? 0;
  const planeZ = f[F_PLANEZ] ?? 0;
  if (!(a < b)) return true;
  const t = c.spans;
  const n = t.count[w.ray] ?? 0;
  const k = w.ray * t.maxSpans + n;
  if (n === t.maxSpans - 1) {
    t.kind[k] = SpanKind.fog;
    t.surf[k] = 0;
    t.normal[k] = 0;
    t.top[k] = w.top;
    t.bot[k] = w.bot;
    t.depth[k] = depth;
    t.planeZ[k] = 0;
    t.u8[k] = 0;
    t.count[w.ray] = n + 1;
    w.top = w.bot;
    c.stats.spanOverflow += 1;
    return false;
  }
  t.kind[k] = kind;
  t.surf[k] = surf;
  t.normal[k] = face;
  t.top[k] = a;
  t.bot[k] = b;
  t.depth[k] = depth;
  t.planeZ[k] = planeZ;
  t.u8[k] = u;
  t.count[w.ray] = n + 1;
  if (kind === SpanKind.floor) w.lastFloor = n;
  else if (kind === SpanKind.ceil) w.lastCeil = n;
  return true;
}

/**
 * Cell A's floor seen out to the boundary (step 1): [max(top, y), bot), then
 * bot = that top. Empty when the floor is above the eye, by the clamping alone.
 * It merges into the previous floor span when that span continues it (same
 * plane height, floor material, staticLight and lift-ness, touching edges: the
 * merged span keeps the first cell in `surf`, and the light pass reads through
 * it), so a lift's top is a span of its own even where it is flush with the
 * floor beside it.
 */
function floorStep(c: Caster, w: Walk, g: WorldGrid, a: number): boolean {
  const f = w.f;
  const z = f[F_STEPZ] ?? 0;
  const y = f[F_STEPY] ?? 0;
  const depth = f[F_STEPD] ?? 0;
  const lo = Math.max(w.top, y);
  const hi = w.bot;
  if (!(lo < hi)) return true;
  const t = c.spans;
  const k = w.ray * t.maxSpans + w.lastFloor;
  const prev = (t.surf[k] ?? 0) >>> 3;
  if (w.lastFloor >= 0 && t.planeZ[k] === z && t.top[k] === hi && g.floorMat[prev] === g.floorMat[a] && g.staticLight[prev] === g.staticLight[a] && (((g.tags[prev] ?? 0) ^ (g.tags[a] ?? 0)) & Tag.lift) === 0) t.top[k] = lo;
  else {
    f[F_A] = lo;
    f[F_B] = hi;
    f[F_DEPTH] = depth;
    f[F_PLANEZ] = z;
    if (!emit(c, w, SpanKind.floor, a * 8 + Face.floor, Face.floor, 0)) return false;
  }
  w.bot = lo;
  return true;
}

/** Cell A's ceiling seen out to the boundary (step 2): [top, min(bot, y)), merged like floors. */
function ceilStep(c: Caster, w: Walk, g: WorldGrid, a: number): boolean {
  const f = w.f;
  const z = f[F_STEPZ] ?? 0;
  const y = f[F_STEPY] ?? 0;
  const depth = f[F_STEPD] ?? 0;
  const lo = w.top;
  const hi = Math.min(w.bot, y);
  if (!(lo < hi)) return true;
  const t = c.spans;
  const k = w.ray * t.maxSpans + w.lastCeil;
  const prev = (t.surf[k] ?? 0) >>> 3;
  if (w.lastCeil >= 0 && t.planeZ[k] === z && t.bot[k] === lo && g.ceilMat[prev] === g.ceilMat[a] && g.staticLight[prev] === g.staticLight[a]) t.bot[k] = hi;
  else {
    f[F_A] = lo;
    f[F_B] = hi;
    f[F_DEPTH] = depth;
    f[F_PLANEZ] = z;
    if (!emit(c, w, SpanKind.ceil, a * 8 + Face.ceil, Face.ceil, 0)) return false;
  }
  w.top = hi;
  return true;
}

/**
 * The near-to-far grid DDA of one ray. At each boundary between cells A and B
 * at distance d (r = max(d, NEAR)), in order:
 *   1. A's floor, 2. A's ceiling, 3. B's riser if floor_B > floor_A,
 *   4. B's upper wall if ceil_B < ceil_A, 5. if B is solid, a full wall: stop.
 * It also stops when the window closes or on span overflow (fog). Past
 * maxRange it draws A's floor and ceiling out to maxRange, then continues an
 * occlusion-only DDA to the first solid cell for farOccluderDepth.
 */
function traceRay(c: Caster, g: WorldGrid, ray: number): void {
  const SR = c.proj.SR;
  const far = c.samples.farOccluderDepth;
  const w = c.walk;
  const f = w.f;
  const px = f[F_PX] ?? 0;
  const py = f[F_PY] ?? 0;
  const eyeZ = f[F_EYE] ?? 0;
  const dx = f[F_DX] ?? 0;
  const dy = f[F_DY] ?? 0;
  const maxRange = f[F_RANGE] ?? 0;
  w.ray = ray;
  w.top = 0;
  w.bot = SR;
  w.lastFloor = -1;
  w.lastCeil = -1;
  c.eyeZ = eyeZ;
  // The sample row of height z (cells) at distance r is Math.fround(horizon − F_s·(z − eye)/r),
  // written out at each use (a helper returning a double would box it when not inlined).
  const horizon = c.proj.horizon;
  const Fs = c.proj.Fs;
  c.spans.count[ray] = 0;

  let mapX = Math.floor(px);
  let mapY = Math.floor(py);
  const stepX = dx < 0 ? -1 : 1;
  const stepY = dy < 0 ? -1 : 1;
  const deltaX = dx === 0 ? Infinity : Math.abs(1 / dx);
  const deltaY = dy === 0 ? Infinity : Math.abs(1 / dy);
  let sideX = dx === 0 ? Infinity : (dx < 0 ? px - mapX : mapX + 1 - px) * deltaX;
  let sideY = dy === 0 ? Infinity : (dy < 0 ? py - mapY : mapY + 1 - py) * deltaY;
  let a = mapY * g.w + mapX;
  if (mapX < 0 || mapY < 0 || mapX >= g.w || mapY >= g.h || isClosed(g, a)) {
    // The eye is inside a solid cell or off the grid: a full wall at the near plane.
    f[F_A] = 0;
    f[F_B] = SR;
    f[F_DEPTH] = Math.fround(NEAR);
    f[F_PLANEZ] = 0;
    emit(c, w, SpanKind.wall, 0, 0, 0);
    far[ray] = Math.fround(NEAR);
    return;
  }

  for (;;) {
    let dist: number;
    let face: number;
    // Ties step x first: the explicit `<` sends sideY === sideX to the x branch.
    if (sideY < sideX) {
      dist = sideY;
      sideY += deltaY;
      mapY += stepY;
      face = stepY > 0 ? Face.north : Face.south;
    } else {
      dist = sideX;
      sideX += deltaX;
      mapX += stepX;
      face = stepX > 0 ? Face.west : Face.east;
    }
    const beyond = dist > maxRange;
    const r = Math.max(beyond ? maxRange : dist, NEAR);
    const depth = Math.fround(r);
    const fA = (g.floorH[a] ?? 0) / HEIGHT_UNITS;
    const cA = (g.ceilH[a] ?? 0) / HEIGHT_UNITS;
    f[F_STEPZ] = fA;
    f[F_STEPY] = Math.fround(horizon - (Fs * (fA - eyeZ)) / r);
    f[F_STEPD] = depth;
    if (!floorStep(c, w, g, a)) {
      far[ray] = depth;
      return;
    }
    f[F_STEPZ] = cA;
    f[F_STEPY] = Math.fround(horizon - (Fs * (cA - eyeZ)) / r);
    if (!ceilStep(c, w, g, a)) {
      far[ray] = depth;
      return;
    }
    if (beyond) {
      f[F_SIDEX] = sideX;
      f[F_SIDEY] = sideY;
      f[F_DELTAX] = deltaX;
      f[F_DELTAY] = deltaY;
      f[F_DIST] = dist;
      occlusionDepth(g, mapX, mapY, stepX, stepY, f, far, ray);
      return;
    }
    const inside = mapX >= 0 && mapY >= 0 && mapX < g.w && mapY < g.h;
    const b = mapY * g.w + mapX;
    const hit = face === Face.west || face === Face.east ? py + dist * dy : px + dist * dx;
    const u = Math.floor((hit - Math.floor(hit)) * 256) & 255;
    // 5. B solid: a full wall, then stop (steps 3 and 4 would lie under it).
    if (!inside || isClosed(g, b)) {
      f[F_A] = w.top;
      f[F_B] = w.bot;
      f[F_DEPTH] = depth;
      f[F_PLANEZ] = 0;
      emit(c, w, SpanKind.wall, inside ? b * 8 + face : 0, face, u);
      far[ray] = depth;
      return;
    }
    // 3. B's riser.
    const fB = (g.floorH[b] ?? 0) / HEIGHT_UNITS;
    if (fB > fA) {
      const y = Math.fround(horizon - (Fs * (fB - eyeZ)) / r);
      const lo = Math.max(w.top, y);
      if (lo < w.bot) {
        f[F_A] = lo;
        f[F_B] = w.bot;
        f[F_DEPTH] = depth;
        f[F_PLANEZ] = 0;
        if (!emit(c, w, SpanKind.wall, b * 8 + face, face, u)) {
          far[ray] = depth;
          return;
        }
        w.bot = lo;
      }
    }
    // 4. B's upper wall.
    const cB = (g.ceilH[b] ?? 0) / HEIGHT_UNITS;
    if (cB < cA) {
      const y = Math.fround(horizon - (Fs * (cB - eyeZ)) / r);
      const hi = Math.min(w.bot, y);
      if (w.top < hi) {
        f[F_A] = w.top;
        f[F_B] = hi;
        f[F_DEPTH] = depth;
        f[F_PLANEZ] = 0;
        if (!emit(c, w, SpanKind.wall, b * 8 + face, face, u)) {
          far[ray] = depth;
          return;
        }
        w.top = hi;
      }
    }
    if (!(w.top < w.bot)) {
      far[ray] = depth;
      return;
    }
    a = b;
  }
}

/**
 * The occlusion-only DDA past the range: no spans or samples, just the distance
 * to the first solid cell from the boundary already stepped (+Infinity when the
 * ray leaves the grid first), written to far[ray]. Same tie rule as the main
 * DDA. sideX, sideY, deltaX, deltaY and dist come in f.
 */
function occlusionDepth(g: WorldGrid, mapX: number, mapY: number, stepX: number, stepY: number, f: Float64Array, far: Float32Array, ray: number): void {
  let sideX = f[F_SIDEX] ?? 0;
  let sideY = f[F_SIDEY] ?? 0;
  const deltaX = f[F_DELTAX] ?? 0;
  const deltaY = f[F_DELTAY] ?? 0;
  let dist = f[F_DIST] ?? 0;
  for (;;) {
    if (mapX < 0 || mapY < 0 || mapX >= g.w || mapY >= g.h) {
      far[ray] = Infinity;
      return;
    }
    if (isClosed(g, mapY * g.w + mapX)) {
      far[ray] = Math.fround(dist);
      return;
    }
    if (sideY < sideX) {
      dist = sideY;
      sideY += deltaY;
      mapY += stepY;
    } else {
      dist = sideX;
      sideX += deltaX;
      mapX += stepX;
    }
  }
}

/**
 * Assigns each sample of a ray to the span whose half-open window [top, bot)
 * contains its centre sr + 0.5, so an edge exactly on a centre goes to the
 * lower span. Samples no span covers are BEYOND. Also writes wall v.
 */
export function rasterRay(c: Caster, ray: number): void {
  const t = c.spans;
  const { SR, horizon, Fs } = c.proj;
  const { spanIdx, v8 } = c.samples;
  const s0 = ray * SR;
  spanIdx.fill(BEYOND, s0, s0 + SR);
  v8.fill(0, s0, s0 + SR);
  const n = t.count[ray] ?? 0;
  for (let i = 0; i < n; i++) {
    const k = ray * t.maxSpans + i;
    const from = Math.max(0, Math.ceil((t.top[k] ?? 0) - 0.5));
    const to = Math.min(SR, Math.ceil((t.bot[k] ?? 0) - 0.5));
    const isWall = t.kind[k] === SpanKind.wall;
    const depth = t.depth[k] ?? 0;
    for (let sr = from; sr < to; sr++) {
      spanIdx[s0 + sr] = i;
      if (isWall) {
        const z = c.eyeZ + ((horizon - (sr + 0.5)) * depth) / Fs;
        v8[s0 + sr] = Math.floor((z - Math.floor(z)) * 256) & 255;
      }
    }
  }
}

/**
 * Casts one ray from (px, py) at eye height eyeZ (cells) along the unit
 * direction (dx, dy) into ray slot `ray`: its span table, then its samples.
 */
export function castRay(c: Caster, g: WorldGrid, ray: number, px: number, py: number, eyeZ: number, dx: number, dy: number, maxRange: number): void {
  const f = c.walk.f;
  f[F_PX] = px;
  f[F_PY] = py;
  f[F_EYE] = eyeZ;
  f[F_DX] = dx;
  f[F_DY] = dy;
  f[F_RANGE] = maxRange;
  traceRay(c, g, ray);
  rasterRay(c, ray);
}

/**
 * Casts a frame: ray r = 2·(j + 1) + s for screen columns j = −1..N (the spares
 * included) and sub-rays s = 0, 1, at global ray g = 2·((col0 + j) mod M) + s.
 * maxRange is MAX_RANGE, or MAX_RANGE_CUT while degrade.rangeCut is active.
 * Reads only the grid and the pose; writes only the caster's buffers.
 */
export function castFrame(c: Caster, g: WorldGrid, pose: Pose, ry: RenderYaw, maxRange: number): void {
  const p = c.proj;
  const dir = p.dir;
  const rays = c.samples.rays;
  const f = c.walk.f;
  // castRay's doubles go straight into the walk scratch: castRay itself may not
  // be inlined here, and a double call argument would be boxed per ray.
  f[F_PX] = pose.x;
  f[F_PY] = pose.y;
  f[F_EYE] = pose.eyeZ;
  f[F_RANGE] = maxRange;
  const col0 = ry.col0;
  for (let r = 0; r < rays; r++) {
    const gi = 2 * bearingOf(p, col0, (r >> 1) - 1) + (r & 1);
    f[F_DX] = dir[2 * gi] ?? 0;
    f[F_DY] = dir[2 * gi + 1] ?? 0;
    traceRay(c, g, r);
    rasterRay(c, r);
  }
}
