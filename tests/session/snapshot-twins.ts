// The snapshot tests' replays and their twin restores (tests/session/snapshot.test.ts,
// tests/session/snapshot-dry-run.test.ts): the snapshot's sections (session.ts, v7), the controls that empty one
// of them (the actor render state, the size list, the shot record, the hit record), and everyTick, which restores
// each tick's snapshot into a twin session and compares what it draws and reads with the source's.

import { expect } from 'vitest';
import { FG, ROLE, TEXEL_BYTES, type CellView } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { BORDER_TICKS, createHitRecord, encodeHitRecord } from '../../src/core/render/hit-record.ts';
import { createShotRecord, encodeShotRecord } from '../../src/core/render/shot-record.ts';
import { expandReplay, type Replay } from '../../src/core/replay/format.ts';
import { sessionForReplay } from '../../src/core/replay/run.ts';
import type { Session } from '../../src/core/session.ts';
import type { TickIntent } from '../../src/core/sim/input.ts';
import { HURT_TINT, HURT_WARN } from '../../src/core/typeset/palette.gen.ts';
import { readLevel, readReplay, replayPath } from '../../tools/lib/files.ts';

/** Ticks run after each snapshot, then again after its restore. */
export const K = 30;
/** Ticks between snapshot points. */
export const STRIDE = 60;

export interface Case {
  readonly name: string;
  readonly level: string;
}

export const CROWD: Case = { name: 'crowd-alert', level: 'typesetter-test' };
export const STRESS: Case = { name: 'stress-arena', level: 'stress-arena' };
/** Both weapons fired and swapped: the launcher's shells fly on ticks 59-95 and 99-135. */
export const SWITCH: Case = { name: 'weapon-switch', level: 'typesetter-test' };
/**
 * The dry run (tools/bots/dry-run.ts): immortal mode on, the launcher's shell kill, the rifle taking over, a refused 2,
 * the fist's strikes and its kill, the drop taken, the refill, and the count running again.
 */
export const DRY: Case = { name: 'dry-run', level: 'typesetter-test' };
/**
 * The key-doors run (tools/bots/key-doors.ts): immortal mode on, key 2 taken, a use refused at the `!` door, the `?`
 * door opened and open from then on (a door, once opened, stays open), the three locked doors framed in view.
 */
export const KEYS: Case = { name: 'key-doors', level: 'typesetter-test' };

export interface Sections {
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
 * The snapshot layout of session.ts (v7): "GSES", version, sim length, sim,
 * option bits (4), degrade step (1), untypeset (4), governor length, governor,
 * render length, render, shot-record length, shot record, hit-record length,
 * hit record.
 */
export function split(bytes: Uint8Array): Sections {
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

export function join(s: Sections): Uint8Array {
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
export const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a).equals(Buffer.from(b));

/** The render section's size list, its last: [entity, size] pairs after the grid (6 bytes), the sticky offsets and both latches. */
export function sizesOf(render: Uint8Array): [number, number][] {
  const v = new DataView(render.buffer, render.byteOffset, render.byteLength);
  let o = 6;
  o += 2 + 7 * v.getUint16(o, true);
  for (let l = 0; l < 2; l++) o += 2 + 3 * v.getUint16(o, true);
  const n = v.getUint16(o, true);
  expect(render.length, 'the size list ends the render section').toBe(o + 2 + 3 * n);
  return Array.from({ length: n }, (_, k) => [v.getUint16(o + 2 + 3 * k, true), v.getUint8(o + 4 + 3 * k)]);
}

/** The render section with the size list `list` in place of its own. */
export function withSizes(render: Uint8Array, list: readonly (readonly [number, number])[]): Uint8Array {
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

export function open(c: Case, layout?: string): { s: Session; intents: TickIntent[]; replay: Replay } {
  const replay = readReplay(replayPath(c.name));
  const s = sessionForReplay(replay, readLevel(c.level), layout === undefined ? { name: c.name } : { name: c.name, layout });
  return { s, intents: expandReplay(replay), replay };
}

/** Frames typeset with actors (creatures, projectiles, pickups) on screen. */
let withActors = 0;

export function run(s: Session, intents: readonly TickIntent[], from: number, to: number): string[] {
  const frames: string[] = [];
  for (let t = from; t < to; t++) {
    s.step(intents[t]!, { render: 'every' });
    frames.push(s.frame('golden'));
    if (s.frame('annotated').entities.length > 0) withActors++;
  }
  return frames;
}

/** The first tick (from + i + 1) whose frame differs, or -1. */
export const firstDiff = (a: readonly string[], b: readonly string[], from: number): number => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return from + i + 1;
  return -1;
};

/** The snapshot with an empty actor render state (no sticky offsets; both latches and the size list empty) on the same grid; the records kept. */
export const emptied = (snap: Uint8Array): Uint8Array => {
  const p = split(snap);
  return join({ ...p, render: new Uint8Array([...p.render.subarray(0, 6), 0, 0, 0, 0, 0, 0, 0, 0]) });
};

/** The snapshot with an empty shot record (a fresh one's bytes); the rest kept. */
export const ringEmptied = (snap: Uint8Array): Uint8Array => join({ ...split(snap), ring: encodeShotRecord(createShotRecord()) });

/** The snapshot's hit record emptied (a fresh one's bytes for its creature count); the rest kept. */
export const hitsEmptied = (snap: Uint8Array): Uint8Array => {
  const p = split(snap);
  return join({ ...p, hits: encodeHitRecord(createHitRecord(new DataView(p.hits.buffer).getUint32(4, true))) });
};

/** The snapshot with its size list emptied; the rest kept. */
export const sizesEmptied = (snap: Uint8Array): Uint8Array => {
  const p = split(snap);
  return join({ ...p, render: withSizes(p.render, []) });
};

/** Whether a frame draws a hit cue: a creature cell (letter or body), the spare columns included, in the tint or a hit warning's ink. */
export function drawsCue(cv: CellView): boolean {
  for (let o = 0; o < cv.gpu.length; o += TEXEL_BYTES) {
    const role = cv.gpu[o + ROLE];
    if ((role === Role.creatureLetter || role === Role.creatureBody) && (cv.gpu[o + FG] === HURT_TINT || cv.gpu[o + FG] === HURT_WARN)) return true;
  }
  return false;
}

export interface EveryTick {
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
  /** Ticks whose twin, restored there, read another Session.kills, Session.ammoState, Session.immortalHits or Session.wouldHealth than the source. */
  readonly getters: number[];
}

/**
 * Every tick: snapshot, restore into a twin session, and compare the frame and hurtBorder; restore the snapshot with
 * its actor render state, its shot record or its hit record emptied, and see what that changed. Then, from that
 * restore, the twin runs the next tick with the source and must reach its state, byte for byte; a cold twin restored
 * with the size list alone emptied runs it too.
 */
export function everyTick(c: Case): EveryTick {
  const { s, intents } = open(c);
  const twin = open(c).s;
  const cold = open(c).s;
  const differed: number[] = [];
  const getters: number[] = [];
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
    if (twin.kills !== s.kills || twin.ammoState !== s.ammoState || twin.immortalHits !== s.immortalHits || twin.wouldHealth !== s.wouldHealth) getters.push(t + 1);
    cold.restore(sizesEmptied(snap));
  }
  return { differed, ranOn, matters, ringMatters, hitsMatter, sizesMatter, border, cues, sized, drawn, unlatched, withActors, getters };
}

/** Frames a firing replay has with a shot in the overlay that its record draws (lower bounds for the record control). */
export const RING_FRAMES: Readonly<Record<string, number>> = { 'crowd-alert': 100, 'dry-run': 150, 'stress-arena': 600, 'weapon-switch': 40 };
/** Ticks a replay shows the frame border, at least: BORDER_TICKS for each separate onset (5, 18, 12 and 3 of them). */
export const BORDER_FRAMES: Readonly<Record<string, number>> = { 'crowd-alert': 5 * BORDER_TICKS, 'dry-run': 18 * BORDER_TICKS, 'stress-arena': 12 * BORDER_TICKS, 'weapon-switch': 3 * BORDER_TICKS };
/** Ticks a replay's frame shows a hit cue, at least (lower bounds, so the hit-record control is not vacuous). */
export const CUE_FRAMES: Readonly<Record<string, number>> = { 'crowd-alert': 100, 'dry-run': 100, 'stress-arena': 300, 'weapon-switch': 30 };

/**
 * At each point t: snapshot, run to t + K, restore, run to t + K again, and
 * restore once more to go on from t. Returns the first diverging tick after
 * each restore.
 */
export function rerun(c: Case, points: readonly number[]): number[] {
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


export const intents = (c: Case): TickIntent[] => expandReplay(readReplay(replayPath(c.name)));
