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
//    - the size latch (ActorPass.size; R4's size slots without popping, plan
//      task 2.2): every creature that passes the visibility rule and projects
//      writes the size its art takes (typeset/creature-art.ts SLOT_ROWS), its
//      cells visible or not, so one coming out from cover keeps its size. With
//      no entry from the last typeset, the stateless choice: the largest slot
//      no taller than its projected rows and the grid's rows. With one, the
//      same size, which only a size epoch (a tick t with t mod SIZE_EPOCH_TICKS
//      < SIZE_EPOCH_WINDOW) may move, and only past the SIZE_BAND hysteresis
//      band (nextSize). The creature is drawn at that size;
//    - the footprint (R5): at size 0 (under SLOT_ROWS[0] rows, tuning.ts
//      FOOTPRINT_LETTER_ROWS) the identity letter alone, in the projected
//      footprint's cell nearest the projected centre; from slot 2 up, the art
//      of its slot (typeset/creature-art.ts CREATURE_ART):
//      - its letter column on the centre ray's column, its bottom row on the
//        projected feet row; with the feet below the grid, on the grid's
//        bottom row but never above the true head (its top row is then
//        max(round(yTop / 4), rows − h));
//      - each art cell drawn when any of its 8 samples (2 rays × 4 sample
//        rows) lies beyond the creature, so nothing shows through a wall;
//      - in the pose its state picks: stand unaware, attack while attacking,
//        and while alerted walkA or walkB by the parity of floor(x / STRIDE)
//        + floor(y / STRIDE), so the legs alternate as it moves. Every pose
//        of a slot has the same cells, so a pose never moves a cell, and a
//        size change reshapes the figure only on an epoch (R14);
//      - its letter in its own art cell when that cell is visible in the
//        logical window (columns 0..N−1), else in the nearest visible cell of
//        the art or of the projected footprint, window cells before the spare
//        columns: a creature any part of whose box shows is drawn, at least as
//        its letter;
//      - its body in the ink band's glyphs (R3), in the letter's non-warning
//        fg; its holes take the outlines (drawOutlines);
//    - the alert state: lowercase unaware, uppercase alerted or attacking, at
//      the visibility rule's shade (alerted = unaware + ALERT_SHADE_OFFSET);
//    - a hitscan warning (ActorView.warn, task 1.5): the letter cell alone
//      claims at warnPriority with Flag.reverse, in threat shade-0 ink on the
//      SIGNAL_WHITE ground the sink fills a reverse cell with, which makes it
//      the brightest cell on screen (the palette tests hold that);
//    - the hit cues (R9; the frame's HurtView, render/contracts.ts, which the
//      Session fills from its hit record): a creature whose age there is not
//      HURT_NONE, hit by the player's shot in the last HURT_TICKS ticks, is
//      drawn alerted (uppercase, never hidden), in its pain pose unless it is
//      attacking (a hit never cancels a wind-up), and every cell it claims, its
//      letter included, in the hit tint (HURT_TINT) whatever its light, so no
//      light step or fog moves a hit creature's cell (R14); a hit warning
//      keeps its reverse video and warnPriority, its ink a hit warning's
//      (HURT_WARN), which stays the brightest cell and is a darker grey in
//      mono. Then the HurtView's dying rows, each a creature killed and still
//      held (it has left the ActorView): drawn where it fell, alerted, in its
//      pain pose and the tint, at its latched size (it reads and writes the
//      size latch as a live creature does, so the kill reshapes nothing off a
//      size epoch, and its vanishing, on an epoch, is the latch's too), every
//      cell at body priority, its letter included, and its letter never in
//      the crowd spread: a live letter, a warning or a projectile always wins
//      a cell from it, a live body wins where it is nearer, and a dead
//      creature never pushes a live letter aside (R5's threats first).
//    Then claimProjectiles and claimPickups (task 1.5):
//    - a projectile head is one cell, `*`, or `@` as the approach cue while its
//      lateral screen motion stays under APPROACH_ENTER cells/s and it closes
//      (BANDS.approach: back to `*` above APPROACH_EXIT, or when it recedes;
//      the latch is render state keyed by entity). Its trail is oriented
//      strokes (`- | / \`) through the cells between the head and its
//      world-space history, projected every frame. Both are self-lit
//      (projectile family, fixed shades), depth-clipped, and never drawn inside
//      the player's radius;
//    - a pickup is its symbol in braces when its projected width reaches
//      PICKUP_FORM_ENTER columns: `{+}` for health and armor, ammo's own
//      `{=}` (AMMO_MID), a key's door glyph for a key (`{!}`, `{?}`, `{&}`);
//      and `$`, whatever its kind, again below PICKUP_FORM_EXIT
//      (BANDS.pickupForm, keyed by entity), at its projected centre, each
//      cell depth-clipped. The visibility rule's pickup floor applies: in
//      total darkness, dim within D_CLOSE and hidden beyond.
//    Then claimProbes (task 0.3, dev only): the font-trial harness's glyphs
//    (render/contracts.ts ProbeView), each at its world point's projection
//    plus a cell offset, at its role's priority, depth-clipped unless
//    ProbeFlag.noDepth. A probe letter is a creature letter, so it is outlined.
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
// 5. blankUnshown (only with probes): outside the probe view's [from, until)
//    ticks the whole view is blank but for the ProbeFlag.keep cells (the
//    reticle): the font trials' reveal.
// Allocation-free per frame; the letter arrays grow only when an ActorView
// holds more rows than ever before.

import { cellIndex, DEPTH_FAR, Flag, FG, FLAGS, GLYPH, ROLE, TEXEL_BYTES, type CellBuffer } from '../cells/buffer.ts';
import { ACTOR_PRIORITY_MAX, PRIORITY_NONE, Role, ROLE_PRIORITY, ROLE_RULES } from '../cells/roles.ts';
import type { RenderYaw } from '../math/angle.ts';
import type { Caster } from '../render/caster.ts';
import {
  AlertState,
  BEYOND,
  createProbeView,
  HURT_NONE,
  MAX_ACTORS,
  PickupKind,
  ProbeFlag,
  Species,
  SPECIES_COUNT,
  SpanKind,
  TRAIL_SLOTS,
  type ActorView,
  type HurtView,
  type PickupView,
  type Pose,
  type ProbeView,
  type ProjectileView,
  type WorldGrid,
} from '../render/contracts.ts';
import { sampleBeyond } from '../render/depth.ts';
import {
  APPROACH_ENTER_CELLS_PER_S,
  APPROACH_EXIT_CELLS_PER_S,
  L_DARK,
  MAX_PROJECTILES,
  PICKUP_DRAW_HEIGHT,
  PICKUP_DRAW_RADIUS,
  PICKUP_FORM_ENTER_COLS,
  PICKUP_FORM_EXIT_COLS,
  PLAYER_RADIUS,
  TICK_HZ,
} from '../tuning.ts';
import { claim, createClaimBuffer, resetClaims, type ClaimBuffer } from './claim.ts';
import { SPECIES_LETTERS } from './classes.ts';
import { CREATURE_ART, LETTER_MARK, Pose as ArtPose, SIZE_BAND, SIZE_EPOCH_TICKS, SIZE_EPOCH_WINDOW, SLOT_COUNT, SLOT_ROWS, slotFor, STRIDE } from './creature-art.ts';
import { Family, HURT_TINT, HURT_WARN, SHADES } from './palette.gen.ts';
import { creatureVisibilityAt, pickupVisible, VIS_HIDDEN, visShade, visUpper } from './visibility.ts';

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
const WARN_PRIO = ROLE_RULES.creatureLetter.warnPriority;
const HEAD_PRIO = ROLE_RULES.projectileHead.priority;
const TRAIL_PRIO = ROLE_RULES.projectileTrail.priority;
const PICKUP_PRIO = ROLE_RULES.pickup.priority;
const BODY_PRIO = ROLE_RULES.creatureBody.priority;
const OUTLINE_PRIO = ROLE_RULES.outline.priority;
/** cellDepthQ units per cell. */
const DEPTH_UNITS = 256;
const DEPTH_MAX = DEPTH_FAR - 1;

const glyphOf = (ch: string): number => ch.charCodeAt(0) - 0x20;
const SPACE = glyphOf(' ');
const HEAD_CROSS = glyphOf('*');
const HEAD_APPROACH = glyphOf('@');
const TRAIL_H = glyphOf('-');
const TRAIL_V = glyphOf('|');
const TRAIL_DOWN = glyphOf('\\'); // down-right on screen
const TRAIL_UP = glyphOf('/');
const PICKUP_OPEN = glyphOf('{');
const PICKUP_CLOSE = glyphOf('}');
const PICKUP_ONE = glyphOf('$');
/**
 * The symbol inside an ammo pickup's braces, so ammo has a look of its own (R3): the door's `=`, the pickup role's
 * second sanctioned share (cells/roles.ts). This is the one place it is set. Its fallback is `:`, shared ink no role
 * owns, should `{=}` and `{+}` not read apart on a phone (docs/testing/device-protocol.md, trial 8): the swap is this
 * line, and the tests, which read this constant, hold for either.
 */
export const AMMO_MID = '=';
/** The symbol inside a pickup's braces, by PickupKind: `+` for health and armor, AMMO_MID for ammo, a key's door glyph. */
const PICKUP_MID = Uint8Array.of(glyphOf('+'), glyphOf(AMMO_MID), glyphOf('+'), glyphOf('!'), glyphOf('?'), glyphOf('&'));
const PICKUP_FAMILY = Uint8Array.of(Family.pickup, Family.pickup, Family.pickup, Family.keyA, Family.keyB, Family.keyC);
/** Self-lit projectile shades: the head at full brightness, the trail one below. */
const HEAD_FG = Family.projectile * SHADES + SHADES - 1;
const TRAIL_FG = Family.projectile * SHADES + SHADES - 2;
const PICKUP_LIT_SHADE = SHADES - 1;
const PICKUP_DIM_SHADE = 0;
/** tan(22.5°): a stroke within 22.5° of horizontal is `-`, of vertical `|`. */
const TAN_22_5 = 0.41421356237309503;
/** Font px per cell: 6 wide, 12 tall (stroke orientation is in screen pixels). */
const CELL_W = 6;
const CELL_H = 12;

/** No entry in the size latch's last list. */
const NO_SIZE = 0xff;
/** The art letter's fallback ranks a spare column (−1 or N) after every cell of the logical window: more than any squared distance there. */
const SPARE_KEY = 1e12;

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
  /** This actor's projected footprint (its box's cells with a visible sample): a mark per cell and the marked cells. */
  readonly fpMark: Uint8Array;
  readonly fpList: Int32Array;
  /** This actor's visible art cells, drawn as its footprint from slot 2 up. */
  readonly artList: Int32Array;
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
  /** The letter's claim priority (warnPriority for a warning) and texel flags. */
  lPrio: Uint8Array;
  lFlags: Uint8Array;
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
  /** BANDS.approach, by projectile entity: last frame's latch and this frame's. */
  readonly approach: Latch;
  /** BANDS.pickupForm (1 = the symbol in braces, 0 = `$`), by pickup entity. */
  readonly pickupForm: Latch;
  /**
   * The size latch: the art's size, by creature entity (0 the letter alone, 1..SLOT_COUNT a slot index + 1,
   * typeset/creature-art.ts), last frame's and this frame's. claimActors writes it for every creature that passes the
   * visibility rule and projects (nextSize), and draws the creature at it; render state in the snapshot that a layout
   * change forgets.
   */
  readonly size: Latch;
  /** Projected trail points of one projectile: column and row (fractional cells) and distance. */
  readonly tCol: Float64Array;
  readonly tRow: Float64Array;
  readonly tD: Float64Array;
}

/** A per-entity hysteresis state (on or off; the size latch's size), double-buffered by frame (render state). */
export interface Latch {
  n: number;
  ent: Uint16Array;
  on: Uint8Array;
  nNext: number;
  nextEnt: Uint16Array;
  nextOn: Uint8Array;
}

function createLatch(cap: number): Latch {
  return { n: 0, ent: new Uint16Array(cap), on: new Uint8Array(cap), nNext: 0, nextEnt: new Uint16Array(cap), nextOn: new Uint8Array(cap) };
}

/** Last frame's state of `ent`, or `none`. */
function latchGet(l: Latch, ent: number, none: number): number {
  for (let k = 0; k < l.n; k++) if (l.ent[k] === ent) return l.on[k] ?? none;
  return none;
}

/** Records this frame's state of `ent` (growing the arrays only when a view outgrows them). */
function latchPut(l: Latch, ent: number, on: number): void {
  if (l.nNext === l.nextEnt.length) {
    const cap = 2 * l.nextEnt.length + 1;
    const e = new Uint16Array(cap);
    const o = new Uint8Array(cap);
    e.set(l.nextEnt);
    o.set(l.nextOn);
    l.nextEnt = e;
    l.nextOn = o;
    const pe = new Uint16Array(cap);
    const po = new Uint8Array(cap);
    pe.set(l.ent);
    po.set(l.on);
    l.ent = pe;
    l.on = po;
  }
  l.nextEnt[l.nNext] = ent;
  l.nextOn[l.nNext] = on;
  l.nNext++;
}

/** This frame's states become last frame's. */
function latchSwap(l: Latch): void {
  const e = l.ent;
  const o = l.on;
  l.ent = l.nextEnt;
  l.on = l.nextOn;
  l.nextEnt = e;
  l.nextOn = o;
  l.n = l.nNext;
  l.nNext = 0;
}

/**
 * A pass for an N × rows grid, its per-entity arrays sized for views of up to
 * maxActors creatures, maxProjectiles projectiles and maxPickups pickups, so a
 * frame never grows them (the grow paths remain for a view larger than declared).
 */
export function createActorPass(N: number, rows: number, maxActors: number = MAX_ACTORS, maxProjectiles: number = MAX_PROJECTILES, maxPickups: number = MAX_ACTORS): ActorPass {
  const cells = (N + 2) * rows;
  const n = maxActors;
  return {
    N,
    rows,
    stride: N + 2,
    claims: createClaimBuffer(cells),
    fpMark: new Uint8Array(cells),
    fpList: new Int32Array(cells),
    artList: new Int32Array(cells),
    f: new Float64Array(F_SLOTS),
    nLetters: 0,
    lEnt: new Uint16Array(n),
    lCell: new Int32Array(n),
    lDq: new Uint16Array(n),
    lDist: new Float64Array(n),
    lGlyph: new Uint8Array(n),
    lFg: new Uint8Array(n),
    lPrio: new Uint8Array(n),
    lFlags: new Uint8Array(n),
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
    approach: createLatch(maxProjectiles),
    pickupForm: createLatch(maxPickups),
    size: createLatch(n),
    tCol: new Float64Array(TRAIL_SLOTS + 1),
    tRow: new Float64Array(TRAIL_SLOTS + 1),
    tD: new Float64Array(TRAIL_SLOTS + 1),
  };
}

// ---------------------------------------------------------------------------
// Render state between frames (the Session snapshot's render section)

/**
 * The state one frame leaves for the next: the crowd's sticky offsets, then
 * the BANDS.approach and BANDS.pickupForm latches, then the art's size list.
 * Little-endian: u16 n, n × (u16 entity, i32 key, u8 dir); then per latch
 * u16 n, n × (u16 entity, u8 on); then u16 n, n × (u16 entity, u8 size).
 * Allocates (snapshots only, never the frame path).
 */
export function encodeActorRender(ap: ActorPass): Uint8Array<ArrayBuffer> {
  const latches = [ap.approach, ap.pickupForm, ap.size];
  let len = 2 + 7 * ap.nSticky;
  for (const l of latches) len += 2 + 3 * l.n;
  const out = new Uint8Array(len);
  const v = new DataView(out.buffer);
  let o = 0;
  v.setUint16(o, ap.nSticky, true);
  o += 2;
  for (let s = 0; s < ap.nSticky; s++) {
    v.setUint16(o, ap.sEnt[s] ?? 0, true);
    v.setInt32(o + 2, ap.sKey[s] ?? 0, true);
    v.setUint8(o + 6, ap.sDir[s] ?? 0);
    o += 7;
  }
  for (const l of latches) {
    v.setUint16(o, l.n, true);
    o += 2;
    for (let k = 0; k < l.n; k++) {
      v.setUint16(o, l.ent[k] ?? 0, true);
      v.setUint8(o + 2, l.on[k] ?? 0);
      o += 3;
    }
  }
  return out;
}

/**
 * Whether `bytes` are encodeActorRender's: exact length, entities ≥ 1, keys
 * ≥ 0, directions in SPREAD_DIRS, latch states 0 or 1, sizes 0 to SLOT_COUNT.
 */
export function actorRenderValid(bytes: Uint8Array): boolean {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 0;
  const count = (size: number): number => {
    if (o + 2 > bytes.length) return -1;
    const n = v.getUint16(o, true);
    o += 2;
    return o + n * size > bytes.length ? -1 : n;
  };
  const ns = count(7);
  if (ns < 0) return false;
  for (let s = 0; s < ns; s++, o += 7) {
    if (v.getUint16(o, true) === 0 || v.getInt32(o + 2, true) < 0 || v.getUint8(o + 6) >= SPREAD_DIRS.length) return false;
  }
  // The two latches (0 or 1), then the size list (0..SLOT_COUNT).
  for (const max of [1, 1, SLOT_COUNT]) {
    const n = count(3);
    if (n < 0) return false;
    for (let k = 0; k < n; k++, o += 3) if (v.getUint16(o, true) === 0 || v.getUint8(o + 2) > max) return false;
  }
  return o === bytes.length;
}

/** Sets a latch's last-frame states (growing its arrays when needed). */
function setLatch(l: Latch, v: DataView, o: number): number {
  const n = v.getUint16(o, true);
  o += 2;
  if (n > l.ent.length) {
    l.ent = new Uint16Array(n);
    l.on = new Uint8Array(n);
  }
  for (let k = 0; k < n; k++, o += 3) {
    l.ent[k] = v.getUint16(o, true);
    l.on[k] = v.getUint8(o + 2);
  }
  l.n = n;
  l.nNext = 0;
  return o;
}

/** Restores encodeActorRender's bytes; false (and no change) unless actorRenderValid. */
export function decodeActorRender(ap: ActorPass, bytes: Uint8Array): boolean {
  if (!actorRenderValid(bytes)) return false;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ns = v.getUint16(0, true);
  if (ns > ap.sEnt.length) growLetters(ap, ns);
  let o = 2;
  for (let s = 0; s < ns; s++, o += 7) {
    ap.sEnt[s] = v.getUint16(o, true);
    ap.sKey[s] = v.getInt32(o + 2, true);
    ap.sDir[s] = v.getUint8(o + 6);
  }
  ap.nSticky = ns;
  o = setLatch(ap.approach, v, o);
  o = setLatch(ap.pickupForm, v, o);
  setLatch(ap.size, v, o);
  return true;
}

/**
 * Forgets the grid-keyed state, as a layout change does (a restore into
 * another grid): the crowd's sticky offsets (keyed by bearing) and the art's
 * size list (a slot is a size on this grid). The BANDS latches persist across
 * layout changes (plan: State Lifecycle).
 */
export function resetActorRender(ap: ActorPass): void {
  ap.nSticky = 0;
  ap.size.n = 0;
  ap.size.nNext = 0;
}

/** Carries `from`'s BANDS latches into `to` (a new layout's pass); `to`'s sticky offsets and size list start afresh. Allocates (layout changes only). */
export function carryActorRender(from: ActorPass, to: ActorPass): void {
  decodeActorRender(to, encodeActorRender(from));
  resetActorRender(to);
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
  ap.lPrio = next.lPrio;
  ap.lFlags = next.lFlags;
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
// projectPoint's input (a world point) and output; exported for the shot pass
// (typeset/shots.ts), which projects its end points through the same slots.
export const F_PX = 3;
export const F_PY = 4;
export const F_PZ = 5;
/** Distance from the eye, in cells. */
export const F_OD = 6;
/** Fractional sample row. */
export const F_OSR = 7;
/** Fractional screen column of the scene (cell units: column j spans [j, j + 1)); the unpanned overlay's is F_OCOL − frac/256. */
export const F_OCOL = 8;
/** claimPoint's input: fractional column, fractional sample row, distance. */
const F_CCOL = 9;
const F_CSR = 10;
const F_CD = 11;
/** claimActors' footprint distance (the sampleBeyond clip, per sample and per art cell). */
const F_FD = 12;
/** claimActors' projected height, in sample rows (nextSize's input). */
const F_SH = 13;
/** claimCreature's input: the creature's x, y, feet height, radius and height, in cells. */
const F_AX = 14;
const F_AY = 15;
const F_AZ = 16;
const F_AR = 17;
const F_AH = 18;
const F_SLOTS = 19;

/** A creature's hit cue (claimCreature): none; hit (the tint, and the pain pose unless attacking); a dying row. */
const CUE_NONE = 0;
const CUE_HIT = 1;
const CUE_DYING = 2;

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

/** Whether any of cell (col, row)'s 8 samples (its 2 rays × 4 sample rows) lies beyond f[F_FD]: an art cell's depth clip. */
function cellBeyond(c: Caster, col: number, row: number, f: Float64Array): boolean {
  for (let ray = 2 * (col + 1); ray <= 2 * (col + 1) + 1; ray++) for (let sr = 4 * row; sr < 4 * row + 4; sr++) if (sampleBeyond(c, ray, sr, f, F_FD)) return true;
  return false;
}

const isCreature = (role: number): boolean => role === Role.creatureLetter || role === Role.creatureBody;

/**
 * The size latch's rule (R4: size slots without popping; plan task 2.2): the size a creature projected f[F_SH] sample
 * rows tall takes at `tick`, from `was`, its size in the last frame's list (NO_SIZE: none):
 * - with none, the stateless choice: the largest slot no taller than its rows and the grid's rows (slotFor), at once,
 *   since an appearance is motion;
 * - off a size epoch (tick mod SIZE_EPOCH_TICKS ≥ SIZE_EPOCH_WINDOW), `was`;
 * - on one, the stateless choice once the rows reach the next slot × (1 + SIZE_BAND) (from the letter alone,
 *   SLOT_ROWS[0] × (1 + SIZE_BAND)) or fall under its own slot × (1 − SIZE_BAND); else `was`.
 * So a size change, which moves the head and the letter in place, waits for an epoch: at most 3 a second, one typeset
 * of each at either 30 Hz phase (R14). The band reads the rows before the grid's cap, so a creature still grows into
 * the tallest slot of a grid shorter than that slot × (1 + SIZE_BAND) (8, 12, 16 or 17 rows), as a fresh one takes it
 * at once. A size above the grid's tallest slot, which only a crafted snapshot holds (on its own grid every size is the
 * stateless choice of some typeset), counts as that slot.
 */
function nextSize(ap: ActorPass, was: number, tick: number): number {
  const h = ap.f[F_SH] ?? 0;
  const cap = 4 * ap.rows;
  const choice = slotFor(h < cap ? Math.floor(h) : cap) + 1;
  if (was === NO_SIZE) return choice;
  const top = slotFor(cap) + 1;
  const kept = was > top ? top : was;
  if (tick % SIZE_EPOCH_TICKS >= SIZE_EPOCH_WINDOW) return kept;
  // The band, in sample rows (4 to a cell row): grow at the next slot × (1 + SIZE_BAND), shrink under this one ×
  // (1 − SIZE_BAND).
  if (choice > kept) return h >= 4 * (SLOT_ROWS[kept] ?? 0) * (1 + SIZE_BAND) ? choice : kept;
  if (choice < kept) return h < 4 * (SLOT_ROWS[kept - 1] ?? 0) * (1 - SIZE_BAND) ? choice : kept;
  return kept;
}

// ---------------------------------------------------------------------------
// 1. Claims

/**
 * Resets the claims and claims every visible actor's footprint (cast frame in c, from pose at ry), and writes the
 * size latch at the frame's `tick`. With `hurt` (the frame's hit cues, the Session's HurtView; null: none), each hit
 * creature in the tint and its pain pose, then each dying row (see the header).
 */
export function claimActors(ap: ActorPass, c: Caster, g: WorldGrid, pose: Pose, ry: RenderYaw, actors: ActorView, tick = 0, hurt: HurtView | null = null): void {
  resetClaims(ap.claims);
  ap.nLetters = 0;
  if (actors.count > ap.lEnt.length) growLetters(ap, actors.count);
  const f = ap.f;
  for (let k = 0; k < actors.count; k++) {
    const ent = actors.entity[k] ?? 0;
    const sp = actors.species[k] ?? SPECIES_COUNT;
    if (ent === 0 || sp >= SPECIES_COUNT) continue;
    f[F_AX] = actors.x[k] ?? 0;
    f[F_AY] = actors.y[k] ?? 0;
    f[F_AZ] = actors.z[k] ?? 0;
    f[F_AR] = actors.radius[k] ?? 0;
    f[F_AH] = actors.height[k] ?? 0;
    const cue = hurt !== null && (hurt.age[ent] ?? HURT_NONE) !== HURT_NONE ? CUE_HIT : CUE_NONE;
    claimCreature(ap, c, g, pose, ry, tick, ent, sp, actors.alert[k] ?? AlertState.unaware, actors.warn[k] === 1, cue);
  }
  // The dying rows after the live ones: each where it fell, alerted, at body priority (claimCreature).
  if (hurt !== null) {
    for (let k = 0; k < hurt.count; k++) {
      const ent = hurt.entity[k] ?? 0;
      const sp = hurt.species[k] ?? SPECIES_COUNT;
      if (ent === 0 || sp >= SPECIES_COUNT) continue;
      f[F_AX] = hurt.x[k] ?? 0;
      f[F_AY] = hurt.y[k] ?? 0;
      f[F_AZ] = hurt.z[k] ?? 0;
      f[F_AR] = hurt.radius[k] ?? 0;
      f[F_AH] = hurt.height[k] ?? 0;
      claimCreature(ap, c, g, pose, ry, tick, ent, sp, AlertState.alerted, false, CUE_DYING);
    }
  }
  latchSwap(ap.size);
}

/**
 * Claims one creature, at f[F_AX..F_AH] (its x, y, feet height, radius and height, in cells), with its entity,
 * species, alert state, warning and hit cue (CUE_*), and writes its size latch (claimActors; see the header). Only
 * integers cross the call; a live creature's letter joins the frame's letters (the crowd spread), a dying row's never.
 */
function claimCreature(ap: ActorPass, c: Caster, g: WorldGrid, pose: Pose, ry: RenderYaw, tick: number, ent: number, sp: number, alert: number, warn: boolean, cue: number): void {
  const cb = ap.claims;
  const size = ap.size;
  const p = c.proj;
  const { M, N, SR, Fs, horizon, dir } = p;
  const n2 = 2 * M;
  const stride = ap.stride;
  const col0 = ry.col0;
  const fpMark = ap.fpMark;
  const fpList = ap.fpList;
  const artList = ap.artList;
  const f = ap.f;
  const ax = f[F_AX] ?? 0;
  const ay = f[F_AY] ?? 0;
  const dx = ax - pose.x;
  const dy = ay - pose.y;
  const d = Math.sqrt(dx * dx + dy * dy);
  const r = f[F_AR] ?? 0;
  if (!(d > r)) return; // at the eye (or NaN)

  // The visibility rule, from the static light of the actor's cell; a hit or dying creature counts as alerted (a hit
  // alerts it). The distance goes in f[F_FD], where the depth clips below read it too: a double passed to the call
  // would be boxed.
  const cx = Math.floor(ax);
  const cy = Math.floor(ay);
  const light = cx >= 0 && cy >= 0 && cx < g.w && cy < g.h ? (g.staticLight[cy * g.w + cx] ?? 0) : 0;
  f[F_FD] = d;
  const vis = creatureVisibilityAt(alert !== AlertState.unaware || cue !== CUE_NONE, f, F_FD, light);
  if (vis === VIS_HIDDEN) return;
  const glyph = visUpper(vis) ? (SPECIES_UPPER[sp] ?? 0) : (SPECIES_LOWER[sp] ?? 0);
  // The body's (and a plain letter's) fg: the visibility rule's shade, or while hit or dying the tint at any light.
  const fg = cue === CUE_NONE ? (SPECIES_FG0[sp] ?? 0) + visShade(vis) : HURT_TINT;
  // A warning: the letter cell alone, reversed, at warnPriority, in threat shade-0 ink, or a hit warning's ink while hit.
  const letterFg = warn ? (cue === CUE_NONE ? (SPECIES_FG0[sp] ?? 0) : HURT_WARN) : fg;
  // A dying row's letter at body priority: any live letter, warning or projectile wins its cell.
  const letterPrio = cue === CUE_DYING ? BODY_PRIO : warn ? WARN_PRIO : LETTER_PRIO;
  const letterFlags = warn ? Flag.reverse : 0;

  // Columns: the rays whose centres fall between the left and right edges.
  const ux = dx / d;
  const uy = dy / d;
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
  const z = f[F_AZ] ?? 0;
  const yTop = horizon - (Fs * (z + (f[F_AH] ?? 0) - pose.eyeZ)) / d;
  const yBot = horizon - (Fs * (z - pose.eyeZ)) / d;
  let srA = Math.max(0, Math.ceil(yTop - 0.5));
  let srB = Math.min(SR - 1, Math.ceil(yBot - 0.5) - 1);
  if (srA > srB) {
    const yc = (yTop + yBot) / 2;
    if (!(yc >= 0 && yc < SR)) return;
    srA = srB = Math.floor(yc);
  }

  // The size latch: an entry for every creature that passes the visibility rule and projects, whether or not
  // any cell of it is visible (see nextSize). The creature is drawn at that size.
  f[F_SH] = yBot - yTop;
  const sz = nextSize(ap, latchGet(size, ent, NO_SIZE), tick);
  latchPut(size, ent, sz);

  // The projected footprint: every cell with a visible sample beyond f[F_FD] (the letter alone's cells; the art
  // letter's fallback).
  let nf = 0;
  for (let q = 0; q < nr; q++) {
    const gq = (g0 + q) % n2;
    const j = screenCol(gq >> 1, col0, M, N);
    if (j === OFF_SCREEN) continue;
    const ray = 2 * (j + 1) + (gq & 1);
    for (let sr = srA; sr <= srB; sr++) {
      if (!sampleBeyond(c, ray, sr, f, F_FD)) continue;
      const ci = cellIndex(stride, j, sr >> 2);
      if (fpMark[ci] === 0) {
        fpMark[ci] = 1;
        fpList[nf++] = ci;
      }
    }
  }

  // The art at the latched size (size 0: none, the letter alone): placed on the centre ray's column and the
  // projected feet row (or the grid's bottom row, never above the true head), in the pose the state and the hit cue
  // pick; its visible cells, each by its own 8 samples.
  const art = sz === 0 ? undefined : CREATURE_ART[sp]?.[sz - 1];
  let na = 0;
  let top = 0;
  let left = 0;
  let off = 0;
  // The letter's place: the art's letter cell, or the projected centre's row (alone).
  let lr = Math.min(ap.rows - 1, Math.max(0, Math.floor((yTop + yBot) / 2 / 4)));
  if (art !== undefined) {
    const h = art.h;
    const w = art.w;
    const foot = (Math.ceil(yBot - 0.5) - 1) >> 2;
    top = foot < ap.rows ? foot - h + 1 : Math.max(Math.round(yTop / 4), ap.rows - h);
    left = jc - art.letterC;
    lr = top + art.letterR;
    // Pain while dying, or while hit unless attacking (a hit never cancels a wind-up: its attack pose is the cue).
    const artPose =
      alert === AlertState.attacking && cue !== CUE_DYING
        ? ArtPose.attack
        : cue !== CUE_NONE
          ? ArtPose.pain
          : alert === AlertState.alerted
            ? ((Math.floor(ax / STRIDE) + Math.floor(ay / STRIDE)) & 1) === 0
              ? ArtPose.walkA
              : ArtPose.walkB
            : ArtPose.stand;
    off = artPose * h * w;
    const r1 = Math.min(h, ap.rows - top);
    const c1 = Math.min(w, N + 1 - left);
    for (let r = top < 0 ? -top : 0; r < r1; r++) {
      for (let q = left < -1 ? -1 - left : 0; q < c1; q++) {
        if ((art.glyph[off + r * w + q] ?? 0) === 0) continue; // not the creature's (a space in the art)
        if (!cellBeyond(c, left + q, top + r, f)) continue;
        artList[na++] = cellIndex(stride, left + q, top + r);
      }
    }
  }
  if (nf === 0 && na === 0) return;

  // The letter cell, in cell-shaped distance (cells are twice as tall as wide) from its place, ties to the lower
  // cell index: alone, the projected footprint's cell nearest the projected centre; in art, its own cell when
  // visible in the logical window, else the nearest visible cell of the art or of the projected footprint, the
  // window's cells before the spare columns.
  let best = -1;
  let bestD = Infinity;
  for (let q = 0; q < na + nf; q++) {
    const ci = (q < na ? artList[q] : fpList[q - na]) ?? 0;
    const col = (ci % stride) - 1;
    const dc = col - jc;
    const dr = 2 * (((ci / stride) | 0) - lr);
    const e = (art !== undefined && (col < 0 || col >= N) ? SPARE_KEY : 0) + dc * dc + dr * dr;
    if (e < bestD || (e === bestD && ci < best)) {
      bestD = e;
      best = ci;
    }
  }
  const dq = Math.min(DEPTH_MAX, Math.round(d * DEPTH_UNITS));
  claim(cb, best, letterPrio, dq, glyph, letterFg, Role.creatureLetter, ent, letterFlags);
  if (cue !== CUE_DYING) {
    const li = ap.nLetters++;
    ap.lEnt[li] = ent;
    ap.lCell[li] = best;
    ap.lDq[li] = dq;
    ap.lDist[li] = d;
    ap.lGlyph[li] = glyph;
    ap.lFg[li] = letterFg;
    ap.lPrio[li] = letterPrio;
    ap.lFlags[li] = letterFlags;
    const bearing = (((col0 + (best % stride) - 1) % M) + M) % M;
    ap.lKey[li] = bearing * ap.rows + ((best / stride) | 0);
  }

  // The body: every visible art cell but the letter's (its own cell stays empty when the letter went elsewhere).
  if (art !== undefined) {
    for (let q = 0; q < na; q++) {
      const ci = artList[q] ?? 0;
      if (ci === best) continue;
      const gl = art.glyph[off + (((ci / stride) | 0) - top) * art.w + ((ci % stride) - 1 - left)] ?? 0;
      if (gl !== LETTER_MARK) claim(cb, ci, BODY_PRIO, dq, gl, fg, Role.creatureBody, ent, 0);
    }
  }
  for (let q = 0; q < nf; q++) fpMark[fpList[q] ?? 0] = 0;
}

// ---------------------------------------------------------------------------
// 1b. Projectiles and pickups

/** atan(y / x) for x > 0, without trig (|error| < 0.005 rad): the bearing offset of a direction. */
function atanRatio(y: number, x: number): number {
  const ay = y < 0 ? -y : y;
  if (ay <= x) {
    const t = y / x;
    return t / (1 + 0.28 * t * t);
  }
  const t = x / y;
  return (y > 0 ? 1.5707963267948966 : -1.5707963267948966) - t / (1 + 0.28 * t * t);
}

/**
 * Projects the world point (f[F_PX], f[F_PY], f[F_PZ]) of ap.f from pose: writes its
 * distance (F_OD), fractional sample row (F_OSR) and fractional screen column
 * (F_OCOL). Returns false only when it is within the player's radius (PLAYER_RADIUS).
 * The column comes from the nearer of the two half-column rays that bracket its
 * bearing, out of the 2M around the whole circle, so a point beside or behind the eye
 * projects too, off the grid on its own side: F_OCOL is taken about col0 into
 * (−M/2, M/2] (typeset/shots.ts takes it about the view's centre instead). So the dot
 * product with that ray is always positive, and its guard refuses only a degenerate
 * point (NaN), never one behind the eye.
 */
export function projectPoint(ap: ActorPass, c: Caster, pose: Pose, col0: number): boolean {
  const f = ap.f;
  const p = c.proj;
  const dx = (f[F_PX] ?? 0) - pose.x;
  const dy = (f[F_PY] ?? 0) - pose.y;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (!(d > PLAYER_RADIUS)) return false;
  f[F_VX] = dx;
  f[F_VY] = dy;
  const n2 = 2 * p.M;
  const g = nearestRay(p.dir, n2, f);
  // The offset from the ray's centre, in columns (a ray is half a column wide).
  const rx = p.dir[2 * g] ?? 0;
  const ry = p.dir[2 * g + 1] ?? 0;
  const dot = rx * dx + ry * dy;
  if (!(dot > 0)) return false;
  const off = atanRatio(rx * dy - ry * dx, dot) / p.dtheta;
  const rel = ((g >> 1) - col0 + p.M) % p.M;
  const j = rel > p.M >> 1 ? rel - p.M : rel;
  f[F_OD] = d;
  f[F_OCOL] = j + ((g & 1) === 0 ? 0.25 : 0.75) + off;
  f[F_OSR] = p.horizon - (p.Fs * ((f[F_PZ] ?? 0) - pose.eyeZ)) / d;
  return true;
}

/**
 * Claims the cell at fractional column f[F_CCOL] (−1..N; its screen ray is the
 * half of the column it falls in) and fractional sample row f[F_CSR] for a
 * projectile or pickup when that sample sees nothing nearer than f[F_CD].
 */
function claimPoint(ap: ActorPass, c: Caster, prio: number, glyph: number, fg: number, role: number, ent: number): boolean {
  const f = ap.f;
  const col = f[F_CCOL] ?? 0;
  const srf = f[F_CSR] ?? 0;
  const j = Math.floor(col);
  if (j < -1 || j > ap.N || !(srf >= 0 && srf < c.proj.SR)) return false;
  const ray = 2 * (j + 1) + (col - j < 0.5 ? 0 : 1);
  const sr = Math.floor(srf);
  if (!sampleBeyond(c, ray, sr, f, F_CD)) return false;
  const dq = Math.min(DEPTH_MAX, Math.round((f[F_CD] ?? 0) * DEPTH_UNITS));
  claim(ap.claims, cellIndex(ap.stride, Math.floor(col), sr >> 2), prio, dq, glyph, fg, role, ent, 0);
  return true;
}

/** The stroke along a screen vector (dc columns, dr rows). */
function strokeOf(dc: number, dr: number): number {
  const x = dc * CELL_W;
  const y = dr * CELL_H;
  const ax = x < 0 ? -x : x;
  const ay = y < 0 ? -y : y;
  if (ay <= TAN_22_5 * ax) return TRAIL_H;
  if (ax <= TAN_22_5 * ay) return TRAIL_V;
  return x * y > 0 ? TRAIL_DOWN : TRAIL_UP;
}

/** Claims every projectile's head and trail (see the header). */
export function claimProjectiles(ap: ActorPass, c: Caster, pose: Pose, ry: RenderYaw, pv: ProjectileView): void {
  const f = ap.f;
  const p = c.proj;
  const col0 = ry.col0;
  const lat = ap.approach;
  const enter = (APPROACH_ENTER_CELLS_PER_S * p.dtheta) / TICK_HZ;
  const exit = (APPROACH_EXIT_CELLS_PER_S * p.dtheta) / TICK_HZ;
  for (let k = 0; k < pv.count; k++) {
    const ent = pv.entity[k] ?? 0;
    if (ent === 0) continue;
    const hn = Math.min(TRAIL_SLOTS, pv.hn[k] ?? 0);
    // BANDS.approach, from the last tick's position seen from this eye (so never from the camera's turn).
    let on = latchGet(lat, ent, 0);
    const ax = (pv.x[k] ?? 0) - pose.x;
    const ay = (pv.y[k] ?? 0) - pose.y;
    if (hn === 0) on = 0;
    else {
      const bx = (pv.hx[k * TRAIL_SLOTS] ?? 0) - pose.x;
      const by = (pv.hy[k * TRAIL_SLOTS] ?? 0) - pose.y;
      const la = Math.sqrt(ax * ax + ay * ay);
      const lb = Math.sqrt(bx * bx + by * by);
      const closing = la < lb;
      const cross = ax * by - ay * bx;
      const sinw = la > 0 && lb > 0 ? (cross < 0 ? -cross : cross) / (la * lb) : 0;
      on = !closing ? 0 : on === 1 ? (sinw > exit ? 0 : 1) : sinw < enter ? 1 : 0;
    }
    latchPut(lat, ent, on);

    // The head, and the trail points behind it.
    f[F_PX] = pv.x[k] ?? 0;
    f[F_PY] = pv.y[k] ?? 0;
    f[F_PZ] = pv.z[k] ?? 0;
    if (!projectPoint(ap, c, pose, col0)) continue;
    ap.tCol[0] = f[F_OCOL] ?? 0;
    ap.tRow[0] = (f[F_OSR] ?? 0) / 4;
    ap.tD[0] = f[F_OD] ?? 0;
    f[F_CCOL] = ap.tCol[0] ?? 0;
    f[F_CSR] = f[F_OSR] ?? 0;
    f[F_CD] = ap.tD[0] ?? 0;
    claimPoint(ap, c, HEAD_PRIO, on === 1 ? HEAD_APPROACH : HEAD_CROSS, HEAD_FG, Role.projectileHead, ent);
    const hc = Math.floor(ap.tCol[0] ?? 0);
    const hr = Math.floor(ap.tRow[0] ?? 0);
    let np = 1;
    for (let j = 0; j < hn; j++) {
      const o = k * TRAIL_SLOTS + j;
      f[F_PX] = pv.hx[o] ?? 0;
      f[F_PY] = pv.hy[o] ?? 0;
      f[F_PZ] = pv.hz[o] ?? 0;
      if (!projectPoint(ap, c, pose, col0)) break;
      // Unwrap against the previous point, so a segment across the wrap seam (bearing col0 + M/2) takes the short way.
      let tc = f[F_OCOL] ?? 0;
      const prev = ap.tCol[np - 1] ?? 0;
      if (tc - prev > p.M / 2) tc -= p.M;
      else if (tc - prev < -p.M / 2) tc += p.M;
      ap.tCol[np] = tc;
      ap.tRow[np] = (f[F_OSR] ?? 0) / 4;
      ap.tD[np] = f[F_OD] ?? 0;
      np++;
    }
    // Strokes through the cells each segment crosses (sampled at half-cell steps), never on the head's cell.
    let lc = hc;
    let lr = hr;
    for (let q = 1; q < np; q++) {
      const c0 = ap.tCol[q - 1] ?? 0;
      const r0 = ap.tRow[q - 1] ?? 0;
      const d0 = ap.tD[q - 1] ?? 0;
      const dc = (ap.tCol[q] ?? 0) - c0;
      const dr = (ap.tRow[q] ?? 0) - r0;
      const dd = (ap.tD[q] ?? 0) - d0;
      const glyph = strokeOf(dc, dr);
      const adc = dc < 0 ? -dc : dc;
      const adr = dr < 0 ? -dr : dr;
      const steps = Math.ceil(2 * (adc > adr ? adc : adr));
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const col = c0 + t * dc;
        const row = r0 + t * dr;
        const cc = Math.floor(col);
        const rr = Math.floor(row);
        if ((cc === hc && rr === hr) || (cc === lc && rr === lr)) continue;
        lc = cc;
        lr = rr;
        f[F_CCOL] = col;
        f[F_CSR] = row * 4;
        f[F_CD] = d0 + t * dd;
        claimPoint(ap, c, TRAIL_PRIO, glyph, TRAIL_FG, Role.projectileTrail, ent);
      }
    }
  }
  latchSwap(lat);
}

/** Claims every pickup (see the header). */
export function claimPickups(ap: ActorPass, c: Caster, g: WorldGrid, pose: Pose, ry: RenderYaw, kv: PickupView): void {
  const f = ap.f;
  const p = c.proj;
  const form = ap.pickupForm;
  for (let k = 0; k < kv.count; k++) {
    const ent = kv.entity[k] ?? 0;
    const kind = kv.kind[k] ?? PickupKind.health;
    if (ent === 0 || kind >= PICKUP_MID.length) continue;
    const x = kv.x[k] ?? 0;
    const y = kv.y[k] ?? 0;
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    const light = cx >= 0 && cy >= 0 && cx < g.w && cy < g.h ? (g.staticLight[cy * g.w + cx] ?? 0) : 0;
    f[F_PX] = x;
    f[F_PY] = y;
    f[F_PZ] = (kv.z[k] ?? 0) + PICKUP_DRAW_HEIGHT / 32;
    if (!projectPoint(ap, c, pose, ry.col0)) continue;
    const d = f[F_OD] ?? 0;
    if (!pickupVisible(d, light)) continue;
    // BANDS.pickupForm on the projected width, in columns.
    const width = (2 * PICKUP_DRAW_RADIUS) / (d * p.dtheta);
    const was = latchGet(form, ent, 0);
    const wide = was === 1 ? (width < PICKUP_FORM_EXIT_COLS ? 0 : 1) : width >= PICKUP_FORM_ENTER_COLS ? 1 : 0;
    latchPut(form, ent, wide);
    const fg = (PICKUP_FAMILY[kind] ?? Family.pickup) * SHADES + (light < L_DARK ? PICKUP_DIM_SHADE : PICKUP_LIT_SHADE);
    const col = f[F_OCOL] ?? 0;
    const srf = f[F_OSR] ?? 0;
    const mid = Math.floor(col) + 0.25;
    f[F_CSR] = srf;
    f[F_CD] = d;
    if (wide === 1) {
      f[F_CCOL] = mid - 1;
      claimPoint(ap, c, PICKUP_PRIO, PICKUP_OPEN, fg, Role.pickup, ent);
      f[F_CCOL] = mid;
      claimPoint(ap, c, PICKUP_PRIO, PICKUP_MID[kind] ?? 0, fg, Role.pickup, ent);
      f[F_CCOL] = mid + 1;
      claimPoint(ap, c, PICKUP_PRIO, PICKUP_CLOSE, fg, Role.pickup, ent);
    } else {
      f[F_CCOL] = col;
      claimPoint(ap, c, PICKUP_PRIO, PICKUP_ONE, fg, Role.pickup, ent);
    }
  }
  latchSwap(form);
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
      const prio = ap.lPrio[li] ?? LETTER_PRIO;
      if ((cb.prio[ni] ?? PRIORITY_NONE) <= prio) continue;
      if (wallNearer(c, nc, nr, ap.f)) continue;
      claim(cb, ni, prio, ap.lDq[li] ?? 0, ap.lGlyph[li] ?? 0, ap.lFg[li] ?? 0, Role.creatureLetter, ent, ap.lFlags[li] ?? 0);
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

/**
 * The entity of the creature cell at (col, row) this frame, or 0. An unclaimed
 * cell keeps the role of whatever claimed it last (resetClaims only drops the
 * priority), so the priority is checked first.
 */
function creatureAt(ap: ActorPass, col: number, row: number): number {
  if (col < -1 || col > ap.N || row < 0 || row >= ap.rows) return 0;
  const i = cellIndex(ap.stride, col, row);
  const cb = ap.claims;
  return cb.prio[i] !== PRIORITY_NONE && isCreature(cb.role[i] ?? 0) ? (cb.ent[i] ?? 0) : 0;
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

// ---------------------------------------------------------------------------
// Probes (task 0.3, dev only)

/** No probes: every caller but the font-trial harness. */
export const NO_PROBES: ProbeView = createProbeView(0);

/** Claims every probe row (see the header). */
export function claimProbes(ap: ActorPass, c: Caster, pose: Pose, ry: RenderYaw, pv: ProbeView): void {
  const f = ap.f;
  for (let k = 0; k < pv.count; k++) {
    const ent = pv.entity[k] ?? 0;
    const role = pv.role[k] ?? Role.empty;
    if (ent === 0) continue;
    f[F_PX] = pv.x[k] ?? 0;
    f[F_PY] = pv.y[k] ?? 0;
    f[F_PZ] = pv.z[k] ?? 0;
    if (!projectPoint(ap, c, pose, ry.col0)) continue;
    const col = (f[F_OCOL] ?? 0) + (pv.dCol[k] ?? 0);
    const srf = (f[F_OSR] ?? 0) + 4 * (pv.dRow[k] ?? 0);
    const d = f[F_OD] ?? 0;
    const prio = ROLE_PRIORITY[role] ?? PRIORITY_NONE;
    const glyph = pv.glyph[k] ?? SPACE;
    const fg = pv.fg[k] ?? 0;
    if (((pv.flags[k] ?? 0) & ProbeFlag.noDepth) === 0) {
      f[F_CCOL] = col;
      f[F_CSR] = srf;
      f[F_CD] = d;
      claimPoint(ap, c, prio, glyph, fg, role, ent);
      continue;
    }
    const j = Math.floor(col);
    const row = Math.floor(srf / 4);
    if (j < -1 || j > ap.N || row < 0 || row >= ap.rows) continue;
    claim(ap.claims, cellIndex(ap.stride, j, row), prio, Math.min(DEPTH_MAX, Math.round(d * DEPTH_UNITS)), glyph, fg, role, ent, 0);
  }
}

/** Whether `ent` is a ProbeFlag.keep row's entity. */
function keptProbe(pv: ProbeView, ent: number): boolean {
  for (let k = 0; k < pv.count; k++) if (pv.entity[k] === ent && ((pv.flags[k] ?? 0) & ProbeFlag.keep) !== 0) return true;
  return false;
}

/** Blanks the whole frame but for the cells the keep probes claimed (the view outside its reveal). */
export function blankUnshown(ap: ActorPass, buf: CellBuffer, pv: ProbeView): void {
  const cb = ap.claims;
  const gpu = buf.gpu;
  gpu.fill(0);
  buf.entity.fill(0);
  buf.depth.fill(DEPTH_FAR);
  for (let q = 0; q < cb.n; q++) {
    const i = cb.touched[q] ?? 0;
    const ent = cb.ent[i] ?? 0;
    if (ent === 0 || cb.role[i] === Role.outline || !keptProbe(pv, ent)) continue;
    const actor = (cb.prio[i] ?? PRIORITY_NONE) <= ACTOR_PRIORITY_MAX;
    const o = i * TEXEL_BYTES;
    gpu[o + GLYPH] = cb.glyph[i] ?? 0;
    gpu[o + FG] = cb.fg[i] ?? 0;
    gpu[o + ROLE] = cb.role[i] ?? 0;
    gpu[o + FLAGS] = (cb.flags[i] ?? 0) | (actor ? Flag.actor : 0);
    if (actor) {
      buf.entity[i] = ent;
      buf.depth[i] = cb.depth[i] ?? DEPTH_FAR;
    }
  }
}

/**
 * The whole actor pass: claims (creatures, projectiles, pickups, probes),
 * crowd spread, outlines and the composite into buf; with probes, the blank
 * outside their reveal at `tick`, the frame's tick, which the size latch's
 * epochs read too. `hurt` is the frame's hit cues (the Session's HurtView):
 * the hit tint, the pain pose and the dying hold (R9; null: none).
 */
export function actorPass(
  ap: ActorPass,
  c: Caster,
  g: WorldGrid,
  pose: Pose,
  ry: RenderYaw,
  actors: ActorView,
  projectiles: ProjectileView,
  pickups: PickupView,
  buf: CellBuffer,
  probes: ProbeView = NO_PROBES,
  tick = 0,
  hurt: HurtView | null = null,
): void {
  claimActors(ap, c, g, pose, ry, actors, tick, hurt);
  claimProjectiles(ap, c, pose, ry, projectiles);
  claimPickups(ap, c, g, pose, ry, pickups);
  if (probes.count > 0) claimProbes(ap, c, pose, ry, probes);
  spreadCrowd(ap, c);
  drawOutlines(ap, c);
  compositeClaims(ap, buf);
  if (probes.count > 0 && !(tick >= probes.from && tick < probes.until)) blankUnshown(ap, buf, probes);
}
