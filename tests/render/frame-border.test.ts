// The frame border (R15's margins turn red for a moment when the player is
// hit; plan task 2.6's damage ring, revised before Stage 2 at the user's
// request): while it shows, the fragment shader's mirror (render/frag-mirror.ts,
// MirrorInput.border) gives BORDER_FG, hurt's dark red, in the frame's palette
// row to every pixel of the letterbox and of the grid's outer BORDER_FONT_PX
// font px (render/pixel-map.ts inBorder) that it would leave black: a
// letterbox pixel, a row the shake exposes, a cell pixel that is neither ink
// nor reverse video. Nothing else changes, so its flash proof is per pixel
// (R14): it lifts a black pixel by less than a flash's step and never touches
// ink. tests/gl/frame-border.browser.test.ts holds the real shader to this
// mirror, byte for byte.
//
// - The rule, on every pixel of a frame drawn with the border on against the
//   same frame with it off (the region is computed here from the layout alone,
//   not by inBorder): a pixel that changes is in the region, black without the
//   border and exactly palette[row][BORDER_FG] with it; every black pixel of the
//   region changes; ink, reverse-video grounds and every pixel outside the
//   region keep their bytes. Frames: Session frames at scales 2 and 3 with even
//   and odd letterbox margins, stress-arena at tick 31 (a hit) at
//   pixel4a-portrait, the door view at every layout preset and in a larger
//   stage (?layout='s letterbox), and an edge fixture (edge marks in column 0
//   and cols − 1, warnings in column 0 and in two corners, glyphs in every edge
//   cell, weapon art on the bottom row), still and under a shake that exposes
//   the top and the bottom rows.
// - The band is BORDER_FONT_PX·s device px on each edge at s 1, 2, 3, 4 and 25,
//   and the letterbox is painted whole at even and odd margins.
// - Per palette row (colour, mono, the deutan, protan and tritan presets, and
//   ?cvd=p|d|t): every changed pixel has Y ≤ 0.095 and a red ratio under 0.75.
//   The visibility bar's testable half: at least 2.5:1 against black in the
//   colour, mono and preset rows, and at least 3 CSS px wide in the grid
//   (BORDER_FONT_PX·s / dpr) at every layout preset.
// - Negative controls: the rule catches a band painted over ink, a band that
//   skips the letterbox, and an inverted band condition.

import { describe, expect, it } from 'vitest';
import { createCellBuffer, createOverlayBuffer, Flag, writeCell, writeOverlayCell, type ReadonlyU8 } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { LAYOUT_PRESET_IDS, LAYOUT_PRESETS, presetLayout } from '../../src/core/layout/presets.ts';
import { placeLayout, solveLayout, type Layout } from '../../src/core/layout/solve.ts';
import { createMirrorScratch, renderMirror, shadePixel } from '../../src/core/render/frag-mirror.ts';
import { BORDER_FG as SHADER_BORDER_FG, buildAtlas, glslDefines, PAL_W, PaletteRow } from '../../src/core/render/gpu-layout.ts';
import { BORDER_FONT_PX, inBorder, panPxFor } from '../../src/core/render/pixel-map.ts';
import { runReplay } from '../../src/core/replay/run.ts';
import type { Session } from '../../src/core/session.ts';
import { EDGE_MARK_FG, EDGE_MARK_FLAGS, EDGE_MARK_LEFT, EDGE_MARK_RIGHT } from '../../src/core/typeset/edge-mark.ts';
import { cvdRow, paletteRowFor, paletteTexture, type CvdKind, type ThreatPresetName } from '../../src/core/typeset/palette.ts';
import { BORDER_FG, HURT_FG0, SIGNAL_WHITE } from '../../src/core/typeset/palette.gen.ts';
import { HURT_BORDER_SHADE } from '../../src/core/typeset/palette.spec.ts';
import { WEAPON_FLAGS } from '../../src/core/typeset/weapon.ts';
import { bytesToLinear, contrastOnBlack, luminance, redRatio } from '../../tools/lib/color.ts';
import { level, replay, REPLAY_TIMEOUT_MS } from '../determinism/shared.ts';

/** The band's width in font px, as the user approved it (#813939, 3 font px; a phone that fails the playtest takes 6). */
const BAND_FONT_PX = 3;
/** The border's luminance cap: under the flash step, so a black pixel lifted to it never makes a transition (R14). */
const MAX_Y = 0.095;
/** Under the palette's RED_HOT: never a saturated red. */
const MAX_RED = 0.75;
/** The visibility bar: against black in the colour, mono and preset rows, and in CSS px at every preset. */
const MIN_CONTRAST = 2.5;
const MIN_CSS_PX = 3;

const ATLAS = buildAtlas();
const COLOUR = paletteTexture();
const LEVEL = level('typesetter-test');
const scratch = createMirrorScratch();
const g = (ch: string): number => ch.charCodeAt(0) - 0x20;

/** A frame to draw: a layout, its two layers and the shader's offsets. */
interface Frame {
  readonly name: string;
  readonly L: Layout;
  readonly scene: ReadonlyU8;
  readonly overlay: ReadonlyU8;
  readonly panPx: number;
  readonly shakeX: number;
  readonly shakeY: number;
}

/** One palette row as a frame is drawn with it. */
interface Row {
  readonly name: string;
  readonly palette: ReadonlyU8;
  readonly row: number;
}
const COLOUR_ROW: Row = { name: 'colour', palette: COLOUR, row: PaletteRow.color };

function draw(fr: Frame, border: boolean, r: Row = COLOUR_ROW): Uint8Array {
  const out = new Uint8Array(fr.L.devW * fr.L.devH * 4).fill(0x5a);
  const { L } = fr;
  renderMirror({ grid: L, devW: L.devW, devH: L.devH, scene: fr.scene, overlay: fr.overlay, atlas: ATLAS, palette: r.palette, paletteRow: r.row, panPx: fr.panPx, shakeX: fr.shakeX, shakeY: fr.shakeY, border }, out, scratch);
  return out;
}

/** The grid of `base` letterboxed by margins (mx, my), `extra` px more on the right and bottom (an odd remainder). */
const withMargin = (base: Layout, mx: number, my: number, extra: number): Layout => placeLayout(base, base.cols * base.cellW + 2 * mx + extra, base.rows * base.cellH + 2 * my + extra);

/** A cols × rows grid at scale s with margins (mx, my) and `extra` px more on the right and bottom. */
function gridAt(s: number, cols: number, rows: number, mx: number, my: number, extra = 0): Layout {
  const L = { ...placeLayout(solveLayout({ devW: 1, devH: 1 }), cols * 6 * s + 2 * mx + extra, rows * 12 * s + 2 * my + extra), s, cellW: 6 * s, cellH: 12 * s, cols, rows, marginX: mx, marginY: my } satisfies Layout;
  return L;
}

/** The Session's current frame at layout L (re-rendered there), its layers copied. */
function sessionFrame(name: string, s: Session, L: Layout): Frame {
  s.setLayout(L);
  const cells = s.frame('cells');
  return { name, L, scene: cells.gpu.slice(), overlay: s.overlay.gpu.slice(), panPx: panPxFor(cells.meta.frac, L.cellW), shakeX: 0, shakeY: 0 };
}

/** Layers with nothing drawn: every grid pixel black. */
function emptyFrame(name: string, L: Layout): Frame {
  return { name, L, scene: createCellBuffer({ cols: L.cols, rows: L.rows }).gpu, overlay: createOverlayBuffer(L.cols, L.rows).gpu, panPx: 0, shakeX: 0, shakeY: 0 };
}

/** Where the border may paint, from the layout alone: the letterbox, or within BAND_FONT_PX·s px of the grid's edge. */
function region(L: Layout, x: number, y: number): 'letterbox' | 'band' | null {
  const gx = x - L.marginX;
  const gy = y - L.marginY;
  const w = L.cols * L.cellW;
  const h = L.rows * L.cellH;
  if (gx < 0 || gy < 0 || gx >= w || gy >= h) return 'letterbox';
  const b = BAND_FONT_PX * L.s;
  return gx < b || gy < b || gx >= w - b || gy >= h - b ? 'band' : null;
}

/** The border's bytes in a row: palette[row][BORDER_FG]. */
const borderRgb = (r: Row): [number, number, number] => {
  const p = (r.row * PAL_W + BORDER_FG) * 4;
  return [r.palette[p] ?? -1, r.palette[p + 1] ?? -1, r.palette[p + 2] ?? -1];
};

type Break = 'outside' | 'ink' | 'colour' | 'missed letterbox' | 'missed band' | 'alpha';

interface Verdict {
  /** Pixels the border changed. */
  readonly changed: number;
  /** Pixels of the region that are black with the border off. */
  readonly blackInRegion: number;
  /** Per kind of break: how many pixels, and the first. */
  readonly broken: Partial<Record<Break, { n: number; first: string }>>;
}

/**
 * The rule, on every pixel of `on` (the border shown) against `off`: a change is in the region, from black, to exactly
 * the border's bytes; every black pixel of the region changes; every pixel stays opaque.
 */
function judge(fr: Frame, off: Uint8Array, on: Uint8Array, r: Row = COLOUR_ROW): Verdict {
  const { L } = fr;
  const [R, G, B] = borderRgb(r);
  const broken: Partial<Record<Break, { n: number; first: string }>> = {};
  const flag = (k: Break, x: number, y: number, i: number): void => {
    const b = broken[k];
    if (b === undefined) broken[k] = { n: 1, first: `(${x}, ${y}): off [${off.subarray(i, i + 4).join(', ')}], on [${on.subarray(i, i + 4).join(', ')}]` };
    else b.n++;
  };
  // region(), inlined: the grid spans [x0, x1) × [y0, y1), the band b px inside its edges.
  const x0 = L.marginX;
  const y0 = L.marginY;
  const x1 = x0 + L.cols * L.cellW;
  const y1 = y0 + L.rows * L.cellH;
  const b = BAND_FONT_PX * L.s;
  let changed = 0;
  let blackInRegion = 0;
  for (let y = 0; y < L.devH; y++) {
    const rowOut = y < y0 || y >= y1;
    const rowBand = y < y0 + b || y >= y1 - b;
    for (let x = 0; x < L.devW; x++) {
      const i = (y * L.devW + x) * 4;
      const letterbox = rowOut || x < x0 || x >= x1;
      const inRegion = letterbox || rowBand || x < x0 + b || x >= x1 - b;
      const black = off[i] === 0 && off[i + 1] === 0 && off[i + 2] === 0;
      if (inRegion && black) blackInRegion++;
      if (on[i + 3] !== 255 || off[i + 3] !== 255) flag('alpha', x, y, i);
      if (off[i] !== on[i] || off[i + 1] !== on[i + 1] || off[i + 2] !== on[i + 2]) {
        changed++;
        if (!inRegion) flag('outside', x, y, i);
        else if (!black) flag('ink', x, y, i);
        else if (on[i] !== R || on[i + 1] !== G || on[i + 2] !== B) flag('colour', x, y, i);
      } else if (inRegion && black) flag(letterbox ? 'missed letterbox' : 'missed band', x, y, i);
    }
  }
  return { changed, blackInRegion, broken };
}

/** Draws `fr` with the border off and on, and holds the pair to the rule; the band must change something. */
function expectRule(fr: Frame, r: Row = COLOUR_ROW): Verdict {
  const v = judge(fr, draw(fr, false, r), draw(fr, true, r), r);
  expect(v.broken, `${fr.name} (${r.name}): the rule's breaks`).toEqual({});
  expect(v.changed, `${fr.name} (${r.name}): every black pixel of the region, and only those, changed`).toBe(v.blackInRegion);
  expect(v.changed, `${fr.name} (${r.name}): the band shows`).toBeGreaterThan(0);
  return v;
}

// Portrait, 50 × 26 cells: 600 × 624 device px at 2×, 900 × 936 at 3× (tests/gl/sink.browser.test.ts's grids).
const GRIDS: readonly Layout[] = [solveLayout({ devW: 600, devH: 624 }), solveLayout({ devW: 900, devH: 936 })];
const MARGINS = [
  ['even', 2, 4, 0],
  ['odd', 3, 5, 1],
] as const;
/** The start view, mid-turn (a sub-cell pan) and the view through the open door. */
const FRAMES = [
  ['door-use', 0],
  ['turn-sweep', 100],
  ['door-use', 205],
] as const;

const atTick = (name: string, tick: number): Session => runReplay(replay(name), level(replay(name).header.level), { to: tick }).session;

describe('the constants: BORDER_FONT_PX and BORDER_FG, one source for the shader and its mirror', () => {
  it('BORDER_FONT_PX is 3 font px; BORDER_FG is hurt’s border shade, fg 36, the same entry in gpu-layout.ts as in the palette', () => {
    expect(BORDER_FONT_PX).toBe(BAND_FONT_PX);
    expect(BORDER_FG).toBe(HURT_FG0 + HURT_BORDER_SHADE);
    expect(BORDER_FG).toBe(36);
    expect(SHADER_BORDER_FG).toBe(BORDER_FG);
  });

  it('both reach the shader prelude as #defines', () => {
    const defs = glslDefines();
    expect(defs).toContain(`#define BORDER_FG ${BORDER_FG}\n`);
    expect(defs).toContain(`#define BORDER_FONT_PX ${BORDER_FONT_PX}\n`);
  });

  it('inBorder is the region: the letterbox and the grid’s outer BORDER_FONT_PX·s px, on every pixel at s 1–4 and margins 0, even and odd', () => {
    const wrong: string[] = [];
    for (const s of [1, 2, 3, 4]) {
      for (const [mx, my, extra] of [[0, 0, 0], [2, 4, 0], [3, 5, 1]] as const) {
        const L = gridAt(s, 5, 3, mx, my, extra);
        for (let y = 0; y < L.devH; y++) for (let x = 0; x < L.devW; x++) if (inBorder(L, x, y) !== (region(L, x, y) !== null)) wrong.push(`s ${s} margins ${mx},${my}+${extra}: (${x}, ${y})`);
      }
    }
    expect(wrong.slice(0, 5), `${wrong.length} pixels`).toEqual([]);
  });
});

describe('the rule: the border paints only black pixels of the band and the letterbox, in the frame’s palette row', () => {
  for (const base of GRIDS) {
    for (const [replayName, tick] of FRAMES) {
      it(`${replayName}@${tick} at ${base.s}×, even and odd margins`, () => {
        const s = atTick(replayName, tick);
        for (const [parity, mx, my, extra] of MARGINS) {
          const L = withMargin(base, mx, my, extra);
          expect([L.marginX, L.marginY, L.devW - L.marginX - L.cols * L.cellW]).toEqual([mx, my, mx + extra]);
          expectRule(sessionFrame(`${replayName}@${tick} s${base.s} ${parity}`, s, L));
        }
      }, REPLAY_TIMEOUT_MS);
    }
  }

  it('stress-arena at tick 31 at pixel4a-portrait (s 3, no letterbox), on a tick the border shows', () => {
    const s = atTick('stress-arena', 31);
    expect([s.tick, s.hurtBorder, s.layoutName]).toEqual([31, true, 'pixel4a-portrait']);
    const L = s.layout;
    const v = expectRule(sessionFrame('stress-arena@31', s, L));
    // The band is all of the region here: 1080 × 2340 less 1062 × 2322.
    const band = L.devW * L.devH - (L.devW - 2 * BAND_FONT_PX * L.s) * (L.devH - 2 * BAND_FONT_PX * L.s);
    expect([L.marginX, L.marginY, band]).toEqual([0, 0, 61_236]);
    // Most of the band is black (walls and floor are dim, most of a cell is not ink).
    expect(v.changed).toBeGreaterThan(band / 2);
    expect(v.changed).toBeLessThan(band);
  }, REPLAY_TIMEOUT_MS);

  it('the door view at every layout preset (its own letterbox), and a preset in a larger stage (?layout=)', () => {
    const s = atTick('door-use', 205);
    for (const id of LAYOUT_PRESET_IDS) {
      const L = presetLayout(id);
      if (L === undefined) throw new Error(id);
      expectRule(sessionFrame(`door-use@205 at ${id}`, s, L));
    }
    const placed = placeLayout(presetLayout('pixel4a-landscape') ?? GRIDS[0]!, 2340 + 2 * 40 + 1, 1080 + 2 * 25 + 1);
    expect([placed.marginX, placed.marginY]).toEqual([40, 25]);
    expectRule(sessionFrame('door-use@205 at pixel4a-landscape in a larger stage', s, placed));
  }, 3 * REPLAY_TIMEOUT_MS);
});

describe('the edges: what sits in the band keeps its pixels', () => {
  const cols = 9;
  const rows = 5;
  const L = gridAt(2, cols, rows, 3, 2, 1);
  const scene = createCellBuffer({ cols, rows, frac: 0 });
  const overlay = createOverlayBuffer(cols, rows);
  // Glyphs in every edge cell, the spares too.
  for (let c = -1; c <= cols; c++) {
    writeCell(scene, c, 0, g('#'), 5, Role.architecture, 0);
    writeCell(scene, c, rows - 1, g('%'), 9, Role.architecture, 0);
  }
  for (let r = 1; r < rows - 1; r++) {
    writeCell(scene, -1, r, g('|'), 13, Role.architecture, 0);
    writeCell(scene, 0, r, g('/'), 17, Role.architecture, 0);
    writeCell(scene, cols - 1, r, g('\\'), 21, Role.architecture, 0);
    writeCell(scene, cols, r, g('|'), 13, Role.architecture, 0);
  }
  // Warnings (reverse video, a white ground): in column 0 and in two corners.
  for (const [c, r] of [[0, 2], [0, 0], [cols - 1, rows - 1]] as const) writeCell(scene, c, r, g('M'), 29, Role.creatureLetter, Flag.reverse | Flag.actor);
  // The edge marks, `<` in column 0 and `>` in column cols − 1, over the scene.
  writeOverlayCell(overlay, 0, 1, EDGE_MARK_LEFT, EDGE_MARK_FG, Role.marker, EDGE_MARK_FLAGS);
  writeOverlayCell(overlay, cols - 1, 2, EDGE_MARK_RIGHT, EDGE_MARK_FG, Role.marker, EDGE_MARK_FLAGS);
  // Weapon art on the bottom row: `_` (ink on font row 9, in the band) and opaque blanks.
  for (let c = 2; c < cols - 2; c++) writeOverlayCell(overlay, c, rows - 1, c % 2 === 0 ? g('_') : g(' '), 4, Role.weapon, WEAPON_FLAGS);
  const still: Frame = { name: 'edges', L, scene: scene.gpu, overlay: overlay.gpu, panPx: 0, shakeX: 0, shakeY: 0 };

  it('the rule holds, still, panned, and under a shake that exposes the top row, the bottom row or part of one', () => {
    expectRule(still);
    expectRule({ ...still, name: 'edges, panned', panPx: 7 });
    expectRule({ ...still, name: 'edges, the top row exposed', shakeY: -L.cellH });
    expectRule({ ...still, name: 'edges, the bottom row exposed', shakeY: L.cellH });
    expectRule({ ...still, name: 'edges, a partial shake', panPx: 5, shakeX: -3, shakeY: 13 });
  });

  it('a warning in column 0 and in the corners keeps its white ground; the edge marks and the weapon’s bottom row keep their ink', () => {
    const off = draw(still, false);
    const on = draw(still, true);
    const rgbAt = (px: Uint8Array, x: number, y: number): string => [...px.subarray((y * L.devW + x) * 4, (y * L.devW + x) * 4 + 3)].join();
    const rgbOf = (fg: number): string => [...COLOUR.subarray(fg * 4, fg * 4 + 3)].join();
    const red = borderRgb(COLOUR_ROW).join();
    /** Cell (c, r)'s pixels in the band, by what the border-off frame shows there: black, its ink fg, the white ground, and how many keep their bytes. */
    const inBand = (c: number, r: number, inkFg: number): { black: number; ink: number; white: number; kept: number; red: number } => {
      const n = { black: 0, ink: 0, white: 0, kept: 0, red: 0 };
      for (let y = 0; y < L.cellH; y++) {
        for (let x = 0; x < L.cellW; x++) {
          const X = L.marginX + c * L.cellW + x;
          const Y = L.marginY + r * L.cellH + y;
          if (region(L, X, Y) !== 'band') continue;
          const was = rgbAt(off, X, Y);
          const now = rgbAt(on, X, Y);
          if (was === '0,0,0') n.black++;
          else if (was === rgbOf(inkFg)) n.ink++;
          else if (was === rgbOf(SIGNAL_WHITE)) n.white++;
          if (now === was) n.kept++;
          if (now === red) n.red++;
        }
      }
      return n;
    };
    // A warning: a reverse cell has no black pixel, so all of it in the band, its white ground and its ink, is kept.
    for (const [c, r] of [[0, 2], [0, 0], [cols - 1, rows - 1]] as const) {
      const w = inBand(c, r, 29);
      expect(w.white, `the warning at (${c}, ${r}) has its ground in the band`).toBeGreaterThan(0);
      expect(w.ink, `the warning at (${c}, ${r}) has ink in the band`).toBeGreaterThan(0);
      expect([w.black, w.red, w.kept], `the warning at (${c}, ${r}) keeps every band pixel`).toEqual([0, 0, w.white + w.ink]);
    }
    // The edge marks (their ink is the marker's brightest shade, white): kept in the band; their black pixels there turn red.
    expect(EDGE_MARK_FG).toBe(SIGNAL_WHITE);
    for (const [c, r] of [[0, 1], [cols - 1, 2]] as const) {
      const w = inBand(c, r, EDGE_MARK_FG);
      expect(w.ink, `the edge mark at (${c}, ${r}) has ink in the band`).toBeGreaterThan(0);
      expect([w.kept, w.red], `the edge mark at (${c}, ${r}) keeps its ink, and its black pixels in the band turn red`).toEqual([w.ink, w.black]);
    }
    expect(rgbOf(EDGE_MARK_FG)).not.toBe(red);
    // The weapon's bottom row: its `_` in the band is kept, and its blanks take the border there.
    for (let c = 2; c < cols - 2; c++) {
      const w = inBand(c, rows - 1, 4);
      if (c % 2 === 0) expect([w.ink > 0, w.kept, w.red], `the weapon's '_' at column ${c}`).toEqual([true, w.ink, w.black]);
      else expect([w.ink, w.red], `the weapon's blank at column ${c}: all of it in the band turns red`).toEqual([0, w.black]);
    }
  });
});

describe('the band’s width and the letterbox', () => {
  it.each([1, 2, 3, 4, 25])('at s %i the band is BORDER_FONT_PX·s px on each edge of the grid, the rest of an empty grid black', (s) => {
    const L = gridAt(s, 5, 3, 1, 2, 1);
    const fr = emptyFrame(`empty at s ${s}`, L);
    expectRule(fr);
    const on = draw(fr, true);
    const red = borderRgb(COLOUR_ROW).join();
    const isRed = (x: number, y: number): boolean => [...on.subarray((y * L.devW + x) * 4, (y * L.devW + x) * 4 + 3)].join() === red;
    const run = (x0: number, y0: number, dx: number, dy: number, n: number): number => {
      let k = 0;
      while (k < n && isRed(x0 + k * dx, y0 + k * dy)) k++;
      return k;
    };
    const w = L.cols * L.cellW;
    const h = L.rows * L.cellH;
    const midY = L.marginY + (h >> 1);
    const midX = L.marginX + (w >> 1);
    const runs = {
      left: run(L.marginX, midY, 1, 0, w),
      right: run(L.marginX + w - 1, midY, -1, 0, w),
      top: run(midX, L.marginY, 0, 1, h),
      bottom: run(midX, L.marginY + h - 1, 0, -1, h),
    };
    const b = BAND_FONT_PX * s;
    expect(runs).toEqual({ left: b, right: b, top: b, bottom: b });
  }, REPLAY_TIMEOUT_MS);

  it('the letterbox is painted whole at even and odd margins (the odd one a pixel wider on the right and the bottom)', () => {
    for (const [parity, mx, my, extra] of MARGINS) {
      const L = withMargin(GRIDS[0]!, mx, my, extra);
      const fr = emptyFrame(`empty, ${parity} margins`, L);
      const off = draw(fr, false);
      const on = draw(fr, true);
      const red = borderRgb(COLOUR_ROW).join();
      let letterbox = 0;
      let painted = 0;
      for (let y = 0; y < L.devH; y++) {
        for (let x = 0; x < L.devW; x++) {
          if (region(L, x, y) !== 'letterbox') continue;
          const i = (y * L.devW + x) * 4;
          letterbox++;
          expect([...off.subarray(i, i + 3)].join(), `${parity}: (${x}, ${y}) off`).toBe('0,0,0');
          if ([...on.subarray(i, i + 3)].join() === red) painted++;
        }
      }
      const expected = L.devW * L.devH - L.cols * L.cellW * L.rows * L.cellH;
      expect([letterbox, painted], parity).toEqual([expected, expected]);
      expect(expected).toBe(L.devW * (my + my + extra) + L.rows * L.cellH * (mx + mx + extra));
    }
  }, REPLAY_TIMEOUT_MS);
});

describe('the border’s colour in every palette row, and the visibility bar', () => {
  const ROWS: readonly { readonly name: string; readonly preset: ThreatPresetName; readonly cvd: CvdKind | null; readonly mono: boolean }[] = [
    { name: 'colour', preset: 'default', cvd: null, mono: false },
    { name: 'mono', preset: 'default', cvd: null, mono: true },
    { name: 'deutan preset', preset: 'deutan', cvd: null, mono: false },
    { name: 'protan preset', preset: 'protan', cvd: null, mono: false },
    { name: 'tritan preset', preset: 'tritan', cvd: null, mono: false },
    { name: '?cvd=p', preset: 'default', cvd: 'p', mono: false },
    { name: '?cvd=d', preset: 'default', cvd: 'd', mono: false },
    { name: '?cvd=t', preset: 'default', cvd: 't', mono: false },
  ];
  const s = atTick('door-use', 205);
  const fr = sessionFrame('door-use@205 s2 odd', s, withMargin(GRIDS[0]!, 3, 5, 1));

  it.each(ROWS)('$name: the rule holds, and every changed pixel has Y ≤ 0.095 and a red ratio under 0.75; outside the ?cvd= views, at least 2.5:1 against black', (o) => {
    const r: Row = { name: o.name, palette: paletteTexture(o.preset, o.cvd === null ? null : cvdRow(o.cvd)), row: paletteRowFor({ mono: o.mono, threatPreset: o.preset, cvd: o.cvd }) };
    const off = draw(fr, false, r);
    const on = draw(fr, true, r);
    expect(judge(fr, off, on, r).broken).toEqual({});
    const seen = new Set<string>();
    for (let i = 0; i < on.length; i += 4) if (on[i] !== off[i] || on[i + 1] !== off[i + 1] || on[i + 2] !== off[i + 2]) seen.add(`${on[i]},${on[i + 1]},${on[i + 2]}`);
    expect([...seen], 'one colour: the row’s BORDER_FG').toEqual([borderRgb(r).join()]);
    const lin = bytesToLinear(...borderRgb(r));
    const Y = luminance(lin);
    expect(Y, `${o.name}: Y`).toBeLessThanOrEqual(MAX_Y);
    expect(redRatio(lin), `${o.name}: R/(R+G+B)`).toBeLessThan(MAX_RED);
    if (o.cvd === null) expect(contrastOnBlack(Y), `${o.name}: contrast against black`).toBeGreaterThanOrEqual(MIN_CONTRAST);
  }, REPLAY_TIMEOUT_MS);

  it('at every layout preset the band is at least 3 CSS px wide in the grid (BORDER_FONT_PX·s / dpr), and each edge’s red runs from the canvas edge through the letterbox', () => {
    const widths: string[] = [];
    const px = new Uint8Array(4);
    const red = borderRgb(COLOUR_ROW).join();
    for (const id of LAYOUT_PRESET_IDS) {
      const L = presetLayout(id);
      const dpr = LAYOUT_PRESETS[id]?.dpr;
      if (L === undefined || dpr === undefined) throw new Error(id);
      // The mirror's pixels along the grid's middle row and column only (an empty frame: nothing in the band is ink).
      const fr = emptyFrame(id, L);
      const f = { grid: L, devW: L.devW, devH: L.devH, scene: fr.scene, overlay: fr.overlay, atlas: ATLAS, palette: COLOUR, paletteRow: PaletteRow.color, panPx: 0, shakeX: 0, shakeY: 0, border: true };
      const isRed = (x: number, y: number): boolean => {
        shadePixel(f, x, y, scratch, px, 0);
        return [...px.subarray(0, 3)].join() === red;
      };
      const run = (x0: number, y0: number, dx: number, dy: number, n: number): number => {
        let k = 0;
        while (k < n && isRed(x0 + k * dx, y0 + k * dy)) k++;
        return k;
      };
      const right = L.devW - L.marginX - L.cols * L.cellW;
      const bottom = L.devH - L.marginY - L.rows * L.cellH;
      const midY = L.marginY + ((L.rows * L.cellH) >> 1);
      const midX = L.marginX + ((L.cols * L.cellW) >> 1);
      const b = BAND_FONT_PX * L.s;
      expect(
        { left: run(0, midY, 1, 0, L.devW), right: run(L.devW - 1, midY, -1, 0, L.devW), top: run(midX, 0, 0, 1, L.devH), bottom: run(midX, L.devH - 1, 0, -1, L.devH) },
        id,
      ).toEqual({ left: L.marginX + b, right: right + b, top: L.marginY + b, bottom: bottom + b });
      expect(b / dpr, `${id}: the band in the grid, CSS px`).toBeGreaterThanOrEqual(MIN_CSS_PX);
      widths.push(`${id} ${(b / dpr).toFixed(2)}`);
    }
    expect(widths).toHaveLength(LAYOUT_PRESET_IDS.length);
  }, REPLAY_TIMEOUT_MS);
});

describe('negative controls: the rule catches each broken band', () => {
  const s = atTick('door-use', 205);
  const fr = sessionFrame('door-use@205 s2 odd', s, withMargin(GRIDS[0]!, 3, 5, 1));
  const off = draw(fr, false);
  const on = draw(fr, true);
  const red = borderRgb(COLOUR_ROW);
  const paint = (px: Uint8Array, i: number, rgb: readonly number[]): void => {
    px[i] = rgb[0] ?? 0;
    px[i + 1] = rgb[1] ?? 0;
    px[i + 2] = rgb[2] ?? 0;
  };
  /** A copy of `from` with `f` applied to each pixel whose region is `where`. */
  function mutant(from: Uint8Array, pick: (where: ReturnType<typeof region>, black: boolean) => readonly number[] | null): Uint8Array {
    const px = from.slice();
    for (let y = 0; y < fr.L.devH; y++) {
      for (let x = 0; x < fr.L.devW; x++) {
        const i = (y * fr.L.devW + x) * 4;
        const rgb = pick(region(fr.L, x, y), off[i] === 0 && off[i + 1] === 0 && off[i + 2] === 0);
        if (rgb !== null) paint(px, i, rgb);
      }
    }
    return px;
  }

  it('the real pair passes', () => {
    expect(judge(fr, off, on).broken).toEqual({});
  });

  it('a band painted over ink fails the ink rule', () => {
    const v = judge(fr, off, mutant(on, (where) => (where === null ? null : red)));
    expect(v.broken.ink?.n ?? 0).toBeGreaterThan(0);
  });

  it('a band that skips the letterbox fails the letterbox case, and only it', () => {
    const v = judge(fr, off, mutant(on, (where) => (where === 'letterbox' ? [0, 0, 0] : null)));
    expect(Object.keys(v.broken)).toEqual(['missed letterbox']);
  });

  it('an inverted band condition (black pixels outside the region painted, the region left black) fails', () => {
    const v = judge(fr, off, mutant(off, (where, black) => (where === null && black ? red : null)));
    expect(v.broken.outside?.n ?? 0).toBeGreaterThan(0);
    expect((v.broken['missed band']?.n ?? 0) + (v.broken['missed letterbox']?.n ?? 0)).toBeGreaterThan(0);
  });
});
