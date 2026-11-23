// CellBuffer v1: the typesetter's output and the contract shared with #3's sinks.
//
// `gpu` is interleaved texels [glyph, fg, role, flags], laid out exactly like the
// RGBA8UI scene texture (one texSubImage2D per frame). Its stride is cols + 2:
// logical column c in [0, cols) lives at index c + 1, and the spare columns -1 and
// cols live at indices 0 and cols + 1 (for the sub-cell pan). `entity` and `depth`
// share that cell indexing and are never uploaded. Copy, goldens and the flash
// checker read only the logical window.
//
// OverlayBuffer has the same texel layout with stride cols (no spare columns; it
// does not pan). A texel whose role is empty (0) is transparent.

import { Flag, Role, ROLE_COUNT } from './roles.ts';

export { Flag };

export const CELL_BUFFER_VERSION = 1;

export type U8 = Uint8Array<ArrayBuffer>;
export type U16 = Uint16Array<ArrayBuffer>;

/** Bytes per texel, and the byte offsets inside one. */
export const TEXEL_BYTES = 4;
export const GLYPH = 0;
export const FG = 1;
export const ROLE = 2;
export const FLAGS = 3;

/** Glyph n means ASCII 0x20 + n (R2: printable ASCII only). */
export const GLYPH_COUNT = 95;
/** fg = family * 4 + shade: 16 families x 4 shades. */
export const FG_COUNT = 64;
/** Roles must fit the semantic golden plane's 5 bits. */
export const ROLE_LIMIT = 32;
/** cellDepthQ of a cell nothing has claimed. */
export const DEPTH_FAR = 0xffff;

if (ROLE_COUNT > ROLE_LIMIT) throw new Error('ROLE_COUNT exceeds the 5-bit semantic plane');

/**
 * Per-frame metadata. A CellBuffer's meta is one object the typesetter
 * rewrites in place every frame (setFrameMeta: no allocation on the frame
 * path); a consumer that keeps it past the next typeset copies it.
 */
export interface FrameMeta {
  readonly version: typeof CELL_BUFFER_VERSION;
  readonly cols: number;
  readonly rows: number;
  /** cols + 2 (spare columns at both ends). */
  readonly stride: number;
  /** Band metadata: the rows of the 3D view. #4's HUD band lies outside them. */
  readonly viewRow0: number;
  readonly viewRows: number;
  /** The bearing (0..M-1) of logical screen column 0. */
  readonly col0: number;
  /** Sub-cell pan, 0-255 in 1/256 column. */
  readonly frac: number;
  /** Columns in a full turn (size of the direction table). */
  readonly M: number;
  readonly layoutId: number;
  /** Render option bits. */
  readonly options: number;
  readonly tick: number;
}

export interface FrameMetaInit {
  readonly cols: number;
  readonly rows: number;
  readonly viewRow0?: number;
  readonly viewRows?: number;
  readonly col0?: number;
  readonly frac?: number;
  readonly M?: number;
  readonly layoutId?: number;
  readonly options?: number;
  readonly tick?: number;
}

const checkInt = (name: string, v: number, min: number, max: number): void => {
  if (!Number.isInteger(v) || v < min || v > max) throw new RangeError(`FrameMeta.${name} = ${v} is not an integer in [${min}, ${max}]`);
};

/** Builds a validated FrameMeta (defaults: the whole buffer is the view, no pan). */
export function createFrameMeta(init: FrameMetaInit): FrameMeta {
  const { cols, rows } = init;
  checkInt('cols', cols, 1, 0xffff);
  checkInt('rows', rows, 1, 0xffff);
  const viewRow0 = init.viewRow0 ?? 0;
  checkInt('viewRow0', viewRow0, 0, rows);
  const viewRows = init.viewRows ?? rows - viewRow0;
  checkInt('viewRows', viewRows, 0, rows - viewRow0);
  const M = init.M ?? cols;
  checkInt('M', M, 1, 0xffff);
  const col0 = init.col0 ?? 0;
  checkInt('col0', col0, 0, M - 1);
  const frac = init.frac ?? 0;
  checkInt('frac', frac, 0, 255);
  const layoutId = init.layoutId ?? 0;
  checkInt('layoutId', layoutId, 0, 0xffff);
  const options = init.options ?? 0;
  checkInt('options', options, 0, 0xffffffff);
  const tick = init.tick ?? 0;
  checkInt('tick', tick, 0, Number.MAX_SAFE_INTEGER);
  return Object.freeze({ version: CELL_BUFFER_VERSION, cols, rows, stride: cols + 2, viewRow0, viewRows, col0, frac, M, layoutId, options, tick });
}

type Writable<T> = { -readonly [K in keyof T]: T[K] };

/**
 * Rewrites buf.meta in place for a typeset frame (cols, rows, M, col0, frac,
 * tick, layout id and option bits; the whole buffer is the view band), with
 * createFrameMeta's validation. cols and rows must be the buffer's own.
 */
export function setFrameMeta(buf: CellBuffer, cols: number, rows: number, M: number, col0: number, frac: number, tick: number, layoutId: number, options: number): void {
  const m = buf.meta as Writable<FrameMeta>;
  if (cols !== m.cols || rows !== m.rows) throw new RangeError(`FrameMeta ${cols}x${rows} does not match the buffer's ${m.cols}x${m.rows}`);
  checkInt('M', M, 1, 0xffff);
  checkInt('col0', col0, 0, M - 1);
  checkInt('frac', frac, 0, 255);
  checkInt('layoutId', layoutId, 0, 0xffff);
  checkInt('options', options, 0, 0xffffffff);
  checkInt('tick', tick, 0, Number.MAX_SAFE_INTEGER);
  m.viewRow0 = 0;
  m.viewRows = rows;
  m.col0 = col0;
  m.frac = frac;
  m.M = M;
  m.layoutId = layoutId;
  m.options = options;
  m.tick = tick;
}

export interface CellBuffer {
  /** stride * rows * 4 bytes of interleaved texels. */
  readonly gpu: U8;
  /** Owning entity id per cell (0 = none). Never uploaded. */
  readonly entity: U16;
  /** cellDepthQ per cell: nearest depth in 1/256-cell units. Never uploaded. */
  readonly depth: U16;
  /** Rewritten in place by the typesetter (setFrameMeta); never frozen. */
  meta: FrameMeta;
}

export interface OverlayBuffer {
  /** cols * rows * 4 bytes of interleaved texels; role empty = transparent. */
  readonly gpu: U8;
  readonly cols: number;
  readonly rows: number;
}

type Mutators = 'set' | 'fill' | 'copyWithin' | 'reverse' | 'sort';
/** A typed array that cannot be written through (consumers' view). */
export type ReadonlyU8 = Readonly<Omit<U8, Mutators>>;
export type ReadonlyU16 = Readonly<Omit<U16, Mutators>>;

/** What consumers (copy, goldens, flash checker, #3's sinks) receive. */
export interface CellView {
  readonly gpu: ReadonlyU8;
  readonly entity: ReadonlyU16;
  readonly depth: ReadonlyU16;
  readonly meta: FrameMeta;
}

export interface OverlayView {
  readonly gpu: ReadonlyU8;
  readonly cols: number;
  readonly rows: number;
}

export function createCellBuffer(init: FrameMetaInit): CellBuffer {
  const meta: FrameMeta = { ...createFrameMeta(init) }; // not frozen: setFrameMeta rewrites it
  const cells = meta.stride * meta.rows;
  const depth = new Uint16Array(cells);
  depth.fill(DEPTH_FAR);
  return { gpu: new Uint8Array(cells * TEXEL_BYTES), entity: new Uint16Array(cells), depth, meta };
}

export function createOverlayBuffer(cols: number, rows: number): OverlayBuffer {
  checkInt('cols', cols, 1, 0xffff);
  checkInt('rows', rows, 1, 0xffff);
  return { gpu: new Uint8Array(cols * rows * TEXEL_BYTES), cols, rows };
}

/** Cell index of logical column c (-1..cols) in row r of a CellBuffer. Multiply by TEXEL_BYTES for `gpu`. */
export const cellIndex = (stride: number, c: number, r: number): number => r * stride + c + 1;

/** Cell index of column c in row r of an OverlayBuffer. */
export const overlayIndex = (cols: number, c: number, r: number): number => r * cols + c;

/** Writes one scene texel at logical column c, row r. No validation: the serializers guard. */
export function writeCell(buf: CellBuffer, c: number, r: number, glyph: number, fg: number, role: number, flags: number): void {
  const o = cellIndex(buf.meta.stride, c, r) * TEXEL_BYTES;
  const gpu = buf.gpu;
  gpu[o + GLYPH] = glyph;
  gpu[o + FG] = fg;
  gpu[o + ROLE] = role;
  gpu[o + FLAGS] = flags;
}

/** Writes one overlay texel at column c, row r. */
export function writeOverlayCell(ov: OverlayBuffer, c: number, r: number, glyph: number, fg: number, role: number, flags: number): void {
  const o = overlayIndex(ov.cols, c, r) * TEXEL_BYTES;
  const gpu = ov.gpu;
  gpu[o + GLYPH] = glyph;
  gpu[o + FG] = fg;
  gpu[o + ROLE] = role;
  gpu[o + FLAGS] = flags;
}

/**
 * The layer composite's exceptions to R5 (an actor always wins its cell), as
 * [overlay role, scene role] pairs: an overlay texel of the first role wins over
 * a scene actor of the second. There is one: the aim mark beats a creature body,
 * so the mark stays on screen whatever passes behind it. It covers 2 static
 * cells beside the aim cells, and the creature's letter still wins; a warning, a
 * projectile head or trail, the lock-on marker and a pickup show through the
 * mark too, and every actor, bodies included, shows through the weapon art
 * (R5a: bodies 6 and pickups 7 above the overlay tier 8).
 *
 * The one table the composite is built from: overlayWins below, and the
 * fragment shader's OVER_ACTOR macro (render/gpu-layout.ts glslDefines).
 */
export const OVERLAY_OVER_ACTOR: readonly (readonly [overlayRole: number, sceneRole: number])[] = Object.freeze([Object.freeze([Role.aim, Role.creatureBody] as const)]);

/** Per overlay role (below ROLE_LIMIT): bit `1 << sceneRole` set for each scene actor role it beats. */
export function overActorMasks(pairs: readonly (readonly [overlayRole: number, sceneRole: number])[]): Uint32Array<ArrayBuffer> {
  const masks = new Uint32Array(ROLE_LIMIT);
  for (const [o, s] of pairs) {
    if (!Number.isInteger(o) || !Number.isInteger(s) || o <= Role.empty || o >= ROLE_LIMIT || s < 0 || s >= ROLE_LIMIT) throw new RangeError(`no composite exception for overlay role ${o} over scene role ${s}`);
    masks[o] = ((masks[o] ?? 0) | (1 << s)) >>> 0;
  }
  return masks;
}

/**
 * The layer composite over a table of exceptions (overActorMasks): whether the
 * overlay texel wins over the scene texel under it. It wins unless its role is
 * empty (transparent) or the scene cell carries the actor flag (priorities 1-7),
 * unless its role beats that actor's role. Only those bits decide: reverse,
 * debug and overlay flags never do. overlayWins is the rule over
 * OVERLAY_OVER_ACTOR; another table is for tests only.
 */
export const compositeRule =
  (masks: Uint32Array) =>
  (sceneFlags: number, sceneRole: number, overlayRole: number): boolean =>
    overlayRole !== Role.empty && ((sceneFlags & Flag.actor) === 0 || (sceneRole < ROLE_LIMIT && (((masks[overlayRole] ?? 0) >>> sceneRole) & 1) === 1));

/**
 * The layer composite (R5, R5a and OVERLAY_OVER_ACTOR's exception): the shader,
 * its mirror, copy as text, the golden planes, the plane hashes, annotated
 * frames and the flash checker all composite by this one rule.
 */
export const overlayWins: (sceneFlags: number, sceneRole: number, overlayRole: number) => boolean = compositeRule(overActorMasks(OVERLAY_OVER_ACTOR));
