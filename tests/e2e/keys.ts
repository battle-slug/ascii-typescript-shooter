// Key scripts for the e2e control tests: real key presses on the built page
// (page.keyboard, Playwright's key names, which are the KeyboardEvent codes the
// controls bind: KeyW, ArrowLeft, Space, Digit2, KeyE, Shift+KeyI, ShiftLeft) and
// frames of the agent's keyboard clock (advance(n, 'keys'): a frame's first tick
// takes the presses latched since the last first tick, later ticks the held
// keys). A step that pins the keyboard's full turn or strafe rate
// (KEY_TURN_BAM_PER_TICK, a whole walk) holds ShiftLeft through its keys
// (holdingShift), as a player does for them; without Shift a turn key's hold
// turns slowTurn's ticks (sim/input.ts keyTurnBam).
//
// A case runs three ways (the first two planned layers), each on a fresh page:
// - as written: the page's sim is the twin's for the intents the keys must give,
//   and the binding's named effect holds;
// - with every key replaced by KeyQ, which no rule binds: the idle twin, and the
//   effect fails there (the effect is the key's, not the clock's or the
//   creatures');
// - under the key-eater for its keys (tests/e2e/page.ts): the binding broken at
//   the DOM, so the positive assertion (the twin and the effect) fails.

import { expect } from 'vitest';
import { IDLE_INTENT, keyTurnBam, type TickIntent } from '../../src/core/sim/input.ts';
import { type Capture, type Game, type Look, type OpenOptions, stateOf } from './page.ts';
import type { SimSummary } from '../../src/core/session.ts';

/** A key script's step: a key down, up or press (Playwright key names), or one frame of `ticks` keyboard ticks. */
export type KeyStep = { readonly kind: 'down' | 'up' | 'press'; readonly key: string } | { readonly kind: 'frame'; readonly ticks: number };

export const down = (key: string): KeyStep => ({ kind: 'down', key });
export const up = (key: string): KeyStep => ({ kind: 'up', key });
export const press = (key: string): KeyStep => ({ kind: 'press', key });
/** One frame of `ticks` keyboard ticks. */
export const frame = (ticks = 1): KeyStep => ({ kind: 'frame', ticks });
/** `n` frames of one tick each, the 60 Hz tier. */
export const frames = (n: number): KeyStep[] => Array.from({ length: n }, () => frame());
/** Keys pressed in order, held for `n` one-tick frames, then released. */
export const hold = (keys: readonly string[], n: number): KeyStep[] => [...keys.map(down), ...frames(n), ...keys.map(up)];
/** The Shift key a step holds for the keyboard's full turn and strafe rates: ShiftLeft (KeyboardEvent.code), Playwright's Shift. */
export const SHIFT = 'ShiftLeft';
/** The steps with ShiftLeft held through them: pressed first and released last, so every key between reports Shift. */
export const holdingShift = (steps: readonly KeyStep[]): KeyStep[] => [down(SHIFT), ...steps, up(SHIFT)];

export const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
export const idle = (n: number): TickIntent[] => Array<TickIntent>(n).fill(IDLE_INTENT);

/**
 * The turn, in BAM (positive; a left turn is its negative), of each of `n` ticks of a turn key's hold without Shift,
 * from the hold's tick `from` on (its first, 1, by default): sim/input.ts keyTurnBam, the fine start, the ramp, then
 * the cruise. A test's expectations come from it, never from the rates' values, so a retune moves no e2e line.
 */
export const slowTurn = (n: number, from = 1): number[] => Array.from({ length: n }, (_, i) => keyTurnBam(from + i, false));

/** Each frame's step of the player, [dx, dy], from the state before it (`s0` before the first). */
export const moves = (looks: readonly Look[], s0: SimSummary): [number, number][] =>
  looks.map((v, i) => {
    const p = (i === 0 ? s0 : stateOf(looks[i - 1] as Look)).player;
    const s = stateOf(v).player;
    return [s.x - p.x, s.y - p.y];
  });

/** The KeyboardEvent code a Playwright key name sends last (Shift+KeyI sends KeyI with Shift down). */
export const codeOf = (key: string): string => key.split('+').at(-1) ?? key;
/** The codes a script presses. */
export const codesOf = (steps: readonly KeyStep[]): string[] => [...new Set(steps.flatMap((s) => (s.kind === 'frame' ? [] : [codeOf(s.key)])))];
/** The script with every key replaced by KeyQ (no modifier): no rule binds it. */
export const withQ = (steps: readonly KeyStep[]): KeyStep[] => steps.map((s) => (s.kind === 'frame' ? s : { ...s, key: 'KeyQ' }));

/** What a script run gives: the look after each frame, and a capture after each frame asked for. */
export interface KeyRun {
  readonly looks: readonly Look[];
  readonly captures: readonly Capture[];
}

/** Runs a script on the page; each frame takes its ticks' intents from `want`, in order. Captures the frames whose indices `capture` lists. */
export async function runKeys(g: Game, steps: readonly KeyStep[], want: readonly TickIntent[], capture: readonly number[] = []): Promise<KeyRun> {
  const looks: Look[] = [];
  const captures: Capture[] = [];
  let at = 0;
  for (const s of steps) {
    if (s.kind === 'frame') {
      looks.push(await g.advanceKeys(...want.slice(at, at + s.ticks)));
      at += s.ticks;
      if (capture.includes(looks.length - 1)) captures.push(await g.capture());
    } else if (s.kind === 'down') await g.down(s.key);
    else if (s.kind === 'up') await g.up(s.key);
    else await g.press(s.key);
  }
  expect(at, 'the script runs exactly the ticks it wants').toBe(want.length);
  return { looks, captures };
}

/** A control case: setup (agent intents, after Start), the key script, the intents its keys must give, and its named effect. */
export interface ControlCase {
  readonly name: string;
  /** Ticks run before the keys, through advance(n, intent): a run each. */
  readonly setup?: readonly (readonly [number, TickIntent])[];
  readonly steps: readonly KeyStep[];
  readonly want: readonly TickIntent[];
  /** The binding's effect: the looks after each frame, the state before the keys. It must fail on the idle run. */
  readonly effect: (looks: readonly Look[], s0: SimSummary) => void;
  /** The frames (indices into the looks) whose frame is the twin's too: the text, the planes and the overlay. */
  readonly frames?: readonly number[];
}

/** Starts the game (Enter on the focused Start button), runs the setup, and returns the state before the keys. */
export async function startAndSetup(g: Game, setup: ControlCase['setup'] = []): Promise<SimSummary> {
  await g.press('Enter');
  await g.expectDialog(null);
  for (const [n, i] of setup) expect(await g.advance(n, i), 'the setup runs').toBe(n);
  return stateOf(await g.look('before the keys'));
}

/** The case's positive assertion: the twin for `want` (its frames too, where asked), then its effect. */
async function positive(g: Game, c: ControlCase, run: KeyRun, s0: SimSummary): Promise<void> {
  await g.expectTwin(c.name);
  g.expectCaptures(run.captures, c.name);
  c.effect(run.looks, s0);
}

type Open = (o?: OpenOptions) => Promise<Game>;

/** As written: the twin and the effect hold. */
export async function runCase(open: Open, c: ControlCase): Promise<void> {
  const g = await open();
  const s0 = await startAndSetup(g, c.setup);
  const run = await runKeys(g, c.steps, c.want, c.frames);
  expect(run.captures, 'every frame asked for is captured').toHaveLength(c.frames?.length ?? 0);
  await positive(g, c, run, s0);
}

/** With KeyQ for every key: the idle twin, and the effect fails. */
export async function runCaseWithQ(open: Open, c: ControlCase): Promise<void> {
  const g = await open();
  const s0 = await startAndSetup(g, c.setup);
  const run = await runKeys(g, withQ(c.steps), idle(c.want.length), c.frames);
  await g.expectTwin(`${c.name}, KeyQ: the idle twin`);
  g.expectCaptures(run.captures, `${c.name}, KeyQ: the idle twin's frames`);
  expect(() => c.effect(run.looks, s0), `${c.name}, KeyQ: the effect is the keys'`).toThrow();
}

/** Under the key-eater for its keys: the positive assertion fails. */
export async function runCaseEaten(open: Open, c: ControlCase): Promise<void> {
  const g = await open({ eat: codesOf(c.steps) });
  const s0 = await startAndSetup(g, c.setup);
  const run = await runKeys(g, c.steps, c.want, c.frames);
  let failed: unknown = null;
  try {
    await positive(g, c, run, s0);
  } catch (err) {
    failed = err;
  }
  expect(failed, `${c.name}, its keys eaten (${codesOf(c.steps).join(', ')}): the positive assertion fails`).not.toBeNull();
}
