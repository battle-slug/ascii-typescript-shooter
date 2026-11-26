// The keyboard's two turn and strafe rates on the built page, with real keys
// (R22's keyboard stand-ins, at the user's request: "Turn and strafe should be
// done slower to be able to aim to the monsters far away, adding shift should
// allow to do it faster"), through main.ts, devices.ts, core/input/controls.ts
// and the agent's keyboard clock (advance(n, 'keys'): one call is one frame of
// n ticks, its first taking the latched presses), and in step 9 through the
// page's own rAF loop. Without Shift a turn key's hold turns the slow profile
// by the ticks it has been held (sim/input.ts keyTurnBam: the fine start, the
// ramp, the cruise) and a strafe key strafes KEY_STRAFE_SLOW of a walk; with
// either Shift key held both are the full rates, KEY_TURN_BAM_PER_TICK and a
// whole walk, as they always were; W and S never change. Every expectation is
// computed from src (keys.ts slowTurn over keyTurnBam, KEY_STRAFE_SLOW,
// PLAYER_WALK_PER_TICK, the legend's table), never a literal, so a retune
// moves no line here; and the page's state is the twin's for the intents the
// keys must give, throughout.
// 1. The key legend strip lists Shift fast right after Left/Right turn, one
//    Shift key box for either Shift key, and the dialog's list is the strip's;
//    the start dialog's intro says to hold Shift.
// 2. Timed turn holds: ArrowLeft for 60 ticks without Shift, then with
//    ShiftLeft, and ArrowRight with ShiftRight; 153 ticks without; a tap
//    between two ticks after that long hold (one fine tick: a new hold starts
//    fine); the fine start's KEY_FINE_TURN_TICKS ticks.
// 3. Shift mid-hold: an 80-tick hold with ShiftLeft over ticks 41 to 60 turns
//    the profile, then the full rate, then the profile's value for the hold's
//    age (Shift never resets the hold).
// 4. Timed strafe holds: D for 10 ticks without Shift, A with ShiftLeft; W+D
//    for 5 ticks without and with Shift, the same forward step.
// 5. Shift is a level: a ShiftLeft tap between two ticks with ArrowLeft held
//    latches nothing, and the next tick turns slow.
// 6. ShiftLeft held through Start (Shift+Enter) turns fast from the next key;
//    Esc with Shift held pauses, Enter resumes with nothing held, and the next
//    key with Shift still held turns fast again.
// 7. A ShiftLeft keyup the page never sees (eaten): Fast stays held until the
//    next key, which reports no Shift and turns slow.
// 8. Shift alone: no turn, no toggle, Fast held and never pressed, no game key
//    held; with ArrowLeft, Fast and TurnLeft held; I with Shift held toggles
//    immortal mode once; Shift up releases Fast.
// 9. The real rAF loop (no lockstep): a timed hold of ArrowLeft turns exactly
//    the profile's sum for the ticks it ran, which only one tick count gives,
//    and with Shift a whole number of full-rate ticks; a timed hold of D
//    strafes a whole number of slow steps, and of A with Shift of walks.
// Controls: KeyQ held in Shift's place turns slow (the slow twin); KeyQ in
// ArrowLeft's place turns nothing (the idle twin); ArrowLeft eaten at the DOM
// turns nothing. And the rule they rest on: Shift's own events eaten whole
// still leave the next key's keydown reporting Shift, which turns fast, so the
// control without Shift is KeyQ, never the eater.

import { describe, expect, it } from 'vitest';
import { FAST_KEYS, KEY_BUTTONS } from '../../src/core/input/controls.ts';
import { startIntro } from '../../src/core/input/dialog.ts';
import { FAST_HINT, PLAYER_LEGEND, shownKeys, type LegendEntry } from '../../src/core/input/legend.ts';
import { BAM_TURN } from '../../src/core/math/angle.ts';
import type { SimSummary } from '../../src/core/session.ts';
import { Button, keyTurnBam, type TickIntent } from '../../src/core/sim/input.ts';
import { KEY_FINE_TURN_BAM_PER_TICK, KEY_FINE_TURN_TICKS, KEY_STRAFE_SLOW, KEY_TURN_BAM_PER_TICK as K, PLAYER_WALK_PER_TICK as WALK } from '../../src/core/tuning.ts';
import type { AgentRead } from '../../src/web/agent-hook.ts';
import { DIALOG_ID } from '../../src/web/ui/dialog.ts';
import { idle, intent, SHIFT, slowTurn, startAndSetup } from './keys.ts';
import { stateOf, useBrowser, type Game, type Look } from './page.ts';

type Player = SimSummary['player'];

const near = (v: number, digits = 9): number => expect.closeTo(v, digits) as number;
const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
/** Degrees, for the messages only: every check is in BAM. */
const deg = (bam: number): string => `${((bam * 360) / BAM_TURN).toFixed(4)} deg`;

/** The intents of a left turn and a right turn of these BAM a tick. */
const left = (bams: readonly number[]): TickIntent[] => bams.map((b) => intent({ turnBam: -b }));
const right = (bams: readonly number[]): TickIntent[] => bams.map((b) => intent({ turnBam: b }));
/** `n` ticks at the full rate, KEY_TURN_BAM_PER_TICK, the rate with Shift held. */
const full = (n: number): number[] => Array<number>(n).fill(K);
/** `n` ticks of a strafe of `amount` walks (negative is left), with `move`. */
const strafes = (n: number, amount: number, move: -1 | 0 | 1 = 0): TickIntent[] => Array.from({ length: n }, () => intent({ move, strafe: amount }));

/** The signed turn from yaw `a` to yaw `b` (uint32 BAM), within a half turn: negative is left. */
function turned(a: number, b: number): number {
  const d = (b - a) % BAM_TURN;
  return d >= BAM_TURN / 2 ? d - BAM_TURN : d < -BAM_TURN / 2 ? d + BAM_TURN : d;
}
/** How far yaw `b` is turned left of yaw `a`, in BAM, in [0, BAM_TURN). */
const leftOf = (a: number, b: number): number => (((a - b) % BAM_TURN) + BAM_TURN) % BAM_TURN;

const yawOf = (v: Look): number => stateOf(v).player.yaw;
const playerOf = (v: Look): Player => stateOf(v).player;

/** Nothing queued. */
const NOTHING: AgentRead['controls'] = { keys: [], held: 0, pressed: 0, weapon: 0, immortal: 0 };

/** The legend item as the strip and the dialog show it: its shown keys' labels, one kbd box each, joined by '/', then the action. */
const itemOf = (e: LegendEntry): { text: string; keys: string[] } => {
  const keys = shownKeys(e).map((k) => k.label);
  return { text: `${keys.join('/')} ${e.action}`, keys };
};
/** The table's fast entry (its keys the Shift keys) and turn entry (its keys TurnLeft's and TurnRight's). */
const FAST_ENTRY = PLAYER_LEGEND.find((e) => e.keys.length > 0 && e.keys.every((k) => FAST_KEYS.includes(k.code)));
const TURN_CODES = KEY_BUTTONS.filter((k) => k.button === Button.TurnLeft || k.button === Button.TurnRight).map((k) => k.code);
const TURN_ENTRY = PLAYER_LEGEND.find((e) => e.keys.length > 0 && e.keys.every((k) => TURN_CODES.includes(k.code)));

/**
 * Keys pressed in order, the ticks `want` taken in one advance (a frame of the keyboard's clock), the keys released in
 * reverse, then an idle tick, so the turn key's hold is over; the turn and the step of the held ticks.
 */
async function holdKeys(g: Game, keys: readonly string[], want: readonly TickIntent[]): Promise<{ turn: number; step: [number, number] }> {
  const from = playerOf(await g.look('before the hold'));
  for (const k of keys) await g.down(k);
  const to = playerOf(await g.advanceKeys(...want));
  for (const k of [...keys].reverse()) await g.up(k);
  await g.advanceKeys(...idle(1));
  return { turn: turned(from.yaw, to.yaw), step: [to.x - from.x, to.y - from.y] };
}

/** A tap between two ticks (the key down and up with no tick between), its tick `want`, then an idle tick; the tap's turn. */
async function tap(g: Game, key: string, want: TickIntent): Promise<number> {
  const from = yawOf(await g.look('before the tap'));
  await g.press(key);
  const to = yawOf(await g.advanceKeys(want));
  await g.advanceKeys(...idle(1));
  return turned(from, to);
}

/** The real loop's polls: a few frames of the page's own loop, given 15 s on a loaded machine. */
const WAIT = Object.freeze({ timeout: 15_000, interval: 20 });
/** The fewest ticks a real-loop hold runs (it is held until they show), and the most a search for its tick count tries. */
const REAL_MIN_TICKS = 30;
const REAL_MAX_TICKS = 3600;

async function playerNow(g: Game): Promise<Player> {
  const s = (await g.read()).state;
  if (s === null) throw new Error('no state: the Session does not exist');
  return s.player;
}

/** The real loop: Start, the ticks running with no advance(), and immortal mode on (Shift+I), so the player, who dies on tick 683 at idle, never does here. */
async function startRealLoop(g: Game): Promise<void> {
  expect(await g.page.evaluate(() => window.__glyph?.clock.advance(1) ?? -1), "the agent's clock runs nothing without lockstep").toBe(0);
  await g.press('Enter');
  await expect.poll(async () => (await g.read()).dialog, { ...WAIT, message: 'Enter starts' }).toBeNull();
  await g.press('Shift+KeyI');
  await expect.poll(async () => (await playerNow(g)).immortal, { ...WAIT, message: "Shift+I turns immortal mode on, through a frame's first keyboard tick" }).toBe(true);
  await expect.poll(async () => (await g.read()).controls, { ...WAIT, message: 'nothing held or queued after Shift+I' }).toEqual(NOTHING);
}

/** One read of the real loop while a hold's keys are down: the tick, and the player after it. */
interface Sample {
  readonly tick: number;
  readonly p: Player;
}

/**
 * The real loop: `keys` pressed in order and held until `enough` holds for the player (so the hold ran REAL_MIN_TICKS
 * ticks at least), read after read meanwhile, released in reverse; the player before the hold, the reads while its keys
 * were down, and the player once it is over (the keys up, then two ticks).
 */
async function realHold(g: Game, keys: readonly string[], enough: (from: Player, now: Player) => boolean, what: string): Promise<{ from: Player; during: Sample[]; to: Player }> {
  const from = await playerNow(g);
  for (const k of keys) await g.down(k);
  const during: Sample[] = [];
  const t0 = performance.now();
  for (;;) {
    const r = await g.read();
    if (r.state === null) throw new Error('no state: the Session does not exist');
    during.push({ tick: r.tick, p: r.state.player });
    if (enough(from, r.state.player)) break;
    if (performance.now() - t0 > WAIT.timeout) throw new Error(`${what}: ${REAL_MIN_TICKS} ticks did not show within ${WAIT.timeout} ms`);
  }
  for (const k of [...keys].reverse()) await g.up(k);
  await expect.poll(async () => (await g.read()).controls, { ...WAIT, message: `${what}: the keys up` }).toEqual(NOTHING);
  const t = (await g.read()).tick;
  await expect.poll(async () => (await g.read()).tick, { ...WAIT, message: `${what}: two ticks with the keys up` }).toBeGreaterThanOrEqual(t + 2);
  return { from, during, to: await playerNow(g) };
}

/**
 * The reads of a hold that show it under way (`moved` from the player before it): every tick between two of them ran
 * with the keys down, so the hold's count at each is the first's plus the ticks since.
 */
function underWay(h: { readonly from: Player; readonly during: readonly Sample[] }, moved: (from: Player, now: Player) => boolean): Sample[] {
  const out = h.during.filter((s) => moved(h.from, s.p));
  expect(out.length, 'reads while the hold was under way').toBeGreaterThan(1);
  expect((out.at(-1)?.tick ?? 0) - (out[0]?.tick ?? 0), 'ticks between the first read under way and the last').toBeGreaterThan(0);
  return out;
}

/** The tick counts n, from 1 to REAL_MAX_TICKS, whose `turn(n)` (BAM, a sum that only grows) turns left by `amount` (mod a whole turn). */
function ticksFor(amount: number, turn: (n: number) => number): number[] {
  const out: number[] = [];
  for (let n = 1; n <= REAL_MAX_TICKS; n++) if (turn(n) % BAM_TURN === amount) out.push(n);
  return out;
}
/** The slow profile's sum over a hold's first n ticks (n from 1 to REAL_MAX_TICKS): it only grows, a tick at a time. */
const SLOW_SUMS: readonly number[] = (() => {
  let s = 0;
  return slowTurn(REAL_MAX_TICKS).map((b) => (s += b));
})();
const slowSum = (n: number): number => SLOW_SUMS[n - 1] ?? Number.NaN;

describe("the keyboard's two turn and strafe rates, real keys on the built page", () => {
  const browser = useBrowser();

  it("the key legend strip lists Shift fast right after Left/Right turn, one Shift key box for either Shift key, and the dialog's list is the strip's; the start dialog's intro says to hold Shift", async () => {
    expect(FAST_ENTRY, "the table's fast entry").toBeDefined();
    expect(TURN_ENTRY, "the table's turn entry").toBeDefined();
    const fast = itemOf(FAST_ENTRY as LegendEntry);
    const turn = itemOf(TURN_ENTRY as LegendEntry);
    const g = await browser.open();
    const seen = await g.page.evaluate((id) => {
      const items = (q: string): { text: string; keys: string[] }[] =>
        [...document.querySelectorAll(q)].map((li) => ({ text: li.textContent ?? '', keys: [...li.querySelectorAll('kbd')].map((k) => k.textContent ?? '') }));
      return { strip: items('#legend li[data-group="player"]'), dialog: items(`#${id} li`), intro: [...document.querySelectorAll(`#${id}-text p`)].map((p) => p.textContent ?? '') };
    }, DIALOG_ID);
    expect(seen.strip, "the strip's player items: the table, each key shown once").toEqual(PLAYER_LEGEND.map(itemOf));
    const at = seen.strip.findIndex((i) => i.text === turn.text);
    expect(at, `the strip has ${turn.text}`).toBeGreaterThanOrEqual(0);
    expect(seen.strip[at + 1], `${fast.text} right after ${turn.text}, either Shift key one box`).toEqual(fast);
    expect(fast.keys, "the fast entry shows its Shift keys' one label").toEqual([...new Set((FAST_ENTRY as LegendEntry).keys.map((k) => k.label))]);
    expect(seen.dialog, "the start dialog's list is the strip's").toEqual(seen.strip);
    expect(seen.intro, "the start dialog's intro, one paragraph with the sentence on Shift").toEqual([...startIntro(FAST_HINT)]);
    await g.expectDialog('start');
  });

  it('timed turn holds: ArrowLeft 60 ticks without Shift turns the slow profile (keyTurnBam: the fine start, the ramp, the cruise), with ShiftLeft KEY_TURN_BAM_PER_TICK a tick, and ArrowRight with ShiftRight the same to the right; 153 ticks the profile; a tap between two ticks after that long hold one fine tick, a new hold starting fine; the fine start its KEY_FINE_TURN_TICKS ticks', async () => {
    const g = await browser.open();
    await startAndSetup(g);
    const slow60 = (await holdKeys(g, ['ArrowLeft'], left(slowTurn(60)))).turn;
    expect(slow60, `ArrowLeft 60 ticks without Shift: the slow profile, ${deg(-sum(slowTurn(60)))}`).toBe(-sum(slowTurn(60)));
    expect((await holdKeys(g, [SHIFT, 'ArrowLeft'], left(full(60)))).turn, `ShiftLeft+ArrowLeft 60 ticks: the full rate, ${deg(-60 * K)}`).toBe(-60 * K);
    expect((await holdKeys(g, ['ShiftRight', 'ArrowRight'], right(full(60)))).turn, `ShiftRight+ArrowRight 60 ticks: the full rate, ${deg(60 * K)}`).toBe(60 * K);
    expect(-slow60, 'slower without Shift').toBeLessThan(60 * K);
    expect((await holdKeys(g, ['ArrowLeft'], left(slowTurn(153)))).turn, `ArrowLeft 153 ticks without Shift: ${deg(-sum(slowTurn(153)))}`).toBe(-sum(slowTurn(153)));
    // The hold over (an idle tick), a tap starts a new one: its one tick is the fine start's, not the cruise the long hold reached.
    expect(await tap(g, 'ArrowLeft', intent({ turnBam: -keyTurnBam(1, false) })), `a tap between two ticks: one fine tick, ${deg(-KEY_FINE_TURN_BAM_PER_TICK)}`).toBe(-KEY_FINE_TURN_BAM_PER_TICK);
    const fine = (await holdKeys(g, ['ArrowLeft'], left(slowTurn(KEY_FINE_TURN_TICKS)))).turn;
    expect(fine, `ArrowLeft KEY_FINE_TURN_TICKS ticks: the fine start's every tick, ${deg(-KEY_FINE_TURN_TICKS * KEY_FINE_TURN_BAM_PER_TICK)}`).toBe(-KEY_FINE_TURN_TICKS * KEY_FINE_TURN_BAM_PER_TICK);
    await g.expectTwin('the timed turn holds');
    await g.expectTwinFrame('the timed turn holds');
  });

  it("Shift mid-hold: ArrowLeft held 80 ticks with ShiftLeft over ticks 41 to 60 turns the slow profile, then KEY_TURN_BAM_PER_TICK a tick, then the profile's value for the hold's age: Shift never resets the hold", async () => {
    const g = await browser.open();
    await startAndSetup(g);
    const from = yawOf(await g.look('before the hold'));
    await g.down('ArrowLeft');
    const a = yawOf(await g.advanceKeys(...left(slowTurn(40))));
    await g.down(SHIFT);
    const b = yawOf(await g.advanceKeys(...left(full(20))));
    await g.up(SHIFT);
    const c = yawOf(await g.advanceKeys(...left(slowTurn(20, 61))));
    await g.up('ArrowLeft');
    await g.advanceKeys(...idle(1));
    expect([turned(from, a), turned(a, b), turned(b, c)], 'ticks 1-40 the profile, 41-60 the full rate, 61-80 the profile at ticks 61-80').toEqual([-sum(slowTurn(40)), -20 * K, -sum(slowTurn(20, 61))]);
    const all = -(sum(slowTurn(40)) + 20 * K + sum(slowTurn(20, 61)));
    expect(turned(from, c), `the 80 ticks: ${deg(all)}`).toBe(all);
    await g.expectTwin('Shift mid-hold');
  });

  it('timed strafe holds: D held 10 ticks without Shift strafes KEY_STRAFE_SLOW of a walk a tick, A with ShiftLeft a whole walk; W+D 5 ticks steps forward the same with Shift and without, and strafes KEY_STRAFE_SLOW as far without', async () => {
    const g = await browser.open();
    const s0 = await startAndSetup(g);
    expect(s0.player.yaw, 'facing east: forward is +x, screen-right +y').toBe(0);
    const d = await holdKeys(g, ['KeyD'], strafes(10, KEY_STRAFE_SLOW));
    expect(d.step, 'D 10 ticks without Shift').toEqual([near(0), near(10 * KEY_STRAFE_SLOW * WALK)]);
    const a = await holdKeys(g, [SHIFT, 'KeyA'], strafes(10, -1));
    expect(a.step, 'ShiftLeft+A 10 ticks: a walk a tick').toEqual([near(0), near(-10 * WALK)]);
    // Both axes held: each takes √½ of a walk, the strafe its amount of that.
    const diag = WALK * Math.SQRT1_2;
    const wd = await holdKeys(g, ['KeyW', 'KeyD'], strafes(5, KEY_STRAFE_SLOW, 1));
    const wdShift = await holdKeys(g, [SHIFT, 'KeyW', 'KeyD'], strafes(5, 1, 1));
    expect(wd.step, 'W+D 5 ticks without Shift').toEqual([near(5 * diag), near(5 * KEY_STRAFE_SLOW * diag)]);
    expect(wdShift.step, 'ShiftLeft+W+D 5 ticks').toEqual([near(5 * diag), near(5 * diag)]);
    expect(wdShift.step[0], 'the same forward step with Shift and without').toBeCloseTo(wd.step[0], 12);
    await g.expectTwin('the timed strafe holds');
  });

  it('Shift is a level: with ArrowLeft held, a ShiftLeft tap between two ticks latches nothing, and the next tick turns at the slow rate', async () => {
    const g = await browser.open();
    await startAndSetup(g);
    const from = yawOf(await g.look('before the hold'));
    await g.down('ArrowLeft');
    await g.advanceKeys(...left(slowTurn(1)));
    await g.press(SHIFT);
    expect((await g.read()).controls, 'after the Shift tap: the turn key held, nothing pressed, no Fast').toEqual({ ...NOTHING, keys: ['ArrowLeft'], held: Button.TurnLeft });
    const to = yawOf(await g.advanceKeys(...left(slowTurn(1, 2))));
    expect(turned(from, to), "the tick after the tap: the profile's second tick, not the full rate").toBe(-sum(slowTurn(2)));
    await g.up('ArrowLeft');
    await g.advanceKeys(...idle(1));
    await g.expectTwin('a Shift tap between two ticks');
  });

  it('ShiftLeft held through Start (Shift+Enter): ArrowLeft then turns KEY_TURN_BAM_PER_TICK a tick; Esc with Shift held pauses, Enter resumes with nothing held, and ArrowLeft with Shift still held turns KEY_TURN_BAM_PER_TICK a tick again', async () => {
    const g = await browser.open();
    await g.down(SHIFT);
    await g.press('Enter');
    await g.expectDialog(null);
    expect((await g.read()).controls, 'Start: nothing held, Shift neither (the page takes no key behind the dialog)').toEqual(NOTHING);
    const from = yawOf(await g.look('after Start'));
    await g.down('ArrowLeft');
    const a = yawOf(await g.advanceKeys(...left(full(10))));
    expect(turned(from, a), `ArrowLeft with Shift held through Start: the full rate, ${deg(-10 * K)}`).toBe(-10 * K);
    await g.up('ArrowLeft');
    await g.press('Escape');
    await g.expectDialog('paused');
    await g.press('Enter');
    await g.expectDialog(null);
    expect((await g.read()).controls, 'the resume dropped everything, Shift too').toEqual(NOTHING);
    await g.down('ArrowLeft');
    const b = yawOf(await g.advanceKeys(...left(full(10))));
    expect(turned(a, b), `ArrowLeft with Shift held through the pause: the full rate, ${deg(-10 * K)}`).toBe(-10 * K);
    await g.up('ArrowLeft');
    await g.up(SHIFT);
    await g.advanceKeys(...idle(1));
    await g.expectTwin('Shift held through Start and a pause');
  });

  it("a ShiftLeft keyup the page never sees (eaten): Fast stays held, through ticks with no key, until the next key, ArrowLeft without Shift, which releases it and turns at the slow rate", async () => {
    const g = await browser.open({ eatUp: [SHIFT] });
    await startAndSetup(g);
    await g.down(SHIFT);
    expect((await g.read()).controls, 'ShiftLeft down: Fast held').toEqual({ ...NOTHING, held: Button.Fast });
    await g.up(SHIFT);
    expect((await g.read()).controls, 'its keyup eaten: Fast still held').toEqual({ ...NOTHING, held: Button.Fast });
    await g.advanceKeys(...idle(3));
    expect((await g.read()).controls, 'still held three ticks on').toEqual({ ...NOTHING, held: Button.Fast });
    const from = yawOf(await g.look('before ArrowLeft'));
    await g.down('ArrowLeft');
    expect((await g.read()).controls, "ArrowLeft's keydown reports no Shift: Fast released").toEqual({ ...NOTHING, keys: ['ArrowLeft'], held: Button.TurnLeft, pressed: Button.TurnLeft });
    const to = yawOf(await g.advanceKeys(...left(slowTurn(10))));
    expect(turned(from, to), `10 ticks at the slow rate, ${deg(-sum(slowTurn(10)))}`).toBe(-sum(slowTurn(10)));
    await g.up('ArrowLeft');
    await g.advanceKeys(...idle(1));
    await g.expectTwin('a lost Shift keyup');
  });

  it('Shift alone, held 5 ticks: no turn, no toggle, Fast held and never pressed, no game key held; with ArrowLeft, Fast and TurnLeft held; I with Shift held toggles immortal mode once; Shift up releases Fast', async () => {
    const g = await browser.open();
    const s0 = await startAndSetup(g);
    await g.down(SHIFT);
    expect((await g.read()).controls, 'ShiftLeft down: Fast held, never pressed, no game key').toEqual({ ...NOTHING, held: Button.Fast });
    const alone = playerOf(await g.advanceKeys(...idle(5)));
    expect({ yaw: alone.yaw, immortal: alone.immortal }, 'Shift alone 5 ticks: no turn, no toggle').toEqual({ yaw: s0.player.yaw, immortal: false });
    expect((await g.read()).controls, 'still Fast alone').toEqual({ ...NOTHING, held: Button.Fast });
    await g.down('ArrowLeft');
    expect((await g.read()).controls, 'with ArrowLeft: Fast and TurnLeft held, TurnLeft pressed').toEqual({ ...NOTHING, keys: ['ArrowLeft'], held: Button.Fast | Button.TurnLeft, pressed: Button.TurnLeft });
    await g.advanceKeys(...left(full(1)));
    await g.up('ArrowLeft');
    await g.press('KeyI');
    expect((await g.read()).controls, 'I with Shift held: the toggle latched, Fast still held').toEqual({ ...NOTHING, held: Button.Fast, immortal: 1 });
    const on = playerOf(await g.advanceKeys(intent({ toggleImmortal: 1 }), ...idle(2)));
    expect(on.immortal, 'immortal mode on, once').toBe(true);
    await g.up(SHIFT);
    expect((await g.read()).controls, 'Shift up: Fast released').toEqual(NOTHING);
    await g.advanceKeys(...idle(1));
    await g.expectTwin('Shift alone, with ArrowLeft, and with I');
  });

  it("the real rAF loop: ArrowLeft held 30 ticks or more turns exactly the slow profile's sum for the ticks it ran, which one tick count only gives, at every read while held and once released; with ShiftLeft a whole number of KEY_TURN_BAM_PER_TICK ticks", async () => {
    const g = await browser.open({ lockstep: false });
    await startRealLoop(g);
    const holds = [
      { keys: ['ArrowLeft'], what: 'ArrowLeft, the slow profile', turn: slowSum },
      { keys: [SHIFT, 'ArrowLeft'], what: 'ShiftLeft+ArrowLeft, the full rate', turn: (n: number) => n * K },
    ];
    for (const { keys, what, turn } of holds) {
      const h = await realHold(g, keys, (from, now) => leftOf(from.yaw, now.yaw) >= turn(REAL_MIN_TICKS), what);
      const turnedBy = (p: Player): number => leftOf(h.from.yaw, p.yaw);
      // While held: the first read under way is some count of ticks into the hold, one count only; every later read that count plus the ticks since.
      const reads = underWay(h, (from, now) => now.yaw !== from.yaw);
      const first = reads[0] as Sample;
      const at = ticksFor(turnedBy(first.p), turn);
      expect(at, `${what}: the first read while held, ${deg(turnedBy(first.p))}, one tick count into the hold`).toHaveLength(1);
      const held = (s: Sample): number => (at[0] ?? 0) + s.tick - first.tick;
      expect(reads.map((s) => turnedBy(s.p)), `${what}: every read while held, the turn over the ticks held to it`).toEqual(reads.map((s) => turn(held(s)) % BAM_TURN));
      // Released: the turn over the ticks it ran, one count only.
      const n = ticksFor(turnedBy(h.to), turn);
      expect(n, `${what}: turned ${deg(turnedBy(h.to))} in all, one tick count`).toHaveLength(1);
      expect(n[0], `${what}: the ticks it ran`).toBeGreaterThanOrEqual(Math.max(REAL_MIN_TICKS, held(reads.at(-1) as Sample)));
    }
  });

  it('the real rAF loop: D held 30 ticks or more strafes KEY_STRAFE_SLOW of a walk every tick, at every read while held and once released; A with ShiftLeft a walk every tick', async () => {
    const g = await browser.open({ lockstep: false });
    await startRealLoop(g);
    expect((await playerNow(g)).yaw, 'facing east: screen-right is +y').toBe(0);
    // The steps of `step` cells a distance `d` is: a whole number of them, to the precision a sum of that many keeps.
    const steps = (d: number, step: number, what: string): number => {
      const n = Math.round(d / step);
      expect(d, `${what}: ${d} cells, a whole number of ${step}-cell steps`).toBeCloseTo(n * step, 9);
      return n;
    };
    // D first, at the slow rate, then A at the full rate: so the start room leaves the faster hold the most room before a wall.
    const holds = [
      { keys: ['KeyD'], what: 'D, the slow strafe', step: KEY_STRAFE_SLOW * WALK },
      { keys: [SHIFT, 'KeyA'], what: 'ShiftLeft+A, the full strafe', step: -WALK },
    ];
    for (const { keys, what, step } of holds) {
      const h = await realHold(g, keys, (from, now) => (now.y - from.y) / step >= REAL_MIN_TICKS - 1e-9, what);
      // While held: every tick between two reads strafed one step, and no read stepped forward.
      const reads = underWay(h, (from, now) => now.y !== from.y);
      const first = reads[0] as Sample;
      expect(reads.map((s) => s.p.x - h.from.x), `${what}: no step forward`).toEqual(reads.map(() => near(0, 12)));
      expect(reads.map((s) => s.p.y - first.p.y), `${what}: every read while held, one step a tick since the first`).toEqual(reads.map((s) => near((s.tick - first.tick) * step)));
      expect(steps(first.p.y - h.from.y, step, `${what}, the first read while held`), `${what}: the first read while held, a step a tick`).toBeGreaterThan(0);
      // Released: a whole number of steps in all, 30 at least.
      expect(h.to.x - h.from.x, `${what}: no step forward in all`).toBeCloseTo(0, 12);
      expect(steps(h.to.y - h.from.y, step, `${what}, in all`), `${what}: the steps it ran`).toBeGreaterThanOrEqual(REAL_MIN_TICKS);
    }
  });

  it('the control: KeyQ held in place of Shift, ArrowLeft 10 ticks turns at the slow rate, the slow twin', async () => {
    const g = await browser.open();
    await startAndSetup(g);
    const r = await holdKeys(g, ['KeyQ', 'ArrowLeft'], left(slowTurn(10)));
    expect(r.turn, `KeyQ+ArrowLeft: the slow rate, ${deg(-sum(slowTurn(10)))}`).toBe(-sum(slowTurn(10)));
    await g.expectTwin('KeyQ in place of Shift: the slow twin');
  });

  it('the control: KeyQ in place of ArrowLeft, ShiftLeft held 10 ticks: no turn, the idle twin', async () => {
    const g = await browser.open();
    await startAndSetup(g);
    const r = await holdKeys(g, [SHIFT, 'KeyQ'], idle(10));
    expect(r.turn, 'ShiftLeft+KeyQ: no turn').toBe(0);
    await g.expectTwin('KeyQ in place of ArrowLeft: the idle twin');
  });

  it('the control: ArrowLeft eaten at the DOM, ShiftLeft held 10 ticks: no turn, the idle twin', async () => {
    const g = await browser.open({ eat: ['ArrowLeft'] });
    await startAndSetup(g);
    const r = await holdKeys(g, [SHIFT, 'ArrowLeft'], idle(10));
    expect(r.turn, 'ArrowLeft eaten: no turn').toBe(0);
    await g.expectTwin('ArrowLeft eaten: the idle twin');
  });

  it("the rule the controls rest on: ShiftLeft's own events eaten whole, ArrowLeft's keydown still reports Shift, so it turns at the full rate; so the control without Shift is KeyQ, not the eater", async () => {
    const g = await browser.open({ eat: [SHIFT] });
    await startAndSetup(g);
    const r = await holdKeys(g, [SHIFT, 'ArrowLeft'], left(full(10)));
    expect(r.turn, `ShiftLeft eaten, ArrowLeft: the full rate, ${deg(-10 * K)}`).toBe(-10 * K);
    await g.expectTwin("Shift's events eaten: the full-rate twin");
  });
});
