// The layer composite (requirements R5, R5a): where the overlay and the scene
// meet, one rule decides which texel shows. cells/buffer.ts overlayWins is it,
// built from one table of exceptions, OVERLAY_OVER_ACTOR; the fragment
// shader's OVER_ACTOR macro is generated from the same table
// (render/gpu-layout.ts glslDefines; tests/gl/composite.browser.test.ts holds
// the shader to it).
//
// - An overlay texel wins unless its role is empty or the scene cell is an
//   actor (Flag.actor: priorities 1-7).
// - The one exception (the user's "the aim mark always on the screen"): the
//   aim mark also beats a creature body. Every other actor cell (a creature's
//   letter, a warning, a projectile head or trail, the lock-on marker, a
//   pickup) still shows through the mark, and every actor, bodies included,
//   shows through the weapon art.
// Every place that composites agrees with overlayWins on every combination of
// scene role, scene flags and overlay role: copy as text and the golden planes
// (cells/text.ts forEachTexel, which planeHashes and annotateFrame read
// through), the shader's TS mirror and the flash checker.

import { describe, expect, it } from 'vitest';
import { annotateFrame } from '../../src/core/cells/annotate.ts';
import {
  cellIndex,
  compositeRule,
  createCellBuffer,
  createOverlayBuffer,
  FG,
  Flag,
  FLAGS,
  GLYPH,
  overActorMasks,
  OVERLAY_OVER_ACTOR,
  overlayIndex,
  overlayWins,
  ROLE,
  ROLE_LIMIT,
  TEXEL_BYTES,
  writeCell,
  writeOverlayCell,
  type CellBuffer,
  type OverlayBuffer,
} from '../../src/core/cells/buffer.ts';
import { isActorRole, Role, ROLE_COUNT, ROLE_NAMES } from '../../src/core/cells/roles.ts';
import { forEachTexel, parseFrame, serializeFrame, toClipboardText } from '../../src/core/cells/text.ts';
import { createMirrorScratch, renderMirror } from '../../src/core/render/frag-mirror.ts';
import { buildAtlas, glslDefines, PaletteRow } from '../../src/core/render/gpu-layout.ts';
import { overlayWins as pixelMapOverlayWins } from '../../src/core/render/pixel-map.ts';
import { cellLuminance, createFlashCheck, observeFlashFrame } from '../../src/core/replay/flash-check.ts';
import { paletteTexture } from '../../src/core/typeset/palette.ts';
import { ACTORS, expectBodyOverTrace, expectMarkOverBody, expectShown, glyphOf, IMPACT_CELL, IMPACT_TOP_CELL, MARK_CELL, overlayTexel, restingView, shotView, TRACE_CELL, WEAPON_CELL } from './composite-cases.ts';

/** The rule, restated: an overlay texel wins unless its role is empty or the scene cell is an actor; the aim mark beats a body too. */
const SPEC = (sceneFlags: number, sceneRole: number, overlayRole: number): boolean =>
  overlayRole !== Role.empty && ((sceneFlags & Flag.actor) === 0 || (overlayRole === Role.aim && sceneRole === Role.creatureBody));

describe('the rule', () => {
  it('one exception to R5: the aim mark beats a creature body', () => {
    expect(OVERLAY_OVER_ACTOR).toEqual([[Role.aim, Role.creatureBody]]);
    expect(Object.isFrozen(OVERLAY_OVER_ACTOR)).toBe(true);
    for (const pair of OVERLAY_OVER_ACTOR) expect(Object.isFrozen(pair)).toBe(true);
  });

  it('overlayWins equals the rule on every scene role, scene flags and overlay role (0-255)', () => {
    let wins = 0;
    for (let sr = 0; sr < 256; sr++) {
      for (let flags = 0; flags < 16; flags++) {
        for (let or = 0; or < 256; or++) {
          const w = overlayWins(flags, sr, or);
          if (w !== SPEC(flags, sr, or)) expect.fail(`overlayWins(${flags}, ${sr}, ${or}) = ${w}`);
          if (w) wins++;
        }
      }
    }
    expect(wins).toBeGreaterThan(0);
    expect(pixelMapOverlayWins).toBe(overlayWins); // render/pixel-map.ts re-exports the one function
  });

  it('only the actor flag and the exception decide: reverse and debug bits never do', () => {
    for (const sr of [Role.architecture, Role.creatureBody, Role.creatureLetter]) {
      for (const extra of [0, Flag.reverse, Flag.debug, Flag.overlay, Flag.reverse | Flag.debug]) {
        expect(overlayWins(extra, sr, Role.weapon), `${sr} ${extra}`).toBe(true);
        expect(overlayWins(extra | Flag.actor, sr, Role.weapon), `${sr} ${extra}`).toBe(false);
        expect(overlayWins(extra | Flag.actor, sr, Role.aim), `${sr} ${extra}`).toBe(sr === Role.creatureBody);
      }
    }
  });

  it('an empty overlay texel is transparent; an actor shows through every overlay role but the mark over a body', () => {
    for (let sr = 0; sr < ROLE_COUNT; sr++) {
      expect(overlayWins(0, sr, Role.empty)).toBe(false);
      expect(overlayWins(Flag.actor, sr, Role.empty)).toBe(false);
      for (let or = 1; or < ROLE_COUNT; or++) {
        const actor = isActorRole(sr);
        expect(overlayWins(actor ? Flag.actor : 0, sr, or), `${ROLE_NAMES[sr]} under ${ROLE_NAMES[or]}`).toBe(!actor || (or === Role.aim && sr === Role.creatureBody));
      }
    }
  });

  it('the masks: one bit per pair, nothing at the empty role, a bad pair refused', () => {
    const m = overActorMasks(OVERLAY_OVER_ACTOR);
    expect(m).toHaveLength(ROLE_LIMIT);
    expect(m[Role.aim]).toBe(1 << Role.creatureBody);
    expect([...m].filter((x) => x !== 0)).toHaveLength(1);
    expect(() => overActorMasks([[Role.empty, Role.creatureBody]])).toThrow(RangeError);
    expect(() => overActorMasks([[Role.aim, ROLE_LIMIT]])).toThrow(RangeError);
    expect(() => overActorMasks([[ROLE_LIMIT, Role.creatureBody]])).toThrow(RangeError);
    // The rule over no exceptions is R5 alone.
    const r5 = compositeRule(overActorMasks([]));
    expect(r5(Flag.actor, Role.creatureBody, Role.aim)).toBe(false);
    expect(r5(0, Role.architecture, Role.aim)).toBe(true);
  });

  it('the shader’s macro comes from the same table', () => {
    expect(glslDefines()).toContain(`#define OVER_ACTOR(o, s) (((o) == ${Role.aim}u && (s) == ${Role.creatureBody}u))`);
  });
});

// ---------------------------------------------------------------------------
// Every composite against the rule, on every combination

/** One cell per (scene role, scene flags, overlay role), roles 0-31, flags 0-15: 128 × 128 cells. */
const COMBO_COLS = 128;
const COMBO_ROWS = 128;
const SCENE = { glyph: glyphOf('s'), fg: 5 };
const OVER = { glyph: glyphOf('o'), fg: 60 };
const combo = (i: number): { sr: number; flags: number; or: number } => ({ sr: i >> 9, flags: (i >> 5) & 15, or: i & 31 });

function comboFrame(): { buf: CellBuffer; ov: OverlayBuffer } {
  const buf = createCellBuffer({ cols: COMBO_COLS, rows: COMBO_ROWS });
  const ov = createOverlayBuffer(COMBO_COLS, COMBO_ROWS);
  for (let i = 0; i < COMBO_COLS * COMBO_ROWS; i++) {
    const { sr, flags, or } = combo(i);
    const c = i % COMBO_COLS;
    const r = Math.floor(i / COMBO_COLS);
    writeCell(buf, c, r, SCENE.glyph, SCENE.fg, sr, flags);
    writeOverlayCell(ov, c, r, OVER.glyph, OVER.fg, or, Flag.overlay);
  }
  return { buf, ov };
}

/** The frame with each cell's winner (by `wins`) in the scene and an empty overlay: what every composite must show. */
function precomposite(buf: CellBuffer, ov: OverlayBuffer, wins: (f: number, sr: number, or: number) => boolean): CellBuffer {
  const out = createCellBuffer({ cols: buf.meta.cols, rows: buf.meta.rows });
  for (let r = 0; r < buf.meta.rows; r++) {
    for (let c = 0; c < buf.meta.cols; c++) {
      const so = cellIndex(buf.meta.stride, c, r) * TEXEL_BYTES;
      const oo = overlayIndex(ov.cols, c, r) * TEXEL_BYTES;
      const top = wins(buf.gpu[so + FLAGS]!, buf.gpu[so + ROLE]!, ov.gpu[oo + ROLE]!);
      const src = top ? ov.gpu : buf.gpu;
      const o = top ? oo : so;
      writeCell(out, c, r, src[o + GLYPH]!, src[o + FG]!, src[o + ROLE]!, src[o + FLAGS]!);
    }
  }
  return out;
}

function mirror(buf: CellBuffer, ov: OverlayBuffer): Uint8Array {
  const w = COMBO_COLS * 6;
  const h = COMBO_ROWS * 12;
  const px = new Uint8Array(w * h * 4);
  renderMirror({ grid: { cols: COMBO_COLS, rows: COMBO_ROWS, cellW: 6, cellH: 12, marginX: 0, marginY: 0 }, devW: w, devH: h, scene: buf.gpu, overlay: ov.gpu, atlas: buildAtlas(), palette: paletteTexture(), paletteRow: PaletteRow.color, panPx: 0, shakeX: 0, shakeY: 0, border: false }, px, createMirrorScratch());
  return px;
}

describe('every composite agrees with overlayWins on every (scene role, scene flags, overlay role)', () => {
  const { buf, ov } = comboFrame();
  const expected = precomposite(buf, ov, overlayWins);
  const n = COMBO_COLS * COMBO_ROWS;

  it('the fixture holds every combination once, and both outcomes', () => {
    const seen = new Set<string>();
    let over = 0;
    for (let i = 0; i < n; i++) {
      const { sr, flags, or } = combo(i);
      seen.add(`${sr},${flags},${or}`);
      if (overlayWins(flags, sr, or)) over++;
    }
    expect(seen.size).toBe(ROLE_LIMIT * 16 * ROLE_LIMIT);
    expect(over).toBeGreaterThan(1000);
    expect(over).toBeLessThan(n - 1000);
  });

  it('cells/text.ts forEachTexel (copy, golden planes, plane hashes, annotated frames) visits the winner', () => {
    let bad = 0;
    forEachTexel(buf, ov, 0, COMBO_ROWS, (gpu, _o, c, r) => {
      const { sr, flags, or } = combo(r * COMBO_COLS + c);
      if ((gpu === ov.gpu) !== overlayWins(flags, sr, or)) bad++;
    });
    expect(bad).toBe(0);
  });

  it('copy as text, the golden planes and the annotated text show the winner', () => {
    expect(toClipboardText(buf, ov)).toBe(toClipboardText(expected));
    const got = parseFrame(serializeFrame(buf, { overlay: ov }));
    const want = parseFrame(serializeFrame(expected));
    expect(Buffer.from(got.glyph).equals(Buffer.from(want.glyph))).toBe(true);
    expect(Buffer.from(got.fg).equals(Buffer.from(want.fg))).toBe(true);
    expect(Buffer.from(got.semantic).equals(Buffer.from(want.semantic))).toBe(true);
    expect(annotateFrame(buf, ov).text).toEqual(annotateFrame(expected).text);
  });

  it('the fragment shader’s TS mirror shows the winner, pixel for pixel', () => {
    expect(Buffer.from(mirror(buf, ov)).equals(Buffer.from(mirror(expected, createOverlayBuffer(COMBO_COLS, COMBO_ROWS))))).toBe(true);
  });

  it('the flash checker reads the winner: its luminance, and an identity and surface flag only where the scene shows', () => {
    const fc = createFlashCheck({ palette: 'color' });
    observeFlashFrame(fc, buf, ov);
    const surface = new Set<number>([Role.architecture, Role.door, Role.switch, Role.lift, Role.keyDoor]);
    let bad = 0;
    for (let i = 0; i < n; i++) {
      const { sr, flags, or } = combo(i);
      const top = overlayWins(flags, sr, or);
      const L = top ? cellLuminance(OVER.glyph, OVER.fg, Flag.overlay) : cellLuminance(SCENE.glyph, SCENE.fg, flags);
      const other = top ? cellLuminance(SCENE.glyph, SCENE.fg, flags) : cellLuminance(OVER.glyph, OVER.fg, Flag.overlay);
      expect(Math.abs(L - other)).toBeGreaterThan(0.01); // the layers can be told apart
      const who = !top && ((flags & Flag.actor) !== 0 || sr === Role.outline) ? sr + 1 : 0;
      const surf = !top && (flags & Flag.reverse) === 0 && surface.has(sr) ? 1 : 0;
      if (Math.abs((fc.L[i] ?? -1) - L) > 1e-12 || fc.who[i] !== who || fc.surf[i] !== surf) bad++;
    }
    expect(bad).toBe(0);
  });

  it('control: a frame composited by R5 alone differs, and only where the aim mark covers a body', () => {
    const r5 = precomposite(buf, ov, compositeRule(overActorMasks([])));
    const a = parseFrame(serializeFrame(r5)).semantic;
    const b = parseFrame(serializeFrame(expected)).semantic;
    const differ: string[] = [];
    for (let i = 0; i < n; i++) {
      if (a[i] === b[i]) continue;
      const { sr, flags, or } = combo(i);
      differ.push(`${sr},${flags & Flag.actor},${or}`);
    }
    expect(new Set(differ)).toEqual(new Set([`${Role.creatureBody},${Flag.actor},${Role.aim}`]));
    expect(differ).toHaveLength(8); // the 8 flag sets with the actor bit
  });
});

// ---------------------------------------------------------------------------
// The view's cells

describe('on the aim mark', () => {
  it('a creature body on a mark cell: the mark shows', () => {
    expectMarkOverBody();
  });

  it.each(ACTORS.filter(([, role]) => role !== Role.creatureBody))('%s on a mark cell: it shows', (name, role, ch, flags) => {
    const { buf, ov } = restingView();
    const { c, r } = MARK_CELL;
    writeCell(buf, c, r, glyphOf(ch), 29, role, flags);
    buf.entity[cellIndex(buf.meta.stride, c, r)] = 7;
    expectShown(buf, ov, c, r, 'scene', `${name} under the aim mark`);
  });

  it('a surface, a creature outline, debris and splatter on a mark cell: the mark shows', () => {
    for (const [role, ch] of [[Role.architecture, '#'], [Role.outline, ' '], [Role.debris, ';'], [Role.splatter, ','], [Role.door, '=']] as const) {
      const { buf, ov } = restingView();
      const { c, r } = MARK_CELL;
      writeCell(buf, c, r, glyphOf(ch), 29, role, 0);
      expectShown(buf, ov, c, r, 'overlay', `${ROLE_NAMES[role]} under the aim mark`);
    }
  });
});

describe('on the weapon art', () => {
  it.each(ACTORS)('%s on a weapon cell: it shows', (name, role, ch, flags) => {
    const { buf, ov } = restingView();
    const { c, r } = WEAPON_CELL;
    expect(overlayTexel(ov, c, r).role).toBe(Role.weapon);
    writeCell(buf, c, r, glyphOf(ch), 29, role, flags);
    buf.entity[cellIndex(buf.meta.stride, c, r)] = 7;
    expectShown(buf, ov, c, r, 'scene', `${name} under the weapon`);
  });

  it('a surface on a weapon cell: the weapon shows', () => {
    const { buf, ov } = restingView();
    expectShown(buf, ov, WEAPON_CELL.c, WEAPON_CELL.r, 'overlay', 'floor under the weapon');
  });
});

describe('on the shot trace and impact marks (typeset/shots.ts): R5 holds, every actor shows through them', () => {
  it('a creature body on a trace cell: the body shows, not the trace', () => {
    expectBodyOverTrace();
  });

  it.each(ACTORS)('%s on a trace cell, on the muzzle cell over the weapon, and on either impact cell: it shows', (name, role, ch, flags) => {
    for (const [cell, want] of [[TRACE_CELL, Role.shotTrace], [{ c: 20, r: 8 }, Role.shotTrace], [IMPACT_CELL, Role.shotImpact], [IMPACT_TOP_CELL, Role.shotImpact]] as const) {
      const { buf, ov } = shotView();
      expect(overlayTexel(ov, cell.c, cell.r).role).toBe(want);
      writeCell(buf, cell.c, cell.r, glyphOf(ch), 29, role, flags);
      buf.entity[cellIndex(buf.meta.stride, cell.c, cell.r)] = 7;
      expectShown(buf, ov, cell.c, cell.r, 'scene', `${name} under a shot cell at ${cell.c},${cell.r}`);
    }
  });

  it('a surface, an outline, debris and splatter on a trace or an impact cell: the shot shows', () => {
    for (const cell of [TRACE_CELL, IMPACT_CELL, IMPACT_TOP_CELL]) {
      for (const [role, ch] of [[Role.architecture, '#'], [Role.outline, ' '], [Role.debris, ';'], [Role.splatter, ','], [Role.door, '=']] as const) {
        const { buf, ov } = shotView();
        writeCell(buf, cell.c, cell.r, glyphOf(ch), 29, role, 0);
        expectShown(buf, ov, cell.c, cell.r, 'overlay', `${ROLE_NAMES[role]} under a shot cell at ${cell.c},${cell.r}`);
      }
    }
  });

  it('the rule has no exception for the shot roles: every actor role beats both', () => {
    for (let sr = 0; sr < ROLE_COUNT; sr++) {
      if (!isActorRole(sr)) continue;
      for (const or of [Role.shotTrace, Role.shotImpact]) expect(overlayWins(Flag.actor, sr, or), `${ROLE_NAMES[sr]} under ${ROLE_NAMES[or]}`).toBe(false);
    }
    expect(overlayWins(0, Role.architecture, Role.shotTrace)).toBe(true);
    expect(overlayWins(0, Role.architecture, Role.shotImpact)).toBe(true);
  });
});

describe('the annotated frame’s entities read the scene', () => {
  it('a body under the aim mark is still its entity’s cell, with the entity’s own glyph and role', () => {
    const { buf, ov } = restingView();
    const { c, r } = MARK_CELL;
    // Entity 9: a body whose first cell (row-major) is under the mark; its letter is in the spare column, off the window.
    writeCell(buf, c, r, glyphOf('#'), 29, Role.creatureBody, Flag.actor);
    writeCell(buf, c, r + 1, glyphOf('|'), 29, Role.creatureBody, Flag.actor);
    buf.entity[cellIndex(buf.meta.stride, c, r)] = 9;
    buf.entity[cellIndex(buf.meta.stride, c, r + 1)] = 9;
    const a = annotateFrame(buf, ov);
    expect(a.text[r]?.[c]).toBe('_');
    expect(a.entities).toEqual([{ id: 9, role: 'creatureBody', glyph: '#', case: 'none', cells: [[c, r], [c, r + 1]], fg: '7.1' }]);
  });
});
