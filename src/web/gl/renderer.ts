// The WebGL2 sink (plan: "WebGL2 sink"): program, textures, uploads, context loss.
//
// - Two cell layers: uScene (RGBA8UI, (cols + 2) × rows, panned) and uOverlay
//   (RGBA8UI, cols × rows, unpanned), an R8 glyph atlas and an RGBA8 palette
//   (PAL_W × PAL_ROWS). The atlas is the production font's unless the caller
//   passes another font's rows (`?font=`, dev and preview only: main.ts). NEAREST filtering everywhere: an integer texture with
//   any other filter samples as black.
// - Cell textures: texStorage2D once per layout, then one texSubImage2D per
//   layer when a new tick frame exists. A present without a new frame only draws.
// - The map in the view's lower-right corner (core/render/map-plate.ts, at the
//   user's request, before Stage 2): an R8UI MAP_MAX × MAP_MAX texture on unit
//   4, made once with the program. upload's third argument, the Session's
//   plate, fills its top-left size × size with one texSubImage2D from the
//   plate's own array (rows of 12h bytes, tightly packed at UNPACK_ALIGNMENT
//   1) and sets uMapH, the map's rows; without a plate there is no map, and a
//   layout change shows none until the next upload, as it shows no cells.
// - Never in the loop: getError, getParameter, readPixels or finish. The one
//   readPixels is renderAndRead, a dev-only test seam (tests/gl/sink.browser.test.ts).
// - Context loss: `webglcontextlost` calls preventDefault() and reports; on
//   `webglcontextrestored` every GL object is rebuilt from CPU state (the last
//   layout and uploaded buffers, the map's plate among them). RenderState is
//   not ours and is never touched.
//   The palette row and the frame border (setBorder: R15's margins turn red
//   for a moment on a player hit) are CPU state too, set on every draw, so a
//   restore keeps them.
//   A compile or link failure checks isContextLost() first: a lost context is
//   not an error, it waits for the restore.
// - A loss during createRenderer itself (the shader compile, the link or the
//   first texture upload) is not a failure either: the sink comes back lost
//   (isLost() true, so the caller pauses), draws nothing, and finishes building
//   on the restore like any other. The listeners are on the canvas before the
//   first GL call, so the loss is always preventDefault()ed and restorable;
//   events.lost() is never called from inside createRenderer.

import { createOverlayBuffer, type ReadonlyU8 } from '../../core/cells/buffer.ts';
import type { Layout } from '../../core/layout/solve.ts';
import { ATLAS_H, ATLAS_W, buildAtlas, CELL_H, PAL_ROWS, PAL_W, PaletteRow } from '../../core/render/gpu-layout.ts';
import { MAP_MAX } from '../../core/render/map-plate.ts';
import { panPxFor } from '../../core/render/pixel-map.ts';
import { fragmentSource, VERTEX_SOURCE } from './shader.ts';

/** The plan's context attributes. */
export const CONTEXT_ATTRIBUTES: WebGLContextAttributes = Object.freeze({
  alpha: false,
  antialias: false,
  depth: false,
  stencil: false,
  preserveDrawingBuffer: false,
  powerPreference: 'default',
});

export interface RendererEvents {
  /**
   * The context was lost (set PAUSE_CTX_LOST). Never called from inside
   * createRenderer: a sink that comes back lost says so through isLost().
   */
  lost(): void;
  /** GL objects are rebuilt; draw once, then clear PAUSE_CTX_LOST. */
  restored(): void;
  /** A non-loss failure after a restore (compile error): show the text screen. */
  failed(reason: string): void;
}

export interface Renderer {
  readonly canvas: HTMLCanvasElement;
  /** Sizes the backing store to the layout and reallocates the cell textures. */
  setLayout(L: Layout): void;
  /**
   * Uploads a new tick frame: scene (stride cols + 2), overlay (stride cols) and the map's plate (Session.map.plate),
   * drawn over its square at the grid's lower right. Without a plate, or with one of size 0, the frame has no map.
   */
  upload(scene: ReadonlyU8, overlay: ReadonlyU8, map?: MapImage): void;
  /** Presents the last uploaded frame with its sub-cell pan. */
  draw(frac: number): void;
  /** The palette row draw() samples (PaletteRow; core/typeset/palette.ts paletteRowFor). Survives a context restore. */
  setPaletteRow(row: number): void;
  /** The row draw() samples. */
  readonly paletteRow: number;
  /** Replaces the palette texture (PAL_W × PAL_ROWS RGBA8: a threat preset or ?cvd= change). Survives a context restore. */
  setPalette(bytes: ReadonlyU8): void;
  /**
   * Shows the frame border on every draw until set off (the shader's uBorder: BORDER_FG on the black pixels of the
   * letterbox and the grid's outer BORDER_FONT_PX font px, in the palette row). Off at creation. Survives a context restore.
   */
  setBorder(on: boolean): void;
  /** The context is lost, or was lost during createRenderer and not yet restored: pause, nothing is drawn. */
  isLost(): boolean;
  /**
   * Test seam, dev and preview only (a no-op returning false in production),
   * never called from the game loop: draws the last uploaded frame with these
   * pan and shake offsets (device px; the shader clamps them), palette row and
   * frame border, then reads the canvas back in the same task
   * (preserveDrawingBuffer is false) into `out`, devW·devH·4 RGBA bytes, top
   * row first. The uniforms go back to the defaults afterwards (no shake, the
   * set palette row and border). False when lost, unlaid or `out` is short.
   */
  renderAndRead(shot: RenderShot, out: Uint8Array): boolean;
  /**
   * Dev and preview only (compiled out of production): WEBGL_lose_context, to
   * exercise loss and restore. 'toggle' loses a live context and restores a lost one.
   */
  debugContext(op: 'lose' | 'restore' | 'toggle'): void;
  dispose(): void;
}

/** One renderAndRead draw. */
export interface RenderShot {
  readonly panPx: number;
  readonly shakeX: number;
  readonly shakeY: number;
  readonly palRow: number;
  /** The frame border shows (uBorder). */
  readonly border: boolean;
}

/**
 * A map's plate as the sink takes it (core/render/map-plate.ts MapPlate is one): size × size font px, row-major with
 * stride size, each 0 for black (the pixel keeps its ground) or a palette entry + 1; size is CELL_H × the map's
 * rows, at most MAP_MAX, and 0 for none.
 */
export interface MapImage {
  readonly px: ReadonlyU8;
  readonly size: number;
}

/** No map: upload's default. */
const NO_MAP: MapImage = Object.freeze({ px: new Uint8Array(0), size: 0 });

export type RendererResult = { readonly ok: true; readonly renderer: Renderer } | { readonly ok: false; readonly reason: string };

interface Gpu {
  program: WebGLProgram;
  vao: WebGLVertexArrayObject;
  atlas: WebGLTexture;
  palette: WebGLTexture;
  scene: WebGLTexture | null;
  overlay: WebGLTexture | null;
  /** The map's plate, R8UI MAP_MAX × MAP_MAX. */
  map: WebGLTexture;
  u: Uniforms;
}

interface Uniforms {
  canvas: WebGLUniformLocation | null;
  grid: WebGLUniformLocation | null;
  cell: WebGLUniformLocation | null;
  margin: WebGLUniformLocation | null;
  panPx: WebGLUniformLocation | null;
  shakePx: WebGLUniformLocation | null;
  palRow: WebGLUniformLocation | null;
  border: WebGLUniformLocation | null;
  mapH: WebGLUniformLocation | null;
}

/** Texture units. */
const UNIT_SCENE = 0;
const UNIT_OVERLAY = 1;
const UNIT_ATLAS = 2;
const UNIT_PALETTE = 3;
const UNIT_MAP = 4;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | string {
  const sh = gl.createShader(type);
  if (sh === null) return 'createShader failed';
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (gl.getShaderParameter(sh, gl.COMPILE_STATUS) !== true) {
    const log = gl.getShaderInfoLog(sh) ?? '';
    gl.deleteShader(sh);
    return `shader compile failed: ${log}`;
  }
  return sh;
}

function texture(gl: WebGL2RenderingContext, unit: number): WebGLTexture {
  const t = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

/** Builds every GL object. Returns a reason string on failure. */
function build(gl: WebGL2RenderingContext, atlasBytes: Uint8Array<ArrayBuffer>, paletteBytes: ReadonlyU8): Gpu | string {
  const vs = compile(gl, gl.VERTEX_SHADER, VERTEX_SOURCE);
  if (typeof vs === 'string') return vs;
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragmentSource());
  if (typeof fs === 'string') return fs;
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true) return `program link failed: ${gl.getProgramInfoLog(program) ?? ''}`;
  gl.useProgram(program);
  gl.uniform1i(gl.getUniformLocation(program, 'uScene'), UNIT_SCENE);
  gl.uniform1i(gl.getUniformLocation(program, 'uOverlay'), UNIT_OVERLAY);
  gl.uniform1i(gl.getUniformLocation(program, 'uAtlas'), UNIT_ATLAS);
  gl.uniform1i(gl.getUniformLocation(program, 'uPalette'), UNIT_PALETTE);
  gl.uniform1i(gl.getUniformLocation(program, 'uMap'), UNIT_MAP);
  const u: Uniforms = {
    canvas: gl.getUniformLocation(program, 'uCanvas'),
    grid: gl.getUniformLocation(program, 'uGrid'),
    cell: gl.getUniformLocation(program, 'uCell'),
    margin: gl.getUniformLocation(program, 'uMargin'),
    panPx: gl.getUniformLocation(program, 'uPanPx'),
    shakePx: gl.getUniformLocation(program, 'uShakePx'),
    palRow: gl.getUniformLocation(program, 'uPalRow'),
    border: gl.getUniformLocation(program, 'uBorder'),
    mapH: gl.getUniformLocation(program, 'uMapH'),
  };
  gl.uniform2i(u.shakePx, 0, 0);
  gl.uniform1i(u.palRow, PaletteRow.color);
  gl.uniform1i(u.border, 0);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const atlas = texture(gl, UNIT_ATLAS);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, ATLAS_W, ATLAS_H);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, ATLAS_W, ATLAS_H, gl.RED, gl.UNSIGNED_BYTE, atlasBytes);
  const palette = texture(gl, UNIT_PALETTE);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, PAL_W, PAL_ROWS);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, PAL_W, PAL_ROWS, gl.RGBA, gl.UNSIGNED_BYTE, paletteBytes as Uint8Array<ArrayBuffer>);
  const map = texture(gl, UNIT_MAP);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8UI, MAP_MAX, MAP_MAX);
  gl.disable(gl.DITHER);
  return { program, vao, atlas, palette, scene: null, overlay: null, map, u };
}

/**
 * Creates the sink on `canvas` with an RGBA8 palette of PAL_W × PAL_ROWS and
 * the glyph atlas of `fontRows` (font/registry.ts FontSource rows; the
 * production font by default). Fails (no WebGL2, or a compile error on a live
 * context) with a reason the caller shows as the text screen. A context lost
 * during it is not a failure: the sink comes back with isLost() true (the
 * caller pauses), and its restore finishes the build and reports `restored`.
 */
export function createRenderer(canvas: HTMLCanvasElement, initialPalette: ReadonlyU8, events: RendererEvents, fontRows?: Uint8Array): RendererResult {
  let paletteBytes = initialPalette;
  const gl = canvas.getContext('webgl2', CONTEXT_ATTRIBUTES);
  if (gl === null) return { ok: false, reason: 'WebGL2 is not available in this browser.' };
  const atlasBytes = buildAtlas(fontRows);
  let gpu: Gpu | null = null;
  let lost = false;
  /** Inside createRenderer: a loss is reported through isLost(), not events.lost(). */
  let booting = true;
  let layout: Layout | null = null;
  // CPU copies of the last upload, for a rebuild after a restore.
  let lastScene: ReadonlyU8 | null = null;
  let lastOverlay: ReadonlyU8 | null = null;
  let lastMap: MapImage = NO_MAP;
  // getExtension returns null once the context is lost: fetch it before the first GL call can lose it.
  let loseExt: WEBGL_lose_context | null = __DEV_TOOLS__ ? gl.getExtension('WEBGL_lose_context') : null;
  let palRow: number = PaletteRow.color;
  let border = false;

  const allocateCells = (g: Gpu, L: Layout): void => {
    if (g.scene !== null) gl.deleteTexture(g.scene);
    if (g.overlay !== null) gl.deleteTexture(g.overlay);
    g.scene = texture(gl, UNIT_SCENE);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8UI, L.cols + 2, L.rows);
    g.overlay = texture(gl, UNIT_OVERLAY);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8UI, L.cols, L.rows);
    // Until the first upload, the overlay must be transparent, not undefined.
    const empty = createOverlayBuffer(L.cols, L.rows).gpu;
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, L.cols, L.rows, gl.RGBA_INTEGER, gl.UNSIGNED_BYTE, empty);
    gl.useProgram(g.program);
    gl.uniform2i(g.u.canvas, L.devW, L.devH);
    gl.uniform2i(g.u.grid, L.cols, L.rows);
    gl.uniform2i(g.u.cell, L.cellW, L.cellH);
    gl.uniform2i(g.u.margin, L.marginX, L.marginY);
    // No map until the first upload, as no cells.
    gl.uniform1i(g.u.mapH, 0);
  };

  const uploadTo = (g: Gpu, L: Layout, scene: ReadonlyU8, overlay: ReadonlyU8, map: MapImage): void => {
    gl.activeTexture(gl.TEXTURE0 + UNIT_SCENE);
    gl.bindTexture(gl.TEXTURE_2D, g.scene);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, L.cols + 2, L.rows, gl.RGBA_INTEGER, gl.UNSIGNED_BYTE, scene as Uint8Array<ArrayBuffer>);
    gl.activeTexture(gl.TEXTURE0 + UNIT_OVERLAY);
    gl.bindTexture(gl.TEXTURE_2D, g.overlay);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, L.cols, L.rows, gl.RGBA_INTEGER, gl.UNSIGNED_BYTE, overlay as Uint8Array<ArrayBuffer>);
    // The plate's first size² bytes, from its own array: no copy, no subarray.
    if (map.size > 0) {
      gl.activeTexture(gl.TEXTURE0 + UNIT_MAP);
      gl.bindTexture(gl.TEXTURE_2D, g.map);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, map.size, map.size, gl.RED_INTEGER, gl.UNSIGNED_BYTE, map.px as Uint8Array<ArrayBuffer>);
    }
    gl.useProgram(g.program);
    gl.uniform1i(g.u.mapH, map.size / CELL_H);
  };

  const onLost = (e: Event): void => {
    e.preventDefault();
    lost = true;
    gpu = null; // every object died with the context
    if (!booting) events.lost();
  };
  /** Builds every GL object, then the cells and the last frame. False when the context was lost meanwhile. */
  const rebuild = (): boolean => {
    const g = build(gl, atlasBytes, paletteBytes);
    // A build on a context lost part-way through holds dead objects, or failed for that reason alone.
    if (gl.isContextLost()) return false;
    if (typeof g === 'string') {
      events.failed(g);
      return false;
    }
    if (layout !== null) {
      allocateCells(g, layout);
      if (lastScene !== null && lastOverlay !== null) uploadTo(g, layout, lastScene, lastOverlay, lastMap);
      if (gl.isContextLost()) return false;
    }
    gpu = g;
    lost = false;
    return true;
  };
  const onRestored = (): void => {
    // Lost again, or a compile error (reported): wait for the next restore, or stay down.
    if (rebuild()) events.restored();
  };
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);

  const first = build(gl, atlasBytes, paletteBytes);
  if (gl.isContextLost()) {
    // Lost during the compile, the link or the first upload: not an error. Draw nothing until the restore.
    lost = true;
  } else if (typeof first === 'string') {
    canvas.removeEventListener('webglcontextlost', onLost);
    canvas.removeEventListener('webglcontextrestored', onRestored);
    return { ok: false, reason: first };
  } else {
    gpu = first;
  }
  booting = false;

  const renderer: Renderer = {
    canvas,
    setLayout(L) {
      layout = L;
      lastScene = null;
      lastOverlay = null;
      lastMap = NO_MAP;
      // The backing store is set from the layout, never derived from CSS.
      if (canvas.width !== L.devW) canvas.width = L.devW;
      if (canvas.height !== L.devH) canvas.height = L.devH;
      if (gpu !== null && !lost) allocateCells(gpu, L);
    },
    upload(scene, overlay, map = NO_MAP) {
      lastScene = scene;
      lastOverlay = overlay;
      lastMap = map;
      if (gpu !== null && !lost && layout !== null) uploadTo(gpu, layout, scene, overlay, map);
    },
    draw(frac) {
      if (gpu === null || lost || layout === null) return;
      gl.viewport(0, 0, layout.devW, layout.devH);
      gl.useProgram(gpu.program);
      gl.uniform1i(gpu.u.panPx, panPxFor(frac, layout.cellW));
      gl.uniform1i(gpu.u.palRow, palRow);
      gl.uniform1i(gpu.u.border, border ? 1 : 0);
      gl.bindVertexArray(gpu.vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    setPaletteRow(row) {
      palRow = row;
    },
    setBorder(on) {
      border = on;
    },
    get paletteRow() {
      return palRow;
    },
    setPalette(bytes) {
      if (bytes.length !== PAL_W * PAL_ROWS * 4) throw new RangeError(`a palette has ${PAL_W * PAL_ROWS * 4} bytes`);
      paletteBytes = bytes;
      if (gpu === null || lost) return;
      gl.activeTexture(gl.TEXTURE0 + UNIT_PALETTE);
      gl.bindTexture(gl.TEXTURE_2D, gpu.palette);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, PAL_W, PAL_ROWS, gl.RGBA, gl.UNSIGNED_BYTE, bytes as Uint8Array<ArrayBuffer>);
    },
    isLost: () => lost,
    renderAndRead(shot, out) {
      if (!__DEV_TOOLS__) return false;
      if (gpu === null || lost || layout === null) return false;
      const { devW, devH } = layout;
      const row = devW * 4;
      if (out.length < row * devH) return false;
      gl.viewport(0, 0, devW, devH);
      gl.useProgram(gpu.program);
      gl.uniform1i(gpu.u.panPx, shot.panPx);
      gl.uniform2i(gpu.u.shakePx, shot.shakeX, shot.shakeY);
      gl.uniform1i(gpu.u.palRow, shot.palRow);
      gl.uniform1i(gpu.u.border, shot.border ? 1 : 0);
      gl.bindVertexArray(gpu.vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
      gl.readPixels(0, 0, devW, devH, gl.RGBA, gl.UNSIGNED_BYTE, out);
      gl.uniform2i(gpu.u.shakePx, 0, 0);
      gl.uniform1i(gpu.u.palRow, palRow);
      gl.uniform1i(gpu.u.border, border ? 1 : 0);
      // readPixels returns the bottom row first: flip to top-down.
      const tmp = new Uint8Array(row);
      for (let a = 0, b = devH - 1; a < b; a++, b--) {
        tmp.set(out.subarray(a * row, a * row + row));
        out.copyWithin(a * row, b * row, b * row + row);
        out.set(tmp, b * row);
      }
      return true;
    },
    debugContext(op) {
      if (!__DEV_TOOLS__) return;
      loseExt ??= gl.getExtension('WEBGL_lose_context');
      const ext = loseExt;
      if (ext === null) return;
      if (op === 'restore' || (op === 'toggle' && lost)) {
        if (lost) ext.restoreContext();
      } else if (!lost) ext.loseContext();
    },
    dispose() {
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      gpu = null;
    },
  };
  return { ok: true, renderer };
}
