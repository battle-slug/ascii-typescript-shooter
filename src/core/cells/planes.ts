// Per-plane frame hashes (plan: "Determinism and golden frames", Hashes):
// replay/run.ts records one fnv1a32 per plane per tick. glyph, fg and semantic
// (role | reverse << 5, as in goldens) read the scene and overlay composite;
// entity and depth read the scene buffer. All over the logical window only,
// row-major; 16-bit planes hash as little-endian bytes.

import { cellIndex, FG, Flag, FLAGS, GLYPH, ROLE, type CellView, type OverlayView } from './buffer.ts';
import { forEachTexel, SEMANTIC_REVERSE } from './text.ts';
import { FNV1A32_OFFSET, FNV1A32_PRIME } from '../math/hash.ts';

// A pure call, so a page that never hashes a frame (production: core/dev-formats.ts) drops it.
export const PLANES = /* @__PURE__ */ Object.freeze(['glyph', 'fg', 'semantic', 'entity', 'depth'] as const);
export type PlaneName = (typeof PLANES)[number];
export type PlaneHashes = { readonly [K in PlaneName]: number };

const step = (h: number, byte: number): number => Math.imul(h ^ byte, FNV1A32_PRIME) >>> 0;

export function planeHashes(cells: CellView, overlay?: OverlayView): PlaneHashes {
  const { stride, rows } = cells.meta;
  let glyph = FNV1A32_OFFSET;
  let fg = FNV1A32_OFFSET;
  let semantic = FNV1A32_OFFSET;
  let entity = FNV1A32_OFFSET;
  let depth = FNV1A32_OFFSET;
  forEachTexel(cells, overlay, 0, rows, (gpu, o, c, r) => {
    glyph = step(glyph, gpu[o + GLYPH] ?? 0);
    fg = step(fg, gpu[o + FG] ?? 0);
    const reverse = ((gpu[o + FLAGS] ?? 0) & Flag.reverse) !== 0;
    semantic = step(semantic, (gpu[o + ROLE] ?? 0) | (reverse ? SEMANTIC_REVERSE : 0));
    const i = cellIndex(stride, c, r);
    const e = cells.entity[i] ?? 0;
    const d = cells.depth[i] ?? 0;
    entity = step(step(entity, e & 0xff), e >>> 8);
    depth = step(step(depth, d & 0xff), d >>> 8);
  });
  return { glyph, fg, semantic, entity, depth };
}
