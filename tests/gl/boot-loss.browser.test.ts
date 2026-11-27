// Context loss during the renderer's own initialization (plan: "Browser
// lifecycle and input", context loss; Phase 0 follow-up "The renderer should
// handle context loss during its own initialization").
//
// The context is lost (WEBGL_lose_context) in front of createRenderer's shader
// compile, its program link or its first texture upload. createRenderer still
// returns a sink, lost, and reports no failure; nothing is drawn while it is
// lost; on webglcontextrestored it finishes building, re-uploads the frame it
// was given meanwhile, the Session's map in the view's lower-right corner
// included (render/map-plate.ts), and reports `restored`, and that frame is the
// mirror's.
// The negative control: a compile error on a live context is still a failure.

import { describe, expect, it } from 'vitest';
import { server } from 'vitest/browser';
import { createMirrorScratch, renderMirror } from '../../src/core/render/frag-mirror.ts';
import { buildAtlas, PaletteRow } from '../../src/core/render/gpu-layout.ts';
import { panPxFor } from '../../src/core/render/pixel-map.ts';
import { createSession } from '../../src/core/session.ts';
import { createRenderer, type RendererEvents } from '../../src/web/gl/renderer.ts';
import { level } from '../determinism/shared.ts';
import { loseDuringBoot, pixelMismatch, readDrawingBuffer, testPalette, type BootLossPoint } from './util.ts';

const PALETTE = testPalette();
const POINTS: readonly BootLossPoint[] = ['compileShader', 'linkProgram', 'texSubImage2D'];

/** Resolves in the task after `type` fires: restoreContext is allowed only once the loss dispatch is done. */
const after = (target: EventTarget, type: string): Promise<void> =>
  new Promise((resolve) => target.addEventListener(type, () => setTimeout(resolve, 0), { once: true }));

function recorder(): { events: string[]; sink: RendererEvents } {
  const events: string[] = [];
  return {
    events,
    sink: { lost: () => events.push('lost'), restored: () => events.push('restored'), failed: (reason) => events.push(`failed: ${reason}`) },
  };
}

describe('context loss during createRenderer', () => {
  for (const at of POINTS) {
    it(`lost in front of the first ${at}: a lost sink, nothing drawn, and it finishes on the restore`, async () => {
      const session = createSession({ level: level('typesetter-test'), seed: 42, layout: 'pixel4a-portrait' });
      const L = session.layout;
      const cells = session.frame('cells');
      const canvas = document.createElement('canvas');
      const probe = loseDuringBoot(canvas, at);
      const lost = after(canvas, 'webglcontextlost');
      const { events, sink } = recorder();
      const r = createRenderer(canvas, PALETTE, sink);
      expect(probe.fired, `the probe lost the context in front of ${at}`).toBe(true);
      expect(r.ok, r.ok ? '' : `${server.browser}: ${r.reason}`).toBe(true);
      if (!r.ok) return;
      const renderer = r.renderer;
      try {
        expect(renderer.isLost()).toBe(true);
        expect(events).toEqual([]); // not a failure, and never reported from inside createRenderer
        // The caller lays out, uploads and presents as usual: nothing reaches the canvas.
        renderer.setLayout(L);
        renderer.upload(cells.gpu, session.overlay.gpu, session.map.plate);
        renderer.draw(cells.meta.frac);
        await lost;
        expect(events).toEqual(['lost']);
        renderer.draw(cells.meta.frac);
        expect(probe.draws, 'drawn while lost').toBe(0);

        const panPx = panPxFor(cells.meta.frac, L.cellW);
        let first: Uint8Array | null = null;
        probe.afterDraw = (gl) => {
          first ??= readDrawingBuffer(gl, L.devW, L.devH);
        };
        // The caller's restored handler presents (as main.ts and the harness do).
        canvas.addEventListener('webglcontextrestored', () => renderer.draw(cells.meta.frac), { once: true });
        const restored = after(canvas, 'webglcontextrestored');
        renderer.debugContext('restore');
        await restored;
        expect(events).toEqual(['lost', 'restored']);
        expect(renderer.isLost()).toBe(false);
        expect(first, 'presented after the restore').not.toBeNull();
        const mirror = new Uint8Array(L.devW * L.devH * 4);
        renderMirror(
          { grid: L, devW: L.devW, devH: L.devH, scene: cells.gpu, overlay: session.overlay.gpu, atlas: buildAtlas(), palette: PALETTE, paletteRow: PaletteRow.color, panPx, shakeX: 0, shakeY: 0, border: false, map: session.map.plate },
          mirror,
          createMirrorScratch(),
        );
        expect(await pixelMismatch(`boot-loss-${at}-first-present`, L.devW, L.devH, mirror, first ?? new Uint8Array(0))).toBeNull();
      } finally {
        renderer.dispose();
      }
    });
  }

  it('negative control: a compile error on a live context is still a failure', () => {
    const canvas = document.createElement('canvas');
    const getContext = canvas.getContext.bind(canvas) as (id: string, attrs?: unknown) => RenderingContext | null;
    Object.defineProperty(canvas, 'getContext', {
      configurable: true,
      value: (id: string, attrs?: unknown): RenderingContext | null => {
        const gl = getContext(id, attrs);
        if (gl instanceof WebGL2RenderingContext) {
          const source = gl.shaderSource.bind(gl);
          Object.defineProperty(gl, 'shaderSource', { configurable: true, value: (sh: WebGLShader) => source(sh, '#version 300 es\nnot glsl') });
        }
        return gl;
      },
    });
    const { events, sink } = recorder();
    const r = createRenderer(canvas, PALETTE, sink);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/^shader compile failed/);
    expect(events).toEqual([]);
  });
});
