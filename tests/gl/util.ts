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

/** A GL call during createRenderer that a boot-loss probe loses the context in front of. */
export type BootLossPoint = 'compileShader' | 'linkProgram' | 'texSubImage2D';

/** What a boot-loss probe saw on the canvas's context. */
export interface BootLossProbe {
  /** The context was lost in front of the chosen call. */
  fired: boolean;
  /** drawArrays calls made so far, on a live or a lost context. */
  draws: number;
  /** Called after every drawArrays, in the same task (the drawing buffer still holds the draw). */
  afterDraw: ((gl: WebGL2RenderingContext) => void) | null;
}

/**
 * Loses the context of `canvas` (WEBGL_lose_context) in front of the first
 * `at` call made on it, once: a loss during createRenderer's shader compile,
 * link or first texture upload. Must be called before createRenderer. The
 * context's draws are counted, so a test can assert that nothing was
 * presented while it was lost.
 */
export function loseDuringBoot(canvas: HTMLCanvasElement, at: BootLossPoint): BootLossProbe {
  const probe: BootLossProbe = { fired: false, draws: 0, afterDraw: null };
  const getContext = canvas.getContext.bind(canvas) as (id: string, attrs?: unknown) => RenderingContext | null;
  let patched = false;
  const patchedGetContext = (id: string, attrs?: unknown): RenderingContext | null => {
    const ctx = getContext(id, attrs);
    if (patched || !(ctx instanceof WebGL2RenderingContext)) return ctx;
    patched = true;
    const gl = ctx;
    const ext = gl.getExtension('WEBGL_lose_context');
    const real = (gl[at] as (...a: unknown[]) => void).bind(gl);
    Object.defineProperty(gl, at, {
      configurable: true,
      value: (...a: unknown[]): void => {
        if (!probe.fired) {
          probe.fired = true;
          ext?.loseContext();
        }
        real(...a);
      },
    });
    const draw = gl.drawArrays.bind(gl);
    Object.defineProperty(gl, 'drawArrays', {
      configurable: true,
      value: (mode: number, first: number, count: number): void => {
        draw(mode, first, count);
        probe.draws++;
        probe.afterDraw?.(gl);
      },
    });
    return gl;
  };
  Object.defineProperty(canvas, 'getContext', { configurable: true, value: patchedGetContext });
  return probe;
}

/** Reads the drawing buffer (devW × devH) top row first, in the task of the draw. */
export function readDrawingBuffer(gl: WebGL2RenderingContext, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
  const row = w * 4;
  const tmp = new Uint8Array(row);
  for (let a = 0, b = h - 1; a < b; a++, b--) {
    tmp.set(out.subarray(a * row, a * row + row));
    out.copyWithin(a * row, b * row, b * row + row);
    out.set(tmp, b * row);
  }
  return out;
}
