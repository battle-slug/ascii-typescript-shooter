// The dead card and Play again on the built page (R22, at the user's request:
// a friend reported "My friend says the game freezes at certain point: the
// enemies don't advance, the player doesn't move." The player had died, and
// nothing said so). No ?lockstep=1: main.ts's own loop runs the ticks from
// Start, as in play, and real keys drive the card. Behind the start dialog the
// page's Session is stepped through door-use's first 186 ticks, E at the
// mech-room door (it opens, and the doors' rule keeps it open), and idle ticks
// to 3 before the death, which a Node twin finds (tick 466); the loop's own
// idle ticks reach it.
//
// - The card: on the frame of the death the dialog opens in 'dead', paused,
//   with You died, the line, the prompt and Play again, the button focused;
//   the HP counter reads HP 0 AR 0; the frame on screen is the twin's at that
//   tick, and Shift+C copies it. Space (the fire key) and Escape do nothing.
//   The controls are tools/e2e-mutants.ts's death-card mutants.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/core/dev-formats.ts';
import { DIALOG_TEXT } from '../../src/core/input/dialog.ts';
import { healthText } from '../../src/core/input/status.ts';
import { parseReplay } from '../../src/core/replay/format.ts';
import type { Session } from '../../src/core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { Pause } from '../../src/core/sim/pause.ts';
import { MAX_TICKS_PER_FRAME } from '../../src/core/tuning.ts';
import { DIALOG_ID } from '../../src/web/ui/dialog.ts';
import { HEALTH_ID, KILLS_ID } from '../../src/web/ui/status.ts';
import { LEVEL, useBrowser, type Game } from './page.ts';

/** How long the page's own loop may take to show a change in read(), given 15 s on a loaded machine. */
const WAIT = Object.freeze({ timeout: 15_000, interval: 20 });

/** door-use's first 186 ticks (the player against the shut mech-room door, facing it), then E: the door opens. */
function openTheDoor(): TickIntent[] {
  const parsed = parseReplay(readFileSync(new URL('../replays/door-use.replay.txt', import.meta.url), 'utf8'));
  if (!parsed.ok) throw new Error(parsed.reason);
  const out: TickIntent[] = [];
  for (const r of parsed.replay.runs) for (let k = 0; k < r.count && out.length < 186; k++) out.push(r.intent);
  return [...out, { ...IDLE_INTENT, use: 1 }];
}
const OPEN = openTheDoor();

/** A twin of the page's game: typesetter-test at seed 0 on the page's layout, with the dev formats and the page's options and degrade step now. */
async function twinOf(g: Game): Promise<Session> {
  const { degradeStep, ...options } = await g.page.evaluate(() => {
    const o = window.__glyph?.session?.options;
    if (o === undefined) throw new Error('no Session');
    return { ...o };
  });
  return createSession({ level: LEVEL, seed: 0, layout: g.layout, options, degradeStep });
}

/** The tick the player dies on after OPEN and idle ticks, found by a twin. */
async function deathTick(g: Game): Promise<number> {
  const t = await twinOf(g);
  t.step(OPEN, { render: 'none' });
  while (t.state().player.alive && t.tick < 4000) t.step(IDLE_INTENT, { render: 'none' });
  return t.tick;
}

/** The card as the page shows it, the HP and kill counters, and the page's state, in one read. */
async function card(g: Game): Promise<{ dialog: string | null; tick: number; mask: number; title: string; line: string; prompt: string; button: string; focused: boolean; hp: string; kills: string }> {
  return g.page.evaluate(
    ({ dialogId, hpId, killsId }) => {
      const box = document.getElementById(dialogId);
      const q = (sel: string): string => box?.querySelector(sel)?.textContent ?? '';
      const r = window.__glyph?.read();
      return {
        dialog: r?.dialog ?? null,
        tick: r?.tick ?? -1,
        mask: r?.mask ?? -1,
        title: q('h2'),
        line: q('#glyph-dialog-text'),
        prompt: q('#glyph-dialog-prompt'),
        button: q('button'),
        focused: document.activeElement === box?.querySelector('button'),
        hp: document.getElementById(hpId)?.textContent ?? '',
        kills: document.getElementById(killsId)?.textContent ?? '',
      };
    },
    { dialogId: DIALOG_ID, hpId: HEALTH_ID, killsId: KILLS_ID },
  );
}

/** Steps the page's Session behind its dialog: OPEN, then idle ticks to 3 before `death`. */
async function toTheBrink(g: Game, death: number): Promise<void> {
  const intents = [...OPEN, ...Array.from({ length: death - 3 - OPEN.length }, () => IDLE_INTENT)];
  await g.page.evaluate((xs) => window.__glyph?.session?.step(xs, { render: 'last' }), intents);
}

describe('the dead card on the built page, its own loop and real keys', () => {
  const browser = useBrowser();

  it("the death opens the card on its frame: You died, the line, the prompt and Play again, focused; HP 0 AR 0; the frame the twin's, which Shift+C copies; Space and Escape do nothing", async () => {
    const g = await browser.open({ lockstep: false });
    const death = await deathTick(g);
    expect(death, 'after E at the mech-room door, the idle player dies on tick 466').toBe(466);
    await toTheBrink(g, death);
    expect((await g.read()).tick).toBe(death - 3);
    await g.press('Enter');
    await expect.poll(async () => (await g.read()).dialog, { ...WAIT, message: 'the dead card opens' }).toBe('dead');
    const c = await card(g);
    const t = DIALOG_TEXT.dead;
    expect(c).toMatchObject({ dialog: 'dead', mask: Pause.user, title: t.title, line: t.intro.join(''), prompt: t.prompt, button: t.button, focused: true, hp: healthText(0, 0) });
    expect(c.tick, 'on the frame of the death').toBeGreaterThanOrEqual(death);
    expect(c.tick).toBeLessThanOrEqual(death + MAX_TICKS_PER_FRAME - 1);
    const twin = await twinOf(g);
    twin.step([...OPEN, ...Array.from({ length: c.tick - OPEN.length }, () => IDLE_INTENT)], { render: 'last' });
    const text = await g.frameText();
    expect(text, "the frame on screen is the twin's at that tick").toBe(twin.frame('text'));
    await g.press('Shift+KeyC');
    await expect.poll(() => g.writes(), { ...WAIT, message: 'Shift+C copies the frame of the death' }).toEqual([text]);
    await g.press('Space');
    await g.press('Escape');
    await g.press('Shift+Space');
    expect(await card(g), 'Space and Escape do nothing').toMatchObject({ dialog: 'dead', tick: c.tick, focused: true });
    expect((await g.read()).controls, 'nothing latched').toMatchObject({ keys: [], pressed: 0 });
  });
});
