// Annotated frames (plan: "Determinism and golden frames", frame('annotated')):
// JSON derived only from the cell buffer, for agents and tests. It holds the
// text rows, fg decoded to `family.shade`, the reverse-video cells, and per
// entity its id, role, glyph, case, cells and fg. Like goldens and copy, its
// text, fg and reverse cells read the scene and overlay composite of the
// logical window. The entities are the scene's: its entity plane and the
// entity's own texels, since an overlay texel may win one of an entity's cells
// (the aim mark over a creature body, cells/buffer.ts overlayWins).

import { cellIndex, FG, Flag, FLAGS, GLYPH, ROLE, TEXEL_BYTES, type CellView, type OverlayView } from './buffer.ts';
import { Role, type RoleName } from './roles.ts';
import { forEachTexel, GLYPH_CHARS } from './text.ts';

export type Cell = readonly [col: number, row: number];

export interface EntityJSON {
  readonly id: number;
  /** The role of the entity's letter cell if it has one, else of its first cell (its scene texels, as are glyph and fg). */
  readonly role: RoleName;
  readonly glyph: string;
  readonly case: 'upper' | 'lower' | 'none';
  /** Row-major. */
  readonly cells: readonly Cell[];
  readonly fg: string;
}

export interface FrameJSON {
  readonly format: 'annotated-v1';
  readonly tick: number;
  readonly cols: number;
  readonly rows: number;
  readonly viewRow0: number;
  readonly viewRows: number;
  readonly col0: number;
  readonly frac: number;
  readonly M: number;
  readonly layoutId: number;
  readonly options: number;
  /** Every row of the composite glyph plane. */
  readonly text: readonly string[];
  /** fg per cell as `family.shade` (fg = family·4 + shade). */
  readonly fg: readonly (readonly string[])[];
  /** Cells drawn in reverse video. */
  readonly reverse: readonly Cell[];
  /** One per non-zero entity id in the logical window, by id. */
  readonly entities: readonly EntityJSON[];
}

/** The role names in Role order. */
function roleNames(): RoleName[] {
  return (Object.keys(Role) as RoleName[]).sort((a, b) => Role[a] - Role[b]);
}

// A pure call, so a page that never annotates a frame (production: core/dev-formats.ts) drops it.
const ROLE_NAMES: readonly RoleName[] = /* @__PURE__ */ roleNames();

export const fgName = (fg: number): string => `${fg >> 2}.${fg & 3}`;

const caseOf = (ch: string): EntityJSON['case'] => (ch >= 'A' && ch <= 'Z' ? 'upper' : ch >= 'a' && ch <= 'z' ? 'lower' : 'none');

interface EntityAcc {
  cells: Cell[];
  glyph: number;
  fg: number;
  role: number;
}

export function annotateFrame(cells: CellView, overlay?: OverlayView): FrameJSON {
  const m = cells.meta;
  const text: string[] = [];
  const fg: string[][] = [];
  const reverse: Cell[] = [];
  const entities = new Map<number, EntityAcc>();
  let line = '';
  let fgRow: string[] = [];
  forEachTexel(cells, overlay, 0, m.rows, (gpu, o, c, r) => {
    const glyph = gpu[o + GLYPH] ?? 0;
    const f = gpu[o + FG] ?? 0;
    line += GLYPH_CHARS[glyph] ?? '?';
    fgRow.push(fgName(f));
    if (((gpu[o + FLAGS] ?? 0) & Flag.reverse) !== 0) reverse.push([c, r]);
    const ci = cellIndex(m.stride, c, r);
    const id = cells.entity[ci] ?? 0;
    if (id !== 0) {
      // The entity's own texel: the scene's, whichever layer the composite shows there.
      const so = ci * TEXEL_BYTES;
      const own = { glyph: cells.gpu[so + GLYPH] ?? 0, fg: cells.gpu[so + FG] ?? 0, role: cells.gpu[so + ROLE] ?? 0 };
      const e = entities.get(id);
      if (e === undefined) entities.set(id, { cells: [[c, r]], ...own });
      else {
        e.cells.push([c, r]);
        if (e.role !== Role.creatureLetter && own.role === Role.creatureLetter) Object.assign(e, own);
      }
    }
    if (c === m.cols - 1) {
      text.push(line);
      fg.push(fgRow);
      line = '';
      fgRow = [];
    }
  });
  const list: EntityJSON[] = [...entities.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([id, e]) => {
      const glyph = GLYPH_CHARS[e.glyph] ?? '?';
      return { id, role: ROLE_NAMES[e.role] ?? 'empty', glyph, case: caseOf(glyph), cells: e.cells, fg: fgName(e.fg) };
    });
  return {
    format: 'annotated-v1',
    tick: m.tick,
    cols: m.cols,
    rows: m.rows,
    viewRow0: m.viewRow0,
    viewRows: m.viewRows,
    col0: m.col0,
    frac: m.frac,
    M: m.M,
    layoutId: m.layoutId,
    options: m.options,
    text,
    fg,
    reverse,
    entities: list,
  };
}
