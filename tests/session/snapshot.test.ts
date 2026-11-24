// Snapshots (session.ts SNAPSHOT_VERSION, 5) carry the render state: the actor
// pass's (typeset/actor-pass.ts: the crowd's sticky offsets and the
// BANDS.approach and BANDS.pickupForm latches) and, since version 5, the shot
// record (render/shot-record.ts: the player's last shots), the last section.
// A restore with actors in view re-renders the frames of an uninterrupted run:
// snapshot at tick t, run to t + K, restore, run to t + K again, and every
// frame (golden: every plane, the overlay and the header) is the same, and at
// every tick a twin session restoring the snapshot shows the same frame. The
// negative control empties the snapshot's actor render state (what a restore
// had before snapshot v3, short of last frame's leftovers): some frame changes.
// weapon-switch, the replay that fires the launcher, restores mid-flight too.
// Emptying its actor render state changes none of its frames, so its own
// describe runs without that control.
//
// The shot record: every step path records every shot (one intent at a time,
// and a list at every render mode and cadence), as a bare sim beside the
// session does; a restore carries it on, into another grid too (it holds world
// points), and a bad one is refused before anything changes. The overlay draws
// its traces and impact marks (typeset/shots.ts), so each firing replay's
// second control empties the record: frames with a shot in them change.

import { describe, expect, it } from 'vitest';
import { parseLevel } from '../../src/core/level/format.ts';
import { createShotRecord, encodeShotRecord, recordShots, RecordKind, SHOT_ENTRY_BYTES, SHOT_RECORD_BYTES, SHOT_RING } from '../../src/core/render/shot-record.ts';
import { expandReplay, type Replay } from '../../src/core/replay/format.ts';
import { sessionForReplay } from '../../src/core/replay/run.ts';
import { SessionError, SNAPSHOT_VERSION, type Session } from '../../src/core/session.ts';
import type { TickIntent } from '../../src/core/sim/input.ts';
import { createSim, stepSim } from '../../src/core/sim/state.ts';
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
  /** The shot record (without its length), the last section. */
  readonly ring: Uint8Array;
}

/**
 * The snapshot layout of session.ts (v5): "GSES", version, sim length, sim,
 * option bits (4), degrade step (1), untypeset (4), governor length, governor,
 * render length, render, shot-record length, shot record.
 */
function split(bytes: Uint8Array): Sections {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const t = 12 + v.getUint32(8, true);
  const g = t + 13 + v.getUint32(t + 9, true);
  const n = v.getUint32(g, true);
  const q = g + 4 + n;
  const m = v.getUint32(q, true);
  expect(bytes.length).toBe(q + 4 + m);
  return { head: bytes.slice(0, g), render: bytes.slice(g + 4, q), ring: bytes.slice(q + 4) };
}

function join(s: Sections): Uint8Array {
  const out = new Uint8Array(s.head.length + 4 + s.render.length + 4 + s.ring.length);
  const v = new DataView(out.buffer);
  out.set(s.head, 0);
  v.setUint32(s.head.length, s.render.length, true);
  out.set(s.render, s.head.length + 4);
  const q = s.head.length + 4 + s.render.length;
  v.setUint32(q, s.ring.length, true);
  out.set(s.ring, q + 4);
  return out;
}

/** Byte equality (Buffer.equals). */
const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a).equals(Buffer.from(b));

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

/** The snapshot with an empty actor render state (no sticky offsets, both latches empty) on the same grid; the shot record kept. */
const emptied = (snap: Uint8Array): Uint8Array => {
  const p = split(snap);
  return join({ ...p, render: new Uint8Array([...p.render.subarray(0, 6), 0, 0, 0, 0, 0, 0]) });
};

/** The snapshot with an empty shot record (a fresh one's bytes); the rest kept. */
const ringEmptied = (snap: Uint8Array): Uint8Array => join({ ...split(snap), ring: encodeShotRecord(createShotRecord()) });

/**
 * Every tick: snapshot, restore into a twin session, and compare the frame
 * (`differed`: ticks where it did not match); restore the snapshot with its actor render
 * state emptied (`matters`: ticks where that changed the frame), and with its shot record
 * emptied (`ringMatters`).
 */
function everyTick(c: Case): { differed: number[]; matters: number[]; ringMatters: number[]; withActors: number } {
  const { s, intents } = open(c);
  const twin = open(c).s;
  const differed: number[] = [];
  const matters: number[] = [];
  const ringMatters: number[] = [];
  withActors = 0;
  for (let t = 0; t < intents.length; t++) {
    run(s, intents, t, t + 1);
    const snap = s.snapshot();
    const f = s.frame('golden');
    twin.restore(snap);
    if (twin.frame('golden') !== f) differed.push(t + 1);
    twin.restore(emptied(snap));
    if (twin.frame('golden') !== f) matters.push(t + 1);
    twin.restore(ringEmptied(snap));
    if (twin.frame('golden') !== f) ringMatters.push(t + 1);
  }
  return { differed, matters, ringMatters, withActors };
}

/** Frames a firing replay has with a shot in the overlay that its record draws (lower bounds for the record control). */
const RING_FRAMES: Readonly<Record<string, number>> = { 'crowd-alert': 100, 'stress-arena': 600, 'weapon-switch': 40 };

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

  it('at every tick, the snapshot restored into a twin session gives the same frame, with actors in view', () => {
    expect(every().withActors).toBeGreaterThan(intents(c).length / 2);
    expect(every().differed, 'ticks whose restored frame differed').toEqual([]);
  }, 120_000);

  it('negative control: with its render state emptied, a snapshot restores a different frame at some tick', () => {
    expect(every().matters.length).toBeGreaterThan(0);
  }, 120_000);

  it('negative control: with its shot record emptied, a snapshot restores a different frame at each tick a trace or an impact is drawn', () => {
    expect(every().ringMatters.length).toBeGreaterThanOrEqual(RING_FRAMES[c.name]!);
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

  it(`the header carries SNAPSHOT_VERSION (5); an older version is rejected and nothing changes`, () => {
    const s = at(60);
    const snap = s.snapshot();
    expect(SNAPSHOT_VERSION).toBe(5);
    expect(new DataView(snap.buffer).getUint32(4, true)).toBe(SNAPSHOT_VERSION);
    const old = snap.slice();
    new DataView(old.buffer).setUint32(4, SNAPSHOT_VERSION - 1, true);
    const h = s.simHash();
    const f = s.frame('golden');
    expect(() => s.restore(old)).toThrow(/version/);
    expect(s.simHash()).toBe(h);
    expect(s.frame('golden')).toBe(f);
  });

  it('a truncated, padded or corrupt render section or shot record is rejected and nothing changes', { timeout: 30_000 }, () => {
    const s = at(960);
    const snap = s.snapshot();
    const parts = split(snap);
    expect(parts.render.length).toBeGreaterThan(0);
    expect(parts.ring.length).toBe(SHOT_RECORD_BYTES);
    const later = at(1000);
    const h = later.simHash();
    const f = later.frame('golden');
    const bad: Uint8Array[] = [
      join({ ...parts, render: parts.render.subarray(0, parts.render.length - 1) }),
      join({ ...parts, render: new Uint8Array([...parts.render, 0]) }),
      join({ ...parts, render: new Uint8Array(parts.render.length).fill(0xff) }),
      join({ ...parts, ring: parts.ring.subarray(0, parts.ring.length - 1) }),
      join({ ...parts, ring: new Uint8Array([...parts.ring, 0]) }),
      join({ ...parts, ring: new Uint8Array(parts.ring.length).fill(0xff) }),
      snap.subarray(0, snap.length - 1),
    ];
    for (const b of bad) {
      expect(() => later.restore(b)).toThrow(SessionError);
      expect(later.simHash()).toBe(h);
      expect(later.frame('golden')).toBe(f);
    }
    later.restore(snap);
    expect(later.frame('golden')).toBe(s.frame('golden'));
  });

  it('restored into another grid, the sticky offsets start afresh and the BANDS latches persist, as a layout change does', { timeout: 30_000 }, () => {
    const s = at(960);
    const snap = s.snapshot();
    s.setLayout('pixel4a-landscape');
    const o = open(CROWD, 'pixel4a-landscape');
    o.s.restore(snap);
    // The shot record holds world points: another grid keeps it.
    expect(same(split(o.s.snapshot()).ring, split(snap).ring)).toBe(true);
    expect(o.s.frame('text')).toBe(s.frame('text'));
    expect(o.s.planeHashes()).toEqual(s.planeHashes());
    const a = run(s, o.intents, 960, 960 + K).map((g) => g.replace(/layoutId=\d+/, ''));
    const b = run(o.s, o.intents, 960, 960 + K).map((g) => g.replace(/layoutId=\d+/, ''));
    expect(firstDiff(a, b, 960)).toBe(-1);
  });
});

describe('weapon-switch: restore re-renders the uninterrupted frames, the launcher’s shells in flight too', () => {
  // Emptying its actor render state changes none of its frames, so the CASES' control does not apply here.
  let cached: ReturnType<typeof everyTick> | undefined;
  const every = (): ReturnType<typeof everyTick> => (cached ??= everyTick(SWITCH));

  it('at every tick, the snapshot restored into a twin session gives the same frame, with actors in view', () => {
    expect(every().withActors).toBeGreaterThan(intents(SWITCH).length / 2);
    expect(every().differed, 'ticks whose restored frame differed').toEqual([]);
  }, 120_000);

  it('negative control: with its shot record emptied, a snapshot restores a different frame at each tick a rifle trace or an impact is drawn', () => {
    const ring = every().ringMatters;
    expect(ring.length).toBeGreaterThanOrEqual(RING_FRAMES['weapon-switch']!);
    // The rifle's traces and impacts (28-59, 139-146) and the launcher's bursts' impacts; a streak follows the shell, not the record.
    for (const t of [28, 31, 52, 59, 139, 146]) expect(ring, `tick ${t}`).toContain(t);
    expect(ring.every((t) => t >= 28 && t <= 146)).toBe(true);
  }, 120_000);

  it(`snapshot at t, run to t + ${K}, restore, run again: every frame is the same (t every ${STRIDE} ticks, at each shot and stop, and where the record matters)`, () => {
    const marks = [28, 34, 40, 46, 52, 59, 95, 99, 135, 139];
    const points = [...marks, ...every().ringMatters.flatMap((t) => [t - 1, t]), ...Array.from({ length: Math.ceil(intents(SWITCH).length / STRIDE) }, (_, i) => i * STRIDE)];
    expect(rerun(SWITCH, points), 'first diverging tick after each restore').toEqual([]);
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
  it(`is the snapshot's last section: its length, then SHOT_RECORD_BYTES (${SHOT_RECORD_BYTES})`, () => {
    const { s } = open(SWITCH);
    const snap = s.snapshot();
    const v = new DataView(snap.buffer);
    expect(v.getUint32(snap.length - SHOT_RECORD_BYTES - 4, true)).toBe(SHOT_RECORD_BYTES);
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
      // A snapshot of v4's layout (no shot record), with v5's version and with v4's.
      ['no section', snap.subarray(0, snap.length - 4 - SHOT_RECORD_BYTES), /length/],
      ['v4', (() => {
        const old = snap.slice(0, snap.length - 4 - SHOT_RECORD_BYTES);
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
