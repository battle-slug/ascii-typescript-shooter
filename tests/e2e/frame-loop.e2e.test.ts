// The real rAF loop on the built page: no ?lockstep=1, so main.ts's frame()
// runs the ticks from Start, as in play. Each frame's first tick takes the
// presses latched since the last frame, the weapon selection and the immortal
// toggle (keyboardTick(i === 0)); its later ticks the held keys only. Every
// other e2e test runs in lockstep, through the agent's advance(n, 'keys'),
// which shares keyboardTick but not frame()'s own first-tick flag, so this is
// the one test of that flag.
//
// After Start, with real keys, waiting on the page's state (read(), polled;
// no sleeps): Shift+I turns immortal mode on, and the IMMORTAL label and its
// status line show it, the label's first line IMMORTAL and the rest its stats,
// HITS n over HP n (exact numbers only in lockstep: here the loop can run a
// tick or a hit between two reads, tests/e2e/immortal.e2e.test.ts); 2 selects
// the launcher; a tap of Space (down and up back to back, so no tick may see
// it held) fires it. Shift+I goes first, so the player, who dies on tick 683
// at idle, never can.
//
// The control is tools/e2e-mutants.ts's frame-first mutant: frame()'s
// keyboardTick(i === 0) made keyboardTick(false), so no frame takes the
// latched presses. The immortal check fails first, and the weapon check would
// too; the tap fails only when no frame runs between its keydown and keyup.

import { describe, expect, it } from 'vitest';
import { IMMORTAL_LABEL, immortalMessage } from '../../src/core/input/immortal.ts';
import { LAUNCHER_AMMO, PLAYER_START_AMMO } from '../../src/core/tuning.ts';
import { IMMORTAL_ID, IMMORTAL_STATUS_ID } from '../../src/web/ui/immortal.ts';
import { useBrowser, type Game } from './page.ts';

/** How long a key may take to show in read(): a few frames of the page's own loop, given 15 s on a loaded machine. */
const WAIT = Object.freeze({ timeout: 15_000, interval: 20 });

/** The player's state the page reports (read().state), or null before the Session. */
async function player(g: Game): Promise<{ weapon: number; immortal: boolean; ammo: number } | null> {
  const p = (await g.read()).state?.player;
  return p === undefined ? null : { weapon: p.weapon, immortal: p.immortal, ammo: p.ammo };
}

/** The IMMORTAL label (shown or hidden, its first line, and the rest of its text: its stats) and the status line's text, in one read. */
async function indicator(g: Game): Promise<{ hidden: boolean; label: string; stats: string; status: string }> {
  return g.page.evaluate(
    ({ label, status }) => {
      const l = document.getElementById(label);
      const [first = '', ...rest] = (l?.textContent ?? '').split('\n');
      return { hidden: l?.hidden !== false, label: first, stats: rest.join('\n'), status: document.getElementById(status)?.textContent ?? '' };
    },
    { label: IMMORTAL_ID, status: IMMORTAL_STATUS_ID },
  );
}

/** The stats as the label shows them while the mode is on: the hits since the switch-on, then the would-be health, below 0 too. */
const STATS_FORM = /^HITS \d+\nHP -?\d+$/;

describe("the real rAF loop, no lockstep: frame()'s keyboard ticks", () => {
  const browser = useBrowser();

  it('after Start the page runs its own ticks: Shift+I turns immortal mode on and shows the IMMORTAL label, 2 selects the launcher, and a tap of Space fires it', async () => {
    const g = await browser.open({ lockstep: false });
    expect(await g.page.evaluate(() => window.__glyph?.clock.advance(1) ?? -1), "the agent's clock runs nothing without lockstep").toBe(0);
    expect((await g.read()).tick, 'no tick before Start').toBe(0);
    // Enter on the focused Start button.
    await g.press('Enter');
    await expect.poll(async () => (await g.read()).dialog, { ...WAIT, message: 'Enter starts' }).toBeNull();
    await expect.poll(async () => (await g.read()).tick, { ...WAIT, message: 'the rAF loop runs the ticks, with no advance()' }).toBeGreaterThan(1);
    expect(await player(g), 'the rifle, mortal, the starting ammo').toEqual({ weapon: 1, immortal: false, ammo: PLAYER_START_AMMO });
    expect(await indicator(g), 'no label while mortal').toMatchObject({ hidden: true });

    await g.press('Shift+KeyI');
    await expect.poll(async () => (await player(g))?.immortal, { ...WAIT, message: "Shift+I turns immortal mode on, through a frame's first keyboard tick" }).toBe(true);
    await expect
      .poll(() => indicator(g), { ...WAIT, message: 'the IMMORTAL label, its stats under IMMORTAL, and its status line show it' })
      .toEqual({ hidden: false, label: IMMORTAL_LABEL, stats: expect.stringMatching(STATS_FORM), status: immortalMessage(true) });

    await g.press('Digit2');
    await expect.poll(async () => (await player(g))?.weapon, { ...WAIT, message: "2 selects the launcher, through a frame's first keyboard tick" }).toBe(2);

    expect((await player(g))?.ammo, 'nothing fired yet').toBe(PLAYER_START_AMMO);
    await g.down('Space');
    await g.up('Space');
    await expect.poll(async () => (await player(g))?.ammo, { ...WAIT, message: 'a tap of Space fires the launcher' }).toBe(PLAYER_START_AMMO - LAUNCHER_AMMO);
    expect(await player(g), 'still the launcher, still immortal').toEqual({ weapon: 2, immortal: true, ammo: PLAYER_START_AMMO - LAUNCHER_AMMO });
  });
});
