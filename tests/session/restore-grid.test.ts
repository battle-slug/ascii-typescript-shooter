// A restore into another grid is a layout change at the snapshot's tick
// (src/core/session.ts restore; docs/agents.md, Snapshots). The snapshot's
// BANDS latches carry, the sticky offsets and the creature art's size list
// (R4's size slots; plan task 2.2) start afresh, and the restore's own
// typeset, on the new grid, latches them as the layout change's typeset does.
// The session keeps all that typeset leaves, the flash governor's envelope and
// the untypeset ticks it consumed too. So from every restore point the run on
// is the source session's own setLayout at that tick, byte for byte: right
// after the restore and after each of the next AHEAD ticks (two size epochs),
// or to the replay's end, the snapshot (the sim, the options, the untypeset
// ticks, the governor, the sticky offsets, the BANDS latches, the size list,
// the shot and hit records) and the frame (the scene's texels, the spare
// columns included, its entity and depth planes, the overlay's texels, and
// the meta but its layout id, which counts the session's layouts). And on the
// tick after the restore, off a size epoch, no size the restore drew moves.
//
// The points, measured on the code before this change: each tick where such a
// restore ran on otherwise than the layout change. It left the size list and
// the sticky offsets empty and the snapshot's own latches, so the next typeset
// took a fresh size off the size epoch, spread the crowd afresh, or kept a
// latch the new grid's typeset had moved. pixel4a-portrait into
// pixel4a-landscape, in crowd-alert, stress-arena and weapon-switch, every
// such tick (the size list at 33, 7 and 4; crowd-alert's latches at 5 more;
// stress-arena's sticky offsets at 16 too), with a regular sample of the
// others and weapon-switch's gunner mid hit tint (hit on 28, 34 and 40) and mid
// dying hold (killed on 46, held to 60; R9). The reverse in those three, and
// every other committed replay both ways, at such ticks early in each run, so
// its source run stays short. A snapshot taken after untypeset ticks (render
// 'none') restores so too: its restore typeset advances the governor by those
// ticks, as the layout change's typeset does, and the session keeps it.
//
// The controls: the state such a restore left before (its size list and
// sticky offsets empty, the snapshot's latches), restored as such on the new
// grid, runs on otherwise at every listed tick, draws another frame at some
// and moves a size off the size epoch at some; and a snapshot taken after
// untypeset ticks, restored with the snapshot's governor and untypeset ticks
// in place of those its restore typeset left, runs on otherwise at every
// point and draws another frame at some.

import { describe, expect, it } from 'vitest';
import { FG, ROLE, TEXEL_BYTES, type CellView } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { sessionForReplay } from '../../src/core/replay/run.ts';
import type { Session } from '../../src/core/session.ts';
import { SIZE_EPOCH_TICKS, SIZE_EPOCH_WINDOW } from '../../src/core/typeset/creature-art.ts';
import { HURT_TINT } from '../../src/core/typeset/palette.gen.ts';
import { readLevel, readReplay, replayPath } from '../../tools/lib/files.ts';

const PORTRAIT = 'pixel4a-portrait';
const LANDSCAPE = 'pixel4a-landscape';
/** Ticks run on after each restore: two size epochs. */
const AHEAD = 2 * SIZE_EPOCH_TICKS;

/** A snapshot's sections (session.ts, SNAPSHOT_VERSION 7), each without its length field. */
interface Sections {
  /** "GSES", the version, the sim, the option bits, the degrade step, the untypeset ticks and the governor's length. */
  readonly head: Uint8Array;
  readonly governor: Uint8Array;
  /** The render section's grid: u16 cols, rows, M. */
  readonly grid: Uint8Array;
  readonly sticky: Uint8Array;
  /** BANDS.approach, then BANDS.pickupForm. */
  readonly latches: Uint8Array;
  readonly sizes: Uint8Array;
  readonly shots: Uint8Array;
  readonly hits: Uint8Array;
}
const PARTS = ['head', 'governor', 'grid', 'sticky', 'latches', 'sizes', 'shots', 'hits'] as const;
const PART_NAMES: Readonly<Record<(typeof PARTS)[number], string>> = {
  head: 'the sim, options or untypeset ticks',
  governor: 'the governor',
  grid: 'the grid',
  sticky: 'the sticky offsets',
  latches: 'the BANDS latches',
  sizes: 'the size list',
  shots: 'the shot record',
  hits: 'the hit record',
};

function sections(b: Uint8Array): Sections {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const t = 12 + v.getUint32(8, true);
  const g = t + 13 + v.getUint32(t + 9, true);
  const r = g + 4;
  const q = r + v.getUint32(g, true);
  const s = r + 8 + 7 * v.getUint16(r + 6, true);
  let z = s;
  for (let l = 0; l < 2; l++) z += 2 + 3 * v.getUint16(z, true);
  const h = q + 4 + v.getUint32(q, true);
  if (b.length !== h + 4 + v.getUint32(h, true)) throw new Error('not a version 7 snapshot');
  return { head: b.subarray(0, t + 13), governor: b.subarray(t + 13, g), grid: b.subarray(r, r + 6), sticky: b.subarray(r + 6, s), latches: b.subarray(s, z), sizes: b.subarray(z, q), shots: b.subarray(q + 4, h), hits: b.subarray(h + 4) };
}

const u32 = (n: number): Uint8Array => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
};
function concat(...parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
function join(p: Sections): Uint8Array {
  const render = concat(p.grid, p.sticky, p.latches, p.sizes);
  return concat(p.head, p.governor, u32(render.length), render, u32(p.shots.length), p.shots, u32(p.hits.length), p.hits);
}
/** An empty list: u16 0. */
const EMPTY_LIST = new Uint8Array(2);

const raw = (a: { readonly buffer: ArrayBuffer; readonly byteOffset: number; readonly byteLength: number }): Buffer => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
const same = (a: Uint8Array, b: Uint8Array): boolean => raw(a as Uint8Array<ArrayBuffer>).equals(raw(b as Uint8Array<ArrayBuffer>));
const META = ['version', 'cols', 'rows', 'stride', 'viewRow0', 'viewRows', 'col0', 'frac', 'M', 'options', 'tick'] as const;

/** The frame, byte for byte: the scene's texels with the spare columns, its entity and depth planes, the overlay's texels, the meta but its layout id, and the layout's name. */
function sameFrame(a: Session, b: Session): boolean {
  const x = a.frame('cells');
  const y = b.frame('cells');
  return a.layoutName === b.layoutName && META.every((k) => x.meta[k] === y.meta[k]) && raw(x.gpu).equals(raw(y.gpu)) && raw(x.entity).equals(raw(y.entity)) && raw(x.depth).equals(raw(y.depth)) && raw(a.overlay.gpu).equals(raw(b.overlay.gpu));
}

/** What differs between two sessions: the snapshot's sections, and the frame. */
function differs(a: Session, b: Session): string[] {
  const p = sections(a.snapshot());
  const q = sections(b.snapshot());
  const out = PARTS.filter((k) => !same(p[k], q[k])).map((k) => PART_NAMES[k]);
  if (!sameFrame(a, b)) out.push('the frame');
  return out;
}

/** A size list's entries: entity → size. */
function sizeMap(sizes: Uint8Array): Map<number, number> {
  const v = new DataView(sizes.buffer, sizes.byteOffset, sizes.byteLength);
  const m = new Map<number, number>();
  for (let k = 0; k < v.getUint16(0, true); k++) m.set(v.getUint16(2 + 3 * k, true), v.getUint8(4 + 3 * k));
  return m;
}

/** Whether, at `tick` off the size epoch, a session's size list moves a size of `drawn` (R4: a size waits for an epoch). */
function movedOffEpoch(drawn: ReadonlyMap<number, number>, s: Session, tick: number): boolean {
  if (tick % SIZE_EPOCH_TICKS < SIZE_EPOCH_WINDOW) return false;
  for (const [e, size] of sizeMap(sections(s.snapshot()).sizes)) if (drawn.has(e) && drawn.get(e) !== size) return true;
  return false;
}

/** Whether a frame draws a creature cell (letter or body) in the hit tint, the spare columns included. */
function drawsTint(cv: CellView): boolean {
  for (let o = 0; o < cv.gpu.length; o += TEXEL_BYTES) {
    const role = cv.gpu[o + ROLE];
    if ((role === Role.creatureLetter || role === Role.creatureBody) && cv.gpu[o + FG] === HURT_TINT) return true;
  }
  return false;
}

/** Whether a frame draws a dead creature: a dying row (R9). */
function drawsDead(s: Session): boolean {
  const dead = new Set(s.state().actors.filter((a) => a.state === 'dead').map((a) => a.id));
  return s.frame('annotated').entities.some((e) => dead.has(e.id) && (e.role === 'creatureLetter' || e.role === 'creatureBody'));
}

interface Restores {
  /** Each point whose run on differed from the layout change's: the point, the tick it first differed at (the point itself: the restore) and what differed. */
  readonly differed: { readonly point: number; readonly tick: number; readonly what: readonly string[] }[];
  /** The controlled points whose control ran on as the layout change for the whole window (the control asks for none). */
  readonly controlSame: number[];
  /** The controlled points whose control drew another frame after the restore (looked for until one does). */
  readonly controlFrames: number[];
  /** The points whose restored session, on the tick after the restore, moved a size its restore drew off the size epoch; and the controlled points whose control did. */
  readonly offEpoch: number[];
  readonly controlOffEpoch: number[];
  /** Points compared, ticks compared after them (and the ticks the windows hold), and points where the layout change latched a size. */
  points: number;
  ticks: number;
  window: number;
  sized: number;
}

interface Plan {
  /** The points with a control: its state, from the snapshot's sections and the restored session's. */
  readonly controlled: readonly number[];
  readonly control: (snap: Sections, restored: Sections) => Uint8Array;
  /** The points without one. */
  readonly sampled: readonly number[];
  /** Ticks before each point stepped with render 'none' (0: every tick typeset). */
  readonly untypeset?: number;
  /** Called on the restored session right after each restore. */
  readonly onRestore?: (point: number, s: Session) => void;
}

/**
 * The replay `name` at `from`: at each point, its snapshot restored into a session at `to` (one for every point,
 * whatever it ran before), against the source's own setLayout(to) there, then both run on AHEAD ticks or to the end.
 * At a controlled point the control's state, restored on `to`'s grid (a same-grid restore, which keeps it byte for
 * byte), runs on beside them until it differs from the layout change after a tick, and, while no point of this run has
 * shown one yet, until it draws another frame. Then the source goes back to the point on its own grid (a restore there
 * too) and on to the next.
 */
function restores(name: string, from: string, to: string, plan: Plan): Restores {
  const replay = readReplay(replayPath(name));
  const level = readLevel(replay.header.level);
  const intents = expandReplay(replay);
  const open = (layout: string): Session => sessionForReplay(replay, level, { name, layout });
  const src = open(from);
  const restored = open(to);
  const ctl = open(to);
  const controlled = new Set(plan.controlled);
  const points = [...new Set([...plan.controlled, ...plan.sampled])].filter((p) => p >= 1 && p < intents.length).sort((a, b) => a - b);
  const none = plan.untypeset ?? 0;
  const out: Restores = { differed: [], controlSame: [], controlFrames: [], offEpoch: [], controlOffEpoch: [], points: points.length, ticks: 0, window: 0, sized: 0 };
  let t = 0;
  for (const p of points) {
    for (; t < p; t++) src.step(intents[t]!, { render: t >= p - none ? 'none' : 'every' });
    const snap = src.snapshot();
    src.setLayout(to);
    restored.restore(snap);
    plan.onRestore?.(p, restored);
    // The sizes the layout change's typeset drew, as the restore's own typeset did.
    const drawn = sizeMap(sections(src.snapshot()).sizes);
    if (drawn.size > 0) out.sized++;
    let running = controlled.has(p);
    if (running) ctl.restore(plan.control(sections(snap), sections(restored.snapshot())));
    let ctlDiffered = false;
    let ctlFrame = false;
    let what = differs(src, restored);
    let tick = p;
    const end = Math.min(intents.length, p + AHEAD);
    out.window += end - p;
    for (let u = p; u < end && (what.length === 0 || running); u++) {
      const i = intents[u]!;
      const on = what.length === 0;
      // The first tick runs whatever the restore left: the size epoch's check.
      const first = u === p;
      src.step(i, { render: 'every' });
      if (on || first) restored.step(i, { render: 'every' });
      if (running) ctl.step(i, { render: 'every' });
      if (first && movedOffEpoch(drawn, restored, u + 1)) out.offEpoch.push(p);
      if (first && running && movedOffEpoch(drawn, ctl, u + 1)) out.controlOffEpoch.push(p);
      if (on) {
        out.ticks++;
        what = differs(src, restored);
        tick = u + 1;
      }
      if (running) {
        ctlDiffered ||= differs(src, ctl).length > 0;
        ctlFrame ||= !sameFrame(src, ctl);
        running = !ctlDiffered || (!ctlFrame && out.controlFrames.length === 0);
      }
    }
    if (what.length > 0) out.differed.push({ point: p, tick, what });
    if (controlled.has(p) && !ctlDiffered) out.controlSame.push(p);
    if (ctlFrame) out.controlFrames.push(p);
    // Back to p on the source's own grid.
    src.setLayout(from);
    src.restore(snap);
    if (!same(src.snapshot(), snap)) throw new Error(`${name}: the source is not back at ${p}`);
  }
  return out;
}

/** The state a restore into another grid left before this change: the size list and the sticky offsets empty, the snapshot's latches, governor and untypeset ticks, behind the new grid. */
const LEFT_BEFORE = (snap: Sections, restored: Sections): Uint8Array => join({ ...snap, grid: restored.grid, sticky: EMPTY_LIST, sizes: EMPTY_LIST });
/** The restore typeset's actor state, but the snapshot's governor and untypeset ticks. */
const SNAPSHOT_GOVERNOR = (snap: Sections, restored: Sections): Uint8Array => join({ ...restored, head: snap.head, governor: snap.governor });

const every = (stride: number, length: number): number[] => Array.from({ length: Math.ceil(length / stride) - 1 }, (_, k) => (k + 1) * stride);
const lengthOf = (name: string): number => expandReplay(readReplay(replayPath(name))).length;

/** weapon-switch's gunner mid hit tint (hit on 28, 34 and 40) and mid dying hold (killed on 46, held to 60). */
const TINTED = [31, 37, 43];
const DYING = [50, 55];

interface Main {
  readonly name: string;
  readonly ticks: number;
  /** Every tick where, before this change, a restore there into pixel4a-landscape ran on otherwise than the layout change. */
  readonly before: readonly number[];
  /** The regular sample's stride. */
  readonly stride: number;
  readonly extra?: readonly number[];
}

/** pixel4a-portrait into pixel4a-landscape: every tick where such a restore ran on otherwise before, measured on the code before this change. */
const MAIN: readonly Main[] = [
  {
    name: 'crowd-alert',
    ticks: 1080,
    // The size list at 33 ticks; the BANDS latches at 712, 762, 801, 812 and 851.
    before: [27, 128, 285, 339, 406, 468, 481, 592, 613, 634, 647, 650, 653, 659, 679, 684, 704, 705, 709, 712, 723, 747, 748, 752, 762, 773, 774, 801, 809, 812, 815, 840, 851, 865, 889, 892, 909, 911],
    stride: 150,
  },
  // The size list at 7 ticks, the sticky offsets at 16 too.
  { name: 'stress-arena', ticks: 900, before: [16, 43, 56, 69, 89, 91, 279], stride: 150 },
  { name: 'weapon-switch', ticks: 230, before: [29, 84, 179, 217], stride: 30, extra: [...TINTED, ...DYING] },
];

describe.each(MAIN)('$name, pixel4a-portrait into pixel4a-landscape: restored into another grid, the run on is the layout change’s at that tick', (c) => {
  it(`at each tick where it ran on otherwise before and every ${c.stride} ticks, byte for byte, for ${AHEAD} ticks or to the end, no size moving off the epoch; the control, the state it left before, runs on otherwise at each such tick`, () => {
    expect(lengthOf(c.name), 'the replay is as long as its points assume').toBe(c.ticks);
    const tinted: number[] = [];
    const dying: number[] = [];
    const run = restores(c.name, PORTRAIT, LANDSCAPE, {
      controlled: c.before,
      control: LEFT_BEFORE,
      sampled: [...every(c.stride, c.ticks), ...(c.extra ?? [])],
      onRestore: (p, s) => {
        if (TINTED.includes(p) && drawsTint(s.frame('cells'))) tinted.push(p);
        if (DYING.includes(p) && drawsDead(s)) dying.push(p);
      },
    });
    expect(run.differed, 'points whose run on differed from the layout change’s').toEqual([]);
    expect(run.ticks, 'every window compared to its end').toBe(run.window);
    expect(run.points).toBeGreaterThan(c.before.length);
    expect(run.sized, 'points where the layout change latched a size').toBeGreaterThan(run.points / 2);
    expect(run.offEpoch, 'points where a size the restore drew moved off the size epoch on the next tick').toEqual([]);
    expect(run.controlSame, 'listed points where the state a restore left before ran on as the layout change').toEqual([]);
    expect(run.controlFrames.length, 'a listed point where it drew another frame').toBeGreaterThan(0);
    expect(run.controlOffEpoch.length, 'a listed point where it moved a size off the size epoch').toBeGreaterThan(0);
    if (c.extra !== undefined) {
      expect(tinted, 'restored mid hit tint: the gunner in the tint').toEqual(TINTED);
      expect(dying, 'restored mid dying hold: the dead gunner drawn').toEqual(DYING);
    }
  }, 120_000);
});

/**
 * The reverse in those three, and every other committed replay both ways: ticks where such a restore ran on otherwise
 * before (measured on the code before this change), early in each run so its source run stays short: crowd-alert's
 * first 10 of 25, all of stress-arena's and weapon-switch's, two or so of each other run's.
 */
const MORE: readonly (readonly [name: string, from: string, to: string, before: readonly number[]])[] = [
  // The size list; the BANDS latches at 429 and 498.
  ['crowd-alert', LANDSCAPE, PORTRAIT, [40, 192, 205, 229, 301, 324, 384, 429, 498, 516]],
  // The size list; the sticky offsets at 60 and 73.
  ['stress-arena', LANDSCAPE, PORTRAIT, [58, 60, 72, 73, 153]],
  ['weapon-switch', LANDSCAPE, PORTRAIT, [42, 103, 208]],
  // The sticky offsets at 322 and 357.
  ['door-use', PORTRAIT, LANDSCAPE, [11, 322]],
  ['door-use', LANDSCAPE, PORTRAIT, [17, 357]],
  ['lift-ride', PORTRAIT, LANDSCAPE, [287, 383]],
  ['lift-ride', LANDSCAPE, PORTRAIT, [276, 331]],
  ['turn-sweep', PORTRAIT, LANDSCAPE, [29, 167]],
  ['turn-sweep', LANDSCAPE, PORTRAIT, [42, 134]],
  ['walk-route', PORTRAIT, LANDSCAPE, [11, 80]],
  // The BANDS latches at 367.
  ['walk-route', LANDSCAPE, PORTRAIT, [71, 367]],
  ['warn-at-tick-100', PORTRAIT, LANDSCAPE, [3, 96]],
  // The sticky offsets at 15.
  ['warn-at-tick-100', LANDSCAPE, PORTRAIT, [15, 90]],
];

describe('the reverse, and every other committed replay both ways: restored into another grid, the run on is the layout change’s at that tick', () => {
  it.each(MORE)(`%s, %s into %s: at each tick where it ran on otherwise before, byte for byte, for ${AHEAD} ticks or to the end, no size moving off the epoch; the control, the state it left before, runs on otherwise at each`, (name, from, to, before) => {
    const run = restores(name, from, to, { controlled: before, control: LEFT_BEFORE, sampled: [] });
    expect(run.differed, 'points whose run on differed from the layout change’s').toEqual([]);
    expect(run.ticks, 'every window compared to its end').toBe(run.window);
    expect(run.points).toBe(before.length);
    expect(run.offEpoch, 'points where a size the restore drew moved off the size epoch on the next tick').toEqual([]);
    expect(run.controlSame, 'points where the state a restore left before ran on as the layout change').toEqual([]);
    expect(run.controlFrames.length, 'a point where it drew another frame').toBeGreaterThan(0);
    expect(run.controlOffEpoch.length, 'a point where it moved a size off the size epoch').toBeGreaterThan(0);
  }, 120_000);
});

describe("a snapshot taken after untypeset ticks (render 'none'), restored into another grid", () => {
  // Within their windows the control draws another frame at 1, 421 and 505.
  const POINTS = [1, 30, 60, 90, 421, 505];
  it(`stress-arena at ${POINTS.join(', ')}, each after 3 untypeset ticks: the restore typeset advances the governor as the layout change’s does, and the run on is the layout change’s, byte for byte; the control, with the snapshot’s governor and untypeset ticks, runs on otherwise at every point and draws another frame at some`, () => {
    const run = restores('stress-arena', PORTRAIT, LANDSCAPE, { controlled: POINTS, control: SNAPSHOT_GOVERNOR, sampled: [], untypeset: 3 });
    expect(run.differed, 'points whose run on differed from the layout change’s').toEqual([]);
    expect(run.ticks, 'every window compared to its end').toBe(run.window);
    expect(run.offEpoch, 'points where a size the restore drew moved off the size epoch on the next tick').toEqual([]);
    expect(run.controlSame, 'points where the snapshot’s governor ran on as the layout change').toEqual([]);
    expect(run.controlFrames.length, 'a point where it drew another frame').toBeGreaterThan(0);
  }, 120_000);
});
