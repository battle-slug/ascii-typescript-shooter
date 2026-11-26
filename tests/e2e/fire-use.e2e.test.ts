// Firing and using on the built page with real keys (the planned Space and E,
// through main.ts, devices.ts and the agent's keyboard clock):
// - Space held fires the rifle: ammo 49 from tick 1, a shot on ticks 1, 7 and 13,
//   each shot's trace in the frame after it (tests/e2e/page.ts checks every one);
//   the first, from the start, is a wall shot (the lit room's east wall), its
//   frames the twin's: the trace, then its impact on the wall;
// - Left for 7 ticks with Shift held (ShiftLeft: the keyboard's full turn,
//   KEY_TURN_BAM_PER_TICK a tick), then Space, hits gunner 1 (20 to 15), the
//   frames of the hit and of its impact the twin's (the trace ends at the
//   target's mid-height); closer, after 20 ticks of W toward it, the hit's
//   impact sits below the eye (at 8 cells the mid-height and the eye's height
//   fall in one row of this grid; at 6 they do not); with 6 ticks of
//   Shift+Left the shot misses (the aim is one turn short);
// - E at the mech-room door (door-use's first 186 ticks put the player there,
//   facing it) opens it on that tick, by DOOR_SPEED;
// - the trace's controls: Space latched, then dropped by a pause and its resume,
//   fires nothing and leaves no trace; nor does Space with no ammo left, a
//   tick inside the refill's wait (REFILL_TICKS from the last round), where the
//   rifle stays whole and at rest, the twin's frame.
//
// Each case runs as written, with KeyQ (the idle twin; the effect fails) and
// under its key-eater (the positive assertion fails).

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Role } from '../../src/core/cells/roles.ts';
import { parseReplay } from '../../src/core/replay/format.ts';
import type { SimSummary } from '../../src/core/session.ts';
import type { TickIntent } from '../../src/core/sim/input.ts';
import { DOOR_SPEED, GUNNER_HEALTH, KEY_TURN_BAM_PER_TICK as K, PLAYER_START_AMMO, REFILL_TICKS, RIFLE_AMMO, RIFLE_DAMAGE, RIFLE_PERIOD_TICKS } from '../../src/core/tuning.ts';
import { frame, frames, hold, holdingShift, idle, intent, press, runCase, runCaseEaten, runCaseWithQ, startAndSetup, type ControlCase } from './keys.ts';
import { cellsOf, charAt, expectNoShot, stateOf, useBrowser, type Look } from './page.ts';
import { expectWeaponAtRest } from './weapon-art.ts';

const FIRE = intent({ fire: 1 });
const LEFT = intent({ turnBam: -K });

/** door-use's first 186 ticks as runs (5 idle, 50 east, a quarter turn right, 130 south): at seed 0 the player stands against the closed mech-room door, facing it. */
const AT_DOOR: readonly (readonly [number, TickIntent])[] = (() => {
  const parsed = parseReplay(readFileSync(new URL('../replays/door-use.replay.txt', import.meta.url), 'utf8'));
  if (!parsed.ok) throw new Error(parsed.reason);
  const out: [number, TickIntent][] = [];
  let left = 186;
  for (const r of parsed.replay.runs) {
    if (left === 0) break;
    const n = Math.min(r.count, left);
    out.push([n, r.intent]);
    left -= n;
  }
  return out;
})();

const at = (looks: readonly Look[], i: number): SimSummary => {
  const v = looks[i];
  if (v === undefined) throw new Error(`no frame ${i}`);
  return stateOf(v);
};
const gunner1 = (s: SimSummary): number => s.actors.find((a) => a.id === 1)?.health ?? NaN;
/** The mech-room door, the mover at (7, 16). */
const mechDoor = (s: SimSummary): { phase: string; travel: number } => {
  const m = s.movers.find((x) => x.at[0] === 7 && x.at[1] === 16);
  return { phase: m?.phase ?? '-', travel: m?.travel ?? NaN };
};

const CASES: readonly ControlCase[] = [
  {
    name: 'Space held fires the rifle: ammo 49 from tick 1, a shot on ticks 1, 7 and 13; the first, at the east wall, and its impact are the twin frames',
    steps: hold(['Space'], 13),
    want: Array<TickIntent>(13).fill(FIRE),
    frames: [0, 1, 5],
    effect: (looks) => expect(looks.map((v) => stateOf(v).player.ammo)).toEqual(Array.from({ length: 13 }, (_, i) => PLAYER_START_AMMO - RIFLE_AMMO * (1 + Math.floor(i / RIFLE_PERIOD_TICKS)))),
  },
  {
    name: 'Shift+ArrowLeft for 7 ticks, then a tap of Space: the rifle hits gunner 1 (20 to 15); the frames of the hit and its impact are the twin frames',
    steps: [...holdingShift(hold(['ArrowLeft'], 7)), press('Space'), ...frames(4)],
    want: [...Array<TickIntent>(7).fill(LEFT), FIRE, ...idle(3)],
    frames: [7, 8, 10],
    effect(looks) {
      expect([gunner1(at(looks, 6)), gunner1(at(looks, 7))]).toEqual([GUNNER_HEALTH, GUNNER_HEALTH - RIFLE_DAMAGE]);
      expect(at(looks, 7).player.ammo).toBe(PLAYER_START_AMMO - RIFLE_AMMO);
    },
  },
  {
    // At 8 cells (the case above) the mid-height and the eye's height project into the same row; at 6 they do not.
    name: "Shift+ArrowLeft for 7 ticks and W for 20, then a tap of Space: gunner 1, 6 cells off, is hit, and the hit's impact sits below the eye (at its mid-height); the frames of the hit and its impact are the twin frames",
    steps: [...holdingShift(hold(['ArrowLeft'], 7)), ...hold(['KeyW'], 20), press('Space'), ...frames(3)],
    want: [...Array<TickIntent>(7).fill(LEFT), ...Array<TickIntent>(20).fill(intent({ move: 1 })), FIRE, ...idle(2)],
    frames: [27, 29],
    effect(looks) {
      const v = looks[27] as Look;
      expect([gunner1(at(looks, 26)), gunner1(at(looks, 27))]).toEqual([GUNNER_HEALTH, GUNNER_HEALTH - RIFLE_DAMAGE]);
      const impact = cellsOf(v, Role.shotImpact).map(([c, r]) => [c, r, charAt(v, c, r)]);
      expect(impact, "the hit's impact, `:` over `\"`").toHaveLength(2);
      // An end at the eye's height projects onto the horizon, row rows >> 1; the mid-height (7/16 cell) is lower.
      expect(Math.max(...impact.map(([, r]) => r as number)), 'below the eye').toBeGreaterThan(v.rows >> 1);
    },
  },
  {
    name: 'Shift+ArrowLeft for 6 ticks, then a tap of Space: the shot is spent and misses gunner 1, off the aim by one tick of turn',
    steps: [...holdingShift(hold(['ArrowLeft'], 6)), press('Space'), frame()],
    want: [...Array<TickIntent>(6).fill(LEFT), FIRE],
    frames: [6],
    effect(looks) {
      expect(at(looks, 6).player.ammo).toBe(PLAYER_START_AMMO - RIFLE_AMMO);
      expect(gunner1(at(looks, 6))).toBe(GUNNER_HEALTH);
    },
  },
  {
    name: "E at the mech-room door (door-use's first 186 ticks): the door opens on that tick, by DOOR_SPEED",
    setup: AT_DOOR,
    steps: [press('KeyE'), frame()],
    want: [intent({ use: 1 })],
    effect(looks, s0) {
      expect(mechDoor(s0), 'closed before').toEqual({ phase: 'rest', travel: 0 });
      expect(mechDoor(at(looks, 0))).toEqual({ phase: 'active', travel: DOOR_SPEED });
    },
  },
];

describe('firing and using, real keys on the built page', () => {
  const browser = useBrowser();
  for (const c of CASES) {
    it(c.name, () => runCase(browser.open, c));
    it(`KeyQ instead: the idle twin, and no shot or use (${c.name})`, () => runCaseWithQ(browser.open, c));
    it(`its key eaten at the DOM: no shot or use (${c.name})`, () => runCaseEaten(browser.open, c));
  }

  it('the trace\'s controls: Space dropped by a resume fires nothing and shows no trace; so does Space with no ammo left', async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await g.press('Space');
    await g.press('Escape');
    await g.expectDialog('paused');
    await g.press('Escape');
    await g.expectDialog(null);
    const dropped = await g.advanceKeys(...idle(1));
    expect(stateOf(dropped).player.ammo, 'the resume dropped the press').toBe(PLAYER_START_AMMO);
    expectNoShot(dropped, 'Space dropped by the resume');
    // Every round spent by the agent's fire (setup), then one tick past the last trace: Space fires nothing.
    const spend = 1 + RIFLE_PERIOD_TICKS * (PLAYER_START_AMMO / RIFLE_AMMO - 1) + RIFLE_PERIOD_TICKS;
    expect(await g.advance(spend, FIRE)).toBe(spend);
    expect(stateOf(await g.look('spent')).player.ammo).toBe(0);
    await g.press('Space');
    const empty = await g.advanceKeys(FIRE);
    // Inside the refill's wait: its count is 1 on the last round's tick, and RIFLE_PERIOD_TICKS + 1 ticks have run since.
    expect(stateOf(empty).player, 'no shot, out of ammo').toMatchObject({ ammo: 0, shot: 0 });
    expect(stateOf(empty).player.refill, "inside the refill's wait").toBe(RIFLE_PERIOD_TICKS + 2);
    expect(RIFLE_PERIOD_TICKS + 2, 'short of the refill').toBeLessThan(REFILL_TICKS);
    expectNoShot(empty, 'Space with no ammo');
    expectWeaponAtRest(empty, 1, 'Space with no ammo');
    await g.expectTwin('no ammo');
    await g.expectTwinFrame('no ammo');
  });
});
