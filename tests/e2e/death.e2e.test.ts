// Dead, on the built page (R9: the weapon and the aim mark always on the
// screen): idle with immortal mode off, the player dies on tick 683 on the
// page's level at seed 0. Then the overlay holds the at-rest rifle's texels
// (never kicked, never lowered: a dead player's cooldown is frozen at 0 here)
// and both cells of the aim mark (tests/e2e/page.ts checks the mark at every
// step), and the frame text shows them; so again behind the pause dialog, after
// the resume, and a tick later. The frame is the twin's.

import { describe, expect, it } from 'vitest';
import { idle, startAndSetup } from './keys.ts';
import { stateOf, useBrowser } from './page.ts';
import { expectWeaponAtRest } from './weapon-art.ts';

/** The tick the idle player dies on, on typesetter-test at seed 0. */
const DEATH_TICK = 683;

describe('dead, on the built page', () => {
  const browser = useBrowser();

  it(`idle, the player dies on tick ${DEATH_TICK}: the rifle at rest and the aim mark stay, behind the pause dialog, after the resume and a tick later`, async () => {
    const g = await browser.open();
    await startAndSetup(g);
    expect(await g.advance(DEATH_TICK - 1)).toBe(DEATH_TICK - 1);
    expect(stateOf(await g.look('the tick before')).player.alive, 'alive on the tick before').toBe(true);
    expect(await g.advance(1)).toBe(1);
    const dead = await g.look('dead');
    expect(stateOf(dead).player).toMatchObject({ alive: false, immortal: false });
    expect(dead.read.tick).toBe(DEATH_TICK);
    expectWeaponAtRest(dead, 1, 'dead');
    await g.press('Escape');
    expectWeaponAtRest(await g.expectDialog('paused'), 1, 'dead, paused');
    await g.press('Escape');
    expectWeaponAtRest(await g.expectDialog(null), 1, 'dead, resumed');
    expectWeaponAtRest(await g.advanceKeys(...idle(1)), 1, 'dead, a tick later');
    await g.expectTwinFrame('dead');
  });
});
