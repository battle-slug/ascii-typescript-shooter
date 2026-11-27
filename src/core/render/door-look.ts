// The door look (origin R7 and R1's door frames, plan task 2.3; drawn before Stage 2 at the user's request): a pass
// that runs right after typesetFrame, over the frame typeset from the same cast, and draws every door, switch and lift
// from that cast, so each is told from the plain wall beside it by its shape (R3, R11) and a locked door shows which
// key opens it.
// Page-only: it reads the grid's tags and each door's open height, which the typesetter (the size-gated R21 library)
// never reads, and the library bundles no door module (tools/size.ts).
//
// Each span of a column's two rays takes a part from the live grid's tags (`surf >>> 3` is the cell whose face the
// span is, as the light pass reads it):
//   - a door's face (the cell carries Tag.door), a plain door or a locked one by its key. A sample of it is the leaf
//     below the door's open height (`open`: the pristine level's ceilH, since doors are stored open), the header at
//     or above it;
//   - a switch's face (a solid cell with Tag.switch), a lift's riser (a wall of a cell with Tag.lift) and a lift's top
//     (a floor span of such a cell: the caster never merges a lift's floor with another floor, render/caster.ts, so
//     the span is all lift): all leaf, whatever their height;
//   - a post: a solid plain wall's face beside a door, on the one ray whose hit along the face lies within one ray
//     step of the edge the wall shares with a door cell, while that step is at most POST_STEP (the door spans 4
//     columns or more), and only where the door's own face on that side is exposed (the cell across it is open), so
//     a wall that meets a door out of the door's plane takes no frame. The hit is the ray's crossing of the face's
//     own grid line, from the pose, in doubles (a span's Float32 depth can carry a hit at a cell's corner across it,
//     onto the other edge); the neighbour along a north or south face is taken on the grid only, never wrapped to
//     the next row. A post samples only below its door's open height. `[` stands left of the door as seen and `]`
//     right of it: along a face the hit grows rightward as seen on west and south faces and leftward on east and
//     north faces.
// A cell is a post where half of its post ray's samples are post; else a cell with 4 or more of its 8 samples on a
// door, a switch or a lift is a leaf of that kind when its leaf samples are at least its header samples, else header.
// In each column only the lowest cell of a header draws, the lintel `_`, over the leaf, the rising leaf or the open
// gap; the rest of the header keeps the wall's tone. A post's column draws no lintel and no door's sign: where its
// other ray would put the door's sign, at a slanted corner, the post stands. A door with no wall beside it in its own
// plane (one that fills a passage) has no post, and open it is a plain gap; a door in a corner has one.
//   - a leaf draws its kind's sign: `=` on a plain door; on a locked door its key's sign, `! ? &`, the symbol the key
//     pickup shows in its braces, in its key's family at the map's key entries (render/map-plate.ts MAP_KEY); `^` on
//     a switch in tech, `~` on a lift in metal (each R7 role a muted family of its own: doors wood);
//   - the posts and the lintel are door brown (wood) on every door, never a key colour; a switch and a lift have no
//     frame.
// Light (R8): the frame, a plain door's, a switch's and a lift's sign take the shade whose glyph is nearest the cell's
// tone glyph on stone (` . :` 0, `;` 1, `+ %` 2, `#` 3), so they dim and fade as the wall or the floor under them does
// and differ from it by shape; a key's sign keeps its key's one flash-safe entry in every light (the key families
// cannot dim: only those entries keep `?` and `&` under the flash step). A cell the tone left blank (total darkness)
// stays blank.
// Far (under 4 columns) a door has no post: it is its sign, with its lintel where the room is taller than the door.
// Every cell this draws is under FLASH_DELTA in every palette row (tests/palette/palette.test.ts), so a door cell
// changes no flash verdict by construction.
// Actors and the overlay win: only cells still role architecture with ink are rewritten, so every claimed cell (a
// creature, its outline, a projectile, a pickup) keeps its texel, and the door roles, priority 11 and never actors,
// leave the overlay composite as it is over a wall.
// Each column from its own two rays only, so a whole-column turn scrolls it unchanged (R12). Stateless: the look is
// a function of the cast, the live grid and the pristine heights, so a restore at any tick redraws every door, and a
// door mid-opening leaves no residue. No allocation per frame: the scratch is made per layout (createDoorLook); no
// double crosses a call, since drawDoors computes its doubles in place and calls nothing but Math.floor, which the
// JIT inlines (as in the caster's traversal).

import type { CellBuffer } from '../cells/buffer.ts';
import { Role } from '../cells/roles.ts';
import { Family } from '../typeset/palette.gen.ts';
import type { Caster } from './caster.ts';
import { BEYOND, Face, SpanKind, Tag, type Pose, type WorldGrid } from './contracts.ts';

/** A door's frame shows while the ray step on the wall beside it is at most this many cells: the door spans 4 columns or more. */
export const POST_STEP = 0.125;

/**
 * Each kind's sign, as a glyph index (ASCII − 32): a plain door's `=`, a locked door's by its key 1-3 `! ? &`, a
 * switch's `^` and a lift's `~`.
 */
export const SIGN_GLYPH: readonly number[] = Object.freeze([29, 1, 31, 6, 62, 94]);
/**
 * Each kind's fg: a plain door's sign in wood, a switch's in tech and a lift's in metal, each at the shade the light
 * gives it (this is shade 0); a key's sign at its key's one flash-safe entry in every light, keyA 3, keyB 0 and keyC
 * 0: the map's key entries.
 */
export const SIGN_FG: readonly number[] = Object.freeze([Family.wood * 4, Family.keyA * 4 + 3, Family.keyB * 4, Family.keyC * 4, Family.tech * 4, Family.metal * 4]);
/** Each kind's role. */
const SIGN_ROLE: readonly number[] = [Role.door, Role.keyDoor, Role.keyDoor, Role.keyDoor, Role.switch, Role.lift];
/** The frame's glyphs (ASCII − 32): the posts `[` (left of the door as seen) and `]`, and the lintel `_`. */
export const POST_LEFT = 59;
export const POST_RIGHT = 61;
export const LINTEL = 63;

/** The tone glyphs (ASCII − 32) that pick the frame's shade: `;` 1, `+` and `%` 2, `#` 3 (` . :` 0). */
const TONE_SEMI = 27;
const TONE_PLUS = 11;
const TONE_PERCENT = 5;
const TONE_HASH = 3;

/**
 * Parts and classes. A span's part: 0 none; 1-4 a door's face, kind + 1 (0 a plain door, 1-3 a locked door by its
 * key); SWITCH a switch's face; LIFT a lift's riser or top; POST_L and POST_R a post. A cell's class: 0 none, 1-6 the
 * sign of a kind, HEADER, POST_L or POST_R.
 */
const SWITCH = 5;
const LIFT = 6;
const HEADER = 7;
const POST_L = 8;
const POST_R = 9;
/** The open height · 16 a switch's or a lift's part carries: 0x7fff/16 cells, above every sample, so all of it is leaf. */
const ALL_LEAF = 0x7fff * 16;

/** The pass's scratch, made per layout with the caster. */
export interface DoorLook {
  /**
   * Per span of a column's two rays (ray s's span i at s·maxSpans + i): its door's open height (1/16 cell) · 16 + its
   * part (ALL_LEAF + its part on a switch or a lift).
   */
  readonly part: Int32Array;
  /** Per row of a column: its class, then a 0 past the last row. */
  readonly cls: Uint8Array;
}

export const createDoorLook = (c: Caster): DoorLook => ({ part: new Int32Array(2 * c.spans.maxSpans), cls: new Uint8Array(c.proj.rows + 1) });

/**
 * Draws the doors, switches and lifts of the frame cast in `c` from `pose` into `buf`, which typesetFrame drew from
 * that cast (its meta.col0 is the cast's): `g` is the live grid, `open` each door cell's open height (the pristine
 * level's ceilH). Columns −1..N, the spares included.
 */
export function drawDoors(dl: DoorLook, c: Caster, g: WorldGrid, open: Int16Array, pose: Pose, buf: CellBuffer): void {
  const { N, rows, SR, M, horizon, Fs, dtheta, dir } = c.proj;
  const t = c.spans;
  const ms = t.maxSpans;
  const spanIdx = c.samples.spanIdx;
  const eyeZ = c.eyeZ;
  const { w, tags, ceilH, floorH } = g;
  const part = dl.part;
  const cls = dl.cls;
  const gpu = buf.gpu;
  const stride = buf.meta.stride;
  const col0 = buf.meta.col0;
  const px = pose.x;
  const py = pose.y;
  for (let x = 0; x < N + 2; x++) {
    // 1. Each span of the column's two rays: its part.
    let any = 0;
    for (let s = 0; s < 2; s++) {
      const r = 2 * x + s;
      const gi = 2 * ((((col0 + x - 1) % M) + M) % M) + s;
      const dx = dir[2 * gi] ?? 0;
      const dy = dir[2 * gi + 1] ?? 0;
      const n = t.count[r] ?? 0;
      for (let i = 0; i < n; i++) {
        const k = r * ms + i;
        const surf = t.surf[k] ?? 0;
        let v = 0;
        const kind = t.kind[k];
        const b = surf >>> 3;
        const tag = tags[b] ?? 0;
        if (kind === SpanKind.floor) {
          // A lift's top: a floor span of a lift cell is all lift (render/caster.ts floorStep).
          if ((tag & Tag.lift) !== 0) v = ALL_LEAF + LIFT;
        } else if (surf !== 0 && kind === SpanKind.wall) {
          if ((tag & Tag.door) !== 0) v = (open[b] ?? 0) * 16 + ((tag & Tag.key1) !== 0 ? 2 : (tag & Tag.key2) !== 0 ? 3 : (tag & Tag.key3) !== 0 ? 4 : 1);
          else if ((tag & (Tag.switch | Tag.lift)) !== 0) v = ALL_LEAF + ((tag & Tag.switch) !== 0 ? SWITCH : LIFT);
          else if ((ceilH[b] ?? 0) <= (floorH[b] ?? 0)) {
            // A post candidate: a solid plain wall's face. The ray step along it, and the hit along it: the ray's
            // crossing of the face's grid line, x = bx (west) or bx + 1 (east) along y, y = by (north) or by + 1
            // (south) along x, its fraction taken as the caster takes its own.
            const face = surf & 7;
            const we = face === Face.west || face === Face.east;
            const bx = b % w;
            const cos = we ? (dx < 0 ? -dx : dx) : dy < 0 ? -dy : dy;
            const step = ((t.depth[k] ?? 0) * dtheta) / (2 * cos);
            if (step <= POST_STEP) {
              const hit = we ? py + ((bx + (face === Face.east ? 1 : 0) - px) * dy) / dx : px + (((b - bx) / w + (face === Face.south ? 1 : 0) - py) * dx) / dy;
              const fr = hit - Math.floor(hit);
              const edge = fr < step ? -1 : fr >= 1 - step ? 1 : 0;
              // The door cell beside it along the face (on the grid only), and the cell across that door's face on
              // the viewer's side, which must be open.
              const d = we ? b + edge * w : bx + edge >= 0 && bx + edge < w ? b + edge : -1;
              const a = face === Face.north ? d - w : face === Face.south ? d + w : face === Face.west ? d - 1 : d + 1;
              if (edge !== 0 && d >= 0 && ((tags[d] ?? 0) & Tag.door) !== 0 && (ceilH[a] ?? 0) > (floorH[a] ?? 0)) {
                // `[` where the door lies right of the wall as seen: past the far end on a west or south face,
                // before the near end on an east or north face.
                v = (open[d] ?? 0) * 16 + ((edge > 0) === (face === Face.west || face === Face.south) ? POST_L : POST_R);
              }
            }
          }
        }
        part[s * ms + i] = v;
        any |= v;
      }
    }
    if (any === 0) continue;

    // 2. Each cell of the column: its class from its 8 samples, each against its door's open height.
    let post = 0;
    for (let row = 0; row < rows; row++) {
      let leaf = 0;
      let hdr = 0;
      let posts = 0;
      let kind = 0;
      let side = 0;
      for (let q = 0; q < 8; q++) {
        const s = q >> 2;
        const r = 2 * x + s;
        const sr = 4 * row + (q & 3);
        const si = spanIdx[r * SR + sr] ?? BEYOND;
        if (si === BEYOND) continue;
        const v = part[s * ms + si] ?? 0;
        const p = v & 15;
        if (p === 0) continue;
        // The sample's height in 1/16 cell (the caster's row formula), below its door's open height or not.
        const below = (eyeZ + ((horizon - sr - 0.5) * (t.depth[r * ms + si] ?? 0)) / Fs) * 16 < v >> 4;
        if (p >= POST_L) {
          if (below) {
            posts++;
            side = p;
          }
        } else if (below) {
          leaf++;
          kind = p;
        } else hdr++;
      }
      const v = posts >= 2 ? side : leaf + hdr < 4 ? 0 : leaf >= hdr ? kind : HEADER;
      cls[row] = v;
      if (v >= POST_L) post = v;
    }
    cls[rows] = 0;

    // 3. The cells drawn: the signs, the posts, and the lowest header cell (the lintel), each over a tone cell.
    for (let row = 0; row < rows; row++) {
      let v = cls[row] ?? 0;
      if (v === 0 || (v === HEADER && (post !== 0 || cls[row + 1] === HEADER))) continue;
      if (post !== 0 && v < SWITCH) v = post;
      const o = 4 * (row * stride + x);
      const tone = gpu[o] ?? 0;
      if (tone === 0 || gpu[o + 2] !== Role.architecture) continue;
      const shade = tone === TONE_HASH ? 3 : tone === TONE_PLUS || tone === TONE_PERCENT ? 2 : tone === TONE_SEMI ? 1 : 0;
      if (v < HEADER) {
        gpu[o] = SIGN_GLYPH[v - 1] ?? 0;
        gpu[o + 1] = (SIGN_FG[v - 1] ?? 0) + (v > 1 && v < SWITCH ? 0 : shade);
        gpu[o + 2] = SIGN_ROLE[v - 1] ?? 0;
      } else {
        gpu[o] = v === HEADER ? LINTEL : v === POST_L ? POST_LEFT : POST_RIGHT;
        gpu[o + 1] = Family.wood * 4 + shade;
        gpu[o + 2] = Role.door;
      }
    }
  }
}
