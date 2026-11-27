// GLSL ES 3.00 sources for the WebGL2 sink (plan: "WebGL2 sink").
//
// The fragment shader is written line by line from src/core/render/pixel-map.ts
// and mirrors src/core/render/frag-mirror.ts shadePixel(); each block below is
// labelled with the TS function it transcribes. Constants come from
// render/gpu-layout.ts as #defines, injected once at program creation.
//
// The map in the view's lower-right corner (core/render/map-plate.ts, at the
// user's request, before Stage 2): its plate, uMap, covers its square at the
// grid's lower right, CELL_H font px a map row (uMapH rows), over both layers,
// but where the scene cell is a hitscan warning or a projectile head:
// MAP_PIERCES, the macro render/map-pierce.ts builds from its one table, which
// the mirror calls too. It comes after the shared #defines, from the map's own
// module: gpu-layout.ts is in the size-gated typesetter library, which bundles
// no map module (tools/size.ts).

import { glslDefines } from '../../core/render/gpu-layout.ts';
import { mapPierceMacro } from '../../core/render/map-pierce.ts';

/** A fullscreen triangle from gl_VertexID: no attributes, no buffers. */
export const VERTEX_SOURCE = `#version 300 es
precision highp float;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export function fragmentSource(): string {
  return `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
precision highp sampler2D;
${glslDefines()}
${mapPierceMacro()}

uniform usampler2D uScene;    // RGBA8UI, (cols + 2) x rows
uniform usampler2D uOverlay;  // RGBA8UI, cols x rows
uniform sampler2D uAtlas;     // R8, ATLAS_W x ATLAS_H
uniform sampler2D uPalette;   // RGBA8, PAL_W x PAL_ROWS
uniform ivec2 uCanvas;        // backing size, device px
uniform ivec2 uGrid;          // cols, rows
uniform ivec2 uCell;          // cellW, cellH, device px
uniform ivec2 uMargin;        // marginX, marginY
uniform int uPanPx;           // panPxFor(frac, cellW), computed on the CPU
uniform ivec2 uShakePx;       // shake and head-bob (Stage 3), 0 for now
uniform int uPalRow;
uniform int uBorder;          // 1 while the frame border shows (renderer setBorder)
uniform usampler2D uMap;      // R8UI: the map's plate, 0 black, else palette entry + 1
uniform int uMapH;            // the map's rows; 0: no map

out vec4 outColor;

void main() {
  // Top-down device pixel.
  int x = int(gl_FragCoord.x);
  int y = uCanvas.y - 1 - int(gl_FragCoord.y);
  outColor = vec4(0.0, 0.0, 0.0, 1.0);

  // sceneOffsetX, sceneOffsetY
  int offX = clamp(uPanPx + uShakePx.x, 1 - uCell.x, uCell.x - 1);
  int offY = clamp(uShakePx.y, -uCell.y, uCell.y);

  // inBorder: the ground each return below leaves, black or, while the border shows, BORDER_FG in its region.
  int px = x - uMargin.x;
  int py = y - uMargin.y;
  int s = uCell.x / CELL_W;
  int b = BORDER_FONT_PX * s;
  if (uBorder != 0 && (px < b || py < b || px >= uGrid.x * uCell.x - b || py >= uGrid.y * uCell.y - b)) {
    outColor = vec4(texelFetch(uPalette, ivec2(BORDER_FG, uPalRow), 0).rgb, 1.0);
  }

  // inGrid: the letterbox keeps the ground.
  if (px < 0 || py < 0 || px >= uGrid.x * uCell.x || py >= uGrid.y * uCell.y) return;

  // mapScenePixel: non-negative ints, biased by the spare column.
  int qx = px + uCell.x + offX;
  int qy = py + uCell.y + offY;
  int sCol = qx / uCell.x;
  int sRow = qy / uCell.y - 1;
  int sPx = qx % uCell.x;
  int sPy = qy % uCell.y;
  bool exposed = sRow < 0 || sRow >= uGrid.y;

  // mapOverlayPixel: unpanned, unshaken.
  int oCol = px / uCell.x;
  int oRow = py / uCell.y;
  int oPx = px % uCell.x;
  int oPy = py % uCell.y;

  uvec4 st = exposed ? uvec4(0u) : texelFetch(uScene, ivec2(sCol, sRow), 0);
  uvec4 ot = texelFetch(uOverlay, ivec2(oCol, oRow), 0);

  // mapPlate: the plate over its square at the grid's lower right, black keeping the ground, unless the scene cell shows through.
  int side = CELL_H * uMapH * s;
  int mx = px - uGrid.x * uCell.x + side;
  int my = py - uGrid.y * uCell.y + side;
  if (side > 0 && mx >= 0 && my >= 0 && !MAP_PIERCES(st[T_ROLE], st[T_FLAGS])) {
    uint v = texelFetch(uMap, ivec2(mx / s, my / s), 0).r;
    if (v != 0u) outColor = vec4(texelFetch(uPalette, ivec2(int(v) - 1, uPalRow), 0).rgb, 1.0);
    return;
  }

  // overlayWins (R5a, and OVER_ACTOR: the aim mark beats a creature body)
  bool useOverlay = ot[T_ROLE] != uint(ROLE_EMPTY) && ((st[T_FLAGS] & uint(FLAG_ACTOR)) == 0u || OVER_ACTOR(ot[T_ROLE], st[T_ROLE]));
  if (!useOverlay && exposed) return;
  uvec4 t = useOverlay ? ot : st;
  int gx = (useOverlay ? oPx : sPx) / s;
  int gy = (useOverlay ? oPy : sPy) / s;

  int glyph = min(int(t[T_GLYPH]), FONT_GLYPHS - 1);
  bool ink = texelFetch(uAtlas, ivec2(glyph * CELL_W + gx, gy), 0).r > 0.5;
  // reverse: the cell fills with SIGNAL_WHITE, the glyph stays in fg.
  bool reverse = (t[T_FLAGS] & uint(FLAG_REVERSE)) != 0u;
  if (!ink && !reverse) return;
  int entry = ink ? int(t[T_FG]) % PAL_W : SIGNAL_WHITE;
  outColor = vec4(texelFetch(uPalette, ivec2(entry, uPalRow), 0).rgb, 1.0);
}
`;
}
