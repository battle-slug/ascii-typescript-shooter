// The out-of-ammo signal's state on the Session (origin R24, at the user's
// request: "show a clear 'out of ammo' signal"): Session.ammoState, one
// integer the page reads on every upload, as it reads kills, immortal and
// hurtBorder (src/core/input/status.ts ammoStateOf; its table and texts in
// tests/input/status.test.ts). It is derived from the encoded player (alive,
// ammo, weapon and the refill count, sim/actors.ts stepRefill), so a restore
// restores it, and it allocates nothing.
//
// On the shipped level at seed 0, the player firing from tick 2 (tick 1
// toggles immortal mode, or idles for the mortal run):
// - 5 rounds from tick 266, low; the last round on tick 296, out with the
//   rifle in hand, +5 in 5s, then 4, 3, 2 and 1 a second apart (ticks 356,
//   416, 476 and 536); the refill on tick 596, low again, never off; out on
//   621, the refill on 921, out on 946, the refill on 1246, out on 1271;
// - the fist pressed at 0: out with the fist; the rifle again: out with a gun;
// - dead (mortal, fire held: tick 683, at 0 rounds; or idle from 3 rounds:
//   tick 683, at 3): AMMO_DEAD from the death on. Immortal mode reads the same
//   as mortal on every tick the mortal player lives.
// - Restored at every tick of the drain and its refill, a fresh session reads
//   the snapshot's state; a Session without the dev formats, the production
//   page's kind, reads the same on every tick.
// - The status line's rule over those streams (as the page module folds it):
//   the drain through three refill cycles writes exactly 2 messages (low on
//   266, out on 296), and the box never hides once shown; 40 swaps between a
//   gun and the fist at 0 write nothing; a death at 0 and one at 3 rounds
//   write nothing. The controls: low at 1 to 4 rounds hides the box on every
//   refill tick; the rule that spoke on every change of kind writes on every
//   refill cycle and swap; a death read as off says "Ammo back.".
// - 10,000 reads, in their own process measured as alloc-check measures: no
//   minor GC, the heap flat; the control, a fresh object kept per read, is
//   caught.

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/core/dev-formats.ts';
import {
  AMMO_BACK_MESSAGE,
  AMMO_DEAD,
  AMMO_LOW,
  AMMO_LOW_MESSAGE,
  AMMO_OFF,
  AMMO_OUT,
  AMMO_OUT_FIST,
  AMMO_OUT_MESSAGE,
  ammoShown,
  ammoStateOf,
  SAID_NONE,
  statusSaid,
  statusSays,
} from '../../src/core/input/status.ts';
import { createSession as createBareSession, type PlayerSummary, type Session } from '../../src/core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { LAUNCHER_AMMO, REFILL_TICKS, TICK_HZ } from '../../src/core/tuning.ts';
import { level, REPLAY_TIMEOUT_MS } from '../determinism/shared.ts';

const LEVEL = level('typesetter-test');
const TOGGLE: TickIntent = { ...IDLE_INTENT, toggleImmortal: 1 };
const FIRE: TickIntent = { ...IDLE_INTENT, fire: 1 };
const weapon = (w: 1 | 2 | 3): TickIntent => ({ ...IDLE_INTENT, weapon: w });
const run = (...parts: (readonly [number, TickIntent])[]): TickIntent[] => parts.flatMap(([n, x]) => Array.from({ length: n }, () => x));

/** The state the table gives the player in `p` (tests/input/status.test.ts), written out here from the summary, not through ammoStateOf. */
function expected(p: PlayerSummary): number {
  if (!p.alive) return 32;
  if (p.ammo > LAUNCHER_AMMO) return 0;
  if (p.ammo > 0) return 24;
  const seconds = p.refill === 0 ? REFILL_TICKS / TICK_HZ : REFILL_TICKS / TICK_HZ - Math.floor((p.refill - 1) / TICK_HZ);
  return (p.weapon === 3 ? 16 : 8) + seconds;
}

const open = (): Session => createSession({ level: LEVEL, seed: 0, layout: 'pixel4a-portrait' });
/** A stream's states, tick 0 first, read from Session.ammoState after each tick (render 'none'), each checked against the summary's. */
function statesOf(intents: readonly TickIntent[], s: Session = open()): number[] {
  const out = [s.ammoState];
  for (const x of intents) {
    s.step(x, { render: 'none' });
    expect(s.ammoState, `tick ${s.tick}`).toBe(expected(s.state().player));
    out.push(s.ammoState);
  }
  return out;
}
/** The ticks the state changed on, with the state it changed to. */
const changes = (states: readonly number[]): [number, number][] => states.flatMap((s, t): [number, number][] => (t > 0 && s !== states[t - 1] ? [[t, s]] : []));

/** The status line's writes over `states` (from off), as src/web/ui/status.ts makes them: on each change, what the rule says. */
function spoken(states: readonly number[]): { at: number; text: string }[] {
  const out: { at: number; text: string }[] = [];
  let said = SAID_NONE;
  states.forEach((s, at) => {
    if (s === (at === 0 ? AMMO_OFF : states[at - 1])) return;
    const text = statusSays(said, s);
    said = statusSaid(said, s);
    if (text !== '') out.push({ at, text });
  });
  return out;
}

/** Immortal, fire held from tick 2 to tick 1300: the drain and three refill cycles. */
const DRY = run([1, TOGGLE], [1299, FIRE]);
/** The same, mortal (tick 1 idle): dead on tick 683, at 0 rounds. */
const MORTAL = run([1, IDLE_INTENT], [799, FIRE]);
/** Immortal, the drain to tick 300, then 40 presses between the fist and the rifle. */
const SWAPS = [...run([1, TOGGLE], [299, FIRE]), ...Array.from({ length: 40 }, (_, k) => weapon(k % 2 === 0 ? 3 : 1))];
/** Mortal, fire held from tick 2 to 3 rounds (tick 278), then idle: dead on tick 683, at 3 rounds. */
const AT_THREE = run([1, IDLE_INTENT], [277, FIRE], [500, IDLE_INTENT]);

describe('Session.ammoState on the shipped level', () => {
  it('a held-fire drain and three refills (immortal): low on 266, out with the rifle on 296 counting down a second at a time, low again at each refill (596, 921, 1246), never off; the table on every tick', { timeout: REPLAY_TIMEOUT_MS }, () => {
    const states = statesOf(DRY);
    expect(changes(states)).toEqual([
      [266, AMMO_LOW],
      [296, AMMO_OUT + 5],
      [356, AMMO_OUT + 4],
      [416, AMMO_OUT + 3],
      [476, AMMO_OUT + 2],
      [536, AMMO_OUT + 1],
      [596, AMMO_LOW],
      [621, AMMO_OUT + 5],
      [681, AMMO_OUT + 4],
      [741, AMMO_OUT + 3],
      [801, AMMO_OUT + 2],
      [861, AMMO_OUT + 1],
      [921, AMMO_LOW],
      [946, AMMO_OUT + 5],
      [1006, AMMO_OUT + 4],
      [1066, AMMO_OUT + 3],
      [1126, AMMO_OUT + 2],
      [1186, AMMO_OUT + 1],
      [1246, AMMO_LOW],
      [1271, AMMO_OUT + 5],
    ]);
    expect(states.slice(0, 266).every((s) => s === AMMO_OFF), 'off before').toBe(true);
  });

  it('the fist in hand at 0: out with the fist; the rifle again: out with a gun; the countdown runs on through the presses', { timeout: REPLAY_TIMEOUT_MS }, () => {
    const states = statesOf(SWAPS);
    expect(states.slice(301)).toEqual(Array.from({ length: 40 }, (_, k) => (k % 2 === 0 ? AMMO_OUT_FIST : AMMO_OUT) + 5));
    expect(states[300]).toBe(AMMO_OUT + 5);
  });

  it('dead: AMMO_DEAD from the death on, at 0 rounds (mortal, fire held: tick 683) and at 3 (idle from 3 rounds: tick 683)', { timeout: REPLAY_TIMEOUT_MS }, () => {
    for (const [stream, rounds] of [
      [MORTAL, 0],
      [AT_THREE, 3],
    ] as const) {
      const s = open();
      const states = statesOf(stream, s);
      const death = states.indexOf(AMMO_DEAD);
      expect([death, states.slice(death).every((x) => x === AMMO_DEAD)], `${rounds} rounds`).toEqual([683, true]);
      expect(states[682], `${rounds} rounds: the tick before`).toBe(rounds === 0 ? AMMO_OUT + 4 : AMMO_LOW);
      expect(s.state().player.ammo).toBe(rounds);
    }
  });

  it('immortal mode reads the same as mortal on every tick the mortal player lives', { timeout: REPLAY_TIMEOUT_MS }, () => {
    const immortal = statesOf(DRY.slice(0, 799));
    const mortal = statesOf(MORTAL);
    expect(mortal.indexOf(AMMO_DEAD)).toBe(683);
    expect(immortal.slice(0, 683)).toEqual(mortal.slice(0, 683));
  });

  it('restored at every tick of the drain and its first refill (to tick 700), a fresh session reads the snapshot’s state', { timeout: REPLAY_TIMEOUT_MS }, () => {
    const s = open();
    const twin = open();
    const seen = new Set<number>();
    for (const x of DRY.slice(0, 700)) {
      s.step(x, { render: 'none' });
      twin.restore(s.snapshot());
      expect([twin.tick, twin.ammoState], `tick ${s.tick}`).toEqual([s.tick, s.ammoState]);
      seen.add(s.ammoState);
    }
    expect([...seen].sort((a, b) => a - b)).toEqual([AMMO_OFF, AMMO_OUT + 1, AMMO_OUT + 2, AMMO_OUT + 3, AMMO_OUT + 4, AMMO_OUT + 5, AMMO_LOW]);
  });

  it('a Session without the dev formats, the production page’s kind, reads the same on every tick', { timeout: REPLAY_TIMEOUT_MS }, () => {
    const bare = createBareSession({ level: LEVEL, seed: 0, layout: 'pixel4a-portrait' });
    const dev = open();
    for (const x of [...SWAPS, ...run([500, IDLE_INTENT])]) {
      bare.step(x, { render: 'none' });
      dev.step(x, { render: 'none' });
      expect(bare.ammoState, `tick ${bare.tick}`).toBe(dev.ammoState);
    }
  });

  it('ammoStateOf is what the getter reads: the player’s health, ammo, weapon and refill count', () => {
    const s = open();
    s.step(DRY.slice(0, 400), { render: 'none' });
    const p = s.state().player;
    expect(s.ammoState).toBe(ammoStateOf(p.health > 0, p.ammo, p.weapon, p.refill));
  });
});

describe("the status line's rule over the shipped level's streams", () => {
  it('the drain through three refill cycles writes exactly 2 messages (low on 266, out on 296), and the box never hides once shown', { timeout: REPLAY_TIMEOUT_MS }, () => {
    const states = statesOf(DRY);
    expect(spoken(states)).toEqual([
      { at: 266, text: AMMO_LOW_MESSAGE },
      { at: 296, text: AMMO_OUT_MESSAGE },
    ]);
    const first = states.findIndex(ammoShown);
    expect(first).toBe(266);
    expect(states.slice(first).every(ammoShown), 'shown from 266 on').toBe(true);
  });

  it('40 swaps between a gun and the fist at 0 write nothing', { timeout: REPLAY_TIMEOUT_MS }, () => {
    const w = spoken(statesOf(SWAPS));
    expect(w.map((x) => x.at)).toEqual([266, 296]);
  });

  it('a death at 0 and one at 3 rounds write nothing', { timeout: REPLAY_TIMEOUT_MS }, () => {
    expect(spoken(statesOf(MORTAL)), 'dead at 0 on 683').toEqual([
      { at: 266, text: AMMO_LOW_MESSAGE },
      { at: 296, text: AMMO_OUT_MESSAGE },
    ]);
    expect(spoken(statesOf(AT_THREE)), 'dead at 3 on 683').toEqual([{ at: 266, text: AMMO_LOW_MESSAGE }]);
  });

  it("the controls: low at 1 to 4 rounds hides the box on every refill tick; speaking on every change of kind writes on every refill cycle and swap; a death read as off says Ammo back.", { timeout: REPLAY_TIMEOUT_MS }, () => {
    const s = open();
    // Low at 1 to LAUNCHER_AMMO − 1 only, from the same players: the refill's REFILL_AMMO rounds read off.
    const lowToFour: number[] = [];
    for (const x of DRY) {
      s.step(x, { render: 'none' });
      const p = s.state().player;
      const st = ammoStateOf(p.alive, p.ammo, p.weapon, p.refill);
      lowToFour.push(p.ammo === LAUNCHER_AMMO && p.alive ? AMMO_OFF : st);
    }
    const hidden = lowToFour.flatMap((st, k) => (k > 0 && !ammoShown(st) && ammoShown(lowToFour[k - 1] ?? 0) ? [k + 1] : []));
    expect(hidden, 'the box hides on each refill tick').toEqual([596, 921, 1246]);
    // A message on every change of kind (state >> 3), whatever was said.
    const message = (st: number): string => (st === AMMO_OFF ? AMMO_BACK_MESSAGE : st === AMMO_LOW ? AMMO_LOW_MESSAGE : st === AMMO_DEAD ? '' : AMMO_OUT_MESSAGE);
    const everyKind = (states: readonly number[]): number => states.filter((st, k) => k > 0 && st >> 3 !== (states[k - 1] ?? 0) >> 3 && message(st) !== '').length;
    expect(everyKind(statesOf(DRY)), 'the drain and three refills').toBeGreaterThan(2);
    expect(everyKind(statesOf(SWAPS).slice(300)), 'the swaps').toBeGreaterThan(0);
    // A death read as off (state 0): the rule says Ammo back. at the death.
    const asOff = statesOf(MORTAL).map((st) => (st === AMMO_DEAD ? AMMO_OFF : st));
    expect(spoken(asOff)).toContainEqual({ at: 683, text: AMMO_BACK_MESSAGE });
  });
});

describe('Session.ammoState allocates nothing', () => {
  const READS = fileURLToPath(new URL('./ammo-state-reads.ts', import.meta.url));
  const measure = (control: boolean): { reads: number; counted: number; states: number[]; minorGc: number; heapGrowth: number; baseline: number } =>
    JSON.parse(execFileSync(process.execPath, ['--expose-gc', READS, ...(control ? ['--control'] : [])], { encoding: 'utf8' }));

  it('10,000 reads in their own process, over a Session in each state (off, low, out with a gun, out with the fist, dead): no minor GC, and the heap flat (under 1 KB over the measurement’s own cost)', () => {
    const r = measure(false);
    expect(r.states).toEqual([AMMO_OFF, AMMO_LOW, AMMO_OUT + 5, AMMO_OUT_FIST + 5, AMMO_DEAD]);
    expect([r.reads, r.counted]).toEqual([10_000, 2_000 * r.states.reduce((a, b) => a + b, 0)]);
    expect(r.minorGc).toBe(0);
    expect(r.heapGrowth - r.baseline).toBeLessThan(1024);
  }, 60_000);

  it('the control: a fresh object kept per read is caught (a minor GC, or 1 KB or more over the measurement’s own cost)', () => {
    const r = measure(true);
    expect(r.counted).toBe(2_000 * r.states.reduce((a, b) => a + b, 0));
    expect(r.minorGc > 0 || r.heapGrowth - r.baseline >= 1024).toBe(true);
  }, 60_000);
});
