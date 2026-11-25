// Snapshots (session.ts SNAPSHOT_VERSION, 6) carry the render state: the actor
// pass's (typeset/actor-pass.ts: the crowd's sticky offsets, the
// BANDS.approach and BANDS.pickupForm latches and, since version 6, the
// creature art's size list), the shot record (render/shot-record.ts: the
// player's last shots, since version 5) and, since version 6, the hit record
// (render/hit-record.ts: each creature's and the player's last hit), the last
// section.
// A restore with actors in view re-renders the frames of an uninterrupted run:
// snapshot at tick t, run to t + K, restore, run to t + K again, and every
// frame (golden: every plane, the overlay and the header) is the same, and at
// every tick a twin session restoring the snapshot shows the same frame and
// the same Session.hurtBorder, and, run on a tick, is in the source's state,
// byte for byte. The negative control empties the snapshot's actor render
// state (what a restore had before snapshot v3, short of last frame's
// leftovers): some frame changes. weapon-switch, the replay that fires the
// launcher, restores mid-flight too. Emptying its actor render state changes
// none of its frames, so its own describe runs without that control.
//
// The size list (R4; plan task 2.2): every creature that passes the visibility
// rule and projects, a dying row too (R9), has its latched size in it
// (typeset/actor-pass.ts claimActors; tests/typeset/size-latch.test.ts), and
// the next typeset draws it at that size. So
// a twin restored at every tick is checked on the state it runs on to, and the
// control empties the size list alone: the twin then latches other sizes on its
// next tick at some tick (a size its band or the epoch held). Its bytes
// round-trip and a size past SLOT_COUNT is refused; a re-render keeps it. A
// layout change starts it afresh: the new grid's typeset latches every creature
// at once. A restore into another grid is that layout change: its own typeset
// latches the same sizes and the session keeps them, so at every tick the
// restore is in the layout change's state, byte for byte (the run on from it:
// tests/session/restore-grid.test.ts).
//
// The shot record: every step path records every shot (one intent at a time,
// and a list at every render mode and cadence), as a bare sim beside the
// session does; a restore carries it on, into another grid too (it holds world
// points), and a bad one is refused before anything changes. The overlay draws
// its traces and impact marks (typeset/shots.ts), so each firing replay's
// second control empties the record: frames with a shot in them change.
//
// The hit record: the same, for every hit (the creatures', the player's), and
// a record of another length or creature count is refused before anything
// changes. The frame border reads it (Session.hurtBorder), and the actor pass
// draws the hit cues from it (R9: a hit creature's tint, a hit warning's ink,
// a kill's dying hold), so each replay's third control empties it: the border
// is lost on every tick it showed and the cues on every tick the frame drew
// one (a creature cell in the tint or a hit warning's ink, the spare columns
// included, where a cue outside the window still moves an outline in it), and
// the frame changes on no other tick.

import { describe, expect, it } from 'vitest';
import { FG, ROLE, TEXEL_BYTES, type CellView } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { BORDER_TICKS, createHitRecord, encodeHitRecord, hitBeforeTick, hitRecordBytes, recordHits } from '../../src/core/render/hit-record.ts';
import { createShotRecord, encodeShotRecord, recordShots, RecordKind, SHOT_ENTRY_BYTES, SHOT_RECORD_BYTES, SHOT_RING } from '../../src/core/render/shot-record.ts';
import { expandReplay, type Replay } from '../../src/core/replay/format.ts';
import { sessionForReplay } from '../../src/core/replay/run.ts';
import { SessionError, SNAPSHOT_VERSION, type Session } from '../../src/core/session.ts';
import type { TickIntent } from '../../src/core/sim/input.ts';
import { createSim, stepSim } from '../../src/core/sim/state.ts';
import { SLOT_COUNT } from '../../src/core/typeset/creature-art.ts';
import { HURT_TINT, HURT_WARN } from '../../src/core/typeset/palette.gen.ts';
import { readLevel, readReplay, replayPath } from '../../tools/lib/files.ts';

/** Ticks run after each snapshot, then again after its restore. */
const K = 30;
/** Ticks between snapshot points. */
const STRIDE = 60;

interface Case {
  readonly name: string;
  readonly level: string;
}

const CROWD: Case = { name: 'crowd-alert', level: 'typesetter-test' };
const STRESS: Case = { name: 'stress-arena', level: 'stress-arena' };
const CASES: readonly Case[] = [CROWD, STRESS];
/** Both weapons fired and swapped: the launcher's shells fly on ticks 59-95 and 99-135. */
const SWITCH: Case = { name: 'weapon-switch', level: 'typesetter-test' };

interface Sections {
  /** Everything up to the render section's length field. */
  readonly head: Uint8Array;
  /** The actor render section (without its length). */
  readonly render: Uint8Array;
  /** The shot record (without its length). */
  readonly ring: Uint8Array;
  /** The hit record (without its length), the last section. */
  readonly hits: Uint8Array;
}

/**
 * The snapshot layout of session.ts (v6): "GSES", version, sim length, sim,
 * option bits (4), degrade step (1), untypeset (4), governor length, governor,
 * render length, render, shot-record length, shot record, hit-record length,
 * hit record.
 */
function split(bytes: Uint8Array): Sections {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const t = 12 + v.getUint32(8, true);
  const g = t + 13 + v.getUint32(t + 9, true);
  const n = v.getUint32(g, true);
  const q = g + 4 + n;
  const m = v.getUint32(q, true);
  const h = q + 4 + m;
  const k = v.getUint32(h, true);
  expect(bytes.length).toBe(h + 4 + k);
  return { head: bytes.slice(0, g), render: bytes.slice(g + 4, q), ring: bytes.slice(q + 4, h), hits: bytes.slice(h + 4) };
}

function join(s: Sections): Uint8Array {
  const out = new Uint8Array(s.head.length + 4 + s.render.length + 4 + s.ring.length + 4 + s.hits.length);
  const v = new DataView(out.buffer);
  out.set(s.head, 0);
  v.setUint32(s.head.length, s.render.length, true);
  out.set(s.render, s.head.length + 4);
  const q = s.head.length + 4 + s.render.length;
  v.setUint32(q, s.ring.length, true);
  out.set(s.ring, q + 4);
  const h = q + 4 + s.ring.length;
  v.setUint32(h, s.hits.length, true);
  out.set(s.hits, h + 4);
  return out;
}

/** Byte equality (Buffer.equals). */
const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a).equals(Buffer.from(b));

/** The render section's size list, its last: [entity, size] pairs after the grid (6 bytes), the sticky offsets and both latches. */
function sizesOf(render: Uint8Array): [number, number][] {
  const v = new DataView(render.buffer, render.byteOffset, render.byteLength);
  let o = 6;
  o += 2 + 7 * v.getUint16(o, true);
  for (let l = 0; l < 2; l++) o += 2 + 3 * v.getUint16(o, true);
  const n = v.getUint16(o, true);
  expect(render.length, 'the size list ends the render section').toBe(o + 2 + 3 * n);
  return Array.from({ length: n }, (_, k) => [v.getUint16(o + 2 + 3 * k, true), v.getUint8(o + 4 + 3 * k)]);
}

/** The render section with the size list `list` in place of its own. */
function withSizes(render: Uint8Array, list: readonly (readonly [number, number])[]): Uint8Array {
  const own = sizesOf(render).length;
  const tail = new Uint8Array(2 + 3 * list.length);
  const v = new DataView(tail.buffer);
  v.setUint16(0, list.length, true);
  list.forEach(([e, size], k) => {
    v.setUint16(2 + 3 * k, e, true);
    v.setUint8(4 + 3 * k, size);
  });
  return new Uint8Array([...render.subarray(0, render.length - 2 - 3 * own), ...tail]);
}

function open(c: Case, layout?: string): { s: Session; intents: TickIntent[]; replay: Replay } {
  const replay = readReplay(replayPath(c.name));
  const s = sessionForReplay(replay, readLevel(c.level), layout === undefined ? { name: c.name } : { name: c.name, layout });
  return { s, intents: expandReplay(replay), replay };
}

/** Frames typeset with actors (creatures, projectiles, pickups) on screen. */
let withActors = 0;

function run(s: Session, intents: readonly TickIntent[], from: number, to: number): string[] {
  const frames: string[] = [];
  for (let t = from; t < to; t++) {
    s.step(intents[t]!, { render: 'every' });
    frames.push(s.frame('golden'));
    if (s.frame('annotated').entities.length > 0) withActors++;
  }
  return frames;
}

/** The first tick (from + i + 1) whose frame differs, or -1. */
const firstDiff = (a: readonly string[], b: readonly string[], from: number): number => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return from + i + 1;
  return -1;
};

/** The snapshot with an empty actor render state (no sticky offsets; both latches and the size list empty) on the same grid; the records kept. */
const emptied = (snap: Uint8Array): Uint8Array => {
  const p = split(snap);
  return join({ ...p, render: new Uint8Array([...p.render.subarray(0, 6), 0, 0, 0, 0, 0, 0, 0, 0]) });
};

/** The snapshot with an empty shot record (a fresh one's bytes); the rest kept. */
const ringEmptied = (snap: Uint8Array): Uint8Array => join({ ...split(snap), ring: encodeShotRecord(createShotRecord()) });

/** The snapshot's hit record emptied (a fresh one's bytes for its creature count); the rest kept. */
const hitsEmptied = (snap: Uint8Array): Uint8Array => {
  const p = split(snap);
  return join({ ...p, hits: encodeHitRecord(createHitRecord(new DataView(p.hits.buffer).getUint32(4, true))) });
};

/** The snapshot with its size list emptied; the rest kept. */
const sizesEmptied = (snap: Uint8Array): Uint8Array => {
  const p = split(snap);
  return join({ ...p, render: withSizes(p.render, []) });
};

/** Whether a frame draws a hit cue: a creature cell (letter or body), the spare columns included, in the tint or a hit warning's ink. */
function drawsCue(cv: CellView): boolean {
  for (let o = 0; o < cv.gpu.length; o += TEXEL_BYTES) {
    const role = cv.gpu[o + ROLE];
    if ((role === Role.creatureLetter || role === Role.creatureBody) && (cv.gpu[o + FG] === HURT_TINT || cv.gpu[o + FG] === HURT_WARN)) return true;
  }
  return false;
}

interface EveryTick {
  /** Ticks whose twin, restored there, showed another frame or hurtBorder. */
  readonly differed: number[];
  /** Ticks whose twin, restored the tick before and run on to it, showed another frame or another snapshot. */
  readonly ranOn: number[];
  /** Ticks restored with the actor render state emptied whose frame changed. */
  readonly matters: number[];
  /** The same with the shot record emptied. */
  readonly ringMatters: number[];
  /** The same with the hit record emptied: its frame or hurtBorder changed. */
  readonly hitsMatter: number[];
  /** Ticks whose twin, restored the tick before with the size list emptied and run on to it, latched other sizes. */
  readonly sizesMatter: number[];
  /** The source's ticks with hurtBorder on. */
  readonly border: number[];
  /** The source's ticks whose frame draws a hit cue: a creature cell in the tint or a hit warning's ink (spare columns included). */
  readonly cues: number[];
  /** Ticks with a size in the source's size list. */
  readonly sized: number;
  /** Ticks whose frame draws a creature (a letter or body cell in the logical window). */
  readonly drawn: number;
  /** Ticks whose frame draws a creature that has no size in the list. */
  readonly unlatched: number[];
  readonly withActors: number;
}

/**
 * Every tick: snapshot, restore into a twin session, and compare the frame and hurtBorder; restore the snapshot with
 * its actor render state, its shot record or its hit record emptied, and see what that changed. Then, from that
 * restore, the twin runs the next tick with the source and must reach its state, byte for byte; a cold twin restored
 * with the size list alone emptied runs it too.
 */
function everyTick(c: Case): EveryTick {
  const { s, intents } = open(c);
  const twin = open(c).s;
  const cold = open(c).s;
  const differed: number[] = [];
  const ranOn: number[] = [];
  const matters: number[] = [];
  const ringMatters: number[] = [];
  const hitsMatter: number[] = [];
  const sizesMatter: number[] = [];
  const border: number[] = [];
  const cues: number[] = [];
  const unlatched: number[] = [];
  let sized = 0;
  let drawn = 0;
  withActors = 0;
  for (let t = 0; t < intents.length; t++) {
    run(s, intents, t, t + 1);
    const snap = s.snapshot();
    const f = s.frame('golden');
    const render = split(snap).render;
    const latched = new Set(sizesOf(render).map(([e]) => e));
    if (latched.size > 0) sized++;
    const creatures = s.frame('annotated').entities.filter((e) => e.role === 'creatureLetter' || e.role === 'creatureBody');
    if (creatures.length > 0) drawn++;
    if (creatures.some((e) => !latched.has(e.id))) unlatched.push(t + 1);
    if (t > 0) {
      // Restored at t (below, the last time round), both twins run the tick to t + 1.
      for (const x of [twin, cold]) x.step(intents[t]!, { render: 'every' });
      if (twin.frame('golden') !== f || !same(twin.snapshot(), snap)) ranOn.push(t + 1);
      if (!same(split(cold.snapshot()).render, render)) sizesMatter.push(t + 1);
    }
    if (s.hurtBorder) border.push(t + 1);
    if (drawsCue(s.frame('cells'))) cues.push(t + 1);
    twin.restore(emptied(snap));
    if (twin.frame('golden') !== f) matters.push(t + 1);
    twin.restore(ringEmptied(snap));
    if (twin.frame('golden') !== f) ringMatters.push(t + 1);
    twin.restore(hitsEmptied(snap));
    if (twin.frame('golden') !== f || twin.hurtBorder !== s.hurtBorder) hitsMatter.push(t + 1);
    twin.restore(snap);
    if (twin.frame('golden') !== f || twin.hurtBorder !== s.hurtBorder) differed.push(t + 1);
    cold.restore(sizesEmptied(snap));
  }
  return { differed, ranOn, matters, ringMatters, hitsMatter, sizesMatter, border, cues, sized, drawn, unlatched, withActors };
}

/** Frames a firing replay has with a shot in the overlay that its record draws (lower bounds for the record control). */
const RING_FRAMES: Readonly<Record<string, number>> = { 'crowd-alert': 100, 'stress-arena': 600, 'weapon-switch': 40 };
/** Ticks a replay shows the frame border, at least: BORDER_TICKS for each separate onset (5, 12 and 3 of them). */
const BORDER_FRAMES: Readonly<Record<string, number>> = { 'crowd-alert': 5 * BORDER_TICKS, 'stress-arena': 12 * BORDER_TICKS, 'weapon-switch': 3 * BORDER_TICKS };
/** Ticks a replay's frame shows a hit cue, at least (lower bounds, so the hit-record control is not vacuous). */
const CUE_FRAMES: Readonly<Record<string, number>> = { 'crowd-alert': 100, 'stress-arena': 300, 'weapon-switch': 30 };

/**
 * At each point t: snapshot, run to t + K, restore, run to t + K again, and
 * restore once more to go on from t. Returns the first diverging tick after
 * each restore.
 */
function rerun(c: Case, points: readonly number[]): number[] {
  const { s, intents } = open(c);
  const diverged: number[] = [];
  let t = 0;
  for (const p of [...new Set(points)].sort((a, b) => a - b)) {
    if (p + K > intents.length) continue;
    run(s, intents, t, p);
    const snap = s.snapshot();
    const atP = s.frame('golden');
    const first = run(s, intents, p, p + K);
    s.restore(snap);
    expect(s.tick).toBe(p);
    expect(s.frame('golden'), `${c.name}: the restored frame at ${p}`).toBe(atP);
    const d = firstDiff(first, run(s, intents, p, p + K), p);
    if (d >= 0) diverged.push(d);
    // Back to p (restore is under test anyway), so the next point may lie inside this one's run.
    s.restore(snap);
    t = p;
  }
  return diverged;
}

describe.each(CASES)('$name: restore re-renders the uninterrupted frames', (c) => {
  let cached: ReturnType<typeof everyTick> | undefined;
  const every = (): ReturnType<typeof everyTick> => (cached ??= everyTick(c));

  it('at every tick, the snapshot restored into a twin session gives the same frame and hurtBorder, with actors in view', () => {
    expect(every().withActors).toBeGreaterThan(intents(c).length / 2);
    expect(every().differed, 'ticks whose restored frame or hurtBorder differed').toEqual([]);
  }, 120_000);

  it('at every tick, the twin restored the tick before runs on to the source’s frame and state, byte for byte, its size list filled: every creature a frame draws has a latched size', () => {
    expect(every().drawn, 'ticks that draw a creature').toBeGreaterThan(intents(c).length / 10);
    expect(every().unlatched, 'ticks that draw a creature with no latched size').toEqual([]);
    expect(every().sized, 'ticks with a latched size').toBeGreaterThanOrEqual(every().drawn);
    expect(every().ranOn, 'ticks whose twin, restored a tick before, differed').toEqual([]);
  }, 120_000);

  it('negative control: with its size list emptied, a restored twin latches other sizes on its next tick, at some tick', () => {
    expect(every().sizesMatter.length).toBeGreaterThan(0);
  }, 120_000);

  it('negative control: with its render state emptied, a snapshot restores a different frame at some tick', () => {
    expect(every().matters.length).toBeGreaterThan(0);
  }, 120_000);

  it('negative control: with its shot record emptied, a snapshot restores a different frame at each tick a trace or an impact is drawn', () => {
    expect(every().ringMatters.length).toBeGreaterThanOrEqual(RING_FRAMES[c.name]!);
  }, 120_000);

  it('negative control: with its hit record emptied, a snapshot restores without the frame border on every tick it showed and without the hit cues on every tick its frame drew one, and on no other', () => {
    expect(every().border.length).toBeGreaterThanOrEqual(BORDER_FRAMES[c.name]!);
    expect(every().cues.length).toBeGreaterThanOrEqual(CUE_FRAMES[c.name]!);
    expect(every().hitsMatter).toEqual([...new Set([...every().border, ...every().cues])].sort((a, b) => a - b));
  }, 120_000);

  it(`snapshot at t, run to t + ${K}, restore, run again: every frame is the same (t every ${STRIDE} ticks and where the render state matters)`, () => {
    const points = [...every().matters.flatMap((t) => [t - 1, t]), ...Array.from({ length: Math.ceil(intents(c).length / STRIDE) }, (_, i) => i * STRIDE)];
    expect(rerun(c, points), 'first diverging tick after each restore').toEqual([]);
  }, 120_000);
});

const intents = (c: Case): TickIntent[] => expandReplay(readReplay(replayPath(c.name)));

describe.each(CASES)('$name: a snapshot taken after untypeset ticks', (c) => {
  it(`restores to the same bytes, and the twin then typesets the same frames (${STRIDE}-tick segments, the last 3 ticks of each with render 'none')`, () => {
    const { s, intents: all } = open(c);
    const twin = open(c).s;
    const bad: string[] = [];
    for (let p = 0; p + STRIDE <= all.length && bad.length < 5; p += STRIDE) {
      for (let t = p; t < p + STRIDE; t++) {
        const mode = t >= p + STRIDE - 3 ? 'none' : 'every';
        s.step(all[t]!, { render: mode });
        if (p > 0) {
          twin.step(all[t]!, { render: mode });
          if (mode === 'every' && JSON.stringify(twin.planeHashes()) !== JSON.stringify(s.planeHashes())) bad.push(`frame at ${t + 1}`);
        }
      }
      const snap = s.snapshot();
      if (p > 0 && !Buffer.from(twin.snapshot()).equals(Buffer.from(snap))) bad.push(`twin's snapshot at ${p + STRIDE}`);
      twin.restore(snap);
      if (!Buffer.from(twin.snapshot()).equals(Buffer.from(snap))) bad.push(`snapshot(restore(s)) at ${p + STRIDE}`);
      if (!Buffer.from(s.snapshot()).equals(Buffer.from(snap))) bad.push(`snapshot() changed the source at ${p + STRIDE}`);
    }
    expect(bad).toEqual([]);
  }, 120_000);
});

describe('the render section', () => {
  const at = (t: number): Session => {
    const o = open(CROWD);
    for (let i = 0; i < t; i++) o.s.step(o.intents[i]!, { render: 'every' });
    return o.s;
  };

  it(`the header carries SNAPSHOT_VERSION (6); an older version, 5 among them, is rejected with an error naming both versions, and nothing changes`, () => {
    const s = at(60);
    const snap = s.snapshot();
    expect(SNAPSHOT_VERSION).toBe(6);
    expect(new DataView(snap.buffer).getUint32(4, true)).toBe(SNAPSHOT_VERSION);
    const h = s.simHash();
    const f = s.frame('golden');
    const before = s.snapshot();
    for (const version of [5, 4, 7]) {
      const old = snap.slice();
      new DataView(old.buffer).setUint32(4, version, true);
      expect(() => s.restore(old), `version ${version}`).toThrow(new RegExp(`version ${version}\\b.*\\b${SNAPSHOT_VERSION}\\b`));
      expect(s.simHash()).toBe(h);
      expect(s.frame('golden')).toBe(f);
      expect(same(s.snapshot(), before), `version ${version}: the session unchanged`).toBe(true);
    }
  });

  it('a truncated, padded or corrupt render section, shot record or hit record is rejected and nothing changes', { timeout: 30_000 }, () => {
    const s = at(960);
    const snap = s.snapshot();
    const parts = split(snap);
    expect(parts.render.length).toBeGreaterThan(0);
    expect(parts.ring.length).toBe(SHOT_RECORD_BYTES);
    expect(parts.hits.length).toBe(hitRecordBytes(26));
    const later = at(1000);
    const h = later.simHash();
    const f = later.frame('golden');
    const before = later.snapshot();
    const bad: Uint8Array[] = [
      join({ ...parts, render: parts.render.subarray(0, parts.render.length - 1) }),
      join({ ...parts, render: new Uint8Array([...parts.render, 0]) }),
      join({ ...parts, render: new Uint8Array(parts.render.length).fill(0xff) }),
      join({ ...parts, ring: parts.ring.subarray(0, parts.ring.length - 1) }),
      join({ ...parts, ring: new Uint8Array([...parts.ring, 0]) }),
      join({ ...parts, ring: new Uint8Array(parts.ring.length).fill(0xff) }),
      join({ ...parts, hits: parts.hits.subarray(0, parts.hits.length - 4) }),
      join({ ...parts, hits: new Uint8Array([...parts.hits, 0, 0, 0, 0]) }),
      join({ ...parts, hits: parts.hits.subarray(0, parts.hits.length - 1) }),
      snap.subarray(0, snap.length - 1),
      snap.subarray(0, snap.length - parts.hits.length),
    ];
    for (const b of bad) {
      expect(() => later.restore(b)).toThrow(SessionError);
      expect(later.simHash()).toBe(h);
      expect(later.frame('golden')).toBe(f);
      expect(same(later.snapshot(), before)).toBe(true);
    }
    later.restore(snap);
    expect(later.frame('golden')).toBe(s.frame('golden'));
  });

  it(`the size list, after the latches: the session’s own, one entry per creature it latched, round-trips; sizes 0 to SLOT_COUNT (${SLOT_COUNT}) restore, ${SLOT_COUNT + 1} or entity 0 is a bad render state, and nothing changes`, { timeout: 30_000 }, () => {
    const s = at(960);
    const snap = s.snapshot();
    const parts = split(snap);
    // The size list ends the render section: the session's own, written by its typesets.
    const own = sizesOf(parts.render);
    expect(own.length, 'latched sizes at 960').toBeGreaterThan(0);
    expect(new Set(own.map(([e]) => e)).size, 'one entry per creature').toBe(own.length);
    for (const [e, size] of own) {
      expect(e).toBeGreaterThan(0);
      expect(size).toBeLessThanOrEqual(SLOT_COUNT);
    }
    /** The snapshot with the size list [(entity, size)] in place of its own. */
    const sized = (list: readonly (readonly [number, number])[]): Uint8Array => join({ ...parts, render: withSizes(parts.render, list) });
    expect(same(sized(own), snap), 'its own list, written again').toBe(true);
    const good = sized([
      [1, 0],
      [2, SLOT_COUNT],
      [3, 1],
    ]);
    const later = at(1000);
    later.restore(good);
    expect(later.frame('golden'), 'no frame reads the size list yet').toBe(s.frame('golden'));
    expect(same(split(later.snapshot()).render, split(good).render), 'it round-trips').toBe(true);
    later.restore(snap);
    expect(same(later.snapshot(), snap), 'the session’s own round-trips').toBe(true);
    // Into another grid it starts afresh with the sticky offsets, the BANDS latches carry, and the restore's typeset
    // latches that grid's sizes, as the layout change there does.
    const other = open(CROWD, 'pixel4a-landscape').s;
    other.restore(snap);
    const moved = split(other.snapshot()).render;
    s.setLayout('pixel4a-landscape');
    expect(sizesOf(moved).length, 'the size list on another grid').toBeGreaterThan(0);
    expect(same(moved, split(s.snapshot()).render), 'the layout change’s render state').toBe(true);
    expect(same(moved.subarray(0, 6), split(good).render.subarray(0, 6)), 'that grid’s own prefix').toBe(false);
    const h = later.simHash();
    const f = later.frame('golden');
    const before = later.snapshot();
    for (const [what, b] of [
      [`size ${SLOT_COUNT + 1}`, sized([[1, SLOT_COUNT + 1]])],
      ['size 0xff', sized([[2, 0xff]])],
      ['entity 0', sized([[0, 1]])],
      [`its own list, the last size ${SLOT_COUNT + 1}`, sized(own.map(([e, size], k): [number, number] => [e, k === own.length - 1 ? SLOT_COUNT + 1 : size]))],
      ['its own list, the first entity 0', sized(own.map(([e, size], k): [number, number] => [k === 0 ? 0 : e, size]))],
    ] as const) {
      expect(() => later.restore(b), what).toThrow(/bad render state/);
      expect(later.simHash(), what).toBe(h);
      expect(later.frame('golden'), what).toBe(f);
      expect(same(later.snapshot(), before), what).toBe(true);
    }
  });

  it('a re-render keeps the size list: render(), setOptions and setLayout to the same grid leave it as it was, off the epoch (965) and on it (980)', { timeout: 30_000 }, () => {
    for (const t of [965, 980]) {
      const s = at(t);
      const before = split(s.snapshot()).render;
      expect(sizesOf(before).length, `latched sizes at ${t}`).toBeGreaterThan(0);
      s.render();
      s.setOptions({ mono: true });
      s.setLayout(s.layoutName);
      s.setOptions({ mono: false });
      expect(same(split(s.snapshot()).render, before), `at ${t}`).toBe(true);
    }
  });

  it('a layout change and a restore into that grid start the size list afresh (at 965, off the epoch): the layout change’s typeset latches the new grid’s sizes, not the old one’s, and so does the restore’s, which the session keeps: the restore draws the layout change’s frame and is in its state, byte for byte, tick by tick on', { timeout: 30_000 }, () => {
    const s = at(965);
    const snap = s.snapshot();
    const old = sizesOf(split(snap).render);
    s.setLayout('pixel4a-landscape');
    const afresh = sizesOf(split(s.snapshot()).render);
    expect(afresh.length).toBeGreaterThan(0);
    expect(afresh, 'the layout change’s sizes against the old grid’s').not.toEqual(old);
    const o = open(CROWD, 'pixel4a-landscape');
    o.s.restore(snap);
    expect(sizesOf(split(o.s.snapshot()).render), 'restored into another grid').toEqual(afresh);
    expect(o.s.frame('golden').replace(/layoutId=\d+/, ''), 'its frame').toBe(s.frame('golden').replace(/layoutId=\d+/, ''));
    expect(same(o.s.snapshot(), s.snapshot()), 'restored into another grid: the layout change’s state').toBe(true);
    for (let t = 965; t < 965 + K; t++) {
      for (const x of [s, o.s]) x.step(o.intents[t]!, { render: 'every' });
      expect(same(o.s.snapshot(), s.snapshot()), `tick ${t + 1}`).toBe(true);
    }
  });

  it('restored into another grid, the sticky offsets and the size list start afresh, the BANDS latches persist, and the records are kept, as a layout change does', { timeout: 30_000 }, () => {
    const s = at(960);
    const snap = s.snapshot();
    s.setLayout('pixel4a-landscape');
    const o = open(CROWD, 'pixel4a-landscape');
    o.s.restore(snap);
    // The shot record holds world points and the hit record ticks: another grid keeps both.
    expect(same(split(o.s.snapshot()).ring, split(snap).ring)).toBe(true);
    expect(same(split(o.s.snapshot()).hits, split(snap).hits)).toBe(true);
    expect(o.s.frame('text')).toBe(s.frame('text'));
    expect(o.s.planeHashes()).toEqual(s.planeHashes());
    const a = run(s, o.intents, 960, 960 + K).map((g) => g.replace(/layoutId=\d+/, ''));
    const b = run(o.s, o.intents, 960, 960 + K).map((g) => g.replace(/layoutId=\d+/, ''));
    expect(firstDiff(a, b, 960)).toBe(-1);
  });

  it('restored into another grid mid-hit (stress-arena at 20, the border on from tick 16’s three hits): the border and both records are the source’s, tick by tick', { timeout: 30_000 }, () => {
    const src = open(STRESS);
    for (let t = 0; t < 20; t++) src.s.step(src.intents[t]!, { render: 'every' });
    expect(src.s.hurtBorder).toBe(true);
    const snap = src.s.snapshot();
    const o = open(STRESS, 'pixel4a-landscape');
    o.s.restore(snap);
    expect(o.s.hurtBorder).toBe(true);
    for (let t = 20; t < 140; t++) {
      for (const x of [src.s, o.s]) x.step(src.intents[t]!, { render: 'every' });
      expect(o.s.hurtBorder, `tick ${t + 1}`).toBe(src.s.hurtBorder);
      const [p, q] = [split(src.s.snapshot()), split(o.s.snapshot())];
      expect(same(q.hits, p.hits) && same(q.ring, p.ring), `tick ${t + 1}: the records`).toBe(true);
    }
  });
});

describe('weapon-switch: restore re-renders the uninterrupted frames, the launcher’s shells in flight too', () => {
  // Emptying its actor render state changes none of its frames, so the CASES' control does not apply here.
  let cached: ReturnType<typeof everyTick> | undefined;
  const every = (): ReturnType<typeof everyTick> => (cached ??= everyTick(SWITCH));

  it('at every tick, the snapshot restored into a twin session gives the same frame and hurtBorder, with actors in view', () => {
    expect(every().withActors).toBeGreaterThan(intents(SWITCH).length / 2);
    expect(every().differed, 'ticks whose restored frame or hurtBorder differed').toEqual([]);
  }, 120_000);

  it('at every tick, the twin restored the tick before runs on to the source’s frame and state, byte for byte, its size list filled: every creature a frame draws has a latched size', () => {
    expect(every().drawn, 'ticks that draw a creature').toBeGreaterThan(intents(SWITCH).length / 10);
    expect(every().unlatched, 'ticks that draw a creature with no latched size').toEqual([]);
    expect(every().sized, 'ticks with a latched size').toBeGreaterThanOrEqual(every().drawn);
    expect(every().ranOn, 'ticks whose twin, restored a tick before, differed').toEqual([]);
  }, 120_000);

  it('negative control: with its size list emptied, a restored twin latches other sizes on its next tick, at some tick', () => {
    expect(every().sizesMatter.length).toBeGreaterThan(0);
  }, 120_000);

  it('negative control: with its shot record emptied, a snapshot restores a different frame at each tick a rifle trace or an impact is drawn', () => {
    const ring = every().ringMatters;
    expect(ring.length).toBeGreaterThanOrEqual(RING_FRAMES['weapon-switch']!);
    // The rifle's traces and impacts (28-59, 139-146) and the launcher's bursts' impacts; a streak follows the shell, not the record.
    for (const t of [28, 31, 52, 59, 139, 146]) expect(ring, `tick ${t}`).toContain(t);
    expect(ring.every((t) => t >= 28 && t <= 146)).toBe(true);
  }, 120_000);

  it('negative control: with its hit record emptied, a snapshot restores without the frame border on every tick it showed (from the hits of 16, 74 and 163) and without the hit cues on every tick its frame drew one (the gunner’s hits of 28, 34 and 40, its kill on 46 held until 60), and on no other', () => {
    const border = every().border;
    expect(border).toEqual([16, 74, 163].flatMap((h) => Array.from({ length: BORDER_TICKS }, (_, k) => h + k)));
    expect(every().cues).toEqual(Array.from({ length: 60 - 28 }, (_, k) => 28 + k));
    expect(every().hitsMatter).toEqual([...new Set([...border, ...every().cues])].sort((a, b) => a - b));
  }, 120_000);

  it(`snapshot at t, run to t + ${K}, restore, run again: every frame is the same (t every ${STRIDE} ticks, at each shot and stop, and where the record matters)`, () => {
    const marks = [28, 34, 40, 46, 52, 59, 95, 99, 135, 139];
    const points = [...marks, ...every().ringMatters.flatMap((t) => [t - 1, t]), ...Array.from({ length: Math.ceil(intents(SWITCH).length / STRIDE) }, (_, i) => i * STRIDE)];
    expect(rerun(SWITCH, points), 'first diverging tick after each restore').toEqual([]);
  }, 120_000);
});

interface OtherGrid {
  /** Ticks whose restore into the other grid drew another frame than the layout change. */
  readonly frames: number[];
  /** Ticks whose restore was not in the layout change's state, byte for byte. */
  readonly state: number[];
  /** Ticks with a size in the layout change's list. */
  readonly sized: number;
}

/**
 * Every tick of a replay at pixel4a-portrait, its snapshot restored into pixel4a-landscape, against a layout change
 * at that tick (the snapshot restored on its own grid, then moved to the other): the restore's own typeset is the
 * layout change's, so it draws its frame and latches what it latched, the size list filled, and the session keeps
 * that state: it is the layout change's, byte for byte. The run on from it: tests/session/restore-grid.test.ts.
 */
function otherGrid(c: Case): OtherGrid {
  const { s, intents } = open(c);
  const moved = open(c).s;
  const restored = open(c, 'pixel4a-landscape').s;
  const golden = (x: Session): string => x.frame('golden').replace(/layoutId=\d+/, '');
  const frames: number[] = [];
  const state: number[] = [];
  let sized = 0;
  for (let t = 0; t < intents.length; t++) {
    s.step(intents[t]!, { render: 'every' });
    const snap = s.snapshot();
    moved.setLayout('pixel4a-portrait');
    moved.restore(snap);
    moved.setLayout('pixel4a-landscape');
    restored.restore(snap);
    if (golden(restored) !== golden(moved)) frames.push(t + 1);
    const want = moved.snapshot();
    if (!same(restored.snapshot(), want)) state.push(t + 1);
    if (sizesOf(split(want).render).length > 0) sized++;
  }
  return { frames, state, sized };
}

describe.each([CROWD, STRESS, SWITCH])('$name: restored into another grid at every tick, as a layout change there', (c) => {
  let cached: OtherGrid | undefined;
  const other = (): OtherGrid => (cached ??= otherGrid(c));

  it('the restore draws the layout change’s frame', () => {
    expect(other().frames, 'ticks whose frame differed').toEqual([]);
  }, 120_000);

  it('the restore is in the layout change’s state, byte for byte, the size list filled', () => {
    expect(other().sized, 'ticks with a latched size').toBeGreaterThan(intents(c).length / 3);
    expect(other().state, 'ticks whose state differed').toEqual([]);
  }, 120_000);
});

/** A bare sim beside the session, recording as it does: recordShots after every stepSim. */
function bareRecorder(c: Case): { step: (i: TickIntent) => boolean; ring: () => Uint8Array } {
  const replay = readReplay(replayPath(c.name));
  const lv = parseLevel(readLevel(c.level));
  if (!lv.ok) throw new Error(lv.reason);
  const sim = createSim(lv.level, replay.header.seed);
  const r = createShotRecord();
  return {
    // Whether the tick changed the record (a shot, or a shell's stop).
    step(i) {
      stepSim(sim, i);
      recordShots(r, sim);
      return sim.act.shotWeapon !== 0 || sim.act.endN > 0;
    },
    ring: () => encodeShotRecord(r),
  };
}

interface StepPath {
  readonly name: string;
  /** Ticks a call takes. */
  readonly ticks: number;
  readonly step: (s: Session, xs: readonly TickIntent[]) => void;
}
/** step()'s tick-at-a-time paths (each tick typeset), and its batch paths. */
const TICK_PATHS: readonly StepPath[] = [
  { name: 'one intent a call', ticks: 1, step: (s, xs) => s.step(xs[0]!) },
  { name: "a list of 2, render 'every'", ticks: 2, step: (s, xs) => s.step(xs, { render: 'every' }) },
];
const BATCH_PATHS: readonly StepPath[] = [
  { name: "a list of 2, render 'last' (the 30 Hz tier)", ticks: 2, step: (s, xs) => s.step(xs, { render: 'last' }) },
  { name: "a list of 3, render 'none'", ticks: 3, step: (s, xs) => s.step(xs, { render: 'none' }) },
];

describe('the shot record', () => {
  it(`is the section before the hit record: its length, then SHOT_RECORD_BYTES (${SHOT_RECORD_BYTES})`, () => {
    const { s } = open(SWITCH);
    const snap = s.snapshot();
    const v = new DataView(snap.buffer);
    const hits = hitRecordBytes(26);
    expect(v.getUint32(snap.length - hits - 4 - SHOT_RECORD_BYTES - 4, true)).toBe(SHOT_RECORD_BYTES);
    expect(same(split(snap).ring, encodeShotRecord(createShotRecord()))).toBe(true);
  });

  // weapon-switch on every path (both weapons, both stops); stress-arena, whose 112 shots wrap the ring, on the batch paths.
  describe.each([
    { c: SWITCH, paths: [...TICK_PATHS, ...BATCH_PATHS] },
    { c: STRESS, paths: BATCH_PATHS },
  ])('$c.name: every step path records every shot, as a bare sim beside it does', ({ c, paths }) => {
    it.each(paths)('$name', (p) => {
      const { s, intents: all } = open(c);
      const bare = bareRecorder(c);
      const bad: number[] = [];
      let changes = 0;
      for (let t = 0; t < all.length; t += p.ticks) {
        const xs = all.slice(t, t + p.ticks);
        p.step(s, xs);
        for (const i of xs) if (bare.step(i)) changes++;
        if (!same(split(s.snapshot()).ring, bare.ring())) bad.push(s.tick);
      }
      expect(bad.slice(0, 5), `ticks whose record differed (${bad.length})`).toEqual([]);
      // stress-arena: 112 rifle shots; weapon-switch: 6 rifle and 2 launcher shots and their 2 stops.
      expect(changes).toBe(c === STRESS ? 112 : 10);
    }, 120_000);
  });

  it('a restore carries it on: a twin records as the source does; restored with the record emptied, it does not (the control)', () => {
    // weapon-switch at 80 and at 120, each with a launcher shell in flight (59-95, 99-135); and at 0, before any shot.
    for (const p of [80, 120, 0]) {
      const src = open(SWITCH);
      for (let t = 0; t < p; t++) src.s.step(src.intents[t]!, { render: 'every' });
      const snap = src.s.snapshot();
      const twin = open(SWITCH).s;
      twin.restore(snap);
      const cold = open(SWITCH).s;
      cold.restore(ringEmptied(snap));
      let differs = 0;
      for (let t = p; t < src.intents.length; t++) {
        for (const x of [src.s, twin, cold]) x.step(src.intents[t]!, { render: 'none' });
        const want = split(src.s.snapshot()).ring;
        expect(same(split(twin.snapshot()).ring, want), `restored at ${p}: the record at ${t + 1}`).toBe(true);
        if (!same(split(cold.snapshot()).ring, want)) differs++;
      }
      // From 0 the record was empty anyway, so emptying it changes nothing.
      if (p === 0) expect(differs).toBe(0);
      else expect(differs, `restored at ${p} with the record emptied`).toBeGreaterThan(0);
    }
  }, 120_000);

  it('a bad record is refused before anything changes: a head past the ring, an unknown kind, a slot past the pool, a non-finite point; a snapshot without the section', () => {
    const src = open(SWITCH);
    for (let t = 0; t < 150; t++) src.s.step(src.intents[t]!, { render: 'every' });
    const snap = src.s.snapshot();
    const parts = split(snap);
    const later = open(SWITCH).s;
    later.step(src.intents.slice(0, 170), { render: 'last' });
    const h = later.simHash();
    const f = later.frame('golden');
    const before = split(later.snapshot()).ring;
    const ring = (edit: (b: Uint8Array, v: DataView) => void): Uint8Array => {
      const b = parts.ring.slice();
      edit(b, new DataView(b.buffer));
      return join({ ...parts, ring: b });
    };
    const e = 1 + 2 * SHOT_ENTRY_BYTES; // entry 2
    const record = /bad shot record/;
    const bad: [string, Uint8Array, RegExp][] = [
      ['head', ring((b) => (b[0] = SHOT_RING)), record],
      ['kind', ring((b) => (b[e] = RecordKind.burst + 1)), record],
      ['slot', ring((b) => (b[e + 1] = 64)), record],
      ['NaN', ring((_, v) => v.setFloat64(e + 14 + 8 * 3, NaN, true)), record],
      ['short', join({ ...parts, ring: parts.ring.subarray(1) }), record],
      // A snapshot of v4's layout (no shot record, no hit record), with this version and with v4's.
      ['no section', snap.subarray(0, snap.length - 4 - parts.hits.length - 4 - SHOT_RECORD_BYTES), /length/],
      ['v4', (() => {
        const old = snap.slice(0, snap.length - 4 - parts.hits.length - 4 - SHOT_RECORD_BYTES);
        new DataView(old.buffer).setUint32(4, 4, true);
        return old;
      })(), /version/],
    ];
    for (const [what, b, re] of bad) {
      expect(() => later.restore(b), what).toThrow(SessionError);
      expect(() => later.restore(b), what).toThrow(re);
      expect(later.simHash(), what).toBe(h);
      expect(later.frame('golden'), what).toBe(f);
      expect(same(split(later.snapshot()).ring, before), `${what}: the record unchanged`).toBe(true);
    }
    later.restore(snap);
    expect(same(split(later.snapshot()).ring, parts.ring)).toBe(true);
  }, 60_000);
});

/** A bare sim beside the session with a hit record of its own, around every stepSim as the session keeps one. */
function bareHits(c: Case): { step: (i: TickIntent) => number; hits: () => Uint8Array } {
  const replay = readReplay(replayPath(c.name));
  const lv = parseLevel(readLevel(c.level));
  if (!lv.ok) throw new Error(lv.reason);
  const sim = createSim(lv.level, replay.header.seed);
  const r = createHitRecord(sim.act.n);
  return {
    // The tick's hits: each creature whose health fell, and the player's, if any landed.
    step(i) {
      hitBeforeTick(r, sim);
      stepSim(sim, i);
      recordHits(r, sim);
      let n = sim.act.hurtN > 0 ? 1 : 0;
      for (let k = 0; k < sim.act.n; k++) if ((sim.act.cHealth[k] ?? 0) < (r.prev[k] ?? 0)) n++;
      return n;
    },
    hits: () => encodeHitRecord(r),
  };
}

describe('the hit record', () => {
  it('is the snapshot’s last section: its length, then 8 + 4n bytes, n the level’s creatures (26 on typesetter-test, 12 on stress-arena)', () => {
    for (const [c, n] of [
      [SWITCH, 26],
      [STRESS, 12],
    ] as const) {
      const snap = open(c).s.snapshot();
      const v = new DataView(snap.buffer);
      expect(v.getUint32(snap.length - hitRecordBytes(n) - 4, true), c.name).toBe(hitRecordBytes(n));
      expect(same(split(snap).hits, encodeHitRecord(createHitRecord(n))), `${c.name}: none yet`).toBe(true);
    }
  });

  // stress-arena on every path (60 creature hits and 16 player-hit ticks); weapon-switch and crowd-alert on the batch paths.
  describe.each([
    { c: STRESS, paths: [...TICK_PATHS, ...BATCH_PATHS], hits: 76 },
    { c: SWITCH, paths: BATCH_PATHS, hits: 7 },
    { c: CROWD, paths: BATCH_PATHS, hits: 23 },
  ])('$c.name: every step path records every hit, as a bare sim beside it does', ({ c, paths, hits }) => {
    it.each(paths)('$name', (p) => {
      const { s, intents: all } = open(c);
      const bare = bareHits(c);
      const bad: number[] = [];
      let seen = 0;
      for (let t = 0; t < all.length; t += p.ticks) {
        const xs = all.slice(t, t + p.ticks);
        p.step(s, xs);
        for (const i of xs) seen += bare.step(i);
        if (!same(split(s.snapshot()).hits, bare.hits())) bad.push(s.tick);
      }
      expect(bad.slice(0, 5), `ticks whose record differed (${bad.length})`).toEqual([]);
      expect(seen).toBe(hits);
    }, 120_000);
  });

  it('a restore carries it on: a twin records as the source does, and shows the same border; restored with the record emptied, it does not (the control)', () => {
    // stress-arena at 20, the border on from tick 16; at 60, id5 hit on 55; and at 0, before any hit.
    for (const p of [20, 60, 0]) {
      const src = open(STRESS);
      for (let t = 0; t < p; t++) src.s.step(src.intents[t]!, { render: 'every' });
      const snap = src.s.snapshot();
      const twin = open(STRESS).s;
      twin.restore(snap);
      const cold = open(STRESS).s;
      cold.restore(hitsEmptied(snap));
      let differs = 0;
      for (let t = p; t < p + 120; t++) {
        for (const x of [src.s, twin, cold]) x.step(src.intents[t]!, { render: 'none' });
        const want = split(src.s.snapshot()).hits;
        expect(same(split(twin.snapshot()).hits, want), `restored at ${p}: the record at ${t + 1}`).toBe(true);
        expect(twin.hurtBorder, `restored at ${p}: the border at ${t + 1}`).toBe(src.s.hurtBorder);
        if (!same(split(cold.snapshot()).hits, want)) differs++;
      }
      if (p === 0) expect(differs).toBe(0);
      else expect(differs, `restored at ${p} with the record emptied`).toBeGreaterThan(0);
    }
  }, 120_000);

  it('a bad record is refused before anything changes: short, long, a wrong count, another level’s; a snapshot without it (version 5’s layout), with this version and with 5', () => {
    const src = open(STRESS);
    for (let t = 0; t < 60; t++) src.s.step(src.intents[t]!, { render: 'every' });
    const snap = src.s.snapshot();
    const parts = split(snap);
    expect(parts.hits.length).toBe(hitRecordBytes(12));
    const later = open(STRESS).s;
    later.step(src.intents.slice(0, 20), { render: 'last' });
    const h = later.simHash();
    const f = later.frame('golden');
    const border = later.hurtBorder;
    const before = later.snapshot();
    const hits = (edit: (b: Uint8Array, v: DataView) => void, length = parts.hits.length): Uint8Array => {
      const b = new Uint8Array(length);
      b.set(parts.hits.subarray(0, Math.min(length, parts.hits.length)));
      edit(b, new DataView(b.buffer));
      return join({ ...parts, hits: b });
    };
    const record = /bad hit record/;
    const v5 = snap.slice(0, snap.length - 4 - parts.hits.length);
    const bad: [string, Uint8Array, RegExp][] = [
      ['short', hits(() => {}, parts.hits.length - 4), record],
      ['long', hits(() => {}, parts.hits.length + 4), record],
      ['a byte short', hits(() => {}, parts.hits.length - 1), record],
      ['count 11 for 12 ticks', hits((_, v) => v.setUint32(4, 11, true)), record],
      ['count 13 for 12 ticks', hits((_, v) => v.setUint32(4, 13, true)), record],
      ['11 creatures’ record', hits((_, v) => v.setUint32(4, 11, true), hitRecordBytes(11)), record],
      ['typesetter-test’s record', join({ ...parts, hits: encodeHitRecord(createHitRecord(26)) }), record],
      ['truncated in it', snap.subarray(0, snap.length - 3), /length/],
      ['no section', v5, /length/],
      ['version 5', (() => {
        const old = v5.slice();
        new DataView(old.buffer).setUint32(4, 5, true);
        return old;
      })(), /version 5/],
    ];
    for (const [what, b, re] of bad) {
      expect(() => later.restore(b), what).toThrow(SessionError);
      expect(() => later.restore(b), what).toThrow(re);
      expect(later.simHash(), what).toBe(h);
      expect(later.frame('golden'), what).toBe(f);
      expect(later.hurtBorder, what).toBe(border);
      expect(same(later.snapshot(), before), `${what}: the session unchanged`).toBe(true);
    }
    later.restore(snap);
    expect(same(split(later.snapshot()).hits, parts.hits)).toBe(true);
  }, 60_000);
});
