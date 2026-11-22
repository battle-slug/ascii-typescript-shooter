// The actor pass (task 1.4; plan: "Actor channel", "Typesetter passes" rows 7
// and 8; origin R4, R5, R5a). It runs after the surface passes and touches only
// the cells actors claim: no stage loops over all cells.
//
// 1. claimActors: per actor in the ActorView,
//    - the visibility rule (typeset/visibility.ts): hidden actors claim nothing;
//    - projection by direction-table search: the actor's left and right edges
//      (its centre ± radius, perpendicular to the view line) are binary-searched
//      in the layout's ray table, so actors use the walls' bearing mapping and
//      never drift against the scenery; rows come from the same projection as
//      the caster (y = horizon − F_s·(z − eye)/d);
//    - the depthAt clip: a sample is visible when depthAt (the per-sample
//      depth, or farOccluderDepth beyond the cast range) is farther than the
//      actor; every visible sample puts its cell in the footprint, and an actor
//      that covers no sample centre still tests the one sample nearest its
//      centre (the conservative claim: at least one cell);
//    - the footprint: under FOOTPRINT_LETTER_ROWS rows tall, the identity
//      letter alone, in the footprint cell nearest the projected centre; taller,
//      the Stage 1 placeholder: the letter at the head (the footprint cell
//      nearest the top centre) and a body of shared symbols in the same colour;
//    - the alert state: lowercase unaware, uppercase alerted or attacking, at
//      the visibility rule's shade (alerted = unaware + ALERT_SHADE_OFFSET).
//    Every cell goes through claim() (typeset/claim.ts), so the order of the
//    actors never matters.
// 2. spreadCrowd, the only ordered sub-pass: letters that lost their cell, in
//    order of distance then entity id, move to the first free cell of
//    SPREAD_DIRS (N, S, E, W, then the diagonals), at most 1 cell away. A free
//    cell holds no claim of the letter's priority or higher and no wall sample
//    nearer than the creature (floors and ceilings in front do not block). A
//    letter keeps last frame's offset while its source cell is still contested
//    (the sticky offsets, keyed by entity and the source cell's bearing and
//    row). With no free cell, the nearer creature has already won.
// 3. drawOutlines: blank cells on the N, S, E, W neighbours of the resolved
//    creature cells, at outline priority (so never over an actor), never in a
//    cell with a nearer wall, and never between two creatures (a cell with
//    different creatures on opposite sides).
// 4. compositeClaims: the claimed texels replace the surface result; actor
//    priorities (1–7) set Flag.actor, the entity and the depth planes (the
//    overlay composite, cells/buffer.ts overlayWins, reads the flag).
// Allocation-free per frame; the letter arrays grow only when an ActorView
// holds more rows than ever before.

import { cellIndex, DEPTH_FAR, Flag, FG, FLAGS, GLYPH, ROLE, TEXEL_BYTES, type CellBuffer } from '../cells/buffer.ts';
import { ACTOR_PRIORITY_MAX, PRIORITY_NONE, Role, ROLE_RULES } from '../cells/roles.ts';
import type { RenderYaw } from '../math/angle.ts';
import type { Caster } from '../render/caster.ts';
import { AlertState, BEYOND, MAX_ACTORS, Species, SPECIES_COUNT, SpanKind, type ActorView, type Pose, type WorldGrid } from '../render/contracts.ts';
import { depthAt } from '../render/depth.ts';
import { FOOTPRINT_LETTER_ROWS } from '../tuning.ts';
import { claim, createClaimBuffer, resetClaims, type ClaimBuffer } from './claim.ts';
import { SPECIES_LETTERS } from './classes.ts';
import { Family, SHADES } from './palette.gen.ts';
import { creatureVisibility, VIS_HIDDEN, visShade, visUpper } from './visibility.ts';

/** Crowd spread candidates as [dCol, dRow], in scan order: N, S, E, W, then the diagonals. */
export const SPREAD_DIRS: readonly (readonly [number, number])[] = Object.freeze([
  [0, -1], [0, 1], [1, 0], [-1, 0],
  [-1, -1], [1, -1], [-1, 1], [1, 1],
].map((d) => Object.freeze(d as [number, number])));
const DIR_COL = Int8Array.from(SPREAD_DIRS, (d) => d[0]);
const DIR_ROW = Int8Array.from(SPREAD_DIRS, (d) => d[1]);
/** Outlines go on the first 4 (N, S, E, W). */
const OUTLINE_DIRS = 4;
const NO_DIR = -1;

const LETTER_PRIO = ROLE_RULES.creatureLetter.priority;
const BODY_PRIO = ROLE_RULES.creatureBody.priority;
const OUTLINE_PRIO = ROLE_RULES.outline.priority;
/** cellDepthQ units per cell. */
const DEPTH_UNITS = 256;
const DEPTH_MAX = DEPTH_FAR - 1;

const glyphOf = (ch: string): number => ch.charCodeAt(0) - 0x20;
const SPACE = glyphOf(' ');
/** The Stage 1 placeholder body: `(` `)` at its left and right edges, `|` one cell wide, `#` inside. */
const BODY_INSIDE = glyphOf('#');
const BODY_LEFT = glyphOf('(');
const BODY_RIGHT = glyphOf(')');
const BODY_THIN = glyphOf('|');

const SPECIES_FAMILY: { readonly [K in keyof typeof Species]: number } = Object.freeze({ hitscan: Family.threatA, projectile: Family.threatB });
const SPECIES_LOWER = new Uint8Array(SPECIES_COUNT);
const SPECIES_UPPER = new Uint8Array(SPECIES_COUNT);
const SPECIES_FG0 = new Uint8Array(SPECIES_COUNT);
for (const name of Object.keys(Species) as (keyof typeof Species)[]) {
  const id = Species[name];
  SPECIES_LOWER[id] = glyphOf(SPECIES_LETTERS[name]);
  SPECIES_UPPER[id] = glyphOf(SPECIES_LETTERS[name].toUpperCase());
  SPECIES_FG0[id] = SPECIES_FAMILY[name] * SHADES;
}

export interface ActorPass {
  readonly N: number;
  readonly rows: number;
  readonly stride: number;
  readonly claims: ClaimBuffer;
  /** This actor's footprint: a mark per cell and the marked cells. */
  readonly fpMark: Uint8Array;
  readonly fpList: Int32Array;
  /** Double scratch (F_* slots). */
  readonly f: Float64Array;
  // This frame's letters (one per drawn creature), and the spread order.
  nLetters: number;
  lEnt: Uint16Array;
  lCell: Int32Array;
  lDq: Uint16Array;
  lDist: Float64Array;
  lGlyph: Uint8Array;
  lFg: Uint8Array;
  /** Source cell key: bearing · rows + row. */
  lKey: Int32Array;
  lOrder: Int32Array;
  // Sticky offsets from the last frame, and the ones being written for the next.
  nSticky: number;
  sEnt: Uint16Array;
  sKey: Int32Array;
  sDir: Int8Array;
  nNext: number;
  xEnt: Uint16Array;
  xKey: Int32Array;
  xDir: Int8Array;
}

export function createActorPass(N: number, rows: number, maxActors: number = MAX_ACTORS): ActorPass {
  const cells = (N + 2) * rows;
  const n = maxActors;
  return {
    N,
    rows,
    stride: N + 2,
    claims: createClaimBuffer(cells),
    fpMark: new Uint8Array(cells),
    fpList: new Int32Array(cells),
    f: new Float64Array(F_SLOTS),
    nLetters: 0,
    lEnt: new Uint16Array(n),
    lCell: new Int32Array(n),
    lDq: new Uint16Array(n),
    lDist: new Float64Array(n),
    lGlyph: new Uint8Array(n),
    lFg: new Uint8Array(n),
    lKey: new Int32Array(n),
    lOrder: new Int32Array(n),
    nSticky: 0,
    sEnt: new Uint16Array(n),
    sKey: new Int32Array(n),
    sDir: new Int8Array(n),
    nNext: 0,
    xEnt: new Uint16Array(n),
    xKey: new Int32Array(n),
    xDir: new Int8Array(n),
  };
}

/** Grows the letter arrays to n rows, keeping the sticky offsets (only when an ActorView outgrows them). */
function growLetters(ap: ActorPass, n: number): void {
  const next = createActorPass(0, 1, n);
  next.sEnt.set(ap.sEnt.subarray(0, ap.nSticky));
  next.sKey.set(ap.sKey.subarray(0, ap.nSticky));
  next.sDir.set(ap.sDir.subarray(0, ap.nSticky));
  ap.lEnt = next.lEnt;
  ap.lCell = next.lCell;
  ap.lDq = next.lDq;
  ap.lDist = next.lDist;
  ap.lGlyph = next.lGlyph;
  ap.lFg = next.lFg;
  ap.lKey = next.lKey;
  ap.lOrder = next.lOrder;
  ap.sEnt = next.sEnt;
  ap.sKey = next.sKey;
  ap.sDir = next.sDir;
  ap.xEnt = next.xEnt;
  ap.xKey = next.xKey;
  ap.xDir = next.xDir;
}

// ---------------------------------------------------------------------------
// Direction-table search. Ray g of the layout points at angle 2π(2g+1)/(4M),
// growing to screen-right; angles compare without trig: by half-turn, then by
// the cross product.

// Double arguments go through a Float64Array (ActorPass.f), never as call
// arguments: an optimizing JIT boxes a double passed to a non-inlined call
// (render/caster.ts does the same).
const F_VX = 0;
const F_VY = 1;
const F_D = 2;
const F_SLOTS = 3;

/** 0 for angles in [0, π), 1 for [π, 2π). */
const half = (x: number, y: number): number => (y > 0 || (y === 0 && x > 0) ? 0 : 1);

/**
 * The number of rays whose centre is at a smaller angle than (f[F_VX], f[F_VY])
 * (upTo = 0: the first ray at or after it), or at an angle ≤ it (upTo = 1).
 */
function raysBefore(dir: Float64Array, n2: number, f: Float64Array, upTo: number): number {
  const vx = f[F_VX] ?? 0;
  const vy = f[F_VY] ?? 0;
  const hv = half(vx, vy);
  let lo = 0;
  let hi = n2;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const rx = dir[2 * mid] ?? 0;
    const ry = dir[2 * mid + 1] ?? 0;
    const hr = half(rx, ry);
    const cross = rx * vy - ry * vx; // > 0: the ray is at a smaller angle
    const below = hr !== hv ? hr < hv : upTo === 0 ? cross > 0 : cross >= 0;
    if (below) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The ray whose centre is nearest the direction (f[F_VX], f[F_VY]). */
function nearestRay(dir: Float64Array, n2: number, f: Float64Array): number {
  const b = raysBefore(dir, n2, f, 0) % n2;
  const a = (b + n2 - 1) % n2;
  const vx = f[F_VX] ?? 0;
  const vy = f[F_VY] ?? 0;
  const db = (dir[2 * b] ?? 0) * vx + (dir[2 * b + 1] ?? 0) * vy;
  const da = (dir[2 * a] ?? 0) * vx + (dir[2 * a + 1] ?? 0) * vy;
  return db > da ? b : a;
}

/** Screen column (−1..N) of bearing b, or OFF_SCREEN. */
const OFF_SCREEN = -2;
function screenCol(b: number, col0: number, M: number, N: number): number {
  const rel = (b - col0 + M) % M;
  return rel <= N ? rel : rel === M - 1 ? -1 : OFF_SCREEN;
}

/** Whether any of cell (col, row)'s 8 samples sees a wall (or fog) at or nearer than f[F_D]. */
function wallNearer(c: Caster, col: number, row: number, f: Float64Array): boolean {
  const d = f[F_D] ?? 0;
  const SR = c.proj.SR;
  const t = c.spans;
  const spanIdx = c.samples.spanIdx;
  for (let ray = 2 * (col + 1); ray <= 2 * (col + 1) + 1; ray++) {
    for (let sr = 4 * row; sr < 4 * row + 4; sr++) {
      const si = spanIdx[ray * SR + sr] ?? BEYOND;
      if (si === BEYOND) {
        if ((c.samples.farOccluderDepth[ray] ?? Infinity) <= d) return true;
        continue;
      }
      const k = ray * t.maxSpans + si;
      const kind = t.kind[k];
      if ((kind === SpanKind.wall || kind === SpanKind.fog) && (t.depth[k] ?? Infinity) <= d) return true;
    }
  }
  return false;
}

const isCreature = (role: number): boolean => role === Role.creatureLetter || role === Role.creatureBody;

// ---------------------------------------------------------------------------
// 1. Claims

/** Resets the claims and claims every visible actor's footprint (cast frame in c, from pose at ry). */
export function claimActors(ap: ActorPass, c: Caster, g: WorldGrid, pose: Pose, ry: RenderYaw, actors: ActorView): void {
  const cb = ap.claims;
  resetClaims(cb);
  ap.nLetters = 0;
  if (actors.count > ap.lEnt.length) growLetters(ap, actors.count);
  const p = c.proj;
  const { M, N, SR, Fs, horizon, dir } = p;
  const n2 = 2 * M;
  const stride = ap.stride;
  const col0 = ry.col0;
  const fpMark = ap.fpMark;
  const fpList = ap.fpList;
  for (let k = 0; k < actors.count; k++) {
    const ent = actors.entity[k] ?? 0;
    const sp = actors.species[k] ?? SPECIES_COUNT;
    if (ent === 0 || sp >= SPECIES_COUNT) continue;
    const dx = (actors.x[k] ?? 0) - pose.x;
    const dy = (actors.y[k] ?? 0) - pose.y;
    const d = Math.sqrt(dx * dx + dy * dy);
    const r = actors.radius[k] ?? 0;
    if (!(d > r)) continue; // at the eye (or NaN)

    // The visibility rule, from the static light of the actor's cell.
    const cx = Math.floor(actors.x[k] ?? 0);
    const cy = Math.floor(actors.y[k] ?? 0);
    const light = cx >= 0 && cy >= 0 && cx < g.w && cy < g.h ? (g.staticLight[cy * g.w + cx] ?? 0) : 0;
    const vis = creatureVisibility((actors.alert[k] ?? AlertState.unaware) !== AlertState.unaware, d, light);
    if (vis === VIS_HIDDEN) continue;
    const glyph = visUpper(vis) ? (SPECIES_UPPER[sp] ?? 0) : (SPECIES_LOWER[sp] ?? 0);
    const fg = (SPECIES_FG0[sp] ?? 0) + visShade(vis);

    // Columns: the rays whose centres fall between the left and right edges.
    const ux = dx / d;
    const uy = dy / d;
    const f = ap.f;
    f[F_VX] = dx + uy * r;
    f[F_VY] = dy - ux * r;
    let g0 = raysBefore(dir, n2, f, 0) % n2;
    f[F_VX] = dx - uy * r;
    f[F_VY] = dy + ux * r;
    let nr = (raysBefore(dir, n2, f, 1) - g0 + n2) % n2;
    f[F_VX] = dx;
    f[F_VY] = dy;
    const gc = nearestRay(dir, n2, f);
    if (nr === 0) {
      g0 = gc;
      nr = 1;
    }
    const relC = ((gc >> 1) - col0 + M) % M;
    const jc = relC > M >> 1 ? relC - M : relC;

    // Rows: the sample rows whose centres fall in [yTop, yBot).
    const z = actors.z[k] ?? 0;
    const yTop = horizon - (Fs * (z + (actors.height[k] ?? 0) - pose.eyeZ)) / d;
    const yBot = horizon - (Fs * (z - pose.eyeZ)) / d;
    let srA = Math.max(0, Math.ceil(yTop - 0.5));
    let srB = Math.min(SR - 1, Math.ceil(yBot - 0.5) - 1);
    if (srA > srB) {
      const yc = (yTop + yBot) / 2;
      if (!(yc >= 0 && yc < SR)) continue;
      srA = srB = Math.floor(yc);
    }

    // The footprint: every cell with a visible sample.
    let nf = 0;
    for (let q = 0; q < nr; q++) {
      const gq = (g0 + q) % n2;
      const j = screenCol(gq >> 1, col0, M, N);
      if (j === OFF_SCREEN) continue;
      const ray = 2 * (j + 1) + (gq & 1);
      for (let sr = srA; sr <= srB; sr++) {
        if (!(depthAt(c, ray, sr) > d)) continue;
        const ci = cellIndex(stride, j, sr >> 2);
        if (fpMark[ci] === 0) {
          fpMark[ci] = 1;
          fpList[nf++] = ci;
        }
      }
    }
    if (nf === 0) continue;

    // The letter cell: the footprint cell nearest the centre (small) or the top centre (large),
    // in cell-shaped distance (cells are twice as tall as wide); ties to the lower cell index.
    const tall = (yBot - yTop) / 4 >= FOOTPRINT_LETTER_ROWS;
    const tRow = Math.min(ap.rows - 1, Math.max(0, Math.floor((tall ? Math.max(0, yTop) : (yTop + yBot) / 2) / 4)));
    let best = -1;
    let bestD = Infinity;
    for (let f = 0; f < nf; f++) {
      const ci = fpList[f] ?? 0;
      const dc = (ci % stride) - 1 - jc;
      const dr = 2 * (((ci / stride) | 0) - tRow);
      const e = dc * dc + dr * dr;
      if (e < bestD || (e === bestD && ci < best)) {
        bestD = e;
        best = ci;
      }
    }
    const dq = Math.min(DEPTH_MAX, Math.round(d * DEPTH_UNITS));
    claim(cb, best, LETTER_PRIO, dq, glyph, fg, Role.creatureLetter, ent, 0);
    const li = ap.nLetters++;
    ap.lEnt[li] = ent;
    ap.lCell[li] = best;
    ap.lDq[li] = dq;
    ap.lDist[li] = d;
    ap.lGlyph[li] = glyph;
    ap.lFg[li] = fg;
    const bearing = (((col0 + (best % stride) - 1) % M) + M) % M;
    ap.lKey[li] = bearing * ap.rows + ((best / stride) | 0);

    // The placeholder body, then clear the marks.
    for (let f = 0; f < nf; f++) {
      const ci = fpList[f] ?? 0;
      if (tall && ci !== best) {
        const col = (ci % stride) - 1;
        const left = col > -1 && fpMark[ci - 1] === 1;
        const right = col < N && fpMark[ci + 1] === 1;
        const bg = left && right ? BODY_INSIDE : right ? BODY_LEFT : left ? BODY_RIGHT : BODY_THIN;
        claim(cb, ci, BODY_PRIO, dq, bg, fg, Role.creatureBody, ent, 0);
      }
    }
    for (let f = 0; f < nf; f++) fpMark[fpList[f] ?? 0] = 0;
  }
}

// ---------------------------------------------------------------------------
// 2. Crowd spread

/** Moves the letters that lost their cell to a free neighbour (see the header). */
export function spreadCrowd(ap: ActorPass, c: Caster): void {
  const cb = ap.claims;
  const n = ap.nLetters;
  const order = ap.lOrder;
  // Nearest first, then the lower entity id (insertion sort: n is small).
  for (let i = 0; i < n; i++) {
    let j = i;
    const dq = ap.lDq[i] ?? 0;
    const ent = ap.lEnt[i] ?? 0;
    while (j > 0) {
      const o = order[j - 1] ?? 0;
      const odq = ap.lDq[o] ?? 0;
      if (odq < dq || (odq === dq && (ap.lEnt[o] ?? 0) < ent)) break;
      order[j] = o;
      j--;
    }
    order[j] = i;
  }
  ap.nNext = 0;
  const { N, rows, stride } = ap;
  for (let q = 0; q < n; q++) {
    const li = order[q] ?? 0;
    const ent = ap.lEnt[li] ?? 0;
    const src = ap.lCell[li] ?? 0;
    if (cb.ent[src] === ent && cb.role[src] === Role.creatureLetter) continue; // it holds its cell
    const key = ap.lKey[li] ?? 0;
    let sticky = NO_DIR;
    for (let s = 0; s < ap.nSticky; s++) {
      if (ap.sEnt[s] === ent) {
        if (ap.sKey[s] === key) sticky = ap.sDir[s] ?? NO_DIR;
        break;
      }
    }
    const col = (src % stride) - 1;
    const row = (src / stride) | 0;
    ap.f[F_D] = ap.lDist[li] ?? 0;
    for (let t = sticky === NO_DIR ? 0 : -1; t < SPREAD_DIRS.length; t++) {
      if (t === sticky) continue;
      const dirI = t < 0 ? sticky : t;
      const nc = col + (DIR_COL[dirI] ?? 0);
      const nr = row + (DIR_ROW[dirI] ?? 0);
      if (nc < -1 || nc > N || nr < 0 || nr >= rows) continue;
      const ni = cellIndex(stride, nc, nr);
      if ((cb.prio[ni] ?? PRIORITY_NONE) <= LETTER_PRIO) continue;
      if (wallNearer(c, nc, nr, ap.f)) continue;
      claim(cb, ni, LETTER_PRIO, ap.lDq[li] ?? 0, ap.lGlyph[li] ?? 0, ap.lFg[li] ?? 0, Role.creatureLetter, ent, 0);
      const x = ap.nNext++;
      ap.xEnt[x] = ent;
      ap.xKey[x] = key;
      ap.xDir[x] = dirI;
      break;
    }
  }
  // The offsets written this frame are the next frame's sticky offsets.
  const e = ap.sEnt;
  const k = ap.sKey;
  const dd = ap.sDir;
  ap.sEnt = ap.xEnt;
  ap.sKey = ap.xKey;
  ap.sDir = ap.xDir;
  ap.xEnt = e;
  ap.xKey = k;
  ap.xDir = dd;
  ap.nSticky = ap.nNext;
}

// ---------------------------------------------------------------------------
// 3. Outlines

/** The entity of the creature cell at (col, row), or 0. */
function creatureAt(ap: ActorPass, col: number, row: number): number {
  if (col < -1 || col > ap.N || row < 0 || row >= ap.rows) return 0;
  const i = cellIndex(ap.stride, col, row);
  return isCreature(ap.claims.role[i] ?? 0) ? (ap.claims.ent[i] ?? 0) : 0;
}

/** Whether cell (col, row) has two different creatures on opposite sides. */
function between(ap: ActorPass, col: number, row: number): boolean {
  for (let p = 0; p < 4; p++) {
    // Opposite pairs: (W, E), (N, S), (NW, SE), (NE, SW).
    const dc = p === 0 ? 1 : p === 1 ? 0 : p === 2 ? 1 : -1;
    const dr = p === 0 ? 0 : 1;
    const a = creatureAt(ap, col - dc, row - dr);
    const b = creatureAt(ap, col + dc, row + dr);
    if (a !== 0 && b !== 0 && a !== b) return true;
  }
  return false;
}

/** Claims the blank outline cells around the resolved creature cells. */
export function drawOutlines(ap: ActorPass, c: Caster): void {
  const cb = ap.claims;
  const { N, rows, stride } = ap;
  const n0 = cb.n;
  for (let k = 0; k < n0; k++) {
    const i = cb.touched[k] ?? 0;
    if (!isCreature(cb.role[i] ?? 0)) continue;
    const col = (i % stride) - 1;
    const row = (i / stride) | 0;
    const dq = cb.depth[i] ?? 0;
    ap.f[F_D] = dq / DEPTH_UNITS;
    for (let dirI = 0; dirI < OUTLINE_DIRS; dirI++) {
      const nc = col + (DIR_COL[dirI] ?? 0);
      const nr = row + (DIR_ROW[dirI] ?? 0);
      if (nc < -1 || nc > N || nr < 0 || nr >= rows) continue;
      const ni = cellIndex(stride, nc, nr);
      if ((cb.prio[ni] ?? PRIORITY_NONE) < OUTLINE_PRIO) continue; // an actor's cell
      if (between(ap, nc, nr)) continue;
      if (wallNearer(c, nc, nr, ap.f)) continue;
      claim(cb, ni, OUTLINE_PRIO, dq, SPACE, 0, Role.outline, cb.ent[i] ?? 0, 0);
    }
  }
}

// ---------------------------------------------------------------------------
// 4. Composite

/** Writes the claimed texels over the surface result, with Flag.actor and the entity and depth planes for actors. */
export function compositeClaims(ap: ActorPass, buf: CellBuffer): void {
  const cb = ap.claims;
  const gpu = buf.gpu;
  buf.entity.fill(0);
  buf.depth.fill(DEPTH_FAR);
  for (let k = 0; k < cb.n; k++) {
    const i = cb.touched[k] ?? 0;
    const actor = (cb.prio[i] ?? PRIORITY_NONE) <= ACTOR_PRIORITY_MAX;
    const o = i * TEXEL_BYTES;
    gpu[o + GLYPH] = cb.glyph[i] ?? 0;
    gpu[o + FG] = cb.fg[i] ?? 0;
    gpu[o + ROLE] = cb.role[i] ?? 0;
    gpu[o + FLAGS] = (cb.flags[i] ?? 0) | (actor ? Flag.actor : 0);
    if (actor) {
      buf.entity[i] = cb.ent[i] ?? 0;
      buf.depth[i] = cb.depth[i] ?? DEPTH_FAR;
    }
  }
}

/** The whole actor pass: claims, crowd spread, outlines and the composite into buf. */
export function actorPass(ap: ActorPass, c: Caster, g: WorldGrid, pose: Pose, ry: RenderYaw, actors: ActorView, buf: CellBuffer): void {
  claimActors(ap, c, g, pose, ry, actors);
  spreadCrowd(ap, c);
  drawOutlines(ap, c);
  compositeClaims(ap, buf);
}
