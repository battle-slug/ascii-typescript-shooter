// Browser-test helpers for tests/gl: a canvas with the real sink on it, a
// palette whose every (row, index) entry is a distinct colour, and the
// zero-tolerance pixel comparison that writes both buffers as PNGs to
// tests/.out/ on a mismatch.

import { commands, server } from 'vitest/browser';
import { PAL_ROWS, PAL_W } from '../../src/core/render/gpu-layout.ts';
import { createRenderer, type Renderer } from '../../src/web/gl/renderer.ts';

/**
 * RGBA8, PAL_W × PAL_ROWS: entry (row, i) is (4i + 3, 64·row + 17, 37i + 91·row | 1).
 * Distinct and never black, so a wrong index, row or a dropped pixel shows.
 */
export function testPalette(): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(PAL_W * PAL_ROWS * 4);
  for (let row = 0; row < PAL_ROWS; row++) {
    for (let i = 0; i < PAL_W; i++) out.set([4 * i + 3, 64 * row + 17, ((37 * i + 91 * row) & 255) | 1, 255], (row * PAL_W + i) * 4);
  }
  return out;
}

export interface GlRig {
  readonly canvas: HTMLCanvasElement;
  readonly renderer: Renderer;
  readonly events: string[];
}

/** A detached canvas with the real sink on it (the production font, or `fontRows`); context events are recorded. */
export function createRig(palette: Uint8Array<ArrayBuffer> = testPalette(), fontRows?: Uint8Array): GlRig {
  const canvas = document.createElement('canvas');
  const events: string[] = [];
  const r = createRenderer(canvas, palette, {
    lost: () => events.push('lost'),
    restored: () => events.push('restored'),
    failed: (reason) => events.push(`failed: ${reason}`),
  }, fontRows);
  if (!r.ok) throw new Error(`${server.browser}: ${r.reason}`);
  return { canvas, renderer: r.renderer, events };
}

/** Writes top-down RGBA pixels as tests/.out/<name>.png. */
async function writePng(name: string, w: number, h: number, px: Uint8Array): Promise<string> {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (ctx === null) return '(no 2d context for the PNG)';
  const img = ctx.createImageData(w, h);
  img.data.set(px.subarray(0, w * h * 4));
  ctx.putImageData(img, 0, 0);
  const b64 = c.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
  const path = `tests/.out/${name}.png`;
  await commands.writeFile(path, b64, 'base64');
  return path;
}

/**
 * Null when `actual` equals `expected` byte for byte; otherwise a message
 * naming the first differing pixel and the count, after writing both as PNGs.
 */
export async function pixelMismatch(name: string, w: number, h: number, expected: Uint8Array, actual: Uint8Array): Promise<string | null> {
  let first = -1;
  let count = 0;
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    if (expected[o] !== actual[o] || expected[o + 1] !== actual[o + 1] || expected[o + 2] !== actual[o + 2] || expected[o + 3] !== actual[o + 3]) {
      if (first < 0) first = i;
      count++;
    }
  }
  if (first < 0) return null;
  const o = first * 4;
  const rgba = (b: Uint8Array): string => `[${b[o]}, ${b[o + 1]}, ${b[o + 2]}, ${b[o + 3]}]`;
  const tag = `${name}.${server.browser}`;
  const files = [await writePng(`${tag}.mirror`, w, h, expected), await writePng(`${tag}.gl`, w, h, actual)];
  return `${tag}: ${count} of ${w * h} pixels differ; first at (${first % w}, ${Math.floor(first / w)}): mirror ${rgba(expected)}, shader ${rgba(actual)} (${files.join(', ')})`;
}
