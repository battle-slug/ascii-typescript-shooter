// The first browser test (plan: "Research Insights: CI and determinism"): the
// engine must give us WebGL2. It fails loudly when it does not, because every
// other GL test would then prove nothing; never skip it. The renderer string
// and MAX_TEXTURE_SIZE are recorded as test annotations (and on the console),
// so a CI log shows which GL stack (SwiftShader, ANGLE Metal, ...) ran.

import { expect, it } from 'vitest';
import { server } from 'vitest/browser';
import { CONTEXT_ATTRIBUTES } from '../../src/web/gl/renderer.ts';

it('WebGL2 is available, with integer textures, and names its renderer', async ({ annotate }) => {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', CONTEXT_ATTRIBUTES);
  expect(gl, `${server.browser}: no WebGL2 context. CI lost software GL; do not skip this test`).not.toBeNull();
  if (gl === null) return;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = String(ext === null ? gl.getParameter(gl.RENDERER) : gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
  const vendor = String(ext === null ? gl.getParameter(gl.VENDOR) : gl.getParameter(ext.UNMASKED_VENDOR_WEBGL));
  const maxTex = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE));
  const version = String(gl.getParameter(gl.VERSION));
  const line = `${server.browser} on ${server.platform}: renderer="${renderer}" vendor="${vendor}" version="${version}" MAX_TEXTURE_SIZE=${maxTex}`;
  console.log(`[gl-backend] ${line}`);
  await annotate(line, 'gl-renderer');
  expect(version).toMatch(/WebGL 2/);
  // The layouts need the widest scene texture (cols + 2 ≤ 162) and canvases up to 2560 px.
  expect(maxTex).toBeGreaterThanOrEqual(4096);
  // An RGBA8UI texture must be allocatable (the cell layers).
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8UI, 4, 4);
  expect(gl.getError()).toBe(gl.NO_ERROR);
  gl.getExtension('WEBGL_lose_context')?.loseContext();
});
