// The real fragment shader composites the two layers by the one rule
// (cells/buffer.ts overlayWins; its OVER_ACTOR macro is generated from the
// same table, render/gpu-layout.ts glslDefines). On every combination of
// scene role, scene flags and overlay role (roles 0-31, flags 0-15), the
// shader's pixels equal the mirror's for a frame that holds each cell's winner
// by overlayWins in the scene layer alone, byte for byte (Chromium, WebKit).
// tests/cells/composite.test.ts holds the Node composites to the same rule.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cellIndex, createCellBuffer, createOverlayBuffer, FG, Flag, FLAGS, GLYPH, overActorMasks, compositeRule, overlayIndex, overlayWins, ROLE, TEXEL_BYTES, writeCell, writeOverlayCell, type CellBuffer, type OverlayBuffer } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { placeLayout, solveLayout, type Layout } from '../../src/core/layout/solve.ts';
import { createMirrorScratch, renderMirror } from '../../src/core/render/frag-mirror.ts';
import { buildAtlas, PaletteRow } from '../../src/core/render/gpu-layout.ts';
import { createRig, pixelMismatch, testPalette, type GlRig } from './util.ts';

const COLS = 128;
const ROWS = 128;
const g = (ch: string): number => ch.charCodeAt(0) - 0x20;
const combo = (i: number): { sr: number; flags: number; or: number } => ({ sr: i >> 9, flags: (i >> 5) & 15, or: i & 31 });

/** One cell per (scene role, scene flags, overlay role): the scene `s` in fg 5, the overlay `o` in fg 60. */
function comboFrame(): { buf: CellBuffer; ov: OverlayBuffer } {
  const buf = createCellBuffer({ cols: COLS, rows: ROWS });
  const ov = createOverlayBuffer(COLS, ROWS);
  for (let i = 0; i < COLS * ROWS; i++) {
    const { sr, flags, or } = combo(i);
    writeCell(buf, i % COLS, Math.floor(i / COLS), g('s'), 5, sr, flags);
    writeOverlayCell(ov, i % COLS, Math.floor(i / COLS), g('o'), 60, or, Flag.overlay);
  }
  return { buf, ov };
}

/** Each cell's winner by `wins`, in the scene layer alone. */
function precomposite(buf: CellBuffer, ov: OverlayBuffer, wins: (f: number, sr: number, or: number) => boolean): CellBuffer {
  const out = createCellBuffer({ cols: COLS, rows: ROWS });
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const so = cellIndex(buf.meta.stride, c, r) * TEXEL_BYTES;
      const oo = overlayIndex(COLS, c, r) * TEXEL_BYTES;
      const top = wins(buf.gpu[so + FLAGS]!, buf.gpu[so + ROLE]!, ov.gpu[oo + ROLE]!);
      const src = top ? ov.gpu : buf.gpu;
      const o = top ? oo : so;
      writeCell(out, c, r, src[o + GLYPH]!, src[o + FG]!, src[o + ROLE]!, src[o + FLAGS]!);
    }
  }
  return out;
}

const PALETTE = testPalette();
const ATLAS = buildAtlas();
const base = solveLayout({ devW: 1, devH: 1 });
const L = { ...placeLayout(base, COLS * 6, ROWS * 12), s: 1, cellW: 6, cellH: 12, cols: COLS, rows: ROWS, marginX: 0, marginY: 0 } satisfies Layout;
const SHOT = { panPx: 0, shakeX: 0, shakeY: 0, palRow: PaletteRow.color, border: false };

let rig: GlRig;
beforeAll(() => {
  rig = createRig(PALETTE);
});
afterAll(() => rig.renderer.dispose());

function mirrorOf(scene: CellBuffer, overlay: OverlayBuffer): Uint8Array {
  const out = new Uint8Array(L.devW * L.devH * 4);
  renderMirror({ grid: L, devW: L.devW, devH: L.devH, scene: scene.gpu, overlay: overlay.gpu, atlas: ATLAS, palette: PALETTE, paletteRow: SHOT.palRow, panPx: 0, shakeX: 0, shakeY: 0, border: SHOT.border }, out, createMirrorScratch());
  return out;
}

async function shaderOf(scene: CellBuffer, overlay: OverlayBuffer): Promise<Uint8Array> {
  rig.renderer.setLayout(L);
  rig.renderer.upload(scene.gpu, overlay.gpu);
  const out = new Uint8Array(L.devW * L.devH * 4).fill(0x5a);
  expect(rig.renderer.renderAndRead(SHOT, out), 'renderAndRead').toBe(true);
  return out;
}

describe('the shader composites by overlayWins', () => {
  const { buf, ov } = comboFrame();
  const empty = createOverlayBuffer(COLS, ROWS);

  it('on every (scene role, scene flags, overlay role), roles 0-31 and flags 0-15', async () => {
    const shader = await shaderOf(buf, ov);
    const m = await pixelMismatch('composite-rule', L.devW, L.devH, mirrorOf(precomposite(buf, ov, overlayWins), empty), shader);
    expect(m, m ?? '').toBeNull();
  });

  it('control: the comparison sees R5 alone (the aim mark under a creature body) as different', async () => {
    const shader = await shaderOf(buf, ov);
    const r5 = mirrorOf(precomposite(buf, ov, compositeRule(overActorMasks([]))), empty);
    let differ = 0;
    for (let i = 0; i < r5.length; i += 4) if (r5[i] !== shader[i] || r5[i + 1] !== shader[i + 1] || r5[i + 2] !== shader[i + 2]) differ++;
    expect(differ).toBeGreaterThan(0);
    // ...only in the 8 cells where the aim mark covers a body (one per flag set with the actor bit).
    const cells = new Set<number>();
    for (let i = 0; i < r5.length; i += 4) {
      if (r5[i] === shader[i] && r5[i + 1] === shader[i + 1] && r5[i + 2] === shader[i + 2]) continue;
      const px = i / 4;
      cells.add(Math.floor(Math.floor(px / L.devW) / 12) * COLS + Math.floor((px % L.devW) / 6));
    }
    expect([...cells].map((k) => combo(k)).every((k) => k.sr === Role.creatureBody && k.or === Role.aim && (k.flags & Flag.actor) !== 0)).toBe(true);
    expect(cells.size).toBe(8);
  });
});
