// window.__glyph's read() and clock.advance(n, 'keys') on the real page
// (src/web/agent-hook.ts, wired in src/web/main.ts), in Chromium and WebKit:
// main.ts booted with ?agent=1&lockstep=1&record=1 on index.html's own style
// and #shell (tests/gl/page.ts). main.ts boots when it is imported, once per
// test file, and the tests run in order on the one boot. The keys are real
// presses (userEvent); the page's sim is checked against a twin Session on the
// page's level and seed 0, stepped with the intents the keys must give.
//
// - read() is the page's state: the tick, the pause mask and one flag per
//   reason, the dialog's state, the keyboard's queued input (the held keys and
//   their buttons, the latched edges, the weapon and the immortal toggle) and
//   session.state(). Each call gives a fresh, JSON-safe object; reading never
//   steps or renders, before Start and mid-game with keys held and latched
//   alike, and changing what it gave changes nothing.
// - advance(n, 'keys') takes each tick's intent from the keyboard, through
//   frame()'s own keyboard tick: the call's first tick takes the latched
//   edges, the weapon and the toggle, later ticks the held keys only, so a tap
//   between two calls is one tick of each, and advance(1, 'keys') is one 60 Hz
//   frame. advance(n) and advance(n, intent) never take the keyboard: what it
//   queued waits for the next 'keys' call. Both forms return 0 while paused,
//   and the resume drops whatever was queued. A tick that pins the keyboard's
//   full turn or strafe (KEY_TURN_BAM_PER_TICK, a whole walk) has Shift held;
//   without it the turn starts fine (keyTurnBam) and the strafe is
//   KEY_STRAFE_SLOW of a walk, Shift pressed or released mid-hold changes the
//   rate and not the hold, and read().controls carries Fast in held while
//   Shift is down, never in pressed or keys.
// - ?record=1 records those ticks as it records the agent's: the replay text,
//   run at seed 0, ends on the page's simHash.

import { beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import levelText from '../../levels/typesetter-test.txt?raw';
import { createSession } from '../../src/core/dev-formats.ts';
import { parseReplay } from '../../src/core/replay/format.ts';
import type { Session } from '../../src/core/session.ts';
import { Button, IDLE_INTENT, keyTurnBam, type TickIntent } from '../../src/core/sim/input.ts';
import { Pause } from '../../src/core/sim/pause.ts';
import { KEY_STRAFE_SLOW, KEY_TURN_BAM_PER_TICK as K } from '../../src/core/tuning.ts';
import type { AgentRead, GlyphHook } from '../../src/web/agent-hook.ts';
import { REPLAY_UI_ID } from '../../src/web/replay-ui.ts';
import { COPY_FALLBACK_ID } from '../../src/web/ui/copy.ts';
import { mountPage } from './page.ts';

/** The run's params, as main.ts reads them (dev and preview builds; the browser tests are dev builds). */
const QUERY = 'agent=1&lockstep=1&record=1';

const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const IDLE = IDLE_INTENT;
const W = intent({ move: 1 });
const D = intent({ strafe: 1 });
const TURN = intent({ turnBam: K });
/** Nothing queued (createPendingInput, no key held). */
const NOTHING: AgentRead['controls'] = { keys: [], held: 0, pressed: 0, weapon: 0, immortal: 0 };
/** No pause reason set. */
const PLAYING: AgentRead['pause'] = { user: false, modal: false, hidden: false, ctxLost: false };

/** Every tick the page ran, as the intent the test gave or the keys must give: the twin steps them all. */
const ran: TickIntent[] = [];

const hook = (): GlyphHook => {
  const g = window.__glyph;
  if (g === undefined) throw new Error('no window.__glyph');
  return g;
};
const live = (): Session => {
  const s = hook().session;
  if (s === null) throw new Error('no Session');
  return s;
};

/** Resolves when `cond` holds, polling each task; rejects after 5 s. */
async function until(cond: () => boolean, what: string): Promise<void> {
  const t0 = performance.now();
  while (!cond()) {
    if (performance.now() - t0 > 5000) throw new Error(`${what}: not within 5 s`);
    await new Promise((r) => setTimeout(r, 0));
  }
}
/** Resolves in the task after `type` fires on `target` (a restore must wait for the loss event's dispatch to end). */
const after = (target: EventTarget, type: string): Promise<void> => new Promise((resolve) => target.addEventListener(type, () => setTimeout(resolve, 0), { once: true }));

/** A Session on the page's level and seed, stepped through every tick the page ran (the sim is layout-independent). */
function twin(): Session {
  const s = createSession({ level: levelText, seed: 0, layout: 'pixel4a-landscape' });
  s.step(ran, { render: 'none' });
  return s;
}
/** The page's sim is the twin's: the summary read() gives, and the sim hash. */
function expectTwin(what: string): void {
  const t = twin();
  expect(hook().read().state, what).toEqual(t.state());
  expect(live().simHash(), what).toBe(t.simHash());
}
/** advance(want.length, form), which must run every tick; the twin takes `want` for them. */
function advance(form: TickIntent | 'keys' | undefined, ...want: TickIntent[]): void {
  const g = hook();
  expect(form === undefined ? g.clock.advance(want.length) : g.clock.advance(want.length, form), 'every tick ran').toBe(want.length);
  ran.push(...want);
}
/** What reading must leave alone: the tick, the sim, the typesets, the frame's cells and its overlay. */
const untouched = (): unknown => {
  const s = live();
  return { tick: s.tick, sim: s.simHash(), typesets: s.typesets, planes: s.planeHashes(), overlay: [...s.overlay.gpu], text: hook().frameText() };
};

beforeAll(async () => {
  await mountPage(667, 375);
  // main.ts reads the query once, at boot, from its first 256 characters: the run's params go first, and the frame's URL comes back after.
  const url = location.href;
  history.replaceState(history.state, '', `?${QUERY}&${location.search.slice(1)}`);
  try {
    await import('../../src/web/main.ts');
  } finally {
    history.replaceState(history.state, '', url);
  }
  await until(() => window.__glyph?.session != null, 'the Session');
});

describe('window.__glyph.read()', () => {
  it("before Start: the start dialog, Pause.user alone, tick 0, nothing queued and the Session's state; advance() returns 0 in both forms", () => {
    const g = hook();
    expect(g.read()).toEqual({ tick: 0, mask: Pause.user, pause: { ...PLAYING, user: true }, dialog: 'start', controls: NOTHING, state: live().state() });
    expect(g.clock.advance(1)).toBe(0);
    expect(g.clock.advance(1, 'keys')).toBe(0);
    expect(g.read().tick).toBe(0);
  });

  it('gives a fresh JSON-safe object on each call; reading never steps or renders, and changing what it gave changes nothing', () => {
    const g = hook();
    const before = untouched();
    const a = g.read();
    const b = g.read();
    expect(b).not.toBe(a);
    for (const [x, y] of [[a.pause, b.pause], [a.controls, b.controls], [a.controls.keys, b.controls.keys], [a.state, b.state], [a.state?.player, b.state?.player]] as const) expect(y).not.toBe(x);
    expect(b).toEqual(a);
    expect(JSON.parse(JSON.stringify(a))).toEqual(a);
    for (let i = 0; i < 100; i++) g.read();
    (a.controls.keys as string[]).push('KeyW');
    (a.pause as { user: boolean }).user = false;
    const p = a.state?.player as { x: number } | undefined;
    if (p !== undefined) p.x = 99;
    expect(g.read(), 'what it gave is a copy').toEqual(b);
    expect(untouched(), 'nothing stepped or rendered').toEqual(before);
  });

  it("after Start: no dialog and the mask 0; advance(1, 'keys') with no key is an idle tick", () => {
    const g = hook();
    g.start();
    expect(g.read()).toMatchObject({ tick: 0, mask: 0, pause: PLAYING, dialog: null, controls: NOTHING });
    advance('keys', IDLE);
    expect(g.read().tick).toBe(1);
    expectTwin('one idle tick');
  });

  it("read().controls is the keyboard's queue: the held keys in press order and their buttons, the latched edges, the weapon and the toggle; a keyup keeps its edge", async () => {
    const g = hook();
    await userEvent.keyboard('{w>}{ArrowLeft>}');
    expect(g.read().controls).toEqual({ keys: ['KeyW', 'ArrowLeft'], held: Button.Forward | Button.TurnLeft, pressed: Button.Forward | Button.TurnLeft, weapon: 0, immortal: 0 });
    await userEvent.keyboard('[Space]2{Shift>}I{/Shift}');
    expect(g.read().controls).toEqual({ keys: ['KeyW', 'ArrowLeft'], held: Button.Forward | Button.TurnLeft, pressed: Button.Forward | Button.TurnLeft | Button.Fire, weapon: 2, immortal: 1 });
    // Mid-game (the mask 0), with keys held and latched: reading steps, renders and takes nothing, as before Start.
    expect(g.read().mask, 'playing').toBe(0);
    const before = untouched();
    const queued = g.read().controls;
    for (let i = 0; i < 100; i++) g.read();
    expect(untouched(), 'mid-game: nothing stepped or rendered').toEqual(before);
    expect(g.read().controls, 'mid-game: the queue is as it was').toEqual(queued);
    await userEvent.keyboard('{/w}{/ArrowLeft}');
    expect(g.read().controls, 'released: the edges stay latched').toEqual({ keys: [], held: 0, pressed: Button.Forward | Button.TurnLeft | Button.Fire, weapon: 2, immortal: 1 });
    expect(g.read().tick, 'nothing ran').toBe(1);
  });
});

describe("window.__glyph.clock.advance(n, 'keys')", () => {
  it("takes it all on its first tick, one 60 Hz frame, with Shift held: the turn (the keyboard's full rate), then the step, the launcher selected and fired, immortal mode on", async () => {
    const g = hook();
    // The latched presses the test before queued: Shift held across the tick that takes them.
    await userEvent.keyboard('{Shift>}');
    advance('keys', intent({ move: 1, turnBam: -K, fire: 1, weapon: 2, toggleImmortal: 1 }));
    await userEvent.keyboard('{/Shift}');
    const r = g.read();
    expect(r.controls, 'the tick took the queue').toEqual(NOTHING);
    expect(r.state?.player).toMatchObject({ weapon: 2, ammo: 45, immortal: true, fireCooldown: 40 });
    expect(r.state?.projectiles.filter((p) => p.fromPlayer)).toHaveLength(1);
    expectTwin('the five keys');
  });

  it("a tap between two calls moves one tick of each, a held key every tick of the call; KeyQ, and a key released after its tick, give idle ticks", async () => {
    const g = hook();
    await userEvent.keyboard('{w}');
    expect(g.read().controls).toEqual({ ...NOTHING, pressed: Button.Forward });
    advance('keys', W, IDLE, IDLE);
    await userEvent.keyboard('{w}');
    advance('keys', W, IDLE, IDLE);
    expectTwin('two taps');
    await userEvent.keyboard('{w>}');
    advance('keys', W, W, W);
    await userEvent.keyboard('{/w}');
    advance('keys', IDLE);
    await userEvent.keyboard('{q}');
    expect(g.read().controls, 'KeyQ is no game key').toEqual(NOTHING);
    advance('keys', IDLE, IDLE);
    expectTwin('held, released, then KeyQ');
  });

  it("advance(n) and advance(n, intent) never take the keyboard: a key held meanwhile reaches the sim at the next advance(n, 'keys')", async () => {
    const g = hook();
    await userEvent.keyboard('{d>}');
    advance(undefined, IDLE, IDLE);
    advance(TURN, TURN);
    expect(g.read().controls, 'still queued').toEqual({ keys: ['KeyD'], held: Button.StrafeRight, pressed: Button.StrafeRight, weapon: 0, immortal: 0 });
    // With Shift held: the keyboard's full strafe, a whole walk.
    await userEvent.keyboard('{Shift>}');
    advance('keys', D, D);
    await userEvent.keyboard('{/Shift}{/d}');
    advance(TURN, TURN);
    advance('keys', IDLE);
    expectTwin('the two forms');
  });

  it("without Shift ArrowLeft turns the fine start, with Shift held KEY_TURN_BAM_PER_TICK, the hold going on through both; read().controls with Shift held: Fast (256) in held, never in pressed or keys; Shift alone is an idle tick; D without Shift strafes KEY_STRAFE_SLOW of a walk", async () => {
    const g = hook();
    const slowLeft = (n: number): TickIntent => intent({ turnBam: -keyTurnBam(n, false) });
    await userEvent.keyboard('{ArrowLeft>}');
    advance('keys', slowLeft(1), slowLeft(2), slowLeft(3));
    await userEvent.keyboard('{Shift>}');
    expect(g.read().controls, 'Shift held with ArrowLeft').toEqual({ keys: ['ArrowLeft'], held: Button.TurnLeft | Button.Fast, pressed: 0, weapon: 0, immortal: 0 });
    expect(Button.TurnLeft | Button.Fast).toBe(272);
    advance('keys', intent({ turnBam: -K }), intent({ turnBam: -K }));
    await userEvent.keyboard('{/Shift}');
    expect(g.read().controls, 'Shift released').toEqual({ keys: ['ArrowLeft'], held: Button.TurnLeft, pressed: 0, weapon: 0, immortal: 0 });
    // The hold went on: its 6th and 7th ticks, at the profile's value for them.
    advance('keys', slowLeft(6), slowLeft(7));
    await userEvent.keyboard('{/ArrowLeft}');
    await userEvent.keyboard('{Shift>}');
    expect(g.read().controls, 'Shift alone').toEqual({ ...NOTHING, held: Button.Fast });
    advance('keys', IDLE);
    await userEvent.keyboard('{/Shift}');
    await userEvent.keyboard('{d>}');
    const slowRight = intent({ strafe: KEY_STRAFE_SLOW });
    advance('keys', slowRight, slowRight);
    await userEvent.keyboard('{/d}');
    advance('keys', IDLE);
    expect(g.read().controls).toEqual(NOTHING);
    expectTwin('the slow turn, Shift mid-hold, Shift alone, the slow strafe');
  });

  it("while the dialog is up (Esc) both forms return 0 and the tick stays: the pause released the held keys and kept their edges, nothing latches, and the resume drops it all", async () => {
    const g = hook();
    await userEvent.keyboard('{w>}[Space]');
    expect(g.read().controls).toEqual({ keys: ['KeyW'], held: Button.Forward, pressed: Button.Forward | Button.Fire, weapon: 0, immortal: 0 });
    await userEvent.keyboard('{Escape}');
    const tick = g.read().tick;
    expect(g.read()).toMatchObject({ tick, mask: Pause.user, pause: { ...PLAYING, user: true }, dialog: 'paused', controls: { ...NOTHING, pressed: Button.Forward | Button.Fire } });
    expect([g.clock.advance(1), g.clock.advance(5, 'keys'), g.clock.advance(1, TURN)]).toEqual([0, 0, 0]);
    await userEvent.keyboard('{/w}{d}2{Shift>}I{/Shift}');
    expect(g.read().controls, 'nothing latched while paused').toEqual({ ...NOTHING, pressed: Button.Forward | Button.Fire });
    expect(g.read().tick).toBe(tick);
    g.start();
    expect(g.read()).toMatchObject({ mask: 0, dialog: null, controls: NOTHING });
    advance('keys', IDLE);
    expectTwin('the resume dropped the queue');
  });

  it('read().pause names every other reason, each alone, and advance returns 0 under it: the copy fallback, a lost context, a hidden page (in lockstep it opens no dialog)', async () => {
    const g = hook();
    const tick = g.read().tick;
    const pausedBy = (bit: number, flag: keyof AgentRead['pause']): void => {
      expect(g.read(), flag).toMatchObject({ tick, mask: bit, pause: { ...PLAYING, [flag]: true }, dialog: null });
      expect([g.clock.advance(1), g.clock.advance(1, 'keys')], flag).toEqual([0, 0]);
    };
    const clip = navigator.clipboard as Clipboard | undefined;
    const reject = (): Promise<void> => Promise.reject(new DOMException('denied', 'NotAllowedError'));
    if (clip === undefined) Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: reject } });
    else Object.defineProperty(clip, 'writeText', { configurable: true, value: reject });
    try {
      await expect(g.copy()).rejects.toThrow('copy failed');
      pausedBy(Pause.modal, 'modal');
    } finally {
      if (clip === undefined) delete (navigator as { clipboard?: unknown }).clipboard;
      else delete (clip as { writeText?: unknown }).writeText;
      document.querySelector<HTMLButtonElement>(`#${COPY_FALLBACK_ID} button`)?.click();
    }
    expect(g.read().mask, 'the fallback closed').toBe(0);
    const canvas = document.querySelector('#stage canvas');
    if (canvas === null) throw new Error('no canvas');
    const lost = after(canvas, 'webglcontextlost');
    g.loseContext();
    await lost;
    pausedBy(Pause.ctxLost, 'ctxLost');
    const restored = after(canvas, 'webglcontextrestored');
    g.restoreContext();
    await restored;
    await until(() => g.read().mask === 0, 'the restore resumes');
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      pausedBy(Pause.hidden, 'hidden');
    } finally {
      delete (document as { hidden?: boolean }).hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    }
    expect(g.read()).toMatchObject({ tick, mask: 0, pause: PLAYING, dialog: null, controls: NOTHING });
    advance('keys', IDLE);
    expectTwin('after the three pauses');
  });

  it("a Shift held through a pause and its resume (Shift+Enter) counts from the next key: nothing while paused, the first tick after the resume idle, then ArrowLeft turns at the full rate", async () => {
    const g = hook();
    await userEvent.keyboard('{Escape}');
    expect(g.read().dialog).toBe('paused');
    await userEvent.keyboard('{Shift>}');
    expect(g.read().controls, 'while paused Shift holds nothing').toEqual(NOTHING);
    await userEvent.keyboard('{Enter}');
    expect(g.read(), 'Shift+Enter resumed; the resume dropped everything').toMatchObject({ mask: 0, dialog: null, controls: NOTHING });
    advance('keys', IDLE);
    await userEvent.keyboard('{ArrowLeft>}');
    expect(g.read().controls, 'the next key reports Shift').toEqual({ keys: ['ArrowLeft'], held: Button.TurnLeft | Button.Fast, pressed: Button.TurnLeft, weapon: 0, immortal: 0 });
    advance('keys', intent({ turnBam: -K }), intent({ turnBam: -K }));
    await userEvent.keyboard('{/ArrowLeft}{/Shift}');
    advance('keys', IDLE);
    expectTwin('Shift held through the pause');
  });

  it("?record=1 records the keyboard's ticks with the agent's, its slow strafe as intent=v4: the replay text is every tick the page ran, and run at seed 0 it ends on the page's simHash", async () => {
    let text = '';
    const capture = (t: string): Promise<void> => {
      text = t;
      return Promise.resolve();
    };
    const clip = navigator.clipboard as Clipboard | undefined;
    if (clip === undefined) Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: capture } });
    else Object.defineProperty(clip, 'writeText', { configurable: true, value: capture });
    try {
      const copy = [...document.querySelectorAll<HTMLButtonElement>(`#${REPLAY_UI_ID} button`)].find((b) => b.textContent === 'copy replay');
      if (copy === undefined) throw new Error('no copy replay button');
      copy.click();
    } finally {
      if (clip === undefined) delete (navigator as { clipboard?: unknown }).clipboard;
      else delete (clip as { writeText?: unknown }).writeText;
    }
    const parsed = parseReplay(text);
    if (!parsed.ok) throw new Error(`line ${parsed.line}: ${parsed.reason}`);
    expect(parsed.replay.header).toMatchObject({ level: 'typesetter-test', seed: 0 });
    expect(text.split('\n')[0], "the keyboard's toggle and slow strafe are recorded: intent=v4").toContain(' intent=v4 ');
    const recorded = parsed.replay.runs.flatMap((r) => Array<TickIntent>(r.count).fill(r.intent));
    expect(recorded).toEqual(ran);
    const s = createSession({ level: levelText, seed: parsed.replay.header.seed, layout: 'pixel4a-landscape' });
    s.step(recorded, { render: 'none' });
    expect(s.simHash()).toBe(live().simHash());
    // Paused again, so no rAF loop runs on after the file.
    await userEvent.keyboard('{Escape}');
    expect(hook().read().dialog).toBe('paused');
  });
});
