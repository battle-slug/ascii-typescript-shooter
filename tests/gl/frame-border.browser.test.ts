// The frame border in the real fragment shader (web/gl/shader.ts uBorder;
// R15's margins turn red for a moment on a player hit), in Chromium and
// WebKit, against its mirror (render/frag-mirror.ts MirrorInput.border) at
// zero tolerance; tests/render/frame-border.test.ts holds the mirror to the
// rule (BORDER_FG on the black pixels of the letterbox and the grid's outer
// BORDER_FONT_PX font px, nothing else).
//
// - renderAndRead (RenderShot.border) with the border on and off, in every
//   palette row of the test palette (a distinct colour per row and entry, so
//   a wrong row or entry shows), at even and odd letterbox margins: Session
//   frames at scales 2 and 3 at their own pan and at the last pan step; the
//   composite fixtures (shake that exposes the top and the bottom rows,
//   reverse video, clamped glyphs); an edge fixture (edge marks in column 0
//   and cols − 1, warnings in column 0 and two corners, weapon art on the
//   bottom row) at scales 1 to 4 and 12; and a preset in a larger stage
//   (?layout='s letterbox). The Session frames carry their map in the view's
//   lower-right corner (render/map-plate.ts), uploaded and mirrored, so the
//   band is held to its rule over the map's square too; the fixtures have none.
// - setBorder: draw() shows it on every draw until it is set off (the
//   drawing buffer read in the draw's task); renderAndRead's own border leaves
//   it as it was; it is kept across a context loss and restore, set before the
//   loss or while lost; a fresh renderer, as a replaced canvas gets one,
//   draws without it until it is set (main.ts sets it on every upload).

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCellBuffer, createOverlayBuffer, Flag, writeCell, writeOverlayCell, type ReadonlyU8 } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { FONT_GLYPHS } from '../../src/core/font/glyphs.gen.ts';
import { presetLayout } from '../../src/core/layout/presets.ts';
import { placeLayout, solveLayout, type Layout } from '../../src/core/layout/solve.ts';
import { createMirrorScratch, renderMirror } from '../../src/core/render/frag-mirror.ts';
import { buildAtlas, PaletteRow } from '../../src/core/render/gpu-layout.ts';
import { panPxFor } from '../../src/core/render/pixel-map.ts';
import { runReplay } from '../../src/core/replay/run.ts';
import type { Session } from '../../src/core/session.ts';
import { EDGE_MARK_FG, EDGE_MARK_FLAGS, EDGE_MARK_LEFT, EDGE_MARK_RIGHT } from '../../src/core/typeset/edge-mark.ts';
import { WEAPON_FLAGS } from '../../src/core/typeset/weapon.ts';
import type { RenderShot } from '../../src/web/gl/renderer.ts';
import { level, replay } from '../determinism/shared.ts';
import { createRig, pixelMismatch, readDrawingBuffer, testPalette, type GlRig } from './util.ts';

const ATLAS = buildAtlas();
const PALETTE = testPalette();
const ROWS = [PaletteRow.color, PaletteRow.mono, PaletteRow.threat, PaletteRow.cvd] as const;
const g = (ch: string): number => ch.charCodeAt(0) - 0x20;
const scratch = createMirrorScratch();

/** Layers, a map and a layout to draw. */
interface Frame {
  readonly L: Layout;
  readonly scene: ReadonlyU8;
  readonly overlay: ReadonlyU8;
  /** The map's plate (Session.map.plate's bytes and side; size 0: none). */
  readonly map: { readonly px: ReadonlyU8; readonly size: number };
  /** The frame's sub-cell pan (FrameMeta.frac), and its pan in device px. */
  readonly frac: number;
  readonly panPx: number;
}

let rig: GlRig;
beforeAll(() => {
  rig = createRig(PALETTE);
});
afterAll(() => rig.renderer.dispose());

/** No map: the fixtures'. */
const NO_MAP = { px: new Uint8Array(0), size: 0 };

/** The mirror's pixels for `f` drawn with `shot`. */
function mirrorOf(f: Frame, shot: RenderShot): Uint8Array {
  const out = new Uint8Array(f.L.devW * f.L.devH * 4);
  renderMirror({ grid: f.L, devW: f.L.devW, devH: f.L.devH, scene: f.scene, overlay: f.overlay, atlas: ATLAS, palette: PALETTE, paletteRow: shot.palRow, panPx: shot.panPx, shakeX: shot.shakeX, shakeY: shot.shakeY, border: shot.border, map: f.map }, out, scratch);
  return out;
}

/** Uploads `f` to the rig (a layout each time, as a layout change does). */
function present(f: Frame): void {
  rig.renderer.setLayout(f.L);
  rig.renderer.upload(f.scene, f.overlay, f.map);
}

/** Shader against mirror for one shot through renderAndRead; null when equal byte for byte. */
async function compare(name: string, f: Frame, shot: RenderShot): Promise<string | null> {
  const shader = new Uint8Array(f.L.devW * f.L.devH * 4).fill(0x5a);
  expect(rig.renderer.renderAndRead(shot, shader), `${name}: renderAndRead`).toBe(true);
  return pixelMismatch(name, f.L.devW, f.L.devH, mirrorOf(f, shot), shader);
}

/** How many pixels two buffers differ in. */
function differ(a: Uint8Array, b: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) n++;
  return n;
}

/** The grid of `base` letterboxed by margins (mx, my), `extra` px more on the right and bottom. */
const withMargin = (base: Layout, mx: number, my: number, extra: number): Layout => placeLayout(base, base.cols * base.cellW + 2 * mx + extra, base.rows * base.cellH + 2 * my + extra);

/** A cols × rows grid at scale s with margins (mx, my) and `extra` px more on the right and bottom. */
const gridAt = (s: number, cols: number, rows: number, mx: number, my: number, extra = 0): Layout =>
  ({ ...placeLayout(solveLayout({ devW: 1, devH: 1 }), cols * 6 * s + 2 * mx + extra, rows * 12 * s + 2 * my + extra), s, cellW: 6 * s, cellH: 12 * s, cols, rows, marginX: mx, marginY: my }) satisfies Layout;

const atTick = (name: string, tick: number): Session => runReplay(replay(name), level(replay(name).header.level), { to: tick }).session;

/** The Session's frame re-rendered at layout L, its layers and its map copied. */
function sessionFrame(s: Session, L: Layout): Frame {
  s.setLayout(L);
  const cells = s.frame('cells');
  return { L, scene: cells.gpu.slice(), overlay: s.overlay.gpu.slice(), map: { px: s.map.plate.px.slice(), size: s.map.plate.size }, frac: cells.meta.frac, panPx: panPxFor(cells.meta.frac, L.cellW) };
}

/** Edge marks, warnings in column 0 and two corners, glyphs in every edge cell and weapon art on the bottom row. */
function edgeFrame(L: Layout): Frame {
  const { cols, rows } = L;
  const scene = createCellBuffer({ cols, rows, frac: 0 });
  const overlay = createOverlayBuffer(cols, rows);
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
  for (const [c, r] of [[0, 2], [0, 0], [cols - 1, rows - 1]] as const) writeCell(scene, c, r, g('M'), 29, Role.creatureLetter, Flag.reverse | Flag.actor);
  writeOverlayCell(overlay, 0, 1, EDGE_MARK_LEFT, EDGE_MARK_FG, Role.marker, EDGE_MARK_FLAGS);
  writeOverlayCell(overlay, cols - 1, 2, EDGE_MARK_RIGHT, EDGE_MARK_FG, Role.marker, EDGE_MARK_FLAGS);
  for (let c = 2; c < cols - 2; c++) writeOverlayCell(overlay, c, rows - 1, c % 2 === 0 ? g('_') : g(' '), 4, Role.weapon, WEAPON_FLAGS);
  return { L, scene: scene.gpu, overlay: overlay.gpu, map: NO_MAP, frac: 0, panPx: 0 };
}

const shot = (panPx: number, palRow: number, border: boolean, shakeX = 0, shakeY = 0): RenderShot => ({ panPx, shakeX, shakeY, palRow, border });

// Portrait, 50 × 26 cells: 600 × 624 device px at 2×, 900 × 936 at 3× (tests/gl/sink.browser.test.ts's grids).
const GRIDS: readonly Layout[] = [solveLayout({ devW: 600, devH: 624 }), solveLayout({ devW: 900, devH: 936 })];
const MARGINS = [
  ['even', 2, 4, 0],
  ['odd', 3, 5, 1],
] as const;
const FRAMES = [
  ['door-use', 0],
  ['turn-sweep', 100],
  ['door-use', 205],
] as const;

describe('renderAndRead: the shader equals the mirror with the border on and off', () => {
  for (const base of GRIDS) {
    for (const [replayName, tick] of FRAMES) {
      it(`${replayName}@${tick} at ${base.s}×: every palette row, even and odd margins, on and off, its own pan and the last pan step`, async () => {
        const s = atTick(replayName, tick);
        const failures: string[] = [];
        let shots = 0;
        sweep: for (const [parity, mx, my, extra] of MARGINS) {
          const f = sessionFrame(s, withMargin(base, mx, my, extra));
          present(f);
          for (const row of ROWS) {
            for (const [border, panPx] of [[false, f.panPx], [true, f.panPx], [true, f.L.cellW - 1]] as const) {
              const m = await compare(`border-${replayName}-t${tick}-s${base.s}-${parity}-row${row}-${border ? 'on' : 'off'}-pan${panPx}`, f, shot(panPx, row, border));
              shots++;
              if (m !== null) failures.push(m);
              if (failures.length >= 3) break sweep;
            }
          }
        }
        expect(failures, failures.join('\n')).toEqual([]);
        expect(shots).toBe(MARGINS.length * ROWS.length * 3);
      });
    }
  }

  it('the border shows in every row: on and off differ, and on is the row’s BORDER_FG over the band and the letterbox', async () => {
    const f = sessionFrame(atTick('door-use', 205), withMargin(GRIDS[0]!, 3, 5, 1));
    present(f);
    for (const row of ROWS) {
      const off = mirrorOf(f, shot(f.panPx, row, false));
      const on = mirrorOf(f, shot(f.panPx, row, true));
      expect(differ(off, on), `row ${row}`).toBeGreaterThan(0);
      // The top-left letterbox pixel takes BORDER_FG (36) in this row of the test palette: (4·36 + 3, 64·row + 17, 37·36 + 91·row | 1).
      expect([...on.subarray(0, 3)], `row ${row}`).toEqual([4 * 36 + 3, 64 * row + 17, ((37 * 36 + 91 * row) & 255) | 1]);
    }
  });

  describe('the composite fixtures (a 6 × 3 grid at 2×, margins 4 and 3): shake that exposes rows, reverse video, clamped glyphs', () => {
    const cols = 6;
    const rows = 3;
    const scene = createCellBuffer({ cols, rows, frac: 0 });
    const overlay = createOverlayBuffer(cols, rows);
    const text = ['<#|.#Ab>', '<xEyz+q>', '<@=%.:;>'];
    text.forEach((line, r) => [...line].forEach((ch, i) => writeCell(scene, i - 1, r, g(ch), (i * 7 + r * 13) % 64, Role.architecture, ch === 'b' || ch === '%' ? Flag.reverse : 0)));
    writeCell(scene, 1, 1, g('E'), 40, Role.creatureLetter, Flag.actor);
    writeCell(scene, 4, 1, g('+'), 50, Role.pickup, Flag.actor | Flag.reverse);
    for (let c = 0; c < cols; c++) writeOverlayCell(overlay, c, 1, g('='), 60 + (c & 3), Role.weapon, Flag.overlay | (c === 2 ? Flag.reverse : 0));
    writeCell(scene, 0, 2, FONT_GLYPHS + 40, 63, Role.architecture, 0);
    writeOverlayCell(overlay, 5, 2, FONT_GLYPHS + 3, 1, Role.weapon, Flag.overlay);
    const L = { ...placeLayout(solveLayout({ devW: 1, devH: 1 }), 6 * 12 + 9, 3 * 24 + 7), s: 2, cellW: 12, cellH: 24, cols, rows, marginX: 4, marginY: 3 } satisfies Layout;
    const f: Frame = { L, scene: scene.gpu, overlay: overlay.gpu, map: NO_MAP, frac: 0, panPx: 0 };
    const SHOTS: readonly (readonly [string, RenderShot])[] = [
      ['plain', shot(0, PaletteRow.color, true)],
      ['pan from frac 255', shot(panPxFor(255, 12), PaletteRow.threat, true)],
      ['pan + shake within', shot(7, PaletteRow.cvd, true, -3, 5)],
      ['shake x clamps right', shot(11, PaletteRow.color, true, 100, 0)],
      ['shake x clamps left', shot(0, PaletteRow.mono, true, -100, 0)],
      ['shake y exposes the top row', shot(3, PaletteRow.color, true, 0, -24)],
      ['shake y exposes the bottom row', shot(3, PaletteRow.color, true, 0, 24)],
      ['shake y clamps', shot(0, PaletteRow.color, true, 0, -500)],
      ['shake y partial', shot(5, PaletteRow.mono, true, 2, 13)],
    ];
    it.each(SHOTS)('%s, the border on', async (name, s) => {
      present(f);
      const m = await compare(`border-composite-${name.replace(/\W+/g, '-')}`, f, s);
      expect(m, m ?? '').toBeNull();
    });
  });

  it('the edge fixture at scales 1, 2, 3, 4 and 12 with odd margins: every row, on and off', async () => {
    const failures: string[] = [];
    for (const s of [1, 2, 3, 4, 12]) {
      const f = edgeFrame(gridAt(s, 9, 5, 3, 2, 1));
      present(f);
      for (const row of ROWS) {
        for (const border of [false, true]) {
          const m = await compare(`border-edges-s${s}-row${row}-${border ? 'on' : 'off'}`, f, shot(0, row, border));
          if (m !== null) failures.push(m);
        }
      }
    }
    expect(failures, failures.join('\n')).toEqual([]);
  });

  it('a preset in a larger stage (?layout=): its whole letterbox, on and off', async () => {
    const base = presetLayout('desktop-1366');
    if (base === undefined) throw new Error('desktop-1366');
    const f = sessionFrame(atTick('door-use', 205), placeLayout(base, base.devW + 2 * 17 + 1, base.devH + 2 * 9 + 1));
    expect([f.L.marginX, f.L.marginY]).toEqual([base.marginX + 17, 9]);
    present(f);
    for (const border of [false, true]) {
      const m = await compare(`border-placed-${border ? 'on' : 'off'}`, f, shot(f.panPx, PaletteRow.color, border));
      expect(m, m ?? '').toBeNull();
    }
  });
});

describe('setBorder: what draw() shows', () => {
  const f0 = (): Frame => sessionFrame(atTick('door-use', 205), withMargin(GRIDS[0]!, 3, 5, 1));
  /** draw() at the frame's own pan, read back in the draw's task. */
  const drawn = (r: GlRig, f: Frame): Uint8Array => {
    const gl = r.canvas.getContext('webgl2');
    if (gl === null) throw new Error('no webgl2 context');
    r.renderer.draw(f.frac);
    return readDrawingBuffer(gl, f.L.devW, f.L.devH);
  };
  /** Resolves in the task after `type` fires: restoreContext is allowed only once the loss dispatch is done. */
  const after = (target: EventTarget, type: string): Promise<void> => new Promise((resolve) => target.addEventListener(type, () => setTimeout(resolve, 0), { once: true }));

  it('on every draw until set off, in the set palette row', async () => {
    const f = f0();
    present(f);
    rig.renderer.setBorder(false);
    rig.renderer.setPaletteRow(PaletteRow.color);
    const off = mirrorOf(f, shot(f.panPx, PaletteRow.color, false));
    expect(await pixelMismatch('setborder-created', f.L.devW, f.L.devH, off, drawn(rig, f))).toBeNull();
    rig.renderer.setBorder(true);
    const on = mirrorOf(f, shot(f.panPx, PaletteRow.color, true));
    expect(differ(on, off), 'the band changes pixels').toBeGreaterThan(0);
    expect(await pixelMismatch('setborder-on', f.L.devW, f.L.devH, on, drawn(rig, f))).toBeNull();
    expect(await pixelMismatch('setborder-on-again', f.L.devW, f.L.devH, on, drawn(rig, f))).toBeNull();
    rig.renderer.setPaletteRow(PaletteRow.mono);
    expect(await pixelMismatch('setborder-on-mono', f.L.devW, f.L.devH, mirrorOf(f, shot(f.panPx, PaletteRow.mono, true)), drawn(rig, f))).toBeNull();
    rig.renderer.setPaletteRow(PaletteRow.color);
    rig.renderer.setBorder(false);
    expect(await pixelMismatch('setborder-off', f.L.devW, f.L.devH, off, drawn(rig, f))).toBeNull();
  });

  it('renderAndRead’s own border leaves the set one: set on, a shot off, then draw() shows it on', async () => {
    const f = f0();
    present(f);
    rig.renderer.setBorder(true);
    expect(await compare('setborder-shot-off', f, shot(f.panPx, PaletteRow.color, false))).toBeNull();
    expect(await pixelMismatch('setborder-after-shot', f.L.devW, f.L.devH, mirrorOf(f, shot(f.panPx, PaletteRow.color, true)), drawn(rig, f))).toBeNull();
    rig.renderer.setBorder(false);
    expect(await compare('setborder-shot-on', f, shot(f.panPx, PaletteRow.color, true))).toBeNull();
    expect(await pixelMismatch('setborder-after-shot-on', f.L.devW, f.L.devH, mirrorOf(f, shot(f.panPx, PaletteRow.color, false)), drawn(rig, f))).toBeNull();
  });

  it('kept across a context loss and restore: set before the loss, and set while lost (on, then off)', async () => {
    const f = f0();
    const r = createRig(PALETTE);
    try {
      r.renderer.setLayout(f.L);
      r.renderer.upload(f.scene, f.overlay, f.map);
      const on = mirrorOf(f, shot(f.panPx, PaletteRow.color, true));
      const off = mirrorOf(f, shot(f.panPx, PaletteRow.color, false));
      const cycle = async (set: (() => void) | null): Promise<void> => {
        const lost = after(r.canvas, 'webglcontextlost');
        r.renderer.debugContext('lose');
        await lost;
        expect(r.renderer.isLost()).toBe(true);
        set?.();
        const restored = after(r.canvas, 'webglcontextrestored');
        r.renderer.debugContext('restore');
        await restored;
        expect(r.renderer.isLost()).toBe(false);
      };
      r.renderer.setBorder(true);
      await cycle(null);
      expect(await pixelMismatch('setborder-restored', f.L.devW, f.L.devH, on, drawn(r, f)), 'set before the loss').toBeNull();
      r.renderer.setBorder(false);
      await cycle(() => r.renderer.setBorder(true));
      expect(await pixelMismatch('setborder-set-while-lost', f.L.devW, f.L.devH, on, drawn(r, f)), 'set on while lost').toBeNull();
      await cycle(() => r.renderer.setBorder(false));
      expect(await pixelMismatch('setborder-off-while-lost', f.L.devW, f.L.devH, off, drawn(r, f)), 'set off while lost').toBeNull();
      expect(r.events).toEqual(['lost', 'restored', 'lost', 'restored', 'lost', 'restored']);
    } finally {
      r.renderer.dispose();
    }
  });

  it('a fresh renderer on a fresh canvas (main.ts’s replacement after a lasting loss) draws without it until it is set', async () => {
    const f = f0();
    rig.renderer.setBorder(true);
    const r = createRig(PALETTE);
    try {
      r.renderer.setLayout(f.L);
      r.renderer.upload(f.scene, f.overlay, f.map);
      expect(await pixelMismatch('setborder-fresh', f.L.devW, f.L.devH, mirrorOf(f, shot(f.panPx, PaletteRow.color, false)), drawn(r, f))).toBeNull();
      r.renderer.setBorder(true);
      expect(await pixelMismatch('setborder-fresh-set', f.L.devW, f.L.devH, mirrorOf(f, shot(f.panPx, PaletteRow.color, true)), drawn(r, f))).toBeNull();
    } finally {
      r.renderer.dispose();
      rig.renderer.setBorder(false);
    }
  });
});
