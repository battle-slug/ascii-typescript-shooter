// Snapshots carry the actor pass's render state (typeset/actor-pass.ts): the
// crowd's sticky offsets and the BANDS.approach and BANDS.pickupForm latches.
// A restore with actors in view re-renders the frames of an uninterrupted run:
// snapshot at tick t, run to t + K, restore, run to t + K again, and every
// frame (golden: every plane, the overlay and the header) is the same, and at
// every tick a twin session restoring the snapshot shows the same frame. The
// negative control empties the snapshot's render state (what a restore had
// before snapshot v3, short of last frame's leftovers): some frame changes.

import { describe, expect, it } from 'vitest';
import { expandReplay, type Replay } from '../../src/core/replay/format.ts';
import { sessionForReplay } from '../../src/core/replay/run.ts';
import { SessionError, SNAPSHOT_VERSION, type Session } from '../../src/core/session.ts';
import type { TickIntent } from '../../src/core/sim/input.ts';
import { readLevel, readReplay, replayPath } from '../../tools/lib/files.ts';

/** Ticks run after each snapshot, then again after its restore. */
const K = 30;
/** Ticks between snapshot points. */
const STRIDE = 60;

const CASES = [
  { name: 'crowd-alert', level: 'typesetter-test' },
  { name: 'stress-arena', level: 'stress-arena' },
] as const;

interface Sections {
  /** Everything up to the render section's length field. */
  readonly head: Uint8Array;
  /** The actor render section (without its length). */
  readonly render: Uint8Array;
}

/**
 * The snapshot layout of session.ts (v3): "GSES", version, sim length, sim,
 * option bits (4), degrade step (1), untypeset (4), governor length, governor,
 * render length, render.
 */
function split(bytes: Uint8Array): Sections {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const t = 12 + v.getUint32(8, true);
  const g = t + 13 + v.getUint32(t + 9, true);
  const n = v.getUint32(g, true);
  expect(bytes.length).toBe(g + 4 + n);
  return { head: bytes.slice(0, g), render: bytes.slice(g + 4) };
}

function join(s: Sections): Uint8Array {
  const out = new Uint8Array(s.head.length + 4 + s.render.length);
  out.set(s.head, 0);
  new DataView(out.buffer).setUint32(s.head.length, s.render.length, true);
  out.set(s.render, s.head.length + 4);
  return out;
}

function open(c: (typeof CASES)[number], layout?: string): { s: Session; intents: TickIntent[]; replay: Replay } {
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

/** The snapshot with an empty render state (no sticky offsets, both latches empty) on the same grid. */
const emptied = (snap: Uint8Array): Uint8Array => {
  const p = split(snap);
  return join({ ...p, render: new Uint8Array([...p.render.subarray(0, 6), 0, 0, 0, 0, 0, 0]) });
};

/**
 * Every tick: snapshot, restore into a twin session, and compare the frame
 * (`differed`: ticks where it did not match); and restore the snapshot with its render
 * state emptied (`matters`: ticks where that changed the frame).
 */
function everyTick(c: (typeof CASES)[number]): { differed: number[]; matters: number[]; withActors: number } {
  const { s, intents } = open(c);
  const twin = open(c).s;
  const differed: number[] = [];
  const matters: number[] = [];
  withActors = 0;
  for (let t = 0; t < intents.length; t++) {
    run(s, intents, t, t + 1);
    const snap = s.snapshot();
    const f = s.frame('golden');
    twin.restore(snap);
    if (twin.frame('golden') !== f) differed.push(t + 1);
    twin.restore(emptied(snap));
    if (twin.frame('golden') !== f) matters.push(t + 1);
  }
  return { differed, matters, withActors };
}

/**
 * At each point t: snapshot, run to t + K, restore, run to t + K again, and
 * restore once more to go on from t. Returns the first diverging tick after
 * each restore.
 */
function rerun(c: (typeof CASES)[number], points: readonly number[]): number[] {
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

  it(`snapshot at t, run to t + ${K}, restore, run again: every frame is the same (t every ${STRIDE} ticks and where the render state matters)`, () => {
    const points = [...every().matters.flatMap((t) => [t - 1, t]), ...Array.from({ length: Math.ceil(intents(c).length / STRIDE) }, (_, i) => i * STRIDE)];
    expect(rerun(c, points), 'first diverging tick after each restore').toEqual([]);
  }, 120_000);
});

const intents = (c: (typeof CASES)[number]): TickIntent[] => expandReplay(readReplay(replayPath(c.name)));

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
    const o = open(CASES[0]);
    for (let i = 0; i < t; i++) o.s.step(o.intents[i]!, { render: 'every' });
    return o.s;
  };

  it(`the header carries SNAPSHOT_VERSION; an older version is rejected and nothing changes`, () => {
    const s = at(60);
    const snap = s.snapshot();
    expect(new DataView(snap.buffer).getUint32(4, true)).toBe(SNAPSHOT_VERSION);
    const old = snap.slice();
    new DataView(old.buffer).setUint32(4, SNAPSHOT_VERSION - 1, true);
    const h = s.simHash();
    const f = s.frame('golden');
    expect(() => s.restore(old)).toThrow(/version/);
    expect(s.simHash()).toBe(h);
    expect(s.frame('golden')).toBe(f);
  });

  it('a truncated, padded or corrupt render section is rejected and nothing changes', { timeout: 30_000 }, () => {
    const s = at(960);
    const snap = s.snapshot();
    const parts = split(snap);
    expect(parts.render.length).toBeGreaterThan(0);
    const later = at(1000);
    const h = later.simHash();
    const f = later.frame('golden');
    const bad: Uint8Array[] = [
      join({ ...parts, render: parts.render.subarray(0, parts.render.length - 1) }),
      join({ ...parts, render: new Uint8Array([...parts.render, 0]) }),
      join({ ...parts, render: new Uint8Array(parts.render.length).fill(0xff) }),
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
    const o = open(CASES[0], 'pixel4a-landscape');
    o.s.restore(snap);
    expect(o.s.frame('text')).toBe(s.frame('text'));
    expect(o.s.planeHashes()).toEqual(s.planeHashes());
    const a = run(s, o.intents, 960, 960 + K).map((g) => g.replace(/layoutId=\d+/, ''));
    const b = run(o.s, o.intents, 960, 960 + K).map((g) => g.replace(/layoutId=\d+/, ''));
    expect(firstDiff(a, b, 960)).toBe(-1);
  });
});
