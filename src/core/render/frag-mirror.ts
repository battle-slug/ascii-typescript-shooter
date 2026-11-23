// TS mirror of the fragment shader (gl/shader.ts), built on render/pixel-map.ts.
// It drives the Node pixel goldens now and, from task 1.11, the byte-for-byte
// comparison against the real shader. Keep the two in lockstep: every step of
// shadePixel has a line in the GLSL main() with the same name.

import { FG, FLAGS, GLYPH, overlayWins, ROLE, TEXEL_BYTES, type ReadonlyU8 } from '../cells/buffer.ts';
import { Flag } from '../cells/roles.ts';
import { FONT_GLYPHS } from '../font/glyphs.gen.ts';
import { ATLAS_W, CELL_W, PAL_W, SIGNAL_WHITE } from './gpu-layout.ts';
import { createPixelHit, mapOverlayPixel, mapScenePixel, sceneOffsetX, sceneOffsetY, type PixelGrid, type PixelHit } from './pixel-map.ts';

export interface MirrorInput {
  readonly grid: PixelGrid;
  /** The canvas backing size in device pixels. */
  readonly devW: number;
  readonly devH: number;
  /** Scene texels, stride cols + 2. */
  readonly scene: ReadonlyU8;
  /** Overlay texels, stride cols. */
  readonly overlay: ReadonlyU8;
  /** The R8 atlas (gpu-layout.ts buildAtlas). */
  readonly atlas: ReadonlyU8;
  /** RGBA8 palette, PAL_W × PAL_ROWS. */
  readonly palette: ReadonlyU8;
  readonly paletteRow: number;
  /** panPxFor(frac, cellW): the caller computes it, the mirror clamps the sum like the shader. */
  readonly panPx: number;
  readonly shakeX: number;
  readonly shakeY: number;
}

/** Reused scratch, so a frame allocates nothing per pixel. */
export interface MirrorScratch {
  readonly s: PixelHit;
  readonly o: PixelHit;
}

export const createMirrorScratch = (): MirrorScratch => ({ s: createPixelHit(), o: createPixelHit() });

/** Writes the RGBA of device pixel (x, y), top-down, to out[at..at+3]. */
export function shadePixel(f: MirrorInput, x: number, y: number, k: MirrorScratch, out: Uint8Array, at: number): void {
  const g = f.grid;
  const offX = sceneOffsetX(f.panPx, f.shakeX, g.cellW);
  const offY = sceneOffsetY(f.shakeY, g.cellH);
  const sh = k.s;
  const oh = k.o;
  mapScenePixel(g, offX, offY, x, y, sh);
  mapOverlayPixel(g, x, y, oh);
  out[at] = 0;
  out[at + 1] = 0;
  out[at + 2] = 0;
  out[at + 3] = 255;
  if (oh.cell < 0) return; // letterbox
  const sBase = sh.cell * TEXEL_BYTES;
  const oBase = oh.cell * TEXEL_BYTES;
  const sFlags = sh.cell >= 0 ? (f.scene[sBase + FLAGS] ?? 0) : 0;
  const sRole = sh.cell >= 0 ? (f.scene[sBase + ROLE] ?? 0) : 0;
  const useOverlay = overlayWins(sFlags, sRole, f.overlay[oBase + ROLE] ?? 0);
  if (!useOverlay && sh.cell < 0) return; // exposed by the shake
  const src = useOverlay ? f.overlay : f.scene;
  const base = useOverlay ? oBase : sBase;
  const hit = useOverlay ? oh : sh;
  const glyph = Math.min(src[base + GLYPH] ?? 0, FONT_GLYPHS - 1);
  const fg = src[base + FG] ?? 0;
  const flags = src[base + FLAGS] ?? 0;
  const ink = (f.atlas[hit.gy * ATLAS_W + glyph * CELL_W + hit.gx] ?? 0) > 127;
  // reverse: the cell fills with SIGNAL_WHITE, the glyph stays in fg.
  const reverse = (flags & Flag.reverse) !== 0;
  if (!ink && !reverse) return;
  const p = (f.paletteRow * PAL_W + (ink ? fg % PAL_W : SIGNAL_WHITE)) * 4;
  out[at] = f.palette[p] ?? 0;
  out[at + 1] = f.palette[p + 1] ?? 0;
  out[at + 2] = f.palette[p + 2] ?? 0;
  out[at + 3] = 255;
}

/** Renders the whole canvas into out (devW·devH·4 bytes, top row first). */
export function renderMirror(f: MirrorInput, out: Uint8Array, k: MirrorScratch = createMirrorScratch()): void {
  for (let y = 0; y < f.devH; y++) for (let x = 0; x < f.devW; x++) shadePixel(f, x, y, k, out, (y * f.devW + x) * 4);
}
