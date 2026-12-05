// The bomb on the built page (requirements R9 and R24, at the user's request:
// "Design explosive weapon, when thrown it explodes when hits the floor, and
// then it draws a baloon saying BOOM, and all creatures are wiped in a
// reasonable distance"), real keys and the agent's clock at 1280x720 CSS px and
// dpr 1, ?agent=1&lockstep=1, against the Node twin (tests/e2e/page.ts):
// - the key legend strip and the start dialog list `4 bomb` right after
//   `3 fist`, the dialog's list the strip's;
// - 4 selects the bomb: its art at rest, one row below the top of its footprint,
//   the twin's frame, the same on screen against the twin's mirror; with Digit4
//   eaten at the DOM, the rifle stays (the control);
// - Space throws it (4 on tick 1, Space on tick 2, at the page's seed 0):
//   BOMB_AMMO rounds, the cooldown BOMB_PERIOD_TICKS, the report's weapon 4;
//   the art at the footprint's top on the throw's tick and the 7 after it, two
//   rows below it on the next 4, then at rest again (the fist's blow, the bomb
//   still in hand); no trace on any of them (checked on each frame here;
//   page.ts checks every throw's rounds and cooldown);
// - the bomb falls and bursts on tick 41, 7.9 cells ahead: the lit room's
//   gunner and spitter die on that tick, gunner 1 red on its frame; the
//   counter reads KILLS 2 from that frame, written once, and no live region
//   speaks (no spoken line for a blast);
// - the balloon (render/boom-look.ts): its 118 cells, Role.boom in the overlay,
//   on the burst's frame and the 59 after it, in the rows over the aim mark,
//   and none on the 61st; on screen its region is the CPU mirror of the twin's
//   frame, every pixel, its orange word and white edges there; a twin that
//   never threw differs there (the control);
// - a second throw, after the cooldown, leaves 10 rounds: the rifle is in hand
//   on the next tick, and a third 4 does nothing (under BOMB_AMMO, refused with
//   nothing on screen to say so);
// - thrown down from the mech room's platform (lift-ride's path, whose player
//   takes the same way at the page's seed 0 as at 42, then a half turn south):
//   the bomb falls over the ledge and bursts on the floor below, a point that
//   projects under the aim mark's row, and its balloon is kept whole in the
//   rows over it (not in the weapon's), the twin's frame, its region on screen
//   the twin's mirror.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Role } from '../../src/core/cells/roles.ts';
import { createSession } from '../../src/core/dev-formats.ts';
import { PaletteRow } from '../../src/core/render/gpu-layout.ts';
import { BOOM_FG } from '../../src/core/render/boom-look.ts';
import { parseReplay } from '../../src/core/replay/format.ts';
import { INT32_MIN } from '../../src/core/math/angle.ts';
import type { TickIntent } from '../../src/core/sim/input.ts';
import { BOMB_AMMO, BOMB_PERIOD_TICKS, PLAYER_START_AMMO } from '../../src/core/tuning.ts';
import { SHOT_FG } from '../../src/core/typeset/shots.ts';
import { DIALOG_ID } from '../../src/web/ui/dialog.ts';
import { e2eTimeout } from '../../tools/lib/e2e-timeout.ts';
import { expectRed } from './creature.ts';
import { idle, intent, startAndSetup } from './keys.ts';
import { watchWrites, writes } from './labels.ts';
import { blackOut, cellsOf, cellsRect, expectMirrored, LEVEL, lineBox, mirrorRgb, paletteRgb, rgbDiff, stateOf, useBrowser, type Game, type Look } from './page.ts';
import { expectWeaponAtRest, expectWeaponDrawn, REST_DOWN, weaponOnScreen } from './weapon-art.ts';

const BOMB = intent({ weapon: 4 });
const FIRE = intent({ fire: 1 });
/**
 * Rows below its footprint's top the bomb's art is drawn, by ticks since a throw (its tick is 0): the blow at the top
 * for 8 ticks, the recoil 2 rows down for 4; then rest. The test's own numbers.
 */
const POSE = [0, 0, 0, 0, 0, 0, 0, 0, 2, 2, 2, 2] as const;
const poseAt = (since: number): number => POSE[since] ?? (REST_DOWN[4] ?? -1);
/** The throw's tick and the burst's: 4 on tick 1, Space on tick 2; the bomb meets the floor in the 40th tick of its flight. */
const THROW = 2;
const BURST = 41;
/** The balloon's cells (art/balloon.ts), and the frames it shows from the burst's: BOOM_TICKS, a second. */
const BALLOON_CELLS = 118;
const BALLOON_FRAMES = 60;

/** 4, then Space: one keyboard tick each, the throw's look. */
async function selectAndThrow(g: Game): Promise<Look> {
  await g.press('Digit4');
  await g.advanceKeys(BOMB);
  await g.press('Space');
  return g.advanceKeys(FIRE);
}

/** The overlay's balloon cells, [column, row]. */
const boomCells = (v: Look): [number, number][] => cellsOf(v, Role.boom);

/** lift-ride's runs (tests/replays/lift-ride.replay.txt): through the mech-room door, up the lift and onto the platform, 16/16 over the room's floor. */
const LIFT_RIDE = ((): readonly (readonly [number, TickIntent])[] => {
  const parsed = parseReplay(readFileSync(new URL('../replays/lift-ride.replay.txt', import.meta.url), 'utf8'));
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.replay.runs.map((r) => [r.count, r.intent] as const);
})();

describe('the bomb, on the built page', () => {
  const browser = useBrowser();

  it("the key legend strip and the start dialog list 4 bomb right after 3 fist, the dialog's list the strip's", async () => {
    const g = await browser.open();
    const items = await g.page.evaluate((id) => {
      const list = (q: string): { text: string; keys: string[] }[] => [...document.querySelectorAll(q)].map((li) => ({ text: li.textContent ?? '', keys: [...li.querySelectorAll('kbd')].map((k) => k.textContent ?? '') }));
      return { strip: list('#legend li[data-group="player"]'), dialog: list(`#${id} li`) };
    }, DIALOG_ID);
    const at = items.strip.findIndex((i) => i.text === '3 fist');
    expect(items.strip.slice(at, at + 2), 'the strip: 4 bomb right after 3 fist').toEqual([
      { text: '3 fist', keys: ['3'] },
      { text: '4 bomb', keys: ['4'] },
    ]);
    expect(items.dialog, "the start dialog's list is the strip's").toEqual(items.strip);
    expect((await g.read()).dialog).toBe('start');
  });

  it("4 selects the bomb: at rest, one row below its footprint's top, the twin's frame, the same on screen", async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await g.press('Digit4');
    const v = await g.advanceKeys(BOMB);
    expect(stateOf(v).player).toMatchObject({ weapon: 4, ammo: PLAYER_START_AMMO });
    expectWeaponAtRest(v, 4, '4');
    expectWeaponDrawn(v, 4, REST_DOWN[4] ?? -1, '4');
    await g.expectTwinFrame('the bomb selected');
    const onScreen = await weaponOnScreen(g, 4);
    expect(onScreen, 'the bomb on screen').toMatchObject({ differ: 0 });
    expect(onScreen.ink, 'ink on screen').toBeGreaterThan(onScreen.pixels / 20);
  });

  it('the control: Digit4 eaten at the DOM, the rifle stays and the bomb is not drawn', async () => {
    const g = await browser.open({ eat: ['Digit4'] });
    await startAndSetup(g);
    await g.press('Digit4');
    const v = await g.advanceKeys(BOMB);
    expect(stateOf(v).player.weapon, 'still the rifle').toBe(1);
    expect(() => expectWeaponAtRest(v, 4, '4 eaten'), 'no bomb drawn').toThrow();
    expectWeaponAtRest(v, 1, '4 eaten');
  });

  it("Space throws: BOMB_AMMO rounds, the cooldown, the report's weapon 4; the art at the footprint's top for 8 ticks, two rows below it for 4, then at rest; no trace", async () => {
    const g = await browser.open();
    await startAndSetup(g);
    const looks: Look[] = [await selectAndThrow(g)];
    const captures = [await g.capture()];
    for (let since = 1; since <= POSE.length + 2; since++) {
      looks.push(await g.advanceKeys(...idle(1)));
      if (poseAt(since) !== poseAt(since - 1)) captures.push(await g.capture());
    }
    expect(stateOf(looks[0] as Look).player, 'the throw').toMatchObject({ weapon: 4, shot: 4, fireCooldown: BOMB_PERIOD_TICKS, ammo: PLAYER_START_AMMO - BOMB_AMMO });
    expect(stateOf(looks[0] as Look).projectiles.filter((q) => q.bomb === true), 'one bomb in flight').toHaveLength(1);
    looks.forEach((v, since) => {
      expectWeaponDrawn(v, 4, poseAt(since), `${since} ticks after the throw`);
      expect(cellsOf(v, Role.shotTrace), `${since} ticks after the throw: no trace`).toEqual([]);
    });
    expect(captures.map((c) => c.tick), "the blow's, the recoil's and rest's first frames").toEqual([THROW, THROW + 8, THROW + 12]);
    g.expectCaptures(captures, 'the throw');
  });

  it('the burst on tick 41: the lit room’s pair dies, gunner 1 red; KILLS 2 from its frame, written once, no live region; the balloon’s 118 cells over the aim mark’s row for 60 frames, gone on the 61st; on screen the CPU mirror of the twin’s frame, its orange and its white there, and a twin that never threw differs', async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await selectAndThrow(g);
    await watchWrites(g);
    const looks = new Map<number, Look>();
    for (let t = THROW + 1; t <= BURST + BALLOON_FRAMES; t++) {
      const v = await g.advanceKeys(...idle(1));
      expect(v.read.tick).toBe(t);
      looks.set(t, v);
      if (t === BURST) {
        // On the burst's frame: its balloon on screen, every pixel the twin's mirror.
        const t1 = g.twin();
        const cells = boomCells(v);
        const region = cellsRect(g.layout, cells.map(([c, r]) => ({ c, r })));
        const screen = await expectMirrored(g, t1, region, 'the balloon’s region');
        const has = (entry: number): boolean => {
          const [r, gr, b] = paletteRgb(entry, PaletteRow.color);
          for (let i = 0; i < screen.length; i += 3) if (screen[i] === r && screen[i + 1] === gr && screen[i + 2] === b) return true;
          return false;
        };
        expect([has(BOOM_FG), has(SHOT_FG)], 'the orange word and the white edges on screen').toEqual([true, true]);
        // The control: a twin that never threw (the same ticks, no 4 and no Space).
        const none = createSession({ level: LEVEL, seed: 0, layout: t1.layout });
        none.step(idle(t), { render: 'every' });
        expect(rgbDiff(screen, blackOut(mirrorRgb(none, region), region, await lineBox(g.page)), region).differ, 'the control: a twin that never threw differs there').toBeGreaterThan(0);
      }
    }
    const at = (t: number): Look => looks.get(t) as Look;
    // The kills: both on the burst's tick, through the blast; none before it.
    const deadOn = (t: number): number[] => stateOf(at(t)).actors.filter((a) => a.state === 'dead').map((a) => a.id);
    expect([deadOn(BURST - 1), deadOn(BURST)], 'the lit room’s gunner (1) and spitter (2) die on the burst').toEqual([[], [1, 2]]);
    expect(stateOf(at(BURST - 1)).projectiles.filter((q) => q.bomb === true), 'the bomb in flight to the burst').toHaveLength(1);
    expect(stateOf(at(BURST)).projectiles.filter((q) => q.bomb === true), 'and gone on it').toEqual([]);
    expectRed(at(BURST), 'the burst');
    expect([...looks.values()].map((v) => v.labels.kills), 'the counter').toEqual([...looks.keys()].map((t) => (t < BURST ? 'KILLS 0' : 'KILLS 2')));
    expect(await writes(g), 'the counter written once, no attribute, no live region').toMatchObject({ kills: { text: 1, attr: 0 }, live: 0, liveSaid: [] });
    // The balloon: whole on 60 frames from the burst's, every cell in the rows over the aim mark's, none on the 61st.
    for (const [t, v] of looks) {
      const cells = boomCells(v);
      expect(cells.length, `tick ${t}: the balloon's cells`).toBe(t >= BURST && t < BURST + BALLOON_FRAMES ? BALLOON_CELLS : 0);
      expect(cells.every(([, r]) => r < (v.rows - 1) >> 1), `tick ${t}: over the aim mark's row`).toBe(true);
    }
    await g.expectTwinFrame('the balloon gone');
  }, e2eTimeout(120_000));

  it('a second throw, after the cooldown, leaves 10 rounds: the rifle in hand on the next tick; a third 4 does nothing', async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await selectAndThrow(g);
    // The cooldown runs out BOMB_PERIOD_TICKS ticks after the throw.
    expect(await g.advance(BOMB_PERIOD_TICKS - 1), 'the cooldown').toBe(BOMB_PERIOD_TICKS - 1);
    await g.press('Space');
    const second = await g.advanceKeys(FIRE);
    expect(stateOf(second).player, 'the second throw').toMatchObject({ weapon: 4, shot: 4, ammo: PLAYER_START_AMMO - 2 * BOMB_AMMO });
    const next = await g.advanceKeys(...idle(1));
    expect(stateOf(next).player, 'under BOMB_AMMO: the rifle').toMatchObject({ weapon: 1, ammo: PLAYER_START_AMMO - 2 * BOMB_AMMO });
    await g.expectTwinFrame('the rifle back');
    await g.press('Digit4');
    const third = await g.advanceKeys(BOMB);
    expect(stateOf(third).player, '4 refused at 10 rounds').toMatchObject({ weapon: 1, ammo: PLAYER_START_AMMO - 2 * BOMB_AMMO });
    await g.expectTwin('the third 4');
    await g.expectTwinFrame('the third 4');
  }, e2eTimeout(120_000));

  it("thrown down from the mech room's platform (lift-ride's path, then a half turn south): the bomb falls over the ledge and bursts below; its balloon kept whole in the rows over the aim mark's row, its bottom row the one right over it, the twin's frame, its region on screen the twin's mirror", async () => {
    const g = await browser.open();
    await startAndSetup(g);
    for (const [n, x] of LIFT_RIDE) expect(await g.advance(n, x), 'the path runs').toBe(n);
    const on = stateOf(await g.advanceLook(1, intent({ turnBam: INT32_MIN }))).player;
    expect({ z: on.z, yawDeg: on.yawDeg }, 'on the platform, facing south').toEqual({ z: 16, yawDeg: 90 });
    await selectAndThrow(g);
    let v = await g.advanceLook(1);
    let lowest = Infinity;
    for (let n = 0; stateOf(v).projectiles.some((q) => q.bomb === true); n++) {
      expect(n, 'the bomb bursts within PROJECTILE_TTL_TICKS').toBeLessThan(600);
      lowest = Math.min(lowest, ...stateOf(v).projectiles.filter((q) => q.bomb === true).map((q) => q.z));
      v = await g.advanceLook(1);
    }
    expect(lowest, 'it fell below the platform before it burst').toBeLessThan(on.z);
    const cells = boomCells(v);
    const aimRow = (v.rows - 1) >> 1;
    expect(cells.length, "the balloon whole on the burst's frame").toBe(BALLOON_CELLS);
    expect(Math.max(...cells.map(([, r]) => r)), "its bottom row the one right over the aim mark's").toBe(aimRow - 1);
    await g.expectTwinFrame("the balloon over the aim mark's row");
    await expectMirrored(g, g.twin(), cellsRect(g.layout, cells.map(([c, r]) => ({ c, r }))), 'the balloon’s region');
  }, e2eTimeout(120_000));
});
