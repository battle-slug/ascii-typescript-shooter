// Copy as text on the built page with real keys: Shift+C writes the frame text
// (frameText(): the view with the weapon, the aim mark and the traces) to the
// clipboard (the init script's writeText recorder: WebKit grants no
// clipboard permission, so both engines record the same way), the status line
// reads the copy message for the layout's grid, and no tick runs. A rejected
// write opens the fallback holding the same text, which pauses (Pause.modal)
// over a running game; its Escape closes it, and only it: the game runs on.
//
// Controls: KeyQ with Shift, plain C, Ctrl+Shift+C and a key repeat write
// nothing more; under the key-eater for KeyC, Shift+C writes nothing.

import { describe, expect, it } from 'vitest';
import { copyMessage } from '../../src/core/input/copy.ts';
import { COPY_FALLBACK_ID, COPY_STATUS_ID } from '../../src/web/ui/copy.ts';
import { idle, startAndSetup } from './keys.ts';
import { useBrowser, type Game } from './page.ts';

const status = (g: Game): Promise<{ hidden: boolean; text: string }> =>
  g.page.evaluate((id) => {
    const s = document.getElementById(id);
    return { hidden: s?.hidden !== false, text: s?.textContent ?? '' };
  }, COPY_STATUS_ID);
const fallback = (g: Game): Promise<{ open: boolean; value: string }> =>
  g.page.evaluate((id) => {
    const area = document.querySelector<HTMLTextAreaElement>(`#${id} textarea`);
    return { open: area !== null, value: area?.value ?? '' };
  }, COPY_FALLBACK_ID);

describe('copy as text, real keys on the built page', () => {
  const browser = useBrowser();

  it('Shift+C writes the frame text, the status line reads the copy message for the grid, and no tick runs', async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await g.advanceKeys(...idle(3));
    const text = await g.frameText();
    const tick = (await g.read()).tick;
    await g.press('Shift+KeyC');
    expect(await g.writes()).toEqual([text]);
    await expect.poll(() => status(g), { timeout: 5000 }).toEqual({ hidden: false, text: copyMessage('copied', g.layout.cols, g.layout.rows) });
    expect((await g.read()).tick, 'no tick').toBe(tick);
    expect(await g.frameText(), 'the frame unchanged').toBe(text);
  });

  it("a rejected write opens the fallback with the frame text, pausing the game; its Escape closes it, and only it", async () => {
    const g = await browser.open({ clipboard: 'reject' });
    await startAndSetup(g);
    await g.advanceKeys(...idle(2));
    const text = await g.frameText();
    await g.press('Shift+KeyC');
    expect(await g.writes()).toEqual([text]);
    await expect.poll(() => fallback(g), { timeout: 5000 }).toEqual({ open: true, value: text });
    expect(await g.read()).toMatchObject({ dialog: null, pause: { modal: true, user: false } });
    expect(await g.advance(1), 'paused under the fallback').toBe(0);
    await g.press('Escape');
    expect(await fallback(g), 'closed').toMatchObject({ open: false });
    expect(await g.read()).toMatchObject({ dialog: null, mask: 0 });
    await g.advanceKeys(...idle(1));
    await g.expectTwin('the game runs on');
  });

  it.each(['Shift+KeyQ', 'KeyC', 'Control+Shift+KeyC'])('%s writes nothing', async (key) => {
    const g = await browser.open();
    await startAndSetup(g);
    await g.press(key);
    expect(await g.writes()).toEqual([]);
  });

  it('a held Shift+C writes once: its key repeat writes nothing', async () => {
    const g = await browser.open();
    await startAndSetup(g);
    await g.down('Shift');
    await g.down('KeyC');
    await g.down('KeyC');
    await g.up('KeyC');
    await g.up('Shift');
    expect(await g.writes()).toHaveLength(1);
  });

  it('the control: KeyC eaten at the DOM, Shift+C writes nothing', async () => {
    const g = await browser.open({ eat: ['KeyC'] });
    await startAndSetup(g);
    await g.press('Shift+KeyC');
    expect(await g.writes()).toEqual([]);
  });
});
