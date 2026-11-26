// The built preview page boots under its CSP (tests/e2e/page.ts opens it at
// ?agent=1&lockstep=1, served with public/_headers' headers): no text screen,
// window.__glyph there, the start dialog up at tick 0 with the clock stopped,
// the grid inside the canvas, the aim mark, and no CSP violation. A planted
// image the policy blocks is caught, and so is a planted uncaught error (the
// controls: the recorders are live). Reading the page never steps or renders
// it.
//
// The key legend strip's player items are the dialog's list, Shift+I immortal
// among them, and Shift fast right after Left/Right turn, in 'start' and again
// in 'paused': the user's "in the legend and the dialog", on the built page
// (tests/gl/main.browser.test.ts boots with ?bakeoff=1, whose strip leaves the
// game keys out). The start dialog's intro says to hold Shift, in its one
// paragraph; the paused dialog has no intro.

import { describe, expect, it } from 'vitest';
import { startIntro } from '../../src/core/input/dialog.ts';
import { FAST_HINT } from '../../src/core/input/legend.ts';
import { Pause } from '../../src/core/sim/pause.ts';
import { DIALOG_ID } from '../../src/web/ui/dialog.ts';
import { useBrowser } from './page.ts';

/** The immortal toggle's item, as the player reads it. */
const IMMORTAL_ITEM = 'Shift+I immortal';
/** The turn's item, and Shift's right after it: either Shift key turns and strafes fast, shown as one Shift key. */
const TURN_ITEM = 'Left/Right turn';
const FAST_ITEM = 'Shift fast';

describe('the built page boots', () => {
  const browser = useBrowser();

  it('no text screen, window.__glyph, the start dialog at tick 0 with the clock stopped, the grid inside the canvas, the aim mark, no CSP violation', async () => {
    const g = await browser.open();
    const page = g.page;
    expect(await page.evaluate(() => document.getElementById('app')?.textContent ?? null), 'no text screen').toBe('');
    expect(await page.evaluate(() => typeof window.__glyph), 'window.__glyph').toBe('object');
    expect(await g.read()).toMatchObject({ tick: 0, mask: Pause.user, dialog: 'start' });
    expect(await g.advance(1), 'the clock is stopped before Start').toBe(0);
    const L = g.layout;
    expect(L.rows * L.cellH, 'rows inside the canvas').toBeLessThanOrEqual(L.devH);
    expect(L.cols * L.cellW, 'columns inside the canvas').toBeLessThanOrEqual(L.devW);
    await g.expectDialog('start');
    expect(await g.csp()).toEqual([]);
  });

  it('reading never steps or renders: read(), frameText() and layout() a hundred times leave the tick, the sim, the typesets, the planes and the overlay alone', async () => {
    const g = await browser.open();
    await g.press('Enter');
    await g.advance(3);
    const untouched = (): Promise<unknown> =>
      g.page.evaluate(() => {
        const s = window.__glyph?.session;
        if (s === null || s === undefined) throw new Error('no Session');
        return { tick: s.tick, sim: s.simHash(), typesets: s.typesets, planes: s.planeHashes(), overlay: Array.from(s.overlay.gpu) };
      });
    const before = await untouched();
    await g.page.evaluate(() => {
      for (let i = 0; i < 100; i++) {
        window.__glyph?.read();
        window.__glyph?.frameText();
        window.__glyph?.layout();
      }
    });
    expect(await untouched()).toEqual(before);
  });

  it('the control: an image the policy blocks (img-src data: only) is caught by the CSP recorder', async () => {
    const g = await browser.open();
    await g.page.evaluate(() => {
      const img = document.createElement('img');
      img.src = 'http://127.0.0.1:9/blocked.png';
      document.body.append(img);
    });
    await expect.poll(() => g.csp(), { timeout: 5000 }).toEqual([expect.objectContaining({ directive: 'img-src', blocked: 'http://127.0.0.1:9/blocked.png' })]);
    // Seen: the check after the test leaves it alone.
    g.allowCsp(1);
  });

  it('the control: an uncaught error in the page is caught by the error recorder', async () => {
    const g = await browser.open();
    await g.page.evaluate(() => {
      setTimeout(() => {
        throw new Error('planted by the e2e control');
      }, 0);
    });
    await expect.poll(() => g.pageErrors(), { timeout: 5000 }).toEqual([expect.stringContaining('planted by the e2e control')]);
    // Seen: the check after the test leaves it alone.
    g.allowErrors(1);
  });

  it("the strip's player items are the dialog's list, Shift+I immortal among them and Shift fast after the turn, in 'start' and in 'paused'; the start's intro says to hold Shift", async () => {
    const g = await browser.open();
    const items = (): Promise<{ strip: string[]; dialog: string[]; fastKeys: string[]; intro: string[] }> =>
      g.page.evaluate(
        ({ id, fast }) => {
          const text = (q: string): string[] => [...document.querySelectorAll(q)].map((li) => li.textContent ?? '');
          const item = [...document.querySelectorAll('#legend li[data-group="player"]')].find((li) => li.textContent === fast);
          const fastKeys = [...(item?.querySelectorAll('kbd') ?? [])].map((k) => k.textContent ?? '');
          return { strip: text('#legend li[data-group="player"]'), dialog: text(`#${id} li`), fastKeys, intro: text(`#${id}-text p`) };
        },
        { id: DIALOG_ID, fast: FAST_ITEM },
      );
    const start = await items();
    expect(start.strip).toContain(IMMORTAL_ITEM);
    expect(start.strip.slice(start.strip.indexOf(TURN_ITEM), start.strip.indexOf(TURN_ITEM) + 2), 'Shift fast after the turn').toEqual([TURN_ITEM, FAST_ITEM]);
    expect(start.fastKeys, 'one Shift key box').toEqual(['Shift']);
    expect(start.dialog, "'start'").toEqual(start.strip);
    expect(start.intro, "the start's intro, one paragraph").toEqual([...startIntro(FAST_HINT)]);
    expect(start.intro[0]).toContain(FAST_HINT);
    await g.press('Enter');
    await g.expectDialog(null);
    await g.press('Escape');
    await g.expectDialog('paused');
    const paused = await items();
    expect(paused.dialog, "'paused'").toEqual(start.strip);
    expect(paused.intro, "'paused': no intro").toEqual([]);
    expect(paused.strip, 'the strip never changes').toEqual(start.strip);
  });
});
