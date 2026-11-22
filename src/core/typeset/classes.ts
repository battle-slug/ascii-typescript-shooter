// Glyph classes (task 1.1; plan: "Glyph budget"): the reserved and shared sets,
// the R3 ALLOW bitmap and the R3 check, all derived from ROLE_RULES
// (cells/roles.ts), plus the identity letters of the Stage 1 stand-in species.
//
// The R3 check reads raw texels: the scene buffer's every column (spares too, as
// the sub-cell pan shows them) and every overlay texel, or a golden frame's
// glyph and semantic planes. A cell fails when its glyph is not in ALLOW[role],
// or when its role or glyph is out of range.

import { GLYPH, GLYPH_COUNT, ROLE, TEXEL_BYTES, type CellView, type OverlayView, type ReadonlyU8 } from '../cells/buffer.ts';
import { ROLE_COUNT, ROLE_NAMES, ROLE_RULES } from '../cells/roles.ts';

const rules = ROLE_NAMES.map((name) => ROLE_RULES[name]);
const byCode = (s: string): string => [...new Set(s)].sort((a, b) => a.charCodeAt(0) - b.charCodeAt(0)).join('');

/** Every reserved glyph (each owned by one role), in code order. */
export const RESERVED_GLYPHS: string = byCode(rules.map((r) => r.owns).join(''));
/** Every glyph some role may draw that no role owns, in code order (space included). */
export const SHARED_GLYPHS: string = byCode(rules.map((r) => r.glyphs).join('').split('').filter((ch) => !RESERVED_GLYPHS.includes(ch)).join(''));

/** ALLOW[role * GLYPH_COUNT + glyph] is 1 when the role may draw the glyph (glyph n = ASCII 0x20 + n). */
export const ALLOW: Uint8Array<ArrayBuffer> = new Uint8Array(ROLE_COUNT * GLYPH_COUNT);
for (const r of rules) for (const ch of r.glyphs) ALLOW[r.id * GLYPH_COUNT + ch.charCodeAt(0) - 0x20] = 1;

/** True when `role` may draw glyph index `glyph` (false for an out-of-range role or glyph). */
export const isAllowed = (role: number, glyph: number): boolean =>
  role >= 0 && role < ROLE_COUNT && glyph >= 0 && glyph < GLYPH_COUNT && ALLOW[role * GLYPH_COUNT + glyph] === 1;

/**
 * Identity letters of the Stage 1 stand-in species (provisional; see
 * docs/architecture/typesetter.md "Identity letters"). Each passes every
 * provisional letter-screen gate on the shipped font, and so does the pair.
 */
export const SPECIES_LETTERS = Object.freeze({
  hitscan: 'm',
  projectile: 'p',
} as const);
/** The chosen identity set, as letter-screen gates it (`--chosen`). */
export const IDENTITY_LETTERS: string = Object.values(SPECIES_LETTERS).join('');

export interface R3Violation {
  /** Where the cell was read: the scene buffer, the overlay, or golden planes. */
  readonly layer: 'scene' | 'overlay' | 'plane';
  /** Logical column (−1 and cols are the scene's spare columns). */
  readonly col: number;
  readonly row: number;
  readonly glyph: number;
  readonly role: number;
}

function scanTexels(gpu: ReadonlyU8, stride: number, rows: number, colOffset: number, layer: R3Violation['layer']): R3Violation | null {
  const n = stride * rows;
  for (let i = 0; i < n; i++) {
    const o = i * TEXEL_BYTES;
    const glyph = gpu[o + GLYPH] ?? 0;
    const role = gpu[o + ROLE] ?? 0;
    if (!isAllowed(role, glyph)) {
      const col = (i % stride) - colOffset;
      return { layer, col, row: (i - (i % stride)) / stride, glyph, role };
    }
  }
  return null;
}

/** The first R3 violation in a frame (scene, spares included, then overlay), or null. */
export function findR3Violation(cells: CellView, overlay?: OverlayView): R3Violation | null {
  const { stride, rows } = cells.meta;
  return scanTexels(cells.gpu, stride, rows, 1, 'scene') ?? (overlay === undefined ? null : scanTexels(overlay.gpu, overlay.cols, overlay.rows, 0, 'overlay'));
}

/** The semantic plane's role bits (role | reverse << 5). */
const SEMANTIC_ROLE_MASK = 0x1f;

/** The first R3 violation in a golden frame's row-major glyph and semantic planes, or null. */
export function findR3ViolationInPlanes(glyph: ArrayLike<number>, semantic: ArrayLike<number>, cols: number): R3Violation | null {
  for (let i = 0; i < glyph.length; i++) {
    const g = glyph[i] ?? 0;
    const role = (semantic[i] ?? 0) & SEMANTIC_ROLE_MASK;
    if (!isAllowed(role, g)) return { layer: 'plane', col: i % cols, row: (i - (i % cols)) / cols, glyph: g, role };
  }
  return null;
}

export function formatR3Violation(v: R3Violation): string {
  const ch = v.glyph < GLYPH_COUNT ? `'${String.fromCharCode(0x20 + v.glyph)}'` : `#${v.glyph}`;
  const role = ROLE_NAMES[v.role] ?? `#${v.role}`;
  return `R3: glyph ${ch} is not allowed in role ${role} at ${v.layer} cell (${v.col}, ${v.row})`;
}
