// The launcher's rule and the automatic switch on the built page (requirement
// R24, at the user's request: "switching to the rifle automatically when the
// launcher can't fire"), real keys at 1280x720 CSS px and dpr 1,
// ?agent=1&lockstep=1. The launcher fires LAUNCHER_AMMO rounds a shell, so
// under that it cannot fire:
// - Spent to LAUNCHER_AMMO rounds by the agent's fire (a rifle round every
//   RIFLE_PERIOD_TICKS from tick 2, after an idle first tick), the signal reads
//   LOW AMMO / 2 needs 5, and 2 still selects the launcher (5 rounds are
//   enough); 1 brings the rifle back, and one more round leaves 4, where 2 is
//   refused: the rifle stays in hand, at rest, the twin's.
// - From 50 rounds with 2 pressed and Space held: the launcher in hand to its
//   tenth shell, whose frame still draws it (LOW AMMO from the ninth's 5
//   rounds; the tenth leaves 0: OUT OF AMMO / +5 in 5s / 3 fist), then the
//   rifle from the next tick, lowered by the shared cooldown above its period
//   and rising a row a tick to rest, firing nothing at 0; the signal reads OUT
//   OF AMMO / +5 in 5s / 3 fist through it. Every shell's frame holds its
//   streak (tests/e2e/page.ts checks every shot), and the state is the
//   twin's.

import { describe, expect, it } from 'vitest';
import { LAUNCHER_AMMO, LAUNCHER_PERIOD_TICKS, PLAYER_START_AMMO, REFILL_AMMO, RIFLE_AMMO, RIFLE_PERIOD_TICKS } from '../../src/core/tuning.ts';
import { idle, intent, startAndSetup } from './keys.ts';
import { stateOf, useBrowser, type Look } from './page.ts';
import { expectWeaponAtRest, expectWeaponDrawn, pieceOn, weaponTop } from './weapon-art.ts';

const FIRE = intent({ fire: 1 });
/** The signal's lines, as the player reads them: low, and out with a gun in hand, `s` whole seconds to the refill. */
const LOW_TEXT = `LOW AMMO\n2 needs ${LAUNCHER_AMMO}`;
const outText = (s: number): string => `OUT OF AMMO\n+${REFILL_AMMO} in ${s}s\n3 fist`;
/** The shells 50 rounds give. */
const SHELLS = PLAYER_START_AMMO / LAUNCHER_AMMO;

describe('the launcher under 5 rounds, and the rifle taking over, on the built page', () => {
  const browser = useBrowser();

  it('spent to 5 rounds: LOW AMMO / 2 needs 5, and 2 still selects the launcher; at 4, after 1, 2 is refused and the rifle stays in hand at rest', async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await g.advanceKeys(...idle(1));
    // Rounds from tick 2: LAUNCHER_AMMO left after the round on tick 2 + RIFLE_PERIOD_TICKS · (45 − 1).
    const fives = 2 + RIFLE_PERIOD_TICKS * ((PLAYER_START_AMMO - LAUNCHER_AMMO) / RIFLE_AMMO - 1);
    const five = await g.advanceLook(fives - 1, FIRE);
    expect({ tick: five.read.tick, ammo: stateOf(five).player.ammo, weapon: stateOf(five).player.weapon }).toEqual({ tick: fives, ammo: LAUNCHER_AMMO, weapon: 1 });
    expect(five.labels.ammo, `${LAUNCHER_AMMO} rounds`).toBe(LOW_TEXT);
    // 2 at LAUNCHER_AMMO rounds: the launcher.
    await g.press('Digit2');
    const launcher = await g.advanceKeys(intent({ weapon: 2 }));
    expect(stateOf(launcher).player, `2 at ${LAUNCHER_AMMO} rounds: the launcher`).toMatchObject({ weapon: 2, ammo: LAUNCHER_AMMO });
    await g.press('Digit1');
    expect(stateOf(await g.advanceKeys(intent({ weapon: 1 }))).player.weapon, '1: the rifle').toBe(1);
    // One more round once the shared cooldown is out, RIFLE_PERIOD_TICKS after the last (the two key ticks among them),
    // by the agent's fire; then the cooldown out again, idle.
    const four = await g.advanceLook(RIFLE_PERIOD_TICKS - 2, FIRE);
    expect({ tick: four.read.tick, ammo: stateOf(four).player.ammo }, 'one more round').toEqual({ tick: fives + RIFLE_PERIOD_TICKS, ammo: LAUNCHER_AMMO - RIFLE_AMMO });
    await g.advanceKeys(...idle(RIFLE_PERIOD_TICKS));
    // 2 at 4 rounds: refused.
    await g.press('Digit2');
    const refused = await g.advanceKeys(intent({ weapon: 2 }));
    expect(stateOf(refused).player, `2 at ${LAUNCHER_AMMO - RIFLE_AMMO} rounds: refused, the rifle stays`).toMatchObject({ weapon: 1, ammo: LAUNCHER_AMMO - RIFLE_AMMO });
    expectWeaponAtRest(refused, 1, '2 refused');
    expect(refused.labels.ammo, 'the reason shows').toBe(LOW_TEXT);
    await g.expectTwinFrame('2 refused');
  });

  it('from 50 rounds, 2 and Space held: the launcher to its tenth shell, the rifle from the next tick, lowered by the shared cooldown and rising a row a tick to rest; OUT OF AMMO from the tenth shell', async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await g.press('Digit2');
    await g.down('Space');
    const shells: Look[] = [await g.advanceKeys(intent({ weapon: 2, fire: 1 }))];
    for (let k = 2; k <= SHELLS; k++) {
      // The cooldown's ticks with no shot, then the shell on its own tick (its first frame checked: its streak).
      const between = await g.advanceKeys(...Array(LAUNCHER_PERIOD_TICKS - 1).fill(FIRE));
      expect(stateOf(between).player, `before shell ${k}: the launcher, no round spent`).toMatchObject({ weapon: 2, ammo: PLAYER_START_AMMO - LAUNCHER_AMMO * (k - 1) });
      shells.push(await g.advanceKeys(FIRE));
    }
    expect(shells.map((v) => [v.read.tick, stateOf(v).player.shot, stateOf(v).player.weapon, stateOf(v).player.ammo]), 'a shell every LAUNCHER_PERIOD_TICKS, the launcher in hand on each').toEqual(
      Array.from({ length: SHELLS }, (_, i) => [1 + LAUNCHER_PERIOD_TICKS * i, 2, 2, PLAYER_START_AMMO - LAUNCHER_AMMO * (i + 1)]),
    );
    const ninth = shells[SHELLS - 2] as Look;
    const tenth = shells[SHELLS - 1] as Look;
    expect([ninth.labels.ammo, tenth.labels.ammo], 'low at the ninth shell, out at the tenth').toEqual([LOW_TEXT, outText(5)]);
    // The tenth shell's frame draws the launcher's kick, two rows down.
    expectWeaponDrawn(tenth, 2, 2, 'the tenth shell: the launcher, kicked');
    // The next tick: the rifle, lowered, then rising a row a tick to rest.
    const { p } = pieceOn(g.layout, 1);
    const rest = g.layout.rows - p.h;
    const looks: Look[] = [];
    for (let t = 0; t < LAUNCHER_PERIOD_TICKS; t++) looks.push(await g.advanceKeys(FIRE));
    await g.up('Space');
    const drops = looks.map((v) => Math.min(p.h - 2, Math.max(0, stateOf(v).player.fireCooldown - RIFLE_PERIOD_TICKS)));
    expect(looks.map((v) => [stateOf(v).player.weapon, stateOf(v).player.ammo, stateOf(v).player.shot]), 'the rifle from the tick after the tenth shell, dry, firing nothing').toEqual(Array(looks.length).fill([1, 0, 0]));
    expect(stateOf(looks[0] as Look).player.fireCooldown, 'the shared cooldown: the shell left LAUNCHER_PERIOD_TICKS').toBe(LAUNCHER_PERIOD_TICKS - 1);
    expect(looks.map(weaponTop), 'its top row: lowered, then rising to rest').toEqual(drops.map((d) => rest + d));
    expect(drops[0], 'lowered at once').toBe(p.h - 2);
    const rising = drops.findIndex((d) => d < p.h - 2);
    expect(drops.slice(rising, rising + p.h - 1), 'a row a tick').toEqual(Array.from({ length: p.h - 1 }, (_, i) => p.h - 3 - i).map((d) => Math.max(0, d)));
    expect(drops.at(-2), 'at rest before its cooldown is out').toBe(0);
    const last = looks.at(-1) as Look;
    expect(stateOf(last).player.fireCooldown, 'its cooldown out, Space held: no round to fire').toBe(0);
    expectWeaponAtRest(last, 1, 'risen');
    // OUT OF AMMO from the tenth shell on, a gun in hand, so the fist's key is named (the refill still over a second off).
    expect(looks.map((v) => v.labels.ammo), 'OUT OF AMMO throughout').toEqual(Array(looks.length).fill(outText(5)));
    await g.expectTwinFrame('the rifle at rest, dry');
  });
});
