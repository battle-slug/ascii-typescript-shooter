// Start on the built page: Enter, Space and a real click on the dialog's
// button. Before Start the clock is stopped at tick 0. Each key runs twice: on
// the focused button, and after a click on the dialog's backdrop (blurDialog)
// leaves the focus on the body. A key aimed at the button never reaches the
// game (devices.ts skips a control's keys), so only the blurred run reaches
// the game's listener once the dialog has closed: it tests the pause gate and
// the dialog's stopImmediatePropagation (ui/dialog.ts). After Start the dialog
// is gone and the first keyboard tick is idle (ammo 50 after a Space start:
// the key that starts never fires). Read with advance(1, 'keys'), never
// advance(1), whose idle intent would pass whatever the keys did.
//
// Controls: KeyQ leaves it in 'start', focused or blurred; under the key-eater
// for Enter or Space that key starts nothing.

import { describe, expect, it } from 'vitest';
import { PLAYER_START_AMMO } from '../../src/core/tuning.ts';
import { DIALOG_ID } from '../../src/web/ui/dialog.ts';
import { idle } from './keys.ts';
import { stateOf, useBrowser, type Game } from './page.ts';

type Focus = 'focused' | 'blurred';
const KEYS = ['Enter', 'Space'] as const;
const FOCUS: readonly Focus[] = ['focused', 'blurred'];
const CASES = KEYS.flatMap((key) => FOCUS.map((focus) => [key, focus] as const));

/** The dialog in 'start' with the clock stopped at tick 0, and the focus as asked. */
async function atStart(g: Game, focus: Focus): Promise<void> {
  await g.expectDialog('start');
  expect(await g.advance(1), 'no tick before Start').toBe(0);
  expect((await g.read()).tick).toBe(0);
  if (focus === 'blurred') await g.blurDialog();
  else expect(await g.page.evaluate((id) => document.activeElement === document.querySelector(`#${id} button`), DIALOG_ID), 'the Start button has the focus').toBe(true);
}

/** Started: the dialog gone, and the first keyboard tick idle. */
async function expectStarted(g: Game, what: string): Promise<void> {
  await g.expectDialog(null);
  const v = await g.advanceKeys(...idle(1));
  expect(stateOf(v).player.ammo, `${what}: the key that starts never fires`).toBe(PLAYER_START_AMMO);
  await g.expectTwin(`${what}: the first tick after Start is idle`);
}

describe('Start, on the built page', () => {
  const browser = useBrowser();

  it.each(CASES)('%s, the Start button %s: the dialog closes and the first keyboard tick is idle', async (key, focus) => {
    const g = await browser.open();
    await atStart(g, focus);
    await g.press(key);
    await expectStarted(g, `${key}, ${focus}`);
  });

  it('a real click on the Start button: the dialog closes and the first keyboard tick is idle', async () => {
    const g = await browser.open();
    await atStart(g, 'focused');
    await g.page.click(`#${DIALOG_ID} button`);
    await expectStarted(g, 'the click');
  });

  it.each(FOCUS)('KeyQ, the Start button %s: still the start dialog, the clock stopped', async (focus) => {
    const g = await browser.open();
    await atStart(g, focus);
    await g.press('KeyQ');
    await g.expectDialog('start');
    expect(await g.advance(1)).toBe(0);
  });

  it.each(CASES)('the control: %s eaten at the DOM, the Start button %s: nothing starts', async (key, focus) => {
    const g = await browser.open({ eat: [key] });
    await atStart(g, focus);
    await g.press(key);
    await g.expectDialog('start');
    expect(await g.advance(1)).toBe(0);
  });
});
