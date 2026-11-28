// Moving and turning on the built page with real keys (the planned bindings, through
// main.ts, devices.ts and the agent's keyboard clock): W and Up step 0.08 a
// tick forward, S and Down back; with Shift held (ShiftLeft), the keyboard's
// full rates, A and D strafe 0.08 a tick and Left and Right turn
// KEY_TURN_BAM_PER_TICK a tick; without it (R22, at the user's request:
// slower, to aim at far creatures) A and D strafe KEY_STRAFE_SLOW of a walk,
// and Left and Right turn at the fine start of the profile (sim/input.ts
// keyTurnBam); each while held and not once released. The player starts
// facing east (yaw 0): forward is +x, screen-right +y.
//
// Each binding runs as written (the twin for its intents, and its effect), with
// KeyQ (the idle twin; the effect fails) and under its key-eater (the positive
// assertion fails).

import { describe, expect, it } from 'vitest';
import { BAM_TURN } from '../../src/core/math/angle.ts';
import { IDLE_INTENT, keyTurnBam, type TickIntent } from '../../src/core/sim/input.ts';
import { KEY_STRAFE_SLOW, KEY_TURN_BAM_PER_TICK as K, PLAYER_WALK_PER_TICK as WALK } from '../../src/core/tuning.ts';
import { frame, hold, holdingShift, idle, intent, moves, runCase, runCaseEaten, runCaseWithQ, type ControlCase } from './keys.ts';
import { stateOf, useBrowser } from './page.ts';

const near = (v: number): number => expect.closeTo(v, 9) as number;

/**
 * One key held for 2 frames, then a frame released: a step of `step` and a turn of `turn` BAM each held tick, nothing
 * after. With `shift` ShiftLeft is held around the key, and the name says Shift+.
 */
function moveCase(key: string, does: string, want: TickIntent, step: readonly [number, number], turn: number, shift = false): ControlCase {
  const keys = hold([key], 2);
  return {
    name: `${shift ? 'Shift+' : ''}${key} ${does} a tick while held, and nothing once released`,
    steps: [...(shift ? holdingShift(keys) : keys), frame()],
    want: [want, want, ...idle(1)],
    effect(looks, s0) {
      expect(moves(looks, s0), 'its step a tick').toEqual([step, step, [0, 0]]);
      expect(looks.map((v) => stateOf(v).player.yaw), 'its turn a tick').toEqual([1, 2, 2].map((n) => (s0.player.yaw + n * turn + BAM_TURN) % BAM_TURN));
    },
  };
}

/**
 * Without Shift: one key held for 2 frames, then a frame released. Its nth held tick gives `want(n)` (the slow strafe,
 * KEY_STRAFE_SLOW of a walk, or the turn's profile, sim/input.ts keyTurnBam), each held tick steps `step`, and the
 * released tick nothing.
 */
function slowCase(key: string, does: string, want: (n: number) => TickIntent, step: readonly [number, number]): ControlCase {
  const wants = [want(1), want(2)];
  return {
    name: `${key} ${does} a tick while held without Shift, and nothing once released`,
    steps: [...hold([key], 2), frame()],
    want: [...wants, ...idle(1)],
    effect(looks, s0) {
      expect(moves(looks, s0), 'its step a tick').toEqual([step, step, [0, 0]]);
      let yaw = s0.player.yaw;
      const yaws = [...wants, IDLE_INTENT].map((x) => (yaw = (yaw + x.turnBam + BAM_TURN) % BAM_TURN));
      expect(looks.map((v) => stateOf(v).player.yaw), 'its turn a tick').toEqual(yaws);
    },
  };
}

const CASES: readonly ControlCase[] = [
  moveCase('KeyW', 'moves 0.08 forward', intent({ move: 1 }), [near(WALK), 0], 0),
  moveCase('ArrowUp', 'moves 0.08 forward', intent({ move: 1 }), [near(WALK), 0], 0),
  moveCase('KeyS', 'moves 0.08 back', intent({ move: -1 }), [near(-WALK), 0], 0),
  moveCase('ArrowDown', 'moves 0.08 back', intent({ move: -1 }), [near(-WALK), 0], 0),
  moveCase('KeyA', 'strafes 0.08 left', intent({ strafe: -1 }), [0, near(-WALK)], 0, true),
  moveCase('KeyD', 'strafes 0.08 right', intent({ strafe: 1 }), [0, near(WALK)], 0, true),
  moveCase('ArrowLeft', 'turns KEY_TURN_BAM_PER_TICK left', intent({ turnBam: -K }), [0, 0], -K, true),
  moveCase('ArrowRight', 'turns KEY_TURN_BAM_PER_TICK right', intent({ turnBam: K }), [0, 0], K, true),
  slowCase('KeyA', 'strafes left, KEY_STRAFE_SLOW of a walk,', () => intent({ strafe: -KEY_STRAFE_SLOW }), [0, near(-WALK * KEY_STRAFE_SLOW)]),
  slowCase('KeyD', 'strafes right, KEY_STRAFE_SLOW of a walk,', () => intent({ strafe: KEY_STRAFE_SLOW }), [0, near(WALK * KEY_STRAFE_SLOW)]),
  slowCase('ArrowLeft', 'turns left at the fine start, KEY_FINE_TURN_BAM_PER_TICK,', (n) => intent({ turnBam: -keyTurnBam(n, false) }), [0, 0]),
  slowCase('ArrowRight', 'turns right at the fine start, KEY_FINE_TURN_BAM_PER_TICK,', (n) => intent({ turnBam: keyTurnBam(n, false) }), [0, 0]),
];

describe('moving and turning, real keys on the built page', () => {
  const browser = useBrowser();
  for (const c of CASES) {
    it(c.name, () => runCase(browser.open, c));
    it(`KeyQ instead: the idle twin, and no step or turn (${c.name})`, () => runCaseWithQ(browser.open, c));
    it(`its key eaten at the DOM: no step or turn (${c.name})`, () => runCaseEaten(browser.open, c));
  }
});
