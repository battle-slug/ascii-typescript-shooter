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
//   the top line reads HP 0 AR 0 AM 50 W1 K---; the frame on screen is the
//   twin's at that tick, and Shift+C copies it. Space (the fire key) and
//   Escape do nothing.
// - Play again: Enter starts a new game at once, with no start dialog: the
//   new Session's sim hash at its tick is a fresh twin's on idle ticks, every
//   door shut again (state().movers: the mech-room door open before), KILLS 0
//   and HP 100 AR 0 AM 50 W1 K---, the degrade step set before the death kept.
//   Then, paused (Esc), the new game is restored to tick 0 (a Node twin's
//   snapshot) and stepped through crowd-alert's first 33 ticks, a kill on tick
//   32, and idle ticks to 3 before the death the twin finds (tick 1366), at
//   degrade step 2 (the snapshot's is 0); resumed, the card opens with KILLS 1,
//   and a click on Play again starts a new game: KILLS 0,
//   HP 100 AR 0 AM 50 W1 K---, step 2 kept, the fresh twin's sim hash.
// - In lockstep (an agent's clock) the death opens no card: after the idle
//   death on tick 683 the page's own frames run on (three animation frames,
//   waited for in the page, so the check is not left to timing), the dialog
//   stays closed, and Escape pauses as before.
// The controls are tools/e2e-mutants.ts's death-card mutants.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/core/dev-formats.ts';
import { DIALOG_TEXT } from '../../src/core/input/dialog.ts';
import { killsText, lineText } from '../../src/core/input/status.ts';
import { expandReplay, parseReplay } from '../../src/core/replay/format.ts';
import type { Session } from '../../src/core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { Pause } from '../../src/core/sim/pause.ts';
import { MAX_TICKS_PER_FRAME, PLAYER_MAX_HEALTH, PLAYER_START_AMMO } from '../../src/core/tuning.ts';
import { DIALOG_ID } from '../../src/web/ui/dialog.ts';
import { HEALTH_ID, KILLS_ID } from '../../src/web/ui/status.ts';
import { startAndSetup } from './keys.ts';
import { LEVEL, useBrowser, type Game } from './page.ts';

/** The top line of a dead idle player (no shot fired, the rifle, no key), and of a new game. */
const DEAD_LINE = lineText(0, 0, PLAYER_START_AMMO, 1, 0);
const NEW_LINE = lineText(PLAYER_MAX_HEALTH, 0, PLAYER_START_AMMO, 1, 0);

/** The tick an idle player dies on from the start, on typesetter-test at seed 0. */
const IDLE_DEATH = 683;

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

/** crowd-alert's first 33 ticks: at seed 0 the rifle kills a creature on tick 32. */
function killOne(): TickIntent[] {
  const parsed = parseReplay(readFileSync(new URL('../replays/crowd-alert.replay.txt', import.meta.url), 'utf8'));
  if (!parsed.ok) throw new Error(parsed.reason);
  return expandReplay(parsed.replay).slice(0, 33);
}
const KILL = killOne();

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

/** The new game after Play again, in one read: its tick and sim hash, the movers' phases, the pause mask, the degrade step, the counters. */
async function newGame(g: Game): Promise<{ tick: number; sim: number; movers: string[]; mask: number; step: number; alive: boolean; hp: string; kills: string }> {
  return g.page.evaluate(
    ({ hpId, killsId }) => {
      const h = window.__glyph;
      const s = h?.session;
      if (h === undefined || s === null || s === undefined) throw new Error('no Session');
      const r = h.read();
      return {
        tick: s.tick,
        sim: s.simHash(),
        movers: (r.state?.movers ?? []).map((m) => m.phase),
        mask: r.mask,
        step: s.options.degradeStep,
        alive: r.state?.player.alive ?? false,
        hp: document.getElementById(hpId)?.textContent ?? '',
        kills: document.getElementById(killsId)?.textContent ?? '',
      };
    },
    { hpId: HEALTH_ID, killsId: KILLS_ID },
  );
}

/** A fresh game's sim hash at `tick` on idle ticks. */
function freshHash(g: Game, tick: number): number {
  const t = createSession({ level: LEVEL, seed: 0, layout: g.layout });
  t.step(Array.from({ length: tick }, () => IDLE_INTENT), { render: 'none' });
  return t.simHash();
}

describe('the dead card on the built page, its own loop and real keys', () => {
  const browser = useBrowser();

  it("the death opens the card on its frame: You died, the line, the prompt and Play again, focused; HP 0 AR 0 AM 50 W1 K---; the frame the twin's, which Shift+C copies; Space and Escape do nothing", async () => {
    const g = await browser.open({ lockstep: false });
    const death = await deathTick(g);
    expect(death, 'after E at the mech-room door, the idle player dies on tick 466').toBe(466);
    await toTheBrink(g, death);
    expect((await g.read()).tick).toBe(death - 3);
    await g.press('Enter');
    await expect.poll(async () => (await g.read()).dialog, { ...WAIT, message: 'the dead card opens' }).toBe('dead');
    const c = await card(g);
    const t = DIALOG_TEXT.dead;
    expect(c).toMatchObject({ dialog: 'dead', mask: Pause.user, title: t.title, line: t.intro.join(''), prompt: t.prompt, button: t.button, focused: true, hp: DEAD_LINE });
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

  it("Play again: Enter starts a new game at once, the fresh twin's at its tick, every door shut, KILLS 0 and HP 100 AR 0 AM 50 W1 K---, the degrade step kept; idle, the player dies again, and a click on Play again does the same", async () => {
    const g = await browser.open({ lockstep: false });
    const death = await deathTick(g);
    await toTheBrink(g, death);
    await g.page.evaluate(() => window.__glyph?.session?.setOptions({ degradeStep: 1 }));
    await g.press('Enter');
    await expect.poll(async () => (await g.read()).dialog, { ...WAIT, message: 'the dead card opens' }).toBe('dead');
    const dead = await newGame(g);
    expect(dead, 'dead, the mech-room door open, the degrade step 1').toMatchObject({ alive: false, step: 1, hp: DEAD_LINE });
    expect(dead.movers, 'the mech-room door open').toContain('open');

    await g.press('Enter');
    await expect.poll(async () => (await g.read()).dialog, { ...WAIT, message: 'Enter plays again' }).toBeNull();
    const again = await newGame(g);
    expect(again.tick, 'a new game').toBeLessThan(dead.tick);
    expect(again, 'alive, KILLS 0 and HP 100 AR 0 AM 50 W1 K---, the degrade step kept, no pause').toMatchObject({ alive: true, step: dead.step, hp: NEW_LINE, kills: killsText(0), mask: 0 });
    expect(again.movers.every((m) => m === 'rest'), `every door shut again: ${again.movers.join(', ')}`).toBe(true);
    expect(again.sim, "the fresh twin's sim hash at its tick").toBe(freshHash(g, again.tick));
    await expect.poll(async () => (await g.read()).tick, { ...WAIT, message: 'the new game runs' }).toBeGreaterThan(again.tick);

    // Paused, the new game goes back to tick 0 (a twin's snapshot), then a kill and idle ticks to 3 before the death.
    await g.press('Escape');
    await expect.poll(async () => (await g.read()).dialog, { ...WAIT, message: 'Escape pauses the new game' }).toBe('paused');
    const twin = createSession({ level: LEVEL, seed: 0, layout: g.layout });
    const zero = Array.from(twin.snapshot());
    twin.step(KILL, { render: 'none' });
    expect(twin.kills, 'crowd-alert kills on tick 32').toBe(1);
    while (twin.state().player.alive && twin.tick < 4000) twin.step(IDLE_INTENT, { render: 'none' });
    expect(twin.tick, 'then, idle, the player dies on tick 1366').toBe(1366);
    const { armor, ammo, weapon, keys } = twin.state().player;
    const route = [...KILL, ...Array.from({ length: twin.tick - 3 - KILL.length }, () => IDLE_INTENT)];
    await g.page.evaluate(
      ({ zero, route }) => {
        const s = window.__glyph?.session;
        if (s === null || s === undefined) throw new Error('no Session');
        s.restore(Uint8Array.from(zero));
        s.step(route, { render: 'last' });
        // The snapshot's degrade step is 0: step 2 now, for Play again to keep.
        s.setOptions({ degradeStep: 2 });
      },
      { zero, route },
    );
    await g.press('Escape');
    await expect.poll(async () => (await g.read()).dialog, { ...WAIT, message: 'the second death opens the card' }).toBe('dead');
    expect(await newGame(g), 'dead, one kill, degrade step 2').toMatchObject({ alive: false, kills: killsText(1), hp: lineText(0, armor, ammo, weapon, keys), step: 2 });
    await g.page.click(`#${DIALOG_ID} button`);
    await expect.poll(async () => (await g.read()).dialog, { ...WAIT, message: 'a click plays again' }).toBeNull();
    const third = await newGame(g);
    expect(third, 'alive, KILLS 0 and HP 100 AR 0 AM 50 W1 K---, degrade step 2 kept').toMatchObject({ alive: true, step: 2, hp: NEW_LINE, kills: killsText(0), mask: 0 });
    expect(third.tick).toBeLessThan(120);
    expect(third.sim, "the fresh twin's sim hash at its tick").toBe(freshHash(g, third.tick));
  });
  it("in lockstep the death opens no card: the page's frames run on after it, the dialog stays closed, and Escape pauses as before", async () => {
    const g = await browser.open();
    await startAndSetup(g);
    expect(await g.advance(IDLE_DEATH)).toBe(IDLE_DEATH);
    expect((await g.read()).state?.player.alive, 'dead').toBe(false);
    await g.page.evaluate(
      () =>
        new Promise<void>((done) => {
          let n = 0;
          const f = (): void => {
            n += 1;
            if (n >= 3) done();
            else requestAnimationFrame(f);
          };
          requestAnimationFrame(f);
        }),
    );
    expect(await g.read(), 'no card in lockstep').toMatchObject({ dialog: null, mask: 0, tick: IDLE_DEATH });
    await g.press('Escape');
    await g.expectDialog('paused');
  });
});
