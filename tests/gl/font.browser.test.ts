// The `?font=<id>` atlas swap (task 0.3), on the real sink: the URL's font id
// (core/url-params.ts) picks a font from the registry (font/registry.ts
// fontFor), and the renderer's atlas draws its glyphs, pixel for pixel equal
// to the TS mirror with that font's atlas. A dev build honours it; a
// production build ignores it and draws the shipped font. The second font is
// the test-only fixture (tests/font/fixture-font.ts): nothing but Spleen ships.

import { afterEach, describe, expect, it } from 'vitest';
import { createCellBuffer, createOverlayBuffer, writeCell } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { FONT_REGISTRY, fontFor } from '../../src/core/font/registry.ts';
import { solveLayout } from '../../src/core/layout/solve.ts';
import { createMirrorScratch, renderMirror } from '../../src/core/render/frag-mirror.ts';
import { buildAtlas, PaletteRow } from '../../src/core/render/gpu-layout.ts';
import { paletteTexture } from '../../src/core/typeset/palette.ts';
import { parseUrlParams } from '../../src/core/url-params.ts';
import { FIXTURE_FONT } from '../font/fixture-font.ts';
import { createRig, pixelMismatch, type GlRig } from './util.ts';

const REGISTRY = [...FONT_REGISTRY, FIXTURE_FONT];
const IDS = REGISTRY.map((f) => f.id);
const PALETTE = paletteTexture();
const L = solveLayout({ devW: 600, devH: 624 });
const SHOT = { panPx: 0, shakeX: 0, shakeY: 0, palRow: PaletteRow.color, border: false } as const;
const scene = createCellBuffer({ cols: L.cols, rows: L.rows, frac: 0 });
const overlay = createOverlayBuffer(L.cols, L.rows);
// Every glyph, in rows of the grid, in a lit creature colour.
for (let n = 0; n < 95; n++) writeCell(scene, n % L.cols, 1 + Math.floor(n / L.cols), n, 29, n >= 0x21 && n <= 0x5a ? Role.pickup : Role.architecture, 0);

let rig: GlRig | null = null;
afterEach(() => {
  rig?.renderer.dispose();
  rig = null;
});

/** The sink's pixels for the font a query picks in a dev (true) or production (false) build. */
function drawWith(query: string, dev: boolean): { pixels: Uint8Array; fontId: string } {
  const font = fontFor(parseUrlParams(query, dev, IDS).font, REGISTRY);
  rig = createRig(PALETTE, font.rows);
  rig.renderer.setLayout(L);
  rig.renderer.upload(scene.gpu, overlay.gpu);
  const pixels = new Uint8Array(L.devW * L.devH * 4);
  expect(rig.renderer.renderAndRead(SHOT, pixels)).toBe(true);
  return { pixels, fontId: font.id };
}

function mirror(rows?: Uint8Array): Uint8Array {
  const out = new Uint8Array(L.devW * L.devH * 4);
  renderMirror({ grid: L, devW: L.devW, devH: L.devH, scene: scene.gpu, overlay: overlay.gpu, atlas: buildAtlas(rows), palette: PALETTE, paletteRow: SHOT.palRow, panPx: 0, shakeX: 0, shakeY: 0, border: SHOT.border }, out, createMirrorScratch());
  return out;
}

describe('?font= swaps the glyph atlas', () => {
  it('a dev build draws the swapped font: shader equals the mirror with its atlas', async () => {
    const { pixels, fontId } = drawWith(`?font=${FIXTURE_FONT.id}`, true);
    expect(fontId).toBe(FIXTURE_FONT.id);
    expect(await pixelMismatch('font-swap-fixture', L.devW, L.devH, mirror(FIXTURE_FONT.rows), pixels)).toBeNull();
  });

  it('negative control: the swapped font\'s pixels are not the shipped font\'s', async () => {
    const { pixels } = drawWith(`?font=${FIXTURE_FONT.id}`, true);
    expect(await pixelMismatch('font-swap-control', L.devW, L.devH, mirror(), pixels)).not.toBeNull();
  });

  it('a production build ignores ?font= and draws the shipped font', async () => {
    const { pixels, fontId } = drawWith(`?font=${FIXTURE_FONT.id}`, false);
    expect(fontId).toBe('spleen-6x12');
    expect(await pixelMismatch('font-swap-production', L.devW, L.devH, mirror(), pixels)).toBeNull();
  });

  it('a context restore keeps the swapped atlas', async () => {
    drawWith(`?font=${FIXTURE_FONT.id}`, true);
    const r = rig!;
    // Resolve in the task after the event: restoreContext is allowed only once the loss dispatch is done.
    const after = (type: string): Promise<void> => new Promise((res) => r.canvas.addEventListener(type, () => setTimeout(res, 0), { once: true }));
    const lost = after('webglcontextlost');
    r.renderer.debugContext('lose');
    await lost;
    const restored = after('webglcontextrestored');
    r.renderer.debugContext('restore');
    await restored;
    const pixels = new Uint8Array(L.devW * L.devH * 4);
    expect(r.renderer.renderAndRead(SHOT, pixels)).toBe(true);
    expect(await pixelMismatch('font-swap-restored', L.devW, L.devH, mirror(FIXTURE_FONT.rows), pixels)).toBeNull();
  });
});
