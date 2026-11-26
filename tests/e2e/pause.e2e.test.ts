// The pause on the built page, with real keys (the planned steps, main.ts's wiring:
// the pause releases the held keys and keeps the latched presses, nothing
// latches while paused, and the resume drops everything queued):
// 1. While playing, W held and Space, 2 and Shift+I pressed, with no tick: the
//    keyboard's queue holds them. Esc pauses: the dialog in 'paused', the clock
//    stopped, W released, its press and the others still latched.
// 2. With the dialog blurred (a click on its backdrop: the keys target the
//    body), then again after Tab (the focus back on its button): W, the
//    arrows, E, 1, KeyQ and Shift+I latch nothing.
// 3. Esc resumes: the queue is empty, and the first keyboard tick is idle (ammo
//    50, the rifle, immortal mode off): the resume dropped the latches.
// 4. Space, Enter and NumpadEnter resume too, each on its own, on the focused
//    button and blurred: the queue empty, and the first keyboard tick fires
//    nothing (Space before the pause was latched; the resume key never fires).
// 5. Esc with Shift held, either Shift key, pauses and resumes as plain Esc
//    does (players hold Shift through play for the full turn and strafe
//    rates), and so does Shift+Esc pressed as one chord; the resume drops
//    Shift with the rest. Ctrl, Meta or Alt with Esc, Shift or not, and an
//    Escape key repeat do not pause.
//
// Controls: Escape eaten at the DOM never pauses; a resume key eaten resumes
// nothing; Tab eaten leaves the focus on the body.

import { describe, expect, it } from 'vitest';
import { Button } from '../../src/core/sim/input.ts';
import { PLAYER_START_AMMO } from '../../src/core/tuning.ts';
import type { AgentRead } from '../../src/web/agent-hook.ts';
import { DIALOG_ID } from '../../src/web/ui/dialog.ts';
import { idle, startAndSetup } from './keys.ts';
import { stateOf, useBrowser, type Game } from './page.ts';

/** Nothing queued. */
const NOTHING: AgentRead['controls'] = { keys: [], held: 0, pressed: 0, weapon: 0, immortal: 0 };
/** The keys that latch nothing while paused (blurred, or with the focus on the dialog's button). */
const PAUSED_KEYS = ['KeyW', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyE', 'Digit1', 'KeyQ', 'Shift+KeyI'] as const;
const RESUME_KEYS = ['Space', 'Enter', 'NumpadEnter'] as const;
type Focus = 'focused' | 'blurred';
const FOCUS: readonly Focus[] = ['focused', 'blurred'];

const buttonFocused = (g: Game): Promise<boolean> => g.page.evaluate((id) => document.activeElement === document.querySelector(`#${id} button`), DIALOG_ID);
/** advance(1, 'keys') straight on the clock: 0 while paused. */
const keysTick = (g: Game): Promise<number> => g.page.evaluate(() => window.__glyph?.clock.advance(1, 'keys') ?? -1);

/** Esc while playing: the dialog in 'paused', both clock forms stopped. */
async function pauseWithEsc(g: Game): Promise<void> {
  await g.press('Escape');
  await g.expectDialog('paused');
  expect(await g.advance(1), 'advance(1) while paused').toBe(0);
  expect(await keysTick(g), "advance(1, 'keys') while paused").toBe(0);
}

describe('the pause, on the built page', () => {
  const browser = useBrowser();

  it('latched presses wait out the pause while nothing new latches, blurred or on the button; Esc resumes and the first tick is idle: the resume dropped them', async () => {
    const g = await browser.open();
    await startAndSetup(g);
    // 1. Latched while playing, with no tick.
    await g.down('KeyW');
    for (const k of ['Space', 'Digit2', 'Shift+KeyI']) await g.press(k);
    expect((await g.read()).controls, 'queued while playing').toEqual({ keys: ['KeyW'], held: Button.Forward, pressed: Button.Forward | Button.Fire, weapon: 2, immortal: 1 });
    await pauseWithEsc(g);
    const latched: AgentRead['controls'] = { keys: [], held: 0, pressed: Button.Forward | Button.Fire, weapon: 2, immortal: 1 };
    expect((await g.read()).controls, 'the pause released W and kept the latched presses').toEqual(latched);
    await g.up('KeyW');
    // 2. Nothing latches while paused: blurred, then with the focus back on the button.
    await g.blurDialog();
    for (const k of PAUSED_KEYS) {
      await g.press(k);
      expect((await g.read()).controls, `${k} while paused, blurred`).toEqual(latched);
    }
    await g.press('Tab');
    expect(await buttonFocused(g), 'Tab puts the focus back on the button').toBe(true);
    for (const k of PAUSED_KEYS) {
      await g.press(k);
      expect((await g.read()).controls, `${k} while paused, on the button`).toEqual(latched);
    }
    await g.expectDialog('paused');
    // 3. Esc resumes, and the resume dropped it all.
    await g.press('Escape');
    await g.expectDialog(null);
    expect((await g.read()).controls, 'the resume dropped the queue').toEqual(NOTHING);
    const v = await g.advanceKeys(...idle(1));
    expect(stateOf(v).player).toMatchObject({ ammo: PLAYER_START_AMMO, weapon: 1, immortal: false });
    await g.expectTwin('the first tick after the resume is idle');
  });

  for (const key of RESUME_KEYS) {
    it.each(FOCUS)(`${key} resumes, the button %s: the queue empty, and the first tick fires nothing`, async (focus) => {
      const g = await browser.open();
      await startAndSetup(g);
      await g.press('Space');
      await pauseWithEsc(g);
      if (focus === 'blurred') await g.blurDialog();
      else expect(await buttonFocused(g), 'the Resume button has the focus').toBe(true);
      await g.press(key);
      await g.expectDialog(null);
      expect((await g.read()).controls).toEqual(NOTHING);
      const v = await g.advanceKeys(...idle(1));
      expect(stateOf(v).player.ammo, 'no shot').toBe(PLAYER_START_AMMO);
      await g.expectTwin(`${key}, ${focus}: an idle tick`);
    });
  }

  it('Shift+Esc pauses and resumes, either Shift key held, as Esc does; Ctrl, Meta or Alt with Esc and an Escape key repeat do not pause', async () => {
    const g = await browser.open();
    await startAndSetup(g);
    // Shift held, as a player holds it for the full rates: Esc pauses, and Esc resumes, with Shift still down.
    for (const shift of ['ShiftLeft', 'ShiftRight']) {
      await g.down(shift);
      await pauseWithEsc(g);
      await g.press('Escape');
      await g.expectDialog(null);
      await g.up(shift);
      expect((await g.read()).controls, `${shift}: the resume dropped it all`).toEqual(NOTHING);
    }
    // Shift+Esc as one chord, then again to resume.
    await g.press('Shift+Escape');
    await g.expectDialog('paused');
    await g.press('Shift+Escape');
    await g.expectDialog(null);
    // Ctrl, Meta and Alt with Esc, with Shift or without, stay the browser's.
    for (const chord of ['Control+Escape', 'Meta+Escape', 'Alt+Escape', 'Control+Shift+Escape', 'Meta+Shift+Escape', 'Alt+Shift+Escape']) {
      await g.press(chord);
      await g.expectDialog(null);
    }
    await g.advanceKeys(...idle(1));
    // Escape held: its first keydown pauses, Enter resumes, and its next keydown is a repeat, which does not.
    await g.down('Escape');
    await g.expectDialog('paused');
    await g.press('Enter');
    await g.expectDialog(null);
    await g.down('Escape');
    await g.expectDialog(null);
    await g.up('Escape');
    await g.advanceKeys(...idle(1));
    await g.expectTwin('two idle ticks');
  });

  it('the control: Tab eaten at the DOM, the focus stays on the body after a click on the backdrop', async () => {
    const g = await browser.open({ eat: ['Tab'] });
    await startAndSetup(g);
    await pauseWithEsc(g);
    await g.blurDialog();
    await g.press('Tab');
    expect(await buttonFocused(g), 'the button never takes the focus back').toBe(false);
  });

  it('the control: Escape eaten at the DOM never pauses', async () => {
    const g = await browser.open({ eat: ['Escape'] });
    await startAndSetup(g);
    await g.press('Escape');
    await g.expectDialog(null);
    expect(await g.advance(1), 'the clock runs').toBe(1);
  });

  for (const key of RESUME_KEYS) {
    it.each(FOCUS)(`the control: ${key} eaten at the DOM, the button %s, resumes nothing`, async (focus) => {
      const g = await browser.open({ eat: [key] });
      // Started with a click: Enter may be the key eaten.
      await g.page.click(`#${DIALOG_ID} button`);
      await g.expectDialog(null);
      await pauseWithEsc(g);
      if (focus === 'blurred') await g.blurDialog();
      await g.press(key);
      await g.expectDialog('paused');
      expect(await g.advance(1)).toBe(0);
    });
  }
});
