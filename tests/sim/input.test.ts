import { describe, expect, it } from 'vitest';
import { BAM_TURN } from '../../src/core/math/angle.ts';
import {
  Button,
  createPendingInput,
  IDLE_INTENT,
  intentsForFrame,
  keyTurnBam,
  press,
  release,
  releaseAll,
  selectWeapon,
  takeIntent,
  toggleImmortal,
  type PendingInput,
  type TickIntent,
} from '../../src/core/sim/input.ts';
import { createLoopState, pace } from '../../src/core/sim/loop.ts';
import * as T from '../../src/core/tuning.ts';

const risingEdges = (xs: readonly TickIntent[]): number => xs.filter((x, i) => x.fire === 1 && (i === 0 || xs[i - 1]!.fire === 0)).length;

describe('TickIntent', () => {
  it('an idle frame gives the idle intent', () => {
    expect(IDLE_INTENT).toEqual({ move: 0, strafe: 0, turnBam: 0, fire: 0, use: 0, weapon: 0, toggleImmortal: 0 });
    expect(takeIntent(createPendingInput(), true)).toEqual(IDLE_INTENT);
  });

  it("the pending input is held levels, latched edges, a latched weapon, a latched immortal toggle and the turn key's hold, a count of ticks: no turn accumulator", () => {
    expect(createPendingInput()).toEqual({ held: 0, pressed: 0, weapon: 0, immortal: 0, turn: 0 });
  });

  it('every intent takeIntent builds sets toggleImmortal, 0 or 1, on the first tick and on later ones', () => {
    const p = createPendingInput();
    for (const first of [true, false]) expect(takeIntent(p, first), `first ${first}`).toHaveProperty('toggleImmortal', 0);
    toggleImmortal(p);
    expect(intentsForFrame(p, 2).map((x) => x.toggleImmortal)).toEqual([1, 0]);
  });

  it('maps held buttons to move, strafe and keyboard turn on every tick: without Fast the slow strafe and the fine start, with it a whole walk and KEY_TURN_BAM_PER_TICK', () => {
    const p = createPendingInput();
    press(p, Button.Forward);
    press(p, Button.StrafeRight);
    press(p, Button.TurnLeft);
    const [a, b] = intentsForFrame(p, 2);
    for (const x of [a!, b!]) expect(x).toEqual({ ...IDLE_INTENT, move: 1, strafe: T.KEY_STRAFE_SLOW, turnBam: -T.KEY_FINE_TURN_BAM_PER_TICK });
    press(p, Button.Fast);
    for (const x of intentsForFrame(p, 2)) expect(x, 'with Fast').toEqual({ ...IDLE_INTENT, move: 1, strafe: 1, turnBam: -T.KEY_TURN_BAM_PER_TICK });
    release(p, Button.Forward);
    press(p, Button.Back);
    expect(takeIntent(p, true).move).toBe(-1);
  });
});

/** The degrees `bam` turns. */
const deg = (bam: number): number => (bam * 360) / BAM_TURN;
/** The keyboard's turns, a tick each, for `ticks` ticks of a held turn key from a fresh pending input (TurnLeft, or TurnRight with `right`); `fast` held on the ticks it says. */
function holdTurns(ticks: number, fast: (tick: number) => boolean = () => false, right = false): number[] {
  const p = createPendingInput();
  press(p, right ? Button.TurnRight : Button.TurnLeft);
  const out: number[] = [];
  for (let t = 1; t <= ticks; t++) {
    if (fast(t)) p.held |= Button.Fast;
    else p.held &= ~Button.Fast;
    out.push(takeIntent(p, t === 1).turnBam);
  }
  return out;
}
const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

describe("the keyboard's two rates (R22, at the user's request: slower to aim at far creatures, Shift for the full rates)", () => {
  const { KEY_FINE_TURN_BAM_PER_TICK: FINE, KEY_SLOW_TURN_BAM_PER_TICK: SLOW, KEY_TURN_BAM_PER_TICK: K, KEY_FINE_TURN_TICKS: FINE_TICKS, KEY_TURN_RAMP_TICKS: RAMP } = T;

  it('keyTurnBam without Shift: the fine rate for the first KEY_FINE_TURN_TICKS ticks, a straight ramp of whole BAM, then KEY_SLOW_TURN_BAM_PER_TICK from tick 32 on; with Shift KEY_TURN_BAM_PER_TICK on every tick', () => {
    const slow = Array.from({ length: 1000 }, (_, i) => keyTurnBam(i + 1, false));
    expect(slow.slice(0, FINE_TICKS), 'the fine start').toEqual(Array<number>(FINE_TICKS).fill(FINE));
    expect(FINE_TICKS + RAMP, 'the cruise from tick 32').toBe(32);
    expect(slow.slice(FINE_TICKS + RAMP - 1), 'the cruise').toEqual(Array<number>(1000 - (FINE_TICKS + RAMP - 1)).fill(SLOW));
    expect(slow[FINE_TICKS + RAMP - 2], 'the ramp ends below the cruise').toBeLessThan(SLOW);
    const step = Math.ceil((SLOW - FINE) / RAMP);
    for (let i = 1; i < slow.length; i++) {
      const d = (slow[i] ?? 0) - (slow[i - 1] ?? 0);
      expect(d >= 0 && d <= step, `tick ${i + 1}: rises by ${d}, at most ${step}`).toBe(true);
    }
    for (const v of slow) expect(Number.isInteger(v)).toBe(true);
    // The ramp's ticks: FINE + floor((SLOW - FINE) * j / RAMP) for j = 1 to RAMP - 1 past the fine start.
    for (let j = 1; j < RAMP; j++) expect(slow[FINE_TICKS + j - 1], `ramp tick ${j}`).toBe(FINE + Math.floor(((SLOW - FINE) * j) / RAMP));
    for (const n of [1, 2, 8, 9, 31, 32, 33, 1000]) expect(keyTurnBam(n, true), `tick ${n} with Shift`).toBe(K);
  });

  it('a held turn key without Shift turns 28.30 degrees in 60 ticks and 90.30 in 153, the profile tick by tick; with Shift exactly 120 degrees in 60, as before', () => {
    const t60 = holdTurns(60);
    expect(t60).toEqual(Array.from({ length: 60 }, (_, i) => -keyTurnBam(i + 1, false)));
    expect(deg(-sum(t60))).toBeCloseTo(28.3, 4);
    expect(deg(-sum(holdTurns(153)))).toBeCloseTo(90.3, 4);
    expect(deg(-sum(holdTurns(8))), 'the longest tap on steady frames, 8 ticks').toBeCloseTo(0.5333, 4);
    expect(holdTurns(60, () => true), 'with Shift').toEqual(Array<number>(60).fill(-K));
    expect(deg(-sum(holdTurns(60, () => true)))).toBeCloseTo(120, 4);
    expect(holdTurns(3, () => false, true), 'right: the same profile, positive').toEqual([1, 2, 3].map((n) => keyTurnBam(n, false)));
  });

  it("the hold counts the ticks the turn has kept its way, signed; it resets on a tick with no turn, on Left+Right and on a reversal (a resume's drop resets it too: controls.ts dropControls); Shift never resets it, so its release mid-hold falls back to the profile's value for the hold, the cruise", () => {
    const p = createPendingInput();
    press(p, Button.TurnLeft);
    const turns = [takeIntent(p, true), takeIntent(p, false), takeIntent(p, false)].map((x) => x.turnBam);
    expect({ turns, turn: p.turn }, 'held: -1, -2, -3').toEqual({ turns: [1, 2, 3].map((n) => -keyTurnBam(n, false)), turn: -3 });
    release(p, Button.TurnLeft);
    expect([takeIntent(p, true).turnBam, p.turn], 'released: no turn, the hold reset').toEqual([0, 0]);
    // A long hold, released for a tick: the next press starts fine again.
    press(p, Button.TurnLeft);
    for (let i = 0; i < 40; i++) takeIntent(p, i === 0);
    expect(takeIntent(p, false).turnBam, 'tick 41: the cruise').toBe(-SLOW);
    release(p, Button.TurnLeft);
    takeIntent(p, true);
    press(p, Button.TurnLeft);
    expect(takeIntent(p, true).turnBam, 'a new hold starts fine').toBe(-FINE);
    // Left+Right: no turn, and the count starts again.
    press(p, Button.TurnRight);
    expect([takeIntent(p, true).turnBam, p.turn], 'Left+Right cancel').toEqual([0, 0]);
    // A reversal: Right after Left starts a hold of its own.
    release(p, Button.TurnRight);
    for (let i = 0; i < 20; i++) takeIntent(p, i === 0);
    expect(p.turn).toBe(-20);
    release(p, Button.TurnLeft);
    press(p, Button.TurnRight);
    expect([takeIntent(p, true).turnBam, p.turn], 'reversed: +1, fine').toEqual([FINE, 1]);
    // 1,000 ticks keep the cruise.
    expect(holdTurns(1000).slice(FINE_TICKS + RAMP - 1).every((x) => x === -SLOW)).toBe(true);
    // Shift mid-hold: 40 ticks without, 20 with, 20 without, -68.30 degrees; ticks 61 to 80 at the cruise.
    const mid = holdTurns(80, (t) => t > 40 && t <= 60);
    expect(mid.slice(40, 60), 'with Shift').toEqual(Array<number>(20).fill(-K));
    expect(mid.slice(60), 'Shift released: the hold went on, the cruise').toEqual(Array<number>(20).fill(-SLOW));
    expect(deg(-sum(mid))).toBeCloseTo(68.3, 4);
    // Shift pressed mid-hold changes the rate at once, and never restarts the count.
    const q = createPendingInput();
    press(q, Button.TurnLeft);
    for (let i = 0; i < 5; i++) takeIntent(q, i === 0);
    q.held |= Button.Fast;
    expect([takeIntent(q, false).turnBam, q.turn], 'Shift pressed on tick 6').toEqual([-K, -6]);
    q.held &= ~Button.Fast;
    expect([takeIntent(q, false).turnBam, q.turn], 'released on tick 7: the fine start still').toEqual([-keyTurnBam(7, false), -7]);
  });

  it('a held strafe without Fast is KEY_STRAFE_SLOW of a walk either way, with it a whole walk; W and S are the same with Fast and without; Fast alone is the idle intent', () => {
    const strafe = (button: number, fast: boolean): TickIntent => {
      const p = createPendingInput();
      p.held = button | (fast ? Button.Fast : 0);
      return takeIntent(p, false);
    };
    expect([strafe(Button.StrafeRight, false), strafe(Button.StrafeLeft, false)]).toEqual([
      { ...IDLE_INTENT, strafe: T.KEY_STRAFE_SLOW },
      { ...IDLE_INTENT, strafe: -T.KEY_STRAFE_SLOW },
    ]);
    expect(T.KEY_STRAFE_SLOW).toBe(0.5);
    expect([strafe(Button.StrafeRight, true), strafe(Button.StrafeLeft, true)]).toEqual([
      { ...IDLE_INTENT, strafe: 1 },
      { ...IDLE_INTENT, strafe: -1 },
    ]);
    for (const b of [Button.Forward, Button.Back, Button.Forward | Button.StrafeRight, Button.Back | Button.StrafeLeft]) expect(strafe(b, true).move, `buttons ${b}`).toBe(strafe(b, false).move);
    const p = createPendingInput();
    p.held = Button.Fast;
    expect(intentsForFrame(p, 2)).toEqual([IDLE_INTENT, IDLE_INTENT]);
  });

  it('Fast is read from the held levels at each tick, never from the press edges: Fast pressed and released before a tick leaves it slow', () => {
    const p = createPendingInput();
    press(p, Button.TurnLeft);
    press(p, Button.StrafeRight);
    press(p, Button.Fast);
    release(p, Button.Fast);
    expect(takeIntent(p, true), 'the first tick, Fast latched as an edge only').toEqual({ ...IDLE_INTENT, strafe: T.KEY_STRAFE_SLOW, turnBam: -FINE });
  });

  it('the profile is per tick on every pacing: 2-tick frames (the 30 Hz tier) and 3-tick catch-up frames turn the same as 60 one-tick frames', () => {
    const run = (frames: readonly number[], fastFrom = Infinity): number[] => {
      const p: PendingInput = createPendingInput();
      press(p, Button.TurnLeft);
      const out: number[] = [];
      for (const n of frames) {
        if (out.length >= fastFrom) p.held |= Button.Fast;
        out.push(...intentsForFrame(p, n).map((x) => x.turnBam));
      }
      return out;
    };
    const ones = run(Array<number>(60).fill(1));
    expect(run(Array<number>(30).fill(2))).toEqual(ones);
    expect(run(Array<number>(20).fill(3))).toEqual(ones);
    const mixed = [1, 3, 2, 0, 3, 1, 2, 3, 3, 0, 2, 1, 3, 3, 3, 2, 2, 1, 3, 3, 3, 3, 3, 2, 3, 2, 1, 2];
    expect(sum(mixed), 'mixed frames, 60 ticks in all').toBe(60);
    expect(run(mixed)).toEqual(ones);
    expect(run(Array<number>(30).fill(2), 24), 'Shift from tick 25').toEqual(run(Array<number>(60).fill(1), 24));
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

  it('releaseAll (blur, hide) drops held levels but keeps latched edges', () => {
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

  it('the immortal toggle is an XOR latch, seen on the first tick only: two presses before a tick cancel, three toggle', () => {
    const presses = (n: number): (0 | 1 | undefined)[] => {
      const p = createPendingInput();
      for (let i = 0; i < n; i++) toggleImmortal(p);
      return [...intentsForFrame(p, 2), ...intentsForFrame(p, 1)].map((x) => x.toggleImmortal);
    };
    expect(presses(0)).toEqual([0, 0, 0]);
    expect(presses(1)).toEqual([1, 0, 0]);
    expect(presses(2), 'the second press cancels the first').toEqual([0, 0, 0]);
    expect(presses(3)).toEqual([1, 0, 0]);
  });

  it('releaseAll (blur, hide) keeps a latched toggle, as it keeps the weapon', () => {
    const p = createPendingInput();
    toggleImmortal(p);
    releaseAll(p);
    expect(takeIntent(p, true).toggleImmortal).toBe(1);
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

  it('30 Hz with a 2-tick frame: a press and a weapon latched over a skipped frame land on the first tick only', () => {
    const s = createLoopState();
    const p = createPendingInput();
    pace(s, 0, T.DT_MS, 30);
    press(p, Button.Fire);
    release(p, Button.Fire);
    selectWeapon(p, 2);
    const skipped = pace(s, T.DT_MS, T.DT_MS, 30);
    expect(intentsForFrame(p, skipped.ticks)).toEqual([]);
    const presented = pace(s, 2 * T.DT_MS, T.DT_MS, 30);
    expect(presented.ticks).toBe(2);
    expect(intentsForFrame(p, presented.ticks)).toEqual([{ ...IDLE_INTENT, fire: 1, weapon: 2 }, IDLE_INTENT]);
  });
});
