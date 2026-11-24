// The real fragment shader against its TS mirror (render/frag-mirror.ts), byte
// for byte at zero tolerance (plan: "WebGL2 sink", task 1.11). The shader's
// output is read back with readPixels through the renderer's test seam
// (renderAndRead, never called from the game loop), in the same task as the draw.
//
// The sweep: three Session frames × scale {2, 3} × every pan step (0–11 at 2×,
// 0–17 at 3×) × palette row {color, mono} × {even, odd} letterbox margin, plus
// scene-versus-overlay composite fixtures (actors through weapon art, reverse
// video, shake clamps and exposed rows, out-of-range glyphs).
// A mismatch writes both buffers as PNGs to tests/.out/.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCellBuffer, createOverlayBuffer, Flag, writeCell, writeOverlayCell, type ReadonlyU8 } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { FONT_GLYPHS } from '../../src/core/font/glyphs.gen.ts';
import { placeLayout, solveLayout, type Layout } from '../../src/core/layout/solve.ts';
import { createMirrorScratch, renderMirror } from '../../src/core/render/frag-mirror.ts';
import { buildAtlas, PaletteRow } from '../../src/core/render/gpu-layout.ts';
import { panPxFor } from '../../src/core/render/pixel-map.ts';
import { runReplay } from '../../src/core/replay/run.ts';
import type { Session } from '../../src/core/session.ts';
import { level, replay } from '../determinism/shared.ts';
import { createRig, pixelMismatch, testPalette, type GlRig } from './util.ts';

const ATLAS = buildAtlas();
const PALETTE = testPalette();
const LEVEL = level('typesetter-test');
const g = (ch: string): number => ch.charCodeAt(0) - 0x20;

interface Shot {
  readonly panPx: number;
  readonly shakeX: number;
  readonly shakeY: number;
  readonly palRow: number;
  readonly border: boolean;
}

let rig: GlRig;
let mirror: Uint8Array;
let shader: Uint8Array;
const scratch = createMirrorScratch();

beforeAll(() => {
  rig = createRig(PALETTE);
});
afterAll(() => rig.renderer.dispose());

/** Uploads the layers once per layout and frame. */
function present(L: Layout, scene: ReadonlyU8, overlay: ReadonlyU8): void {
  rig.renderer.setLayout(L);
  rig.renderer.upload(scene, overlay);
  const n = L.devW * L.devH * 4;
  if (mirror?.length !== n) {
    mirror = new Uint8Array(n);
    shader = new Uint8Array(n);
  }
}

/** Mirror and shader for one shot; null when they agree byte for byte. */
async function compare(name: string, L: Layout, scene: ReadonlyU8, overlay: ReadonlyU8, shot: Shot): Promise<string | null> {
  renderMirror({ grid: L, devW: L.devW, devH: L.devH, scene, overlay, atlas: ATLAS, palette: PALETTE, paletteRow: shot.palRow, panPx: shot.panPx, shakeX: shot.shakeX, shakeY: shot.shakeY, border: shot.border }, mirror, scratch);
  shader.fill(0x5a);
  expect(rig.renderer.renderAndRead(shot, shader), `${name}: renderAndRead`).toBe(true);
  return pixelMismatch(name, L.devW, L.devH, mirror, shader);
}

/** The grid of `base` letterboxed by margins (mx, my); `extra` px more on the right and bottom. */
const withMargin = (base: Layout, mx: number, my: number, extra: number): Layout => placeLayout(base, base.cols * base.cellW + 2 * mx + extra, base.rows * base.cellH + 2 * my + extra);

// Portrait, 50 × 26 cells: 600 × 624 device px at 2×, 900 × 936 at 3×.
const GRIDS: readonly (readonly [number, Layout])[] = [
  [2, solveLayout({ devW: 600, devH: 624 })],
  [3, solveLayout({ devW: 900, devH: 936 })],
];
const MARGINS = [
  ['even', 2, 4, 0],
  ['odd', 3, 5, 1],
] as const;
/** Three frames: the start view, mid-turn (sub-cell frac) and looking through the open door. */
const FRAMES = [
  ['door-use', 0],
  ['turn-sweep', 100],
  ['door-use', 205],
] as const;

describe('Session frames: shader equals mirror at every pan step', () => {
  it('the grids are the intended scales', () => {
    expect(GRIDS.map(([s, L]) => [L.s, L.cols, L.rows, L.cellW])).toEqual([
      [2, 50, 26, 12],
      [3, 50, 26, 18],
    ]);
    for (const [, mx, my, extra] of MARGINS) {
      const L = withMargin(GRIDS[0]![1], mx, my, extra);
      expect([L.marginX, L.marginY]).toEqual([mx, my]);
    }
  });

  for (const [s, grid] of GRIDS) {
    for (const [replayName, tick] of FRAMES) {
      it(`${replayName}@${tick} at ${s}×: pans 0–${grid.cellW - 1} × {color, mono} × {even, odd} margins`, async () => {
        const session: Session = runReplay(replay(replayName), LEVEL, { to: tick }).session;
        const failures: string[] = [];
        let shots = 0;
        sweep: for (const [parity, mx, my, extra] of MARGINS) {
          const L = withMargin(grid, mx, my, extra);
          session.setLayout(L);
          const cells = session.frame('cells');
          expect([cells.meta.cols, cells.meta.rows]).toEqual([L.cols, L.rows]);
          present(L, cells.gpu, session.overlay.gpu);
          for (let panPx = 0; panPx < L.cellW; panPx++) {
            for (const palRow of [PaletteRow.color, PaletteRow.mono]) {
              const m = await compare(`${replayName}-t${tick}-s${s}-${parity}-pan${panPx}-row${palRow}`, L, cells.gpu, session.overlay.gpu, { panPx, shakeX: 0, shakeY: 0, palRow, border: false });
              shots++;
              if (m !== null) failures.push(m);
              if (failures.length >= 3) break sweep;
            }
          }
        }
        expect(failures, failures.join('\n')).toEqual([]);
        expect(shots).toBe(2 * grid.cellW * 2);
      });
    }
  }
});

describe('composite fixtures: shader equals mirror', () => {
  // A 6 × 3 grid at 2×: spares on both sides, every R5a case on row 1.
  const cols = 6;
  const rows = 3;
  const scene = createCellBuffer({ cols, rows, frac: 0 });
  const overlay = createOverlayBuffer(cols, rows);
  beforeAll(() => {
    const text = ['<#|.#Ab>', '<xEyz+q>', '<@=%.:;>'];
    text.forEach((line, r) => [...line].forEach((ch, i) => writeCell(scene, i - 1, r, g(ch), (i * 7 + r * 13) % 64, Role.architecture, ch === 'b' || ch === '%' ? Flag.reverse : 0)));
    // Row 1: actors (creature letter, pickup) under weapon art show through it.
    writeCell(scene, 1, 1, g('E'), 40, Role.creatureLetter, Flag.actor);
    writeCell(scene, 4, 1, g('+'), 50, Role.pickup, Flag.actor | Flag.reverse);
    for (let c = 0; c < cols; c++) writeOverlayCell(overlay, c, 1, g('='), 60 + (c & 3), Role.weapon, Flag.overlay | (c === 2 ? Flag.reverse : 0));
    // Row 2: an out-of-range glyph (clamped to the last glyph) under an overlay cell.
    writeCell(scene, 0, 2, FONT_GLYPHS + 40, 63, Role.architecture, 0);
    writeOverlayCell(overlay, 5, 2, FONT_GLYPHS + 3, 1, Role.weapon, Flag.overlay);
  });

  const base = solveLayout({ devW: 1, devH: 1 });
  const L = { ...placeLayout(base, 6 * 12 + 9, 3 * 24 + 7), s: 2, cellW: 12, cellH: 24, cols, rows, marginX: 4, marginY: 3 } satisfies Layout;

  const SHOTS: readonly (readonly [string, Shot])[] = [
    ['plain', { panPx: 0, shakeX: 0, shakeY: 0, palRow: PaletteRow.color, border: false }],
    ['pan from frac 255', { panPx: panPxFor(255, 12), shakeX: 0, shakeY: 0, palRow: PaletteRow.threat, border: false }],
    ['pan + shake within', { panPx: 7, shakeX: -3, shakeY: 5, palRow: PaletteRow.cvd, border: false }],
    ['shake x clamps right', { panPx: 11, shakeX: 100, shakeY: 0, palRow: PaletteRow.color, border: false }],
    ['shake x clamps left', { panPx: 0, shakeX: -100, shakeY: 0, palRow: PaletteRow.mono, border: false }],
    ['shake y exposes the top row', { panPx: 3, shakeX: 0, shakeY: -24, palRow: PaletteRow.color, border: false }],
    ['shake y exposes the bottom row', { panPx: 3, shakeX: 0, shakeY: 24, palRow: PaletteRow.color, border: false }],
    ['shake y clamps', { panPx: 0, shakeX: 0, shakeY: -500, palRow: PaletteRow.color, border: false }],
    ['shake y partial', { panPx: 5, shakeX: 2, shakeY: 13, palRow: PaletteRow.mono, border: false }],
  ];

  it.each(SHOTS)('%s', async (name, shot) => {
    present(L, scene.gpu, overlay.gpu);
    const m = await compare(`composite-${name.replace(/\W+/g, '-')}`, L, scene.gpu, overlay.gpu, shot);
    expect(m, m ?? '').toBeNull();
  });

  it('the fixture exercises both layers: weapon art and the actors through it are both inked', () => {
    present(L, scene.gpu, overlay.gpu);
    renderMirror({ grid: L, devW: L.devW, devH: L.devH, scene: scene.gpu, overlay: overlay.gpu, atlas: ATLAS, palette: PALETTE, paletteRow: PaletteRow.color, panPx: 0, shakeX: 0, shakeY: 0, border: false }, mirror, scratch);
    const colours = new Set<number>();
    for (let i = 0; i < L.devW * L.devH; i++) colours.add(mirror[i * 4]!);
    // fg 40 (the creature letter), 50 (the pickup) and 60–63 (weapon art) all reach the screen.
    for (const fg of [40, 50, 60, 61]) expect(colours, `fg ${fg}`).toContain(4 * fg + 3);
  });
});
