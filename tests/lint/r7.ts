// The R7 lint's recount (plan task 2.3: "Plain walls never produce interactive glyphs"; origin R7, interactive
// architecture stands out, and R1's door frames, drawn before Stage 2 at the user's request), used by
// tests/lint/r7.test.ts. A replay runs through two Sessions made with the dev formats (replay/run.ts
// sessionForReplay), one drawing the doors and one with `doors: false` (the frame the typesetter drew, each cell's
// texel before the door pass), beside an independent sim and caster that step the same intents: the sim hash is the
// Sessions' on every tick, and the caster casts the sim's pose on the Sessions' grid as Session.render does.
//
// Every cell of the logical window is then recounted from its column's two rays, 8 samples, and the drawn frame must
// equal the recount exactly: a cell the recount classes is drawn as that class (its glyph, its family and shade, its
// role, over the doors-off texel's flags), and every other cell is the doors-off texel, byte for byte. The recount is
// R7's rule written out here, not imported from render/door-look.ts: two copies of one rule, each tested
// (tests/render/door-look.test.ts pins the pass; this lint catches the two drifting apart). The rule:
// - a span's part, from the live grid's tags of the cell whose face it is (`surf >>> 3`): a wall span of a door cell
//   is that door's face, plain or locked by its key (1-3), its open height the pristine level's ceilH there; a wall
//   span of a switch cell a switch's face, of a lift cell a lift's riser; a floor span of a lift cell a lift's top;
//   switch and lift parts are all leaf. Ceilings and fog are never parts;
// - a post: a wall span of a solid cell with no door, switch or lift tag, on a ray whose step along the face,
//   depth·dθ / (2·|dx| on a west or east face, |dy| on a north or south face), is at most 1/8 cell, whose hit along
//   the face (its crossing of the face's own grid line from the pose: x = the cell's west or east edge, y = its north
//   or south edge) lies within one step of the face's end, where the neighbour along the face (on the grid only: a
//   north or south face's x ± 1 never wraps to another row) is a door cell whose own face on this side is exposed
//   (the cell across it, on the viewer's side, open in the live grid). `[` where the door lies right of the wall as
//   seen (past the far end of a west or south face, before the near end of an east or north face), else `]`; its
//   open height the door cell's;
// - a sample is below its part's open height when its height, the caster's row formula (eyeZ + (horizon − sample row
//   − 0.5)·depth / Fs), in 1/16 cell, is under it;
// - a cell's class: a post where 2 or more of its samples are a post below its open height (the side of the last);
//   else, with 4 or more samples on a door's face, a switch or a lift, the kind of its last leaf sample where its
//   leaf samples (below) are at least its header samples (at or above), else header; else none;
// - in a column, only the lowest header cell draws (the lintel), and none in a post's column (a column with a post
//   cell); in a post's column a cell that would be a door's sign is drawn as the column's lowest post;
// - a cell draws only over a doors-off texel of role architecture with ink: a sign `= ! ? & ^ ~` (a plain door's in
//   wood, a switch's in tech and a lift's in metal, each at the shade of the tone glyph under it: ` . :` 0, `;` 1,
//   `+ %` 2, `#` 3; a locked door's in its key's family at its key's entry, keyA 3, keyB 0, keyC 0), role door,
//   keyDoor, switch or lift; a post `[` or `]` and the lintel `_` in wood at the tone's shade, role door.
// And the key signs: `!` only in keyA, `?` only in keyB and `&` only in keyC on a key door's cell; no door, switch or
// lift cell in a key family.

import { FG, FLAGS, GLYPH, ROLE, TEXEL_BYTES } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { fovFor } from '../../src/core/layout/solve.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { createRenderYawSlot } from '../../src/core/math/angle.ts';
import { leverActive } from '../../src/core/options.ts';
import { castFrame, createCaster } from '../../src/core/render/caster.ts';
import { BEYOND, Face, KEY_MASK, SpanKind, Tag } from '../../src/core/render/contracts.ts';
import { createProjection, renderYawOf } from '../../src/core/render/projection.ts';
import type { Replay } from '../../src/core/replay/format.ts';
import { sessionForReplay } from '../../src/core/replay/run.ts';
import type { LayoutInput } from '../../src/core/session.ts';
import { poseInto } from '../../src/core/sim/player.ts';
import { createSim, simHash, stepSim } from '../../src/core/sim/state.ts';
import { MAX_RANGE, MAX_RANGE_CUT } from '../../src/core/tuning.ts';
import { Family } from '../../src/core/typeset/palette.gen.ts';

const glyph = (ch: string): number => ch.charCodeAt(0) - 0x20;

/** The ray step along a face beside a door, in cells, at most this for a post: the door spans 4 columns or more. */
const POST_STEP = 1 / 8;

// The kinds: 1 a plain door, 2-4 a locked door by its key 1-3, 5 a switch, 6 a lift; then the header and the posts.
const SWITCH = 5;
const LIFT = 6;
const HEADER = 7;
const LEFT = 8;
const RIGHT = 9;
/** A switch's or a lift's open height (1/16 cell): above every sample, so all of it is leaf. */
const ALL_LEAF = 1 << 30;
const SIGN = ['', '=', '!', '?', '&', '^', '~'].map((ch) => (ch === '' ? 0 : glyph(ch)));
const FAMILY = [0, Family.wood, Family.keyA, Family.keyB, Family.keyC, Family.tech, Family.metal];
/** A locked door's sign's shade, its key's entry; the rest take the tone's (−1). */
const KEY_SHADE = [-1, -1, 3, 0, 0, -1, -1];
const ROLE_OF = [0, Role.door, Role.keyDoor, Role.keyDoor, Role.keyDoor, Role.switch, Role.lift];
const KEY_FAMILIES: ReadonlySet<number> = new Set([Family.keyA, Family.keyB, Family.keyC]);
const KEY_SIGN_FAMILY: ReadonlyMap<number, number> = new Map([
  [glyph('!'), Family.keyA],
  [glyph('?'), Family.keyB],
  [glyph('&'), Family.keyC],
]);
/** The shade a tone glyph gives the door look. */
const shadeOf = (tone: number): number => (tone === glyph('#') ? 3 : tone === glyph('+') || tone === glyph('%') ? 2 : tone === glyph(';') ? 1 : 0);

export interface R7Options {
  /** Another layout than the header's (a preset, or a stage in device px). */
  readonly layout?: string | LayoutInput;
  /** false: the recount without the post's column rule (the column rule's control). Default true. */
  readonly columnRule?: boolean;
  /** A control's edit of a copy of the drawn frame at `tick` (its texels; the doors-off frame's alongside), before the lint reads it. */
  readonly plant?: (tick: number, drawn: Uint8Array, off: Uint8Array, stride: number, cols: number, rows: number) => void;
  /** Stop after this tick (default: the whole replay). */
  readonly to?: number;
}

export interface R7Run {
  readonly layout: string;
  readonly ticks: number;
  /** Ticks whose independent sim hashed otherwise than the Sessions'. */
  readonly simMismatches: number;
  /** Cells the recount drew: signs (and by kind: a plain door's, the locked doors' by key 1-3, a switch's, a lift's), posts and lintels; and of them, those the post's column rule drew. */
  readonly signs: number;
  readonly signsByKind: readonly number[];
  readonly posts: number;
  readonly lintels: number;
  readonly columnRule: number;
  /** Cells drawn otherwise than the recount, and the first few, named. */
  readonly violations: number;
  readonly first: readonly string[];
  /** Ticks whose frame draws a key door's sign; key-sign faults (a sign out of its key's family, a door cell in a key family). */
  readonly keySignTicks: number;
  readonly keySignFaults: number;
  readonly keySignFirst: readonly string[];
}

/** Runs `rp` on `levelText` and lints every tick (tick 0 included) at its header's layout or `o.layout`. */
export function lintR7(rp: Replay, levelText: string, name: string, o: R7Options = {}): R7Run {
  const columnRule = o.columnRule ?? true;
  const opts = { name, ...(o.layout === undefined ? {} : { layout: o.layout }) };
  const on = sessionForReplay(rp, levelText, opts);
  const off = sessionForReplay(rp, levelText, { ...opts, doors: false });
  const lv = parseLevel(levelText);
  if (!lv.ok) throw new Error(lv.reason);
  const sim = createSim(lv.level, rp.header.seed);
  const L = on.layout;
  const proj = createProjection(L.cols, L.rows, fovFor(L));
  const c = createCaster(proj);
  const slot = createRenderYawSlot();
  const pose = { x: 0, y: 0, eyeZ: 0 };
  const range = leverActive(on.options.degradeStep, 'degrade.rangeCut') ? MAX_RANGE_CUT : MAX_RANGE;
  const g = sim.world.grid;
  const open = sim.level.grid.ceilH;
  const { w, tags, ceilH, floorH } = g;
  const { N, rows, SR, M, horizon, Fs, dtheta, dir } = proj;
  const t = c.spans;
  const ms = t.maxSpans;
  const spanIdx = c.samples.spanIdx;
  // Per span of a column's two rays: its kind (0 none, 1-6, LEFT, RIGHT) and its open height (1/16 cell).
  const kindOf = new Int32Array(2 * ms);
  const openOf = new Int32Array(2 * ms);
  const cls = new Int32Array(rows + 1);
  const out = { signs: 0, posts: 0, lintels: 0, columnRule: 0, violations: 0, keySignTicks: 0, keySignFaults: 0, simMismatches: 0 };
  const signsByKind = [0, 0, 0, 0, 0, 0];
  const first: string[] = [];
  const keySignFirst: string[] = [];
  const ch = (n: number): string => JSON.stringify(String.fromCharCode(0x20 + n));
  let ticks = 0;

  /** The part of span i of ray r (ray s of its column), its direction (dx, dy): sets kindOf and openOf at s·ms + i. */
  const part = (r: number, s: number, i: number, dx: number, dy: number): void => {
    const k = r * ms + i;
    const at = s * ms + i;
    kindOf[at] = 0;
    openOf[at] = 0;
    const surf = t.surf[k] ?? 0;
    const sk = t.kind[k];
    const b = surf >>> 3;
    const tag = tags[b] ?? 0;
    if (surf === 0 || (sk !== SpanKind.wall && sk !== SpanKind.floor)) return;
    if (sk === SpanKind.floor) {
      if ((tag & Tag.lift) !== 0) [kindOf[at], openOf[at]] = [LIFT, ALL_LEAF];
      return;
    }
    if ((tag & Tag.door) !== 0) {
      const key = tag & KEY_MASK;
      kindOf[at] = key === Tag.key1 ? 2 : key === Tag.key2 ? 3 : key === Tag.key3 ? 4 : 1;
      openOf[at] = open[b] ?? 0;
      return;
    }
    if ((tag & Tag.switch) !== 0) return void ([kindOf[at], openOf[at]] = [SWITCH, ALL_LEAF]);
    if ((tag & Tag.lift) !== 0) return void ([kindOf[at], openOf[at]] = [LIFT, ALL_LEAF]);
    // A post candidate: a solid cell's face (a riser or an upper wall of an open cell never is one).
    if ((ceilH[b] ?? 0) > (floorH[b] ?? 0)) return;
    const face = surf & 7;
    const we = face === Face.west || face === Face.east;
    const step = ((t.depth[k] ?? 0) * dtheta) / (2 * Math.abs(we ? dx : dy));
    if (!(step <= POST_STEP)) return;
    const bx = b % w;
    const by = (b - bx) / w;
    const hit = we ? pose.y + ((bx + (face === Face.east ? 1 : 0) - pose.x) * dy) / dx : pose.x + ((by + (face === Face.south ? 1 : 0) - pose.y) * dx) / dy;
    const fr = hit - Math.floor(hit);
    const edge = fr < step ? -1 : fr >= 1 - step ? 1 : 0;
    if (edge === 0) return;
    if (!we && (bx + edge < 0 || bx + edge >= w)) return;
    const d = we ? b + edge * w : b + edge;
    if (d < 0 || d >= tags.length || ((tags[d] ?? 0) & Tag.door) === 0) return;
    const across = face === Face.north ? d - w : face === Face.south ? d + w : face === Face.west ? d - 1 : d + 1;
    if (!((ceilH[across] ?? 0) > (floorH[across] ?? 0))) return;
    kindOf[at] = (edge > 0) === (face === Face.west || face === Face.south) ? LEFT : RIGHT;
    openOf[at] = open[d] ?? 0;
  };

  const lint = (tick: number): void => {
    ticks++;
    const ry = renderYawOf(proj, sim.player, slot);
    poseInto(sim.player, pose);
    castFrame(c, g, pose, ry, range);
    const fOn = on.frame('cells');
    const fOff = off.frame('cells');
    const stride = fOn.meta.stride;
    let drawn: Uint8Array = fOn.gpu as Uint8Array;
    const pre = fOff.gpu as Uint8Array;
    if (o.plant !== undefined) {
      drawn = drawn.slice();
      o.plant(tick, drawn, pre, stride, N, rows);
    }
    const fault = (msg: string): void => {
      out.violations++;
      if (first.length < 8) first.push(`tick ${tick}: ${msg}`);
    };
    if (fOn.meta.col0 !== ry.col0 || fOff.meta.col0 !== ry.col0) fault(`the frames' col0 ${fOn.meta.col0}/${fOff.meta.col0}, the cast's ${ry.col0}`);
    let keySign = false;
    for (let x = 1; x <= N; x++) {
      let any = 0;
      for (let s = 0; s < 2; s++) {
        const r = 2 * x + s;
        const gi = 2 * ((((ry.col0 + x - 1) % M) + M) % M) + s;
        const dx = dir[2 * gi] ?? 0;
        const dy = dir[2 * gi + 1] ?? 0;
        const n = t.count[r] ?? 0;
        for (let i = 0; i < n; i++) {
          part(r, s, i, dx, dy);
          any |= kindOf[s * ms + i] ?? 0;
        }
      }
      let post = 0;
      for (let row = 0; row < rows; row++) {
        let leaf = 0;
        let hdr = 0;
        let posts = 0;
        let kind = 0;
        let side = 0;
        if (any !== 0) {
          for (let q = 0; q < 8; q++) {
            const s = q >> 2;
            const r = 2 * x + s;
            const sr = 4 * row + (q & 3);
            const si = spanIdx[r * SR + sr] ?? BEYOND;
            if (si === BEYOND) continue;
            const k = kindOf[s * ms + si] ?? 0;
            if (k === 0) continue;
            const below = (c.eyeZ + ((horizon - sr - 0.5) * (t.depth[r * ms + si] ?? 0)) / Fs) * 16 < (openOf[s * ms + si] ?? 0);
            if (k === LEFT || k === RIGHT) {
              if (below) {
                posts++;
                side = k;
              }
            } else if (below) {
              leaf++;
              kind = k;
            } else hdr++;
          }
        }
        const v = posts >= 2 ? side : leaf + hdr < 4 ? 0 : leaf >= hdr ? kind : HEADER;
        cls[row] = v;
        if (v === LEFT || v === RIGHT) post = v;
      }
      cls[rows] = 0;
      for (let row = 0; row < rows; row++) {
        const o4 = (row * stride + x) * TEXEL_BYTES;
        let v = cls[row] ?? 0;
        if (v === HEADER && (post !== 0 || cls[row + 1] === HEADER)) v = 0;
        let byColumn = false;
        if (columnRule && post !== 0 && v >= 1 && v < SWITCH) {
          v = post;
          byColumn = true;
        }
        const tone = pre[o4 + GLYPH] ?? 0;
        const drawable = tone !== 0 && pre[o4 + ROLE] === Role.architecture;
        let want: readonly [number, number, number] = [tone, pre[o4 + FG] ?? 0, pre[o4 + ROLE] ?? 0];
        if (v !== 0 && drawable) {
          const shade = shadeOf(tone);
          if (v < HEADER) {
            want = [SIGN[v] ?? 0, (FAMILY[v] ?? 0) * 4 + ((KEY_SHADE[v] ?? -1) >= 0 ? (KEY_SHADE[v] ?? 0) : shade), ROLE_OF[v] ?? 0];
            out.signs++;
            signsByKind[v - 1]!++;
          } else {
            want = [v === HEADER ? glyph('_') : v === LEFT ? glyph('[') : glyph(']'), Family.wood * 4 + shade, Role.door];
            if (v === HEADER) out.lintels++;
            else out.posts++;
          }
          if (byColumn) out.columnRule++;
        }
        const got = [drawn[o4 + GLYPH] ?? 0, drawn[o4 + FG] ?? 0, drawn[o4 + ROLE] ?? 0, drawn[o4 + FLAGS] ?? 0];
        if (got[0] !== want[0] || got[1] !== want[1] || got[2] !== want[2] || got[3] !== pre[o4 + FLAGS]) {
          fault(`cell (${x - 1}, ${row}) drawn ${ch(got[0]!)} fg ${got[1]} role ${got[2]} flags ${got[3]}; the recount ${ch(want[0])} fg ${want[1]} role ${want[2]} flags ${pre[o4 + FLAGS]} (class ${cls[row]}${byColumn ? ', by the column rule' : ''})`);
        }
        // The key signs, on the drawn cell.
        const role = got[2]!;
        const fam = got[1]! >> 2;
        if (role === Role.keyDoor) {
          keySign ||= KEY_SIGN_FAMILY.has(got[0]!);
          if (KEY_SIGN_FAMILY.get(got[0]!) !== fam) {
            out.keySignFaults++;
            if (keySignFirst.length < 8) keySignFirst.push(`tick ${tick}: cell (${x - 1}, ${row}) a key door's ${ch(got[0]!)} in family ${fam}`);
          }
        } else if ((role === Role.door || role === Role.switch || role === Role.lift) && KEY_FAMILIES.has(fam)) {
          out.keySignFaults++;
          if (keySignFirst.length < 8) keySignFirst.push(`tick ${tick}: cell (${x - 1}, ${row}) role ${role} ${ch(got[0]!)} in key family ${fam}`);
        }
      }
    }
    if (keySign) out.keySignTicks++;
  };

  const to = Math.min(o.to ?? rp.ticks, rp.ticks);
  lint(0);
  outer: for (const run of rp.runs) {
    for (let i = 0; i < run.count; i++) {
      if (sim.tick >= to) break outer;
      stepSim(sim, run.intent);
      on.step(run.intent, { render: 'every' });
      off.step(run.intent, { render: 'every' });
      const h = simHash(sim);
      if (h !== on.simHash() || h !== off.simHash()) out.simMismatches++;
      lint(sim.tick);
    }
  }
  return { layout: on.layoutName, ticks, ...out, signsByKind, first, keySignFirst };
}
