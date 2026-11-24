// Shared cases for the layer composite's tests (tests/cells/composite*.test.ts):
// one scene cell under one overlay cell, read back through every place that
// composites the two layers in Node: copy as text, the golden planes, the
// annotated frame, the fragment shader's TS mirror and the flash checker.
// Not a test file: the composite tests import it, one of them with the
// exception removed from the rule (a mocked cells/buffer.ts).

import { expect } from 'vitest';
import { annotateFrame } from '../../src/core/cells/annotate.ts';
import { cellIndex, createCellBuffer, createOverlayBuffer, FG, Flag, FLAGS, GLYPH, overlayIndex, ROLE, TEXEL_BYTES, writeCell, writeOverlayCell, type CellBuffer, type OverlayBuffer, type ReadonlyU8 } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { parseFrame, serializeFrame, toClipboardText } from '../../src/core/cells/text.ts';
import { createMirrorScratch, renderMirror } from '../../src/core/render/frag-mirror.ts';
import { buildAtlas, PaletteRow } from '../../src/core/render/gpu-layout.ts';
import { createShotView } from '../../src/core/render/contracts.ts';
import { cellLuminance, createFlashCheck, observeFlashFrame } from '../../src/core/replay/flash-check.ts';
import { paletteTexture } from '../../src/core/typeset/palette.ts';
import { drawAim } from '../../src/core/typeset/aim.ts';
import type { OverlayFrame } from '../../src/core/typeset/typesetter.ts';
import { SHOT_FG, SHOT_FLAGS, SHOT_IMPACT_GLYPH, SHOT_IMPACT_TOP_GLYPH, SHOT_TRACE_GLYPH } from '../../src/core/typeset/shots.ts';
import { createWeaponPass, drawWeapon } from '../../src/core/typeset/weapon.ts';

const ATLAS = buildAtlas();
const PALETTE = paletteTexture();
export const glyphOf = (ch: string): number => ch.charCodeAt(0) - 0x20;

/** A 40 × 12 view: the tiny rifle on rows 8-11 (columns 16-23) and the aim mark `_` at (18, 5) and (21, 5). */
export const COLS = 40;
export const ROWS = 12;
export const MARK_CELL = { c: 18, r: 5 } as const;
/** A weapon cell: the tiny rifle's `#` in its bottom row. */
export const WEAPON_CELL = { c: 19, r: 11 } as const;
/** A shot's cells (typeset/shots.ts), straight up from the muzzle (20, 8): a trace cell, and its wall impact's `"` and `:`. */
export const TRACE_CELL = { c: 20, r: 7 } as const;
export const IMPACT_CELL = { c: 20, r: 6 } as const;
export const IMPACT_TOP_CELL = { c: 20, r: 5 } as const;

export interface Texel {
  readonly glyph: number;
  readonly fg: number;
  readonly role: number;
  readonly flags: number;
}

const texelAt = (gpu: ReadonlyU8, o: number): Texel => ({ glyph: gpu[o + GLYPH] ?? 0, fg: gpu[o + FG] ?? 0, role: gpu[o + ROLE] ?? 0, flags: gpu[o + FLAGS] ?? 0 });
export const sceneTexel = (buf: CellBuffer, c: number, r: number): Texel => texelAt(buf.gpu, cellIndex(buf.meta.stride, c, r) * TEXEL_BYTES);
export const overlayTexel = (ov: OverlayBuffer, c: number, r: number): Texel => texelAt(ov.gpu, overlayIndex(ov.cols, c, r) * TEXEL_BYTES);

/** The view at rest: '.' floor in the scene, the at-rest rifle and the aim mark in the overlay (the Session's passes). */
export function restingView(): { buf: CellBuffer; ov: OverlayBuffer } {
  const buf = createCellBuffer({ cols: COLS, rows: ROWS });
  for (let r = 0; r < ROWS; r++) for (let c = -1; c <= COLS; c++) writeCell(buf, c, r, glyphOf('.'), 17, Role.architecture, 0);
  const ov = createOverlayBuffer(COLS, ROWS);
  const view: OverlayFrame = { weapon: 1, sinceShot: -1, wait: 0, aim: 1, shots: createShotView(0) };
  drawWeapon(createWeaponPass(), ov, view);
  drawAim(ov, view);
  return { buf, ov };
}

/** The resting view with a shot in it: the trace over the muzzle and up to the horizon row, and its impact (`:` over `"`). */
export function shotView(): { buf: CellBuffer; ov: OverlayBuffer } {
  const { buf, ov } = restingView();
  for (const r of [8, 7]) writeOverlayCell(ov, TRACE_CELL.c, r, SHOT_TRACE_GLYPH, SHOT_FG, Role.shotTrace, SHOT_FLAGS);
  writeOverlayCell(ov, IMPACT_CELL.c, IMPACT_CELL.r, SHOT_IMPACT_GLYPH, SHOT_FG, Role.shotImpact, SHOT_FLAGS);
  writeOverlayCell(ov, IMPACT_TOP_CELL.c, IMPACT_TOP_CELL.r, SHOT_IMPACT_TOP_GLYPH, SHOT_FG, Role.shotImpact, SHOT_FLAGS);
  return { buf, ov };
}

/** A shot view with a creature body (entity 7) on the trace cell. */
export function bodyOnTrace(): { buf: CellBuffer; ov: OverlayBuffer } {
  const { buf, ov } = shotView();
  const { c, r } = TRACE_CELL;
  expect(overlayTexel(ov, c, r).role).toBe(Role.shotTrace);
  writeCell(buf, c, r, glyphOf('#'), 29, Role.creatureBody, Flag.actor);
  buf.entity[cellIndex(buf.meta.stride, c, r)] = 7;
  return { buf, ov };
}

/** The trace's body test: a creature body on a trace cell, and the body shows through the trace in every composite (R5). */
export function expectBodyOverTrace(): void {
  const { buf, ov } = bodyOnTrace();
  expectShown(buf, ov, TRACE_CELL.c, TRACE_CELL.r, 'scene', 'a creature body under a shot trace');
}

/** The pixels one texel shows (the mirror, colour row, scale 1): a 1 × 1 scene holding it, no overlay. */
function pixelsOf(t: Texel): Uint8Array {
  const b = createCellBuffer({ cols: 1, rows: 1 });
  writeCell(b, 0, 0, t.glyph, t.fg, t.role, t.flags);
  const out = new Uint8Array(6 * 12 * 4);
  renderMirror({ grid: { cols: 1, rows: 1, cellW: 6, cellH: 12, marginX: 0, marginY: 0 }, devW: 6, devH: 12, scene: b.gpu, overlay: createOverlayBuffer(1, 1).gpu, atlas: ATLAS, palette: PALETTE, paletteRow: PaletteRow.color, panPx: 0, shakeX: 0, shakeY: 0, border: false }, out, createMirrorScratch());
  return out;
}

/** The pixels of cell (c, r) of the view, through the mirror (colour row, scale 1, no pan). */
function mirrorCell(buf: CellBuffer, ov: OverlayBuffer, c: number, r: number): Uint8Array {
  const w = COLS * 6;
  const h = ROWS * 12;
  const px = new Uint8Array(w * h * 4);
  renderMirror({ grid: { cols: COLS, rows: ROWS, cellW: 6, cellH: 12, marginX: 0, marginY: 0 }, devW: w, devH: h, scene: buf.gpu, overlay: ov.gpu, atlas: ATLAS, palette: PALETTE, paletteRow: PaletteRow.color, panPx: 0, shakeX: 0, shakeY: 0, border: false }, px, createMirrorScratch());
  const out = new Uint8Array(6 * 12 * 4);
  for (let y = 0; y < 12; y++) out.set(px.subarray(((r * 12 + y) * w + c * 6) * 4, ((r * 12 + y) * w + c * 6 + 6) * 4), y * 6 * 4);
  return out;
}

/** The Node composites that read the two layers. */
export const PATHS = ['copy', 'golden', 'annotated', 'mirror', 'flash'] as const;
export type Path = (typeof PATHS)[number];

/**
 * Which layer each Node composite shows at cell (c, r) of the view: the copy text's glyph, the golden glyph, fg and
 * semantic planes, the annotated text, the mirror's pixels, and the flash checker's luminance and identity (an
 * overlay cell has none). 'neither' when a path shows something else.
 */
export function shownBy(buf: CellBuffer, ov: OverlayBuffer, c: number, r: number): Record<Path, 'scene' | 'overlay' | 'neither'> {
  const s = sceneTexel(buf, c, r);
  const o = overlayTexel(ov, c, r);
  // The two layers differ there, so each path can tell which one shows.
  expect(s.glyph !== o.glyph || s.fg !== o.fg, 'the layers differ').toBe(true);
  const which = (isScene: boolean, isOverlay: boolean): 'scene' | 'overlay' | 'neither' => (isScene ? 'scene' : isOverlay ? 'overlay' : 'neither');
  const ch = (t: Texel): string => String.fromCharCode(0x20 + t.glyph);
  const copy = toClipboardText(buf, ov).split('\n')[r]?.[c];
  const f = parseFrame(serializeFrame(buf, { overlay: ov }));
  const i = r * COLS + c;
  const planes = (t: Texel): boolean => f.glyph[i] === t.glyph && f.fg[i] === t.fg && f.semantic[i] === (t.role | ((t.flags & Flag.reverse) !== 0 ? 32 : 0));
  const annotated = annotateFrame(buf, ov).text[r]?.[c];
  const px = Buffer.from(mirrorCell(buf, ov, c, r));
  const fc = createFlashCheck({ palette: 'color' });
  observeFlashFrame(fc, buf, ov);
  const lum = (t: Texel): boolean => Math.abs((fc.L[i] ?? -1) - cellLuminance(t.glyph, t.fg, t.flags, 'color')) < 1e-12;
  const sceneWho = (s.flags & Flag.actor) !== 0 || s.role === Role.outline ? ((buf.entity[cellIndex(buf.meta.stride, c, r)] ?? 0) * 32 + s.role + 1) >>> 0 : 0;
  return {
    copy: which(copy === ch(s), copy === ch(o)),
    golden: which(planes(s), planes(o)),
    annotated: which(annotated === ch(s), annotated === ch(o)),
    mirror: which(px.equals(Buffer.from(pixelsOf(s))), px.equals(Buffer.from(pixelsOf(o)))),
    flash: which(lum(s) && fc.who[i] === sceneWho, lum(o) && fc.who[i] === 0),
  };
}

/** Asserts that every Node composite shows `expected` (the scene's or the overlay's texel) at cell (c, r). */
export function expectShown(buf: CellBuffer, ov: OverlayBuffer, c: number, r: number, expected: 'scene' | 'overlay', what: string): void {
  const got = shownBy(buf, ov, c, r);
  for (const p of PATHS) expect(got[p], `${what}: ${p}`).toBe(expected);
}

/** The scene actors of R5a, as they are claimed: role, a glyph of theirs, flags (with Flag.actor). */
export const ACTORS: readonly (readonly [name: string, role: number, ch: string, flags: number])[] = [
  ['a creature letter', Role.creatureLetter, 'm', Flag.actor],
  ['a warning', Role.creatureLetter, 'M', Flag.actor | Flag.reverse],
  ['a projectile head', Role.projectileHead, '*', Flag.actor],
  ['a projectile trail', Role.projectileTrail, '/', Flag.actor],
  ['the lock-on marker', Role.marker, '>', Flag.actor],
  ['a pickup', Role.pickup, '$', Flag.actor],
  ['a creature body', Role.creatureBody, '#', Flag.actor],
];

/** A resting view with a creature body (entity 7) on the left mark cell. */
export function bodyOnMark(): { buf: CellBuffer; ov: OverlayBuffer } {
  const { buf, ov } = restingView();
  const { c, r } = MARK_CELL;
  expect(overlayTexel(ov, c, r).role).toBe(Role.aim);
  writeCell(buf, c, r, glyphOf('#'), 29, Role.creatureBody, Flag.actor);
  buf.entity[cellIndex(buf.meta.stride, c, r)] = 7;
  return { buf, ov };
}

/** The body test: a creature body on a mark cell, and the aim mark shows over it in every composite. */
export function expectMarkOverBody(): void {
  const { buf, ov } = bodyOnMark();
  expectShown(buf, ov, MARK_CELL.c, MARK_CELL.r, 'overlay', 'a creature body under the aim mark');
}
