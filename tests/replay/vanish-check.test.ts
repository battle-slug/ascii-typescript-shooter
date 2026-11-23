// "Actors never vanish" (Stage 1 gate; plan: Quality Gates, property tests;
// origin R5: "a distant enemy never blinks out between columns"). The
// detector (src/core/replay/vanish-check.ts) watches each typeset frame's
// entity plane: an alerted (or attacking) creature that is on screen, then off
// for 1..VANISH_MAX_GAP frames while it stays alerted, then on again has
// blinked. Its negative controls come first: a detector that cannot fail
// proves nothing. Then every committed replay, every frame, at the gate's
// layouts (every preset in `npm run gate:stage1`): zero blinks, and the check
// is not vacuous.

import { describe, expect, it } from 'vitest';
import { cellIndex, createCellBuffer, type CellBuffer } from '../../src/core/cells/buffer.ts';
import { runReplay } from '../../src/core/replay/run.ts';
import { createVanishCheck, observeVanishFrame, VANISH_MAX_GAP } from '../../src/core/replay/vanish-check.ts';
import type { Session } from '../../src/core/session.ts';
import { gateLayouts, gateTimeout } from '../gate-matrix.ts';
import { level, REPLAY_NAMES, REPLAY_TIMEOUT_MS, replay } from '../determinism/shared.ts';

const LAYOUTS = gateLayouts(['pixel4a-portrait', 'pixel4a-landscape']);

/** A 6 × 4 frame with entity `id` at (c, r), or none. */
function frame(tick: number, at: readonly [id: number, c: number, r: number][] = []): CellBuffer {
  const b = createCellBuffer({ cols: 6, rows: 4, tick });
  for (const [id, c, r] of at) b.entity[cellIndex(b.meta.stride, c, r)] = id;
  return b;
}

/** Feeds a list of frames: each is the ids on screen and the ids alerted on its tick. */
function feed(frames: readonly { on: readonly number[]; alerted: readonly number[] }[]) {
  const c = createVanishCheck();
  frames.forEach((f, t) => observeVanishFrame(c, t, frame(t, f.on.map((id, k) => [id, k, 1])), f.alerted, f.alerted.length));
  return c;
}

const ON = { on: [7], alerted: [7] };
const OFF = { on: [], alerted: [7] };

describe('the vanish detector: negative controls', () => {
  it('flags an alerted creature that is off screen for one frame between two frames on screen', () => {
    const c = feed([ON, ON, OFF, ON]);
    expect(c.blinks).toBe(1);
    expect(c.first).toEqual({ tick: 2, id: 7, frames: 1 });
  });

  it(`flags a gap of VANISH_MAX_GAP frames; a longer one is the creature leaving and coming back`, () => {
    expect(feed([ON, ...Array.from({ length: VANISH_MAX_GAP }, () => OFF), ON]).blinks).toBe(1);
    expect(feed([ON, ...Array.from({ length: VANISH_MAX_GAP + 1 }, () => OFF), ON]).blinks).toBe(0);
  });

  it('an unaware (or dead) creature may vanish: the dark hides it (R8), and only alerted ones count', () => {
    expect(feed([ON, { on: [], alerted: [] }, ON]).blinks).toBe(0);
    expect(feed([ON, OFF, { on: [], alerted: [] }, ON]).blinks).toBe(0);
  });

  it('a creature that leaves and never comes back has not blinked; another creature on screen does not cover it', () => {
    expect(feed([ON, OFF, OFF]).blinks).toBe(0);
    expect(feed([ON, { on: [8], alerted: [7, 8] }, ON]).blinks).toBe(1);
  });

  it('counts the alerted creature-frames on screen (so a replay check can show it is not vacuous)', () => {
    expect(feed([ON, ON, OFF, ON]).observed).toBe(3);
  });

  it('reads the view band of the logical window only: an id in a spare column is not on screen', () => {
    const c = createVanishCheck();
    const spare = frame(1);
    spare.entity[cellIndex(spare.meta.stride, -1, 1)] = 7;
    observeVanishFrame(c, 0, frame(0, [[7, 0, 0]]), [7], 1);
    observeVanishFrame(c, 1, spare, [7], 1);
    observeVanishFrame(c, 2, frame(2, [[7, 5, 3]]), [7], 1);
    expect(c.blinks).toBe(1);
  });
});

/** The creatures alive and alerted (or attacking) on the Session's tick. */
function alertedIds(s: Session): number[] {
  return s.state().actors.filter((a) => a.state === 'alerted' || a.state === 'attacking').map((a) => a.id);
}

describe.each(LAYOUTS)('actors never vanish: every committed replay at %s', (layout) => {
  it.each(REPLAY_NAMES)('%s: no alerted creature blinks out', (name) => {
    const rp = replay(name);
    const c = createVanishCheck();
    runReplay(rp, level(rp.header.level), {
      name,
      layout,
      onTick: (s, tick) => {
        const ids = alertedIds(s);
        observeVanishFrame(c, tick, s.frame('cells'), ids, ids.length);
      },
    });
    expect(c.frames).toBe(rp.ticks);
    expect(c.blinks, c.first === null ? '' : `tick ${c.first.tick}: creature ${c.first.id} off screen for ${c.first.frames} frames`).toBe(0);
    // Not vacuous: alerted creatures are on screen in every replay.
    expect(c.observed).toBeGreaterThan(100);
  }, gateTimeout(REPLAY_TIMEOUT_MS));
});
