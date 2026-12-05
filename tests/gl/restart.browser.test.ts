// The dead card on the page's own loop (R22, at the user's request: the player
// dies and the card says so), in Chromium and WebKit: main.ts with ?agent=1 and
// no lockstep, so its frame() runs the ticks from Start, as in play. The
// page's Session is stepped to 3 ticks before the idle death (tick 683 on
// typesetter-test at seed 0) behind the start dialog, so the loop's own idle
// ticks reach it in a frame or two.
//
// - The check at the end of frame(), after lockstep's return, opens the dialog
//   in 'dead' on the frame of the death: on tick 683 to 685 (a frame runs at
//   most MAX_TICKS_PER_FRAME ticks), with Pause.user set, the button focused
//   and its words in order, and no tick runs while it is up. The top line
//   reads HP 0 AR 0 AM 50 W1 K--- (the health is -4). The frame under the
//   card is checked against a twin, and through Shift+C, in
//   tests/e2e/restart.e2e.test.ts.
// - Space (the fire key) and Escape do nothing there, and a window blur
//   leaves it up.
// - Play again (Enter): a new Session (main.ts restart(), as boot makes one)
//   at the page's layout, options and degrade step, running at once with no
//   start dialog: its sim hash at its tick is a fresh twin's on idle ticks,
//   KILLS 0 and HP 100 AR 0 AM 50 W1 K---, the mask 0, and its ticks run on.

import levelText from '../../levels/typesetter-test.txt?raw';
import { beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { DEV_FORMATS } from '../../src/core/dev-formats.ts';
import { DIALOG_TEXT } from '../../src/core/input/dialog.ts';
import { killsText, lineText } from '../../src/core/input/status.ts';
import { createSession } from '../../src/core/session.ts';
import { IDLE_INTENT } from '../../src/core/sim/input.ts';
import { Pause } from '../../src/core/sim/pause.ts';
import { MAX_TICKS_PER_FRAME, PLAYER_MAX_HEALTH, PLAYER_START_AMMO } from '../../src/core/tuning.ts';
import type { GlyphHook } from '../../src/web/agent-hook.ts';
import { DIALOG_ID } from '../../src/web/ui/dialog.ts';
import { HEALTH_ID, KILLS_ID } from '../../src/web/ui/status.ts';
import { mountPage } from './page.ts';

/** The tick the idle player dies on, on typesetter-test at seed 0. */
const DEATH_TICK = 683;

/** Resolves when `cond` holds, polling every 5 ms; rejects after 8 s. */
async function until(cond: () => boolean, what: string): Promise<void> {
  const t0 = performance.now();
  while (!cond()) {
    if (performance.now() - t0 > 8000) throw new Error(`${what}: not within 8 s`);
    await new Promise((r) => setTimeout(r, 5));
  }
}
const hook = (): GlyphHook => {
  const g = window.__glyph;
  if (g === undefined) throw new Error('no window.__glyph');
  return g;
};
const box = (): HTMLElement => {
  const el = document.getElementById(DIALOG_ID);
  if (el === null) throw new Error('no dialog');
  return el;
};
const hpText = (): string => document.getElementById(HEALTH_ID)?.textContent ?? '';

beforeAll(async () => {
  await mountPage(667, 375);
  // main.ts reads the query once, at boot: ?agent=1 alone, so its own loop runs the ticks.
  const url = location.href;
  history.replaceState(history.state, '', `?agent=1&${location.search.slice(1)}`);
  try {
    await import('../../src/web/main.ts');
  } finally {
    history.replaceState(history.state, '', url);
  }
  await until(() => window.__glyph?.session != null, 'the Session');
});

describe('the dead card on the real loop (?agent=1, no lockstep)', () => {
  it(`opens in dead on the frame of the death (tick ${DEATH_TICK} to ${DEATH_TICK + MAX_TICKS_PER_FRAME - 1}), with Pause.user set and its words in order; HP 0 AR 0 AM 50 W1 K---; no tick runs while it is up`, async () => {
    const s = hook().session;
    if (s == null) throw new Error('no Session');
    s.step(Array.from({ length: DEATH_TICK - 3 }, () => IDLE_INTENT), { render: 'last' });
    expect(s.state().player.alive).toBe(true);
    hook().start();
    await until(() => hook().read().dialog === 'dead', 'the dead card');
    const r = hook().read();
    expect(r.mask & Pause.user).toBe(Pause.user);
    expect(r.state?.player).toMatchObject({ alive: false, health: -4 });
    expect(r.tick).toBeGreaterThanOrEqual(DEATH_TICK);
    expect(r.tick).toBeLessThanOrEqual(DEATH_TICK + MAX_TICKS_PER_FRAME - 1);
    const t = DIALOG_TEXT.dead;
    expect([box().querySelector('h2')?.textContent, box().querySelector('#glyph-dialog-text')?.textContent, box().querySelector('#glyph-dialog-prompt')?.textContent, box().querySelector('button')?.textContent]).toEqual([t.title, t.intro.join(''), t.prompt, t.button]);
    expect(document.activeElement).toBe(box().querySelector('button'));
    expect(hpText()).toBe(lineText(0, 0, PLAYER_START_AMMO, 1, 0));
    await new Promise((res) => setTimeout(res, 200));
    expect(hook().read().tick, 'paused: no tick').toBe(r.tick);
  });

  it('Space (the fire key) and Escape leave it up, as does a window blur; nothing latches', async () => {
    const tick = hook().read().tick;
    await userEvent.keyboard('[Space]');
    await userEvent.keyboard('{Escape}');
    window.dispatchEvent(new FocusEvent('blur'));
    expect(hook().read()).toMatchObject({ dialog: 'dead', tick, controls: { keys: [], pressed: 0 } });
  });

  it('Enter plays again: a new Session at the layout, options and degrade step in force, a fresh game, running at once with no start dialog; KILLS 0 and HP 100 AR 0 AM 50 W1 K---', async () => {
    const dead = hook().session;
    if (dead == null) throw new Error('no Session');
    dead.setOptions({ degradeStep: 1 });
    const layout = hook().layout();
    await userEvent.keyboard('{Enter}');
    await until(() => hook().read().dialog === null, 'closed');
    const s = hook().session;
    if (s == null) throw new Error('no Session');
    expect(s, 'a new Session').not.toBe(dead);
    // The tick and the hash in one task, then the twin's at that tick on idle ticks.
    const tick = s.tick;
    const hash = s.simHash();
    expect(tick).toBeLessThan(120);
    expect(s.state().player).toMatchObject({ alive: true, health: 100, armor: 0, immortal: false });
    expect([s.options.degradeStep, hook().layout()], 'the degrade step and the layout kept').toEqual([1, layout]);
    expect([document.getElementById(HEALTH_ID)?.textContent, document.getElementById(KILLS_ID)?.textContent]).toEqual([lineText(PLAYER_MAX_HEALTH, 0, PLAYER_START_AMMO, 1, 0), killsText(0)]);
    if (layout === null) throw new Error('no layout');
    const twin = createSession({ level: levelText, seed: 0, layout, devFormats: DEV_FORMATS });
    twin.step(Array.from({ length: tick }, () => IDLE_INTENT), { render: 'none' });
    expect(hash).toBe(twin.simHash());
    expect(hook().read().mask).toBe(0);
    await until(() => hook().read().tick > tick, 'ticks run after Play again');
  });
});
