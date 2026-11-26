// The production build (requirement R24's labels and the fist, at the user's
// request: "Add a counter of monsters killed", show a clear "out of ammo"
// signal, and "a melee attack (use a fist, moving during a strike)"), as a
// player gets it: `vite build`, no dev tools, so no window.__glyph and no
// lockstep clock though the URL asks for both (?agent=1&lockstep=1), and
// main.ts's own rAF loop running the ticks from Start, as in play and in
// tests/e2e/frame-loop.e2e.test.ts. 1280x720 CSS px at dpr 1, real keys.
// Every wait is on the page's DOM (page.waitForFunction, polled on its
// animation frames), never a sleep; the frame is read as copy as text gives it
// to the player (Shift+C, whose clipboard write the init script records).
// - Start: KILLS 0 at the view's bottom left, and no signal.
// - Shift+I: the IMMORTAL label (so the player, who dies at idle on tick 683,
//   lives through the refill's wait).
// - Space held: LOW AMMO / 2 needs 5, then OUT OF AMMO / +5 in 5s / 3 fist at
//   the bottom right, the status line saying each once; released, the
//   countdown falls a second at a time to 1s, and the refill's 5 rounds turn
//   the box to LOW AMMO in place: never hidden, nothing more said.
// - 3: the fist (the rifle's frame before it shows no knuckles), its knuckles
//   centred one row below its footprint's top; Space held: its blow raises
//   them to the top; the box still LOW AMMO, and no page error (the check
//   after every test makes sure of it too).
// - The key legend strip names 3 fist beside 1/2 weapon.
// The control is tools/e2e-mutants.ts's labels-dev-only mutant, built for
// production: ui/status.ts mounted only behind __DEV_TOOLS__, so every
// preview e2e file passes it, and here no counter shows.

import { describe, expect, it } from 'vitest';
import { IMMORTAL_LABEL } from '../../src/core/input/immortal.ts';
import { LAUNCHER_AMMO, REFILL_AMMO, REFILL_TICKS, TICK_HZ } from '../../src/core/tuning.ts';
import { DIALOG_ID } from '../../src/web/ui/dialog.ts';
import { IMMORTAL_ID } from '../../src/web/ui/immortal.ts';
import { AMMO_ID, AMMO_STATUS_ID, KILLS_ID } from '../../src/web/ui/status.ts';
import { framesPass, useBrowser, type ProductionGame } from './page.ts';
import { pieceOn } from './weapon-art.ts';

/** The signal's lines, as the player reads them: low, and out with a gun in hand, `s` whole seconds to the refill. */
const LOW_TEXT = `LOW AMMO\n2 needs ${LAUNCHER_AMMO}`;
const outText = (s: number): string => `OUT OF AMMO\n+${REFILL_AMMO} in ${s}s\n3 fist`;
/** What its status line says, once each in a dry spell: the low, and the spell's first out. */
const SAYS_LOW = `Low ammo: 2 needs ${LAUNCHER_AMMO}.`;
const SAYS_OUT = `Out of ammo. ${REFILL_AMMO} more in ${REFILL_TICKS / TICK_HZ} seconds; 3 is the fist; kills drop ammo.`;
/** The countdown's seconds, REFILL_TICKS / TICK_HZ down to 1. */
const SECONDS = Array.from({ length: REFILL_TICKS / TICK_HZ }, (_, i) => REFILL_TICKS / TICK_HZ - i);
/** The fist's knuckles as the frame text shows them: its art's top row at every size (art/weapons/fist.ts). */
const KNUCKLES = '(_)(_)(_)(_)';
/** Each wait: polled on the page's animation frames, bounded for a loaded machine (the drain and the refill's wait take about 5 s each). */
const WAIT = Object.freeze({ timeout: 30_000, polling: 'raf' as const });

/** What the signal showed, each change in order (its text, or null while hidden), and the texts its status line was given. */
interface SignalLog {
  readonly shown: (string | null)[];
  readonly said: string[];
}

declare global {
  interface Window {
    __prodSignal?: SignalLog;
  }
}

/** Starts logging the signal's changes: one MutationObserver over the signal (its text and hidden attribute), one over its status line. */
function watchSignal(p: ProductionGame): Promise<void> {
  return p.page.evaluate(
    ({ ammo, status }) => {
      const signal = document.getElementById(ammo);
      const line = document.getElementById(status);
      if (signal === null || line === null) throw new Error(`no #${ammo} or #${status}`);
      const log: SignalLog = { shown: [], said: [] };
      Object.defineProperty(window, '__prodSignal', { value: log });
      let last = signal.hidden ? null : signal.textContent;
      new MutationObserver(() => {
        const now = signal.hidden ? null : signal.textContent;
        if (now !== last) log.shown.push((last = now));
      }).observe(signal, { attributes: true, attributeFilter: ['hidden'], childList: true, characterData: true, subtree: true });
      new MutationObserver((records) => {
        for (const r of records) if (r.type === 'childList' && r.addedNodes.length > 0) log.said.push([...r.addedNodes].map((n) => n.textContent ?? '').join(''));
      }).observe(line, { childList: true, characterData: true, subtree: true });
    },
    { ammo: AMMO_ID, status: AMMO_STATUS_ID },
  );
}

/** The signal's log so far. */
async function signalLog(p: ProductionGame): Promise<SignalLog> {
  const log = await p.page.evaluate(() => window.__prodSignal ?? null);
  if (log === null) throw new Error('watchSignal() first');
  return log;
}

/** Runs `wait`, a page.waitForFunction with WAIT's options; on its timeout, fails naming `what` and what the signal showed. */
async function until(p: ProductionGame, what: string, wait: (o: typeof WAIT) => Promise<unknown>): Promise<void> {
  try {
    await wait(WAIT);
  } catch (err) {
    const log = await p.page.evaluate(() => window.__prodSignal ?? null);
    throw new Error(`${what}: not within ${WAIT.timeout} ms (${err instanceof Error ? (err.message.split('\n')[0] ?? '') : String(err)}); the signal showed ${JSON.stringify(log?.shown ?? null)}`);
  }
}

/** Element `id`'s text, the corner of #view its box's centre is in, and whether #view holds its box; null when it is missing or hidden. */
function placed(p: ProductionGame, id: string): Promise<{ text: string; corner: string; inside: boolean } | null> {
  return p.page.evaluate((id) => {
    const e = document.getElementById(id);
    const r = e?.getClientRects()[0];
    const v = document.getElementById('view')?.getBoundingClientRect();
    if (e === null || e.hidden || r === undefined || v === undefined) return null;
    const x = (r.left + r.right) / 2;
    const y = (r.top + r.bottom) / 2;
    return {
      text: e.textContent ?? '',
      corner: `${y > (v.top + v.bottom) / 2 ? 'bottom' : 'top'} ${x < (v.left + v.right) / 2 ? 'left' : 'right'}`,
      inside: r.left >= v.left && r.right <= v.right && r.top >= v.top && r.bottom <= v.bottom,
    };
  }, id);
}

/** Shift+C: the frame on screen as copy as text writes it (one line a grid row), once the write is in. */
async function copied(p: ProductionGame): Promise<string> {
  const n = (await p.writes()).length;
  await p.press('Shift+KeyC');
  await p.page.waitForFunction((n) => (window.__e2e?.writes.length ?? 0) > n, n, WAIT);
  return (await p.writes()).at(-1) ?? '';
}

/** A frame text's grid, and the rows that show the fist's knuckles centred under the aim (columns (cols − 12) >> 1 on). */
function knuckles(text: string): { readonly cols: number; readonly rows: number; readonly at: readonly number[] } {
  const lines = text.split('\n');
  const cols = lines[0]?.length ?? 0;
  const c = (cols - KNUCKLES.length) >> 1;
  return { cols, rows: lines.length, at: lines.flatMap((line, r) => (line.slice(c, c + KNUCKLES.length) === KNUCKLES ? [r] : [])) };
}

/** Copies the frame, a frame of the page's apart, until `want` holds for the rows its knuckles show on; that copy. */
async function copyUntil(p: ProductionGame, want: (at: readonly number[]) => boolean, what: string): Promise<string> {
  const t0 = performance.now();
  for (;;) {
    const text = await copied(p);
    const { at } = knuckles(text);
    if (want(at)) return text;
    if (performance.now() - t0 > WAIT.timeout) throw new Error(`${what}: not within ${WAIT.timeout} ms; the last frame's knuckles on rows [${at.join(', ')}]:\n${text}`);
    await framesPass(p, 1, 0);
  }
}

describe('the production build: no dev tools, its own rAF loop', () => {
  const browser = useBrowser();

  it("Start: KILLS 0 at the bottom left, no signal; Shift+I, then Space held: LOW AMMO, then OUT OF AMMO counting down to the refill's LOW AMMO; 3, then Space: the fist drawn, striking, no page error; the strip names 3 fist", async () => {
    const p = await browser.openProduction();
    expect(await p.page.evaluate(() => window.__glyph === undefined), 'no agent hook, though the URL asks for one').toBe(true);

    await p.press('Enter');
    await until(p, 'Enter: the start dialog closes', (o) =>
      p.page.waitForFunction(
        (id) => {
          const d = document.getElementById(id);
          return d !== null && getComputedStyle(d).display === 'none';
        },
        DIALOG_ID,
        o,
      ),
    );
    expect(await placed(p, KILLS_ID), 'the kill counter').toEqual({ text: 'KILLS 0', corner: 'bottom left', inside: true });
    expect(await placed(p, AMMO_ID), 'no signal at the starting rounds').toBeNull();

    await p.press('Shift+KeyI');
    await until(p, 'Shift+I: the IMMORTAL label', (o) =>
      p.page.waitForFunction(
        ({ id, label }) => {
          const e = document.getElementById(id);
          return e !== null && !e.hidden && (e.textContent ?? '').split('\n')[0] === label;
        },
        { id: IMMORTAL_ID, label: IMMORTAL_LABEL },
        o,
      ),
    );

    // The drain, with Space held to the last round; then the refill's wait.
    await watchSignal(p);
    await p.down('Space');
    const out = outText(SECONDS[0] ?? 0);
    await until(p, 'Space held: OUT OF AMMO', (o) => p.page.waitForFunction((out) => window.__prodSignal?.shown.includes(out) === true, out, o));
    await p.up('Space');
    expect(await placed(p, AMMO_ID), 'the signal').toMatchObject({ corner: 'bottom right', inside: true });
    await until(p, "the refill's LOW AMMO", (o) =>
      p.page.waitForFunction(
        ({ out, low }) => {
          const s = window.__prodSignal?.shown ?? [];
          return s.at(-1) === low && s.includes(out);
        },
        { out, low: LOW_TEXT },
        o,
      ),
    );
    const log = await signalLog(p);
    expect(log.shown, "LOW AMMO, OUT OF AMMO counting down a second at a time, the refill's LOW AMMO: never hidden").toEqual([LOW_TEXT, ...SECONDS.map(outText), LOW_TEXT]);
    expect(log.said, 'the status line: the low, then the first out, once each').toEqual([SAYS_LOW, SAYS_OUT]);

    // The fist.
    const rifle = knuckles(await copied(p));
    expect(rifle.at, 'the rifle in hand: no knuckles').toEqual([]);
    const top = rifle.rows - pieceOn(rifle, 3).p.h;
    await p.press('Digit3');
    const rest = knuckles(await copyUntil(p, (at) => at.length > 0, '3: the fist'));
    expect(rest.at, "3: the fist at rest, its knuckles one row below its footprint's top").toEqual([top + 1]);
    await p.down('Space');
    await copyUntil(p, (at) => at.length === 1 && at[0] === top, "Space held: the blow, the knuckles at the footprint's top");
    await p.up('Space');
    expect(await placed(p, AMMO_ID), 'the signal after the strike').toMatchObject({ text: LOW_TEXT });
    expect(p.pageErrors(), 'no page error').toEqual([]);

    const strip = await p.page.evaluate(() =>
      [...document.querySelectorAll('#legend li[data-group="player"]')].map((li) => ({ text: li.textContent ?? '', keys: [...li.querySelectorAll('kbd')].map((k) => k.textContent ?? '') })),
    );
    expect(strip.find((i) => i.text.endsWith(' fist')), 'the strip: 3 fist').toEqual({ text: '3 fist', keys: ['3'] });
    expect(strip.find((i) => i.text.endsWith(' weapon')), 'the strip: 1/2 weapon').toEqual({ text: '1/2 weapon', keys: ['1', '2'] });
  }, 120_000);
});
