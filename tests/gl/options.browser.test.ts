// Render options on the GPU (task 1.9): an option set through the harness
// (main.ts's path: Session.setOptions, then the palette row and texture follow,
// src/web/render-options.ts) shows on the very next draw, with no reload: the
// presented pixels equal the fragment-shader mirror drawn with that option
// set's palette texture and row, and the Session's map in the view's
// lower-right corner (render/map-plate.ts), whose plate takes the frame's
// palette row as the glyphs do. Its negative control: the same pixels against
// the colour palette differ for every option that changes colours.

import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_RENDER_OPTIONS, withOptions, type RenderOptions } from '../../src/core/options.ts';
import { createMirrorScratch, renderMirror } from '../../src/core/render/frag-mirror.ts';
import { buildAtlas } from '../../src/core/render/gpu-layout.ts';
import { panPxFor } from '../../src/core/render/pixel-map.ts';
import { paletteRowFor } from '../../src/core/typeset/palette.ts';
import { createHarness, type Harness } from '../../src/web/harness.ts';
import { paletteFor } from '../../src/web/render-options.ts';
import { level } from '../determinism/shared.ts';
import { pixelMismatch } from './util.ts';

const LEVEL = level('typesetter-test');
let harness: Harness | null = null;
afterEach(() => {
  harness?.dispose();
  harness = null;
});

const ATLAS = buildAtlas();

/** The presented frame (redrawn with the sink's own palette row) and the mirror's frame, its map included, for options `o`. */
function shot(h: Harness, o: RenderOptions): { shader: Uint8Array; mirror: Uint8Array } {
  const L = h.layout;
  const cells = h.session.frame('cells');
  const panPx = panPxFor(cells.meta.frac, L.cellW);
  const shader = new Uint8Array(L.devW * L.devH * 4);
  const mirror = new Uint8Array(L.devW * L.devH * 4);
  expect(h.renderer.renderAndRead({ panPx, shakeX: 0, shakeY: 0, palRow: h.renderer.paletteRow, border: false }, shader)).toBe(true);
  const paletteRow = paletteRowFor({ mono: o.mono, threatPreset: o.threatPreset, cvd: o.cvd });
  renderMirror({ grid: L, devW: L.devW, devH: L.devH, scene: cells.gpu, overlay: h.session.overlay.gpu, atlas: ATLAS, palette: paletteFor(o), paletteRow, panPx, shakeX: 0, shakeY: 0, border: false, map: h.session.map.plate }, mirror, createMirrorScratch());
  return { shader, mirror };
}

const SETS: readonly (readonly [string, Partial<RenderOptions>, boolean])[] = [
  ['mono', { mono: true }, true],
  ['threatPreset deutan', { threatPreset: 'deutan' }, true],
  ['cvd t', { cvd: 't' }, true],
  ['reducedFlash', { reducedFlash: true }, false],
  ['reducedMotion', { reducedMotion: true }, false],
];

describe('options take effect on the next frame', () => {
  it.each(SETS)('%s: the next draw is the mirror with its palette; then back to colour', async (name, o, recolours) => {
    const canvas = document.createElement('canvas');
    const r = createHarness(canvas, { level: LEVEL, seed: 42, layout: 'pixel4a-portrait' });
    if (!r.ok) throw new Error(r.reason);
    const h = (harness = r.harness);
    h.stepTicks(20);
    const colour = shot(h, DEFAULT_RENDER_OPTIONS);
    expect(await pixelMismatch(`${name}-before`, h.layout.devW, h.layout.devH, colour.mirror, colour.shader)).toBeNull();
    const on = withOptions(DEFAULT_RENDER_OPTIONS, o);
    h.setOptions(o);
    const after = shot(h, on);
    expect(await pixelMismatch(`${name}-on`, h.layout.devW, h.layout.devH, after.mirror, after.shader)).toBeNull();
    // Negative control: the colour frame is not what the option shows (when it recolours).
    let same = after.shader.length === colour.shader.length;
    for (let i = 0; same && i < after.shader.length; i++) same = after.shader[i] === colour.shader[i];
    expect(same, `${name}: pixels ${recolours ? 'change' : 'stay'}`).toBe(!recolours);
    h.setOptions(DEFAULT_RENDER_OPTIONS);
    const back = shot(h, DEFAULT_RENDER_OPTIONS);
    expect(await pixelMismatch(`${name}-off`, h.layout.devW, h.layout.devH, back.mirror, back.shader)).toBeNull();
    expect(h.session.tick).toBe(20);
  });
});
