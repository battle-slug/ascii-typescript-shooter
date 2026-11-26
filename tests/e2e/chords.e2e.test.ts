// Chords on the built page with real keys (the planned ones, through main.ts, devices.ts
// and the agent's keyboard clock): with Shift held (ShiftLeft, the keyboard's
// full turn and strafe rates), W+D steps along the diagonal, 0.08 in all;
// W and Up are one button (0.08, not 0.16, and Up keeps it after W is up);
// with Shift held, W+Left+Space turns first, then steps along the new bearing,
// and fires, and W+Left+Space+E+2, five keys in one tick, turns, steps, selects
// the launcher and fires it (its streak in the next frame). W+S, A+D and
// Left+Right cancel: the idle twin, while each key alone does not (the
// control).
//
// Each chord runs as written, with KeyQ (the idle twin; the effect fails) and
// under its key-eater (the positive assertion fails).

import { describe, expect, it } from 'vitest';
import { BAM_TURN } from '../../src/core/math/angle.ts';
import { KEY_TURN_BAM_PER_TICK as K, LAUNCHER_AMMO, PLAYER_START_AMMO, PLAYER_WALK_PER_TICK as WALK, RIFLE_AMMO } from '../../src/core/tuning.ts';
import { down, frame, hold, holdingShift, idle, intent, moves, runCase, runCaseEaten, runCaseWithQ, runKeys, startAndSetup, up, type ControlCase } from './keys.ts';
import { stateOf, useBrowser, type Look } from './page.ts';

const near = (v: number, digits = 9): number => expect.closeTo(v, digits) as number;
const FWD = intent({ move: 1 });
/** The bearing a left turn of one tick gives, in radians. */
const LEFT_RAD = (-2 * Math.PI * K) / BAM_TURN;

const CASES: readonly ControlCase[] = [
  {
    name: 'Shift+W+D moves along the diagonal, 0.08 a tick in all',
    steps: holdingShift(hold(['KeyW', 'KeyD'], 1)),
    want: [intent({ move: 1, strafe: 1 })],
    effect(looks, s0) {
      expect(moves(looks, s0)).toEqual([[near(WALK / Math.SQRT2), near(WALK / Math.SQRT2)]]);
    },
  },
  {
    name: 'W and ArrowUp are one button: together 0.08 a tick, not 0.16, and W released leaves Up holding it',
    steps: [down('KeyW'), down('ArrowUp'), frame(), up('KeyW'), frame(), up('ArrowUp'), frame()],
    want: [FWD, FWD, ...idle(1)],
    effect: (looks, s0) => expect(moves(looks, s0)).toEqual([[near(WALK), 0], [near(WALK), 0], [0, 0]]),
  },
  {
    name: 'Shift+W+ArrowLeft+Space: the turn first, then the step along the new bearing, and a rifle shot',
    steps: holdingShift(hold(['KeyW', 'ArrowLeft', 'Space'], 1)),
    want: [intent({ move: 1, turnBam: -K, fire: 1 })],
    frames: [0],
    effect(looks, s0) {
      const s = stateOf(looks[0] as Look);
      expect(s.player.yaw).toBe(BAM_TURN - K);
      expect(moves(looks, s0)).toEqual([[near(WALK * Math.cos(LEFT_RAD), 6), near(WALK * Math.sin(LEFT_RAD), 6)]]);
      expect(s.player.ammo).toBe(PLAYER_START_AMMO - RIFLE_AMMO);
    },
  },
  {
    name: 'Shift+W+ArrowLeft+Space+E+2, five keys in one tick with Shift held: the turn and the step, the launcher selected and fired',
    steps: holdingShift(hold(['KeyW', 'ArrowLeft', 'Space', 'KeyE', 'Digit2'], 1)),
    want: [intent({ move: 1, turnBam: -K, fire: 1, use: 1, weapon: 2 })],
    frames: [0],
    effect(looks, s0) {
      const s = stateOf(looks[0] as Look);
      expect(s.player).toMatchObject({ yaw: BAM_TURN - K, weapon: 2, ammo: PLAYER_START_AMMO - LAUNCHER_AMMO });
      expect(moves(looks, s0)).toEqual([[near(WALK * Math.cos(LEFT_RAD), 6), near(WALK * Math.sin(LEFT_RAD), 6)]]);
      expect(s.projectiles.filter((p) => p.fromPlayer)).toHaveLength(1);
    },
  },
];

const CANCEL: readonly (readonly [string, string])[] = [
  ['KeyW', 'KeyS'],
  ['KeyA', 'KeyD'],
  ['ArrowLeft', 'ArrowRight'],
];

describe('chords, real keys on the built page', () => {
  const browser = useBrowser();
  for (const c of CASES) {
    it(c.name, () => runCase(browser.open, c));
    it(`KeyQ instead: the idle twin (${c.name})`, () => runCaseWithQ(browser.open, c));
    it(`its keys eaten at the DOM: the chord does nothing (${c.name})`, () => runCaseEaten(browser.open, c));
  }

  it.each(CANCEL)('%s+%s cancel: the idle twin; each key alone is not (the control)', async (a, b) => {
    const g = await browser.open();
    await startAndSetup(g);
    await runKeys(g, hold([a, b], 2), idle(2));
    await g.expectTwin(`${a}+${b}: the idle twin`);
    for (const k of [a, b]) {
      const alone = await browser.open();
      const s0 = await startAndSetup(alone);
      const run = await runKeys(alone, hold([k], 2), idle(2));
      // The page moved or turned, so it is not the idle twin.
      await expect(alone.expectTwin(`${k} alone`), `${k} alone moves or turns`).rejects.toThrow();
      expect(stateOf(run.looks[1] as Look).player, `${k} alone`).not.toEqual(s0.player);
    }
  });
});
