import { describe, expect, it } from 'vitest';
import {
  addMouse,
  Button,
  createPendingInput,
  IDLE_INTENT,
  intentsForFrame,
  press,
  release,
  releaseAll,
  selectWeapon,
  takeIntent,
  type TickIntent,
} from '../../src/core/sim/input.ts';
import { createLoopState, pace } from '../../src/core/sim/loop.ts';
import * as T from '../../src/core/tuning.ts';

const risingEdges = (xs: readonly TickIntent[]): number => xs.filter((x, i) => x.fire === 1 && (i === 0 || xs[i - 1]!.fire === 0)).length;

describe('TickIntent', () => {
  it('an idle frame gives the idle intent', () => {
    expect(IDLE_INTENT).toEqual({ move: 0, strafe: 0, turnBam: 0, fire: 0, use: 0, weapon: 0 });
    expect(takeIntent(createPendingInput(), true)).toEqual(IDLE_INTENT);
  });

  it('maps held buttons to move, strafe and keyboard turn on every tick', () => {
    const p = createPendingInput();
    press(p, Button.Forward);
    press(p, Button.StrafeRight);
    press(p, Button.TurnLeft);
    const [a, b] = intentsForFrame(p, 2);
    for (const x of [a!, b!]) expect(x).toEqual({ ...IDLE_INTENT, move: 1, strafe: 1, turnBam: -T.KEY_TURN_BAM_PER_TICK });
    release(p, Button.Forward);
    press(p, Button.Back);
    expect(takeIntent(p, true).move).toBe(-1);
  });
});

describe('latched edges', () => {
  it('a key pressed and released between two ticks is still a press edge on the next tick', () => {
    const p = createPendingInput();
    press(p, Button.Fire);
    release(p, Button.Fire);
    press(p, Button.Use);
    release(p, Button.Use);
    const [first, second] = intentsForFrame(p, 2);
    expect(first).toMatchObject({ fire: 1, use: 1 });
    expect(second).toMatchObject({ fire: 0, use: 0 });
    expect(intentsForFrame(p, 1)[0]).toMatchObject({ fire: 0, use: 0 }); // consumed once
  });

  it('a rAF that runs 0 ticks consumes nothing', () => {
    const p = createPendingInput();
    press(p, Button.Fire);
    release(p, Button.Fire);
    expect(intentsForFrame(p, 0)).toEqual([]);
    expect(intentsForFrame(p, 1)[0]!.fire).toBe(1);
  });

  it('releaseAll (blur, hide, lock loss) drops held levels but keeps latched edges', () => {
    const p = createPendingInput();
    press(p, Button.Fire);
    press(p, Button.Forward);
    releaseAll(p);
    const [first, second] = intentsForFrame(p, 2);
    expect(first).toMatchObject({ fire: 1, move: 1 });
    expect(second).toMatchObject({ fire: 0, move: 0 });
  });

  it('a weapon selection is latched and seen on the first tick only', () => {
    const p = createPendingInput();
    selectWeapon(p, 2);
    expect(intentsForFrame(p, 2).map((x) => x.weapon)).toEqual([2, 0]);
  });
});

describe('mouse delta', () => {
  it('is consumed once, whole, on the first tick of the frame', () => {
    const p = createPendingInput();
    addMouse(p, 60, 1);
    addMouse(p, 40, 1);
    expect(intentsForFrame(p, 3).map((x) => x.turnBam)).toEqual([100, 0, 0]);
    expect(intentsForFrame(p, 1)[0]!.turnBam).toBe(0);
  });

  it('carries the fractional remainder in BAM between frames', () => {
    const p = createPendingInput();
    const got: number[] = [];
    for (let i = 0; i < 4; i++) {
      addMouse(p, 1, 0.5);
      got.push(intentsForFrame(p, 1)[0]!.turnBam);
    }
    expect(got).toEqual([0, 1, 0, 1]);
    addMouse(p, -3, 0.5);
    expect(intentsForFrame(p, 1)[0]!.turnBam).toBe(-1); // -1.5 → -1, remainder -0.5 kept
    addMouse(p, -1, 0.5);
    expect(intentsForFrame(p, 1)[0]!.turnBam).toBe(-1);
  });

  it('adds to the keyboard turn on the first tick and clamps to Int32', () => {
    const p = createPendingInput();
    press(p, Button.TurnRight);
    addMouse(p, 10, 1);
    expect(intentsForFrame(p, 2).map((x) => x.turnBam)).toEqual([10 + T.KEY_TURN_BAM_PER_TICK, T.KEY_TURN_BAM_PER_TICK]);
    release(p, Button.TurnRight);
    addMouse(p, 2 ** 40, 1);
    expect(takeIntent(p, true).turnBam).toBe(2 ** 31 - 1);
    addMouse(p, -(2 ** 40), 1);
    expect(takeIntent(p, true).turnBam).toBe(-(2 ** 31));
  });
});

describe('input through pace() (fake clock)', () => {
  it('144 Hz: a button held for one frame and released the next gives exactly one fire edge, at every phase', () => {
    const P = 1000 / 144;
    for (let phase = 0; phase < 12; phase++) {
      const s = createLoopState();
      const p = createPendingInput();
      const intents: TickIntent[] = [];
      for (let k = 0; k < 60; k++) {
        if (k === 20 + phase) press(p, Button.Fire);
        if (k === 21 + phase) release(p, Button.Fire);
        const r = pace(s, 1000 + k * P + phase * 0.7, P, 'acc');
        intents.push(...intentsForFrame(p, r.ticks));
      }
      expect(risingEdges(intents), `phase ${phase}`).toBe(1);
    }
  });

  it('30 Hz with a 2-tick frame: a 100-unit mouse delta gives exactly 100 BAM, all on the first tick', () => {
    const s = createLoopState();
    const p = createPendingInput();
    pace(s, 0, T.DT_MS, 30);
    addMouse(p, 100, 1);
    const skipped = pace(s, T.DT_MS, T.DT_MS, 30);
    expect(intentsForFrame(p, skipped.ticks)).toEqual([]);
    const presented = pace(s, 2 * T.DT_MS, T.DT_MS, 30);
    expect(presented.ticks).toBe(2);
    expect(intentsForFrame(p, presented.ticks).map((x) => x.turnBam)).toEqual([100, 0]);
  });
});
