// The weapon on the built page with real keys (the user's "make sure the chosen
// weapon is visible on the screen"): the rifle at rest from Start; 2 selects
// the launcher, its art at rest at the bottom centre (from the compiled
// pieces, independently of drawWeapon), the frame the twin's; Space fires it
// (its streak in the next frame: tests/e2e/page.ts). Then 1 with Space held
// shows the rifle lowered by the shared cooldown left above its period,
// rising a row a tick to rest, and firing 40 ticks after the launcher's shot
// (the cooldown is shared). KeyQ changes nothing.
//
// On screen, for each weapon: over its rectangle every pixel of a
// page.screenshot is ink or black where the CPU mirror of the twin's frame says
// (render/frag-mirror.ts). Controls: under the Digit2 key-eater the launcher's
// checks fail, on screen too; KeyQ gives the idle twin.

import { describe, expect, it } from 'vitest';
import { LAUNCHER_AMMO, LAUNCHER_PERIOD_TICKS, PLAYER_START_AMMO, RIFLE_AMMO, RIFLE_PERIOD_TICKS } from '../../src/core/tuning.ts';
import { intent, startAndSetup } from './keys.ts';
import { stateOf, useBrowser, type Look } from './page.ts';
import { expectWeaponAtRest, pieceOn, weaponOnScreen, weaponTop } from './weapon-art.ts';

const FIRE = intent({ fire: 1 });

describe('the weapon, real keys on the built page', () => {
  const browser = useBrowser();

  it('the rifle at Start, then 2: the launcher at rest at the bottom centre, the twin frame, the same on screen; Space fires it', async () => {
    const g = await browser.open();
    await startAndSetup(g);
    const rifle = await g.look('Start');
    expectWeaponAtRest(rifle, 1, 'the rifle at Start');
    const rifleOnScreen = await weaponOnScreen(g, 1);
    expect(rifleOnScreen, 'the rifle on screen').toMatchObject({ differ: 0 });
    // Not a blank rectangle: its art's ink is there (a tenth of its pixels or more).
    expect(rifleOnScreen.ink, 'ink on screen').toBeGreaterThan(rifleOnScreen.pixels / 10);
    await g.press('Digit2');
    const launcher = await g.advanceKeys(intent({ weapon: 2 }));
    expect(stateOf(launcher).player.weapon).toBe(2);
    expectWeaponAtRest(launcher, 2, 'the launcher');
    expect(launcher.text, 'the two weapons look different').not.toBe(rifle.text);
    await g.expectTwinFrame('the launcher selected');
    const onScreen = await weaponOnScreen(g, 2);
    expect(onScreen, 'the launcher on screen').toMatchObject({ differ: 0 });
    expect(onScreen.ink, 'ink on screen').toBeGreaterThan(onScreen.pixels / 10);
    await g.press('Space');
    const shot = await g.advanceKeys(FIRE);
    expect(stateOf(shot).player).toMatchObject({ weapon: 2, ammo: PLAYER_START_AMMO - LAUNCHER_AMMO, fireCooldown: LAUNCHER_PERIOD_TICKS });
    expect(stateOf(shot).projectiles.filter((p) => p.fromPlayer)).toHaveLength(1);
    await g.expectTwinFrame('the launcher shot');
  });

  it('after a launcher shot, 1 with Space held: the rifle lowered by the cooldown left, rising a row a tick to rest, its first shot 40 ticks after the launcher (the shared cooldown)', async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await g.press('Digit2');
    await g.advanceKeys(intent({ weapon: 2 }));
    await g.press('Space');
    const launched = stateOf(await g.advanceKeys(FIRE)).player;
    expect(launched).toMatchObject({ weapon: 2, fireCooldown: LAUNCHER_PERIOD_TICKS });
    await g.press('Digit1');
    await g.down('Space');
    const looks: Look[] = [await g.advanceKeys(intent({ weapon: 1, fire: 1 }))];
    for (let i = 1; i < LAUNCHER_PERIOD_TICKS; i++) looks.push(await g.advanceKeys(FIRE));
    await g.up('Space');
    const { p } = pieceOn(g.layout, 1);
    const rest = g.layout.rows - p.h;
    // The lowering is the cooldown above the rifle's period, at most h − 2 rows (its top 2 rows stay in sight).
    const drops = looks.map((v) => Math.min(p.h - 2, Math.max(0, stateOf(v).player.fireCooldown - RIFLE_PERIOD_TICKS)));
    expect(looks.map((v) => stateOf(v).player.weapon), 'the rifle from the first tick after 1').toEqual(Array<number>(looks.length).fill(1));
    expect(looks.map(weaponTop), 'its top row: lowered, then rising to rest').toEqual(drops.map((d) => rest + d));
    expect(drops[0], 'lowered at once').toBe(p.h - 2);
    const rising = drops.findIndex((d) => d < p.h - 2);
    expect(drops.slice(rising, rising + p.h - 1), 'a row a tick').toEqual(Array.from({ length: p.h - 1 }, (_, i) => p.h - 3 - i).map((d) => Math.max(0, d)));
    expect(drops.at(-2), 'at rest before it fires').toBe(0);
    const ammo = PLAYER_START_AMMO - LAUNCHER_AMMO;
    expect(looks.slice(0, -1).map((v) => stateOf(v).player.ammo), 'Space held, no shot while the cooldown lasts').toEqual(Array<number>(looks.length - 1).fill(ammo));
    expect(stateOf(looks.at(-1) as Look).player.ammo, `the rifle's first shot, ${LAUNCHER_PERIOD_TICKS} ticks after the launcher's`).toBe(ammo - RIFLE_AMMO);
    await g.expectTwinFrame('the rifle shot');
  });

  it('KeyQ changes nothing: the rifle at rest, the idle twin frame', async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await g.press('KeyQ');
    const v = await g.advanceKeys(intent({}));
    expect(stateOf(v).player.weapon).toBe(1);
    expectWeaponAtRest(v, 1, 'after KeyQ');
    await g.expectTwinFrame('after KeyQ');
  });

  it('the control: Digit1 eaten at the DOM, after a launcher shot the launcher stays: no rifle', async () => {
    const g = await browser.open({ eat: ['Digit1'] });
    await startAndSetup(g);
    await g.press('Digit2');
    await g.advanceKeys(intent({ weapon: 2 }));
    await g.press('Space');
    await g.advanceKeys(FIRE);
    await g.press('Digit1');
    const v = await g.advanceKeys(intent({ weapon: 1 }));
    expect(stateOf(v).player.weapon, 'still the launcher').toBe(2);
    expect(() => expectWeaponAtRest(v, 1, 'the rifle'), 'no rifle drawn').toThrow();
    await expect(g.expectTwin('1 eaten'), 'not the twin that selected the rifle').rejects.toThrow();
  });

  it("the control: Digit2 eaten at the DOM, the launcher's checks fail, on screen too", async () => {
    const g = await browser.open({ eat: ['Digit2'] });
    await startAndSetup(g);
    await g.press('Digit2');
    const v = await g.advanceKeys(intent({ weapon: 2 }));
    expect(stateOf(v).player.weapon, 'still the rifle').toBe(1);
    expect(() => expectWeaponAtRest(v, 2, 'the launcher')).toThrow();
    const onScreen = await weaponOnScreen(g, 2);
    expect(onScreen.differ, "the launcher's pixels are not on screen").toBeGreaterThan(0);
  });
});
