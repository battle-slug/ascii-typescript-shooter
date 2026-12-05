// The kill counter's and the out-of-ammo signal's text, the signal's state
// and the status line's rule (src/core/input/status.ts; the DOM is
// src/web/ui/status.ts, tested in tests/gl/status.browser.test.ts, and the
// Session's getter in tests/session/ammo-state.test.ts). Origin R24, at the
// user's request: "Add a counter of monsters killed", and "show a clear 'out
// of ammo' signal".
//
// - The state, one integer: 0 off from LAUNCHER_AMMO + 1 rounds, AMMO_LOW at 1
//   to LAUNCHER_AMMO (the launcher cannot fire), AMMO_DEAD for a dead player
//   whatever it holds; at 0 rounds AMMO_OUT (a gun in hand) or AMMO_OUT_FIST
//   (the fist) plus the seconds to the refill (sim/actors.ts stepRefill): 5 on
//   the tick the last round goes (a count of 1), then 4, 3, 2 and 1, TICK_HZ
//   ticks each, to the tick before the rounds land (REFILL_TICKS); 5 too for a
//   count of 0 at 0 rounds, clamped (a state from before the count; unclamped
//   it would read 6).
// - The top line's text (R22's stand-in, at the user's request: the player
//   dies and the card says so; one full line in every build, at the user's
//   request of 2026-12-03): HP h AR a AM m Wn K123, from Session.health,
//   .armor, .ammo, .weapon and .keys, each key's number while it is held,
//   else '-'.
// - The texts: KILLS n; OUT OF AMMO, +5 in Ns and, with a gun in hand, 3 fist;
//   LOW AMMO and 2 needs 5; nothing while off or dead. The keys are the
//   bindings' (controls.ts KEY_WEAPONS through legend.ts keyLabel) and the
//   numbers tuning.ts's. Printable ASCII, the lines joined by a line feed.
// - The status line's rule, a pure fold over a sequence of states as the page
//   module makes it (on each change): it speaks by dry spell, which starts when
//   the signal first shows and ends at LAUNCHER_AMMO + 1 rounds or at death.
//   Low from off says the low message, the spell's first out the out message,
//   and off after an out "Ammo back.", each once; nothing else speaks (the
//   refill's out to low, a later out, a swap between a gun and the fist, the
//   countdown, a death). The controls: the rule that spoke on every change of
//   kind, and one that took a death for off, each fail these sequences.

import { describe, expect, it } from 'vitest';
import { KEY_WEAPONS } from '../../src/core/input/controls.ts';
import { keyLabel } from '../../src/core/input/legend.ts';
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
  ammoText,
  killsText,
  lineText,
  refillSeconds,
  SAID_LOW,
  SAID_NONE,
  SAID_OUT,
  statusSaid,
  statusSays,
} from '../../src/core/input/status.ts';
import { KEY_MASK, Tag } from '../../src/core/render/contracts.ts';
import { AMMO_MAX, ARMOR_MAX, LAUNCHER_AMMO, PLAYER_MAX_HEALTH, PLAYER_START_AMMO, REFILL_AMMO, REFILL_TICKS, TICK_HZ } from '../../src/core/tuning.ts';

const PRINTABLE = /^[\x20-\x7E]+$/;
const SECONDS = REFILL_TICKS / TICK_HZ;
/** Every state the signal can be in: off, low, dead, and out with a gun or the fist at each second of the countdown. */
const STATES: readonly number[] = [AMMO_OFF, AMMO_LOW, AMMO_DEAD, ...[1, 2, 3, 4, 5].flatMap((s) => [AMMO_OUT + s, AMMO_OUT_FIST + s])];
/** The key that selects weapon w, as the legend names it. */
const keyOf = (w: number): string => keyLabel(KEY_WEAPONS.find((k) => k.weapon === w)?.code ?? '');

/** The status line's writes over `states` (from off), as the page makes them: on each change, what `says` says, and the memory `said` after it. */
function spoken(states: readonly number[], says = statusSays, after = statusSaid): { at: number; text: string }[] {
  const out: { at: number; text: string }[] = [];
  let prev = AMMO_OFF;
  let said = SAID_NONE;
  states.forEach((s, at) => {
    if (s === prev) return;
    const text = says(said, s);
    said = after(said, s);
    prev = s;
    if (text !== '') out.push({ at, text });
  });
  return out;
}
const texts = (states: readonly number[]): string[] => spoken(states).map((w) => w.text);

describe("the signal's state", () => {
  it('kind·8 + the seconds: off 0, out with a gun 8 + s, out with the fist 16 + s, low 24, dead 32', () => {
    expect([AMMO_OFF, AMMO_OUT, AMMO_OUT_FIST, AMMO_LOW, AMMO_DEAD]).toEqual([0, 8, 16, 24, 32]);
    expect(SECONDS, 'the seconds fit under the kind').toBeLessThan(8);
  });

  it(`off from ${LAUNCHER_AMMO + 1} rounds to AMMO_MAX, low at 1 to ${LAUNCHER_AMMO}, out at 0 by the weapon in hand; the same for every refill count`, () => {
    for (let ammo = 0; ammo <= AMMO_MAX; ammo++) {
      for (const weapon of [1, 2, 3]) {
        for (const refill of [0, 1, 150, REFILL_TICKS]) {
          const want = ammo > LAUNCHER_AMMO ? AMMO_OFF : ammo > 0 ? AMMO_LOW : (weapon === 3 ? AMMO_OUT_FIST : AMMO_OUT) + refillSeconds(refill);
          expect(ammoStateOf(true, ammo, weapon, refill), `${ammo} rounds, weapon ${weapon}, count ${refill}`).toBe(want);
        }
      }
    }
    expect([1, 2, 3, 4, 5].map((n) => ammoStateOf(true, n, 1, 0))).toEqual([AMMO_LOW, AMMO_LOW, AMMO_LOW, AMMO_LOW, AMMO_LOW]);
    expect(ammoStateOf(true, 6, 1, 0), 'six rounds: off').toBe(AMMO_OFF);
  });

  it('dead whatever the player holds: AMMO_DEAD at every ammo, weapon and count', () => {
    for (const ammo of [0, 1, LAUNCHER_AMMO, LAUNCHER_AMMO + 1, AMMO_MAX]) for (const weapon of [1, 2, 3]) for (const refill of [0, 37, REFILL_TICKS]) expect(ammoStateOf(false, ammo, weapon, refill)).toBe(AMMO_DEAD);
  });

  it(`the countdown: ${SECONDS} on the tick the last round goes (a count of 1), then 4, 3, 2 and 1, ${TICK_HZ} ticks each, to the tick before the rounds land (${REFILL_TICKS}); ${SECONDS} at a count of 0, clamped (unclamped, 6)`, () => {
    const seen = Array.from({ length: REFILL_TICKS }, (_, k) => refillSeconds(k + 1));
    expect(seen).toEqual(Array.from({ length: REFILL_TICKS }, (_, k) => SECONDS - Math.floor(k / TICK_HZ)));
    expect([seen[0], seen[TICK_HZ - 1], seen[TICK_HZ], seen[REFILL_TICKS - 1]]).toEqual([5, 5, 4, 1]);
    for (let s = 1; s <= SECONDS; s++) expect(seen.filter((x) => x === s), `${s} s`).toHaveLength(TICK_HZ);
    expect(refillSeconds(0), 'a count of 0 at 0 rounds: clamped').toBe(SECONDS);
    expect(Math.ceil((REFILL_TICKS + 1 - 0) / TICK_HZ), 'the control: unclamped it reads 6').toBe(6);
  });
});

describe("the signal's and the counter's text", () => {
  it('OUT OF AMMO, +5 in Ns and, with a gun in hand, 3 fist; LOW AMMO, 2 needs 5; nothing off or dead; KILLS n', () => {
    for (let s = 1; s <= SECONDS; s++) {
      expect(ammoText(AMMO_OUT + s)).toBe(`OUT OF AMMO\n+5 in ${s}s\n3 fist`);
      expect(ammoText(AMMO_OUT_FIST + s)).toBe(`OUT OF AMMO\n+5 in ${s}s`);
    }
    expect(ammoText(AMMO_LOW)).toBe('LOW AMMO\n2 needs 5');
    expect([ammoText(AMMO_OFF), ammoText(AMMO_DEAD)]).toEqual(['', '']);
    expect([0, 1, 26, 999, 1024].map(killsText)).toEqual(['KILLS 0', 'KILLS 1', 'KILLS 26', 'KILLS 999', 'KILLS 1024']);
  });

  it("the top line: HP h AR a AM m Wn K123, each key's number while it is held, else '-'", () => {
    expect(lineText(PLAYER_MAX_HEALTH, 0, PLAYER_START_AMMO, 1, 0), 'the start').toBe('HP 100 AR 0 AM 50 W1 K---');
    expect(lineText(80, 0, 22, 1, 0), "the user's example").toBe('HP 80 AR 0 AM 22 W1 K---');
    expect([lineText(94, 0, 50, 1, 0), lineText(58, 0, 5, 1, 0), lineText(58, 0, 0, 3, 0)], 'the first hit, 5 rounds left, none left with the fist').toEqual(['HP 94 AR 0 AM 50 W1 K---', 'HP 58 AR 0 AM 5 W1 K---', 'HP 58 AR 0 AM 0 W3 K---']);
    expect(lineText(0, 0, 50, 1, 0), 'dead: the health never below 0').toBe('HP 0 AR 0 AM 50 W1 K---');
    expect([Tag.key1, Tag.key2, Tag.key3, Tag.key1 | Tag.key3, KEY_MASK].map((k) => lineText(4, 50, 5, 2, k))).toEqual(['HP 4 AR 50 AM 5 W2 K1--', 'HP 4 AR 50 AM 5 W2 K-2-', 'HP 4 AR 50 AM 5 W2 K--3', 'HP 4 AR 50 AM 5 W2 K1-3', 'HP 4 AR 50 AM 5 W2 K123']);
    expect([1, 2, 3, 4].map((w) => lineText(92, 0, 0, w, 0))).toEqual(['HP 92 AR 0 AM 0 W1 K---', 'HP 92 AR 0 AM 0 W2 K---', 'HP 92 AR 0 AM 0 W3 K---', 'HP 92 AR 0 AM 0 W4 K---']);
    expect([lineText(100, 0, 30, 4, 0), lineText(100, 0, 10, 1, 0)], 'a throw, then the rifle back under its cost').toEqual(['HP 100 AR 0 AM 30 W4 K---', 'HP 100 AR 0 AM 10 W1 K---']);
    const widest = lineText(PLAYER_MAX_HEALTH, ARMOR_MAX, AMMO_MAX, 4, KEY_MASK);
    expect([widest, widest.length], 'the widest: 28 characters').toEqual(['HP 100 AR 100 AM 200 W4 K123', 28]);
    // Bits other than the keys' (the tags' door, switch and lift flags) never show.
    expect(lineText(100, 0, 50, 1, ~KEY_MASK & 0xff)).toBe('HP 100 AR 0 AM 50 W1 K---');
  });

  it('the keys come from the bindings (KEY_WEAPONS, keyLabel) and the numbers from tuning.ts: 2 needs LAUNCHER_AMMO, +REFILL_AMMO, 3 fist', () => {
    expect([keyOf(2), keyOf(3)]).toEqual(['2', '3']);
    expect(ammoText(AMMO_LOW)).toBe(`LOW AMMO\n${keyOf(2)} needs ${LAUNCHER_AMMO}`);
    expect(ammoText(AMMO_OUT + 4)).toBe(`OUT OF AMMO\n+${REFILL_AMMO} in 4s\n${keyOf(3)} fist`);
    expect(AMMO_LOW_MESSAGE).toBe(`Low ammo: ${keyOf(2)} needs ${LAUNCHER_AMMO}.`);
    expect(AMMO_OUT_MESSAGE).toBe(`Out of ammo. ${REFILL_AMMO} more in ${SECONDS} seconds; ${keyOf(3)} is the fist; kills drop ammo.`);
  });

  it('the status messages: Low ammo: 2 needs 5. Out of ammo. 5 more in 5 seconds; 3 is the fist; kills drop ammo. Ammo back.', () => {
    expect([AMMO_LOW_MESSAGE, AMMO_OUT_MESSAGE, AMMO_BACK_MESSAGE]).toEqual(['Low ammo: 2 needs 5.', 'Out of ammo. 5 more in 5 seconds; 3 is the fist; kills drop ammo.', 'Ammo back.']);
  });

  it('shown exactly when it has text: every state but off and dead', () => {
    for (const s of STATES) expect(ammoShown(s), String(s)).toBe(ammoText(s) !== '');
    expect(STATES.filter(ammoShown)).toHaveLength(STATES.length - 2);
  });

  it('every line of every text and message is printable ASCII and names no game (negative control: an arrow or a curly quote is not printable ASCII)', () => {
    const all = [...STATES.map(ammoText).filter((t) => t !== ''), killsText(0), killsText(1024), lineText(100, 0, 50, 1, 0), lineText(0, 100, 200, 4, KEY_MASK), AMMO_LOW_MESSAGE, AMMO_OUT_MESSAGE, AMMO_BACK_MESSAGE];
    for (const t of all) {
      for (const line of t.split('\n')) expect(line, JSON.stringify(t)).toMatch(PRINTABLE);
      expect(t.toLowerCase()).not.toContain('doom');
    }
    expect('+5 → 4s').not.toMatch(PRINTABLE);
    expect('‘fist’').not.toMatch(PRINTABLE);
  });
});

describe("the status line's rule: by dry spell, each message once", () => {
  const out = (s: number): number => AMMO_OUT + s;
  const fist = (s: number): number => AMMO_OUT_FIST + s;

  it("what it says and remembers on each change: low from no spell, the spell's first out, off after an out; nothing else", () => {
    const table: [said: number, state: number, says: string, after: number][] = [
      [SAID_NONE, AMMO_LOW, AMMO_LOW_MESSAGE, SAID_LOW],
      [SAID_NONE, out(5), AMMO_OUT_MESSAGE, SAID_OUT],
      [SAID_NONE, fist(3), AMMO_OUT_MESSAGE, SAID_OUT],
      [SAID_NONE, AMMO_OFF, '', SAID_NONE],
      [SAID_NONE, AMMO_DEAD, '', SAID_NONE],
      [SAID_LOW, AMMO_LOW, '', SAID_LOW],
      [SAID_LOW, out(5), AMMO_OUT_MESSAGE, SAID_OUT],
      [SAID_LOW, AMMO_OFF, '', SAID_NONE],
      [SAID_LOW, AMMO_DEAD, '', SAID_NONE],
      [SAID_OUT, out(4), '', SAID_OUT],
      [SAID_OUT, fist(4), '', SAID_OUT],
      [SAID_OUT, AMMO_LOW, '', SAID_OUT],
      [SAID_OUT, AMMO_OFF, AMMO_BACK_MESSAGE, SAID_NONE],
      [SAID_OUT, AMMO_DEAD, '', SAID_NONE],
    ];
    for (const [said, state, says, after] of table) expect([statusSays(said, state), statusSaid(said, state)], `said ${said}, to ${state}`).toEqual([says, after]);
  });

  it('a held-fire cycle (low, out counting down, the refill to low, out again) says the low and the out message once each; Ammo back. after an out; nothing after a low alone', () => {
    const cycle = [AMMO_LOW, out(5), out(4), out(3), out(2), out(1), AMMO_LOW];
    expect(texts([AMMO_OFF, ...cycle, ...cycle, ...cycle])).toEqual([AMMO_LOW_MESSAGE, AMMO_OUT_MESSAGE]);
    expect(texts([AMMO_OFF, ...cycle, out(5), AMMO_OFF])).toEqual([AMMO_LOW_MESSAGE, AMMO_OUT_MESSAGE, AMMO_BACK_MESSAGE]);
    expect(texts([AMMO_OFF, AMMO_LOW, AMMO_OFF]), 'off after a low alone').toEqual([AMMO_LOW_MESSAGE]);
    expect(texts([AMMO_OFF, out(5), AMMO_OFF]), 'off after an out from off').toEqual([AMMO_OUT_MESSAGE, AMMO_BACK_MESSAGE]);
  });

  it('a swap between a gun and the fist at 0 says nothing, nor does a death at 0 or at 3 rounds; a new spell after the death speaks again', () => {
    const swaps = Array.from({ length: 40 }, (_, k) => (k % 2 === 0 ? fist(4) : out(4)));
    expect(spoken([AMMO_OFF, AMMO_LOW, out(5), ...swaps]).map((w) => w.at)).toEqual([1, 2]);
    expect(texts([AMMO_OFF, AMMO_LOW, out(5), out(4), AMMO_DEAD])).toEqual([AMMO_LOW_MESSAGE, AMMO_OUT_MESSAGE]);
    expect(texts([AMMO_OFF, AMMO_LOW, AMMO_DEAD])).toEqual([AMMO_LOW_MESSAGE]);
    expect(texts([AMMO_OFF, AMMO_LOW, out(5), AMMO_DEAD, AMMO_LOW]), 'restored alive after the death: a new spell').toEqual([AMMO_LOW_MESSAGE, AMMO_OUT_MESSAGE, AMMO_LOW_MESSAGE]);
  });

  it('the controls: speaking on every change of kind repeats itself on every refill and every swap; taking a death for off says Ammo back. at the death', () => {
    const message = (s: number): string => (s === AMMO_OFF ? AMMO_BACK_MESSAGE : s === AMMO_LOW ? AMMO_LOW_MESSAGE : s === AMMO_DEAD ? '' : AMMO_OUT_MESSAGE);
    /** The first rule: a message on every change of kind (state >> 3), whatever was said. */
    const everyKind = (states: readonly number[]): string[] => {
      const w: string[] = [];
      let prev = AMMO_OFF;
      for (const s of states) {
        if (s >> 3 !== prev >> 3 && message(s) !== '') w.push(message(s));
        prev = s;
      }
      return w;
    };
    const cycle = [AMMO_LOW, out(5), out(1), AMMO_LOW];
    expect(everyKind([AMMO_OFF, ...cycle, ...cycle, ...cycle]).length, 'three refill cycles').toBeGreaterThan(2);
    expect(everyKind([AMMO_OFF, AMMO_LOW, out(5), fist(5), out(5)]).length, 'two swaps at 0').toBeGreaterThan(2);
    // A death read as off (state 0): the rule's own off says Ammo back. after an out.
    const asOff = (states: readonly number[]): number[] => states.map((s) => (s === AMMO_DEAD ? AMMO_OFF : s));
    expect(texts(asOff([AMMO_OFF, AMMO_LOW, out(5), AMMO_DEAD]))).toContain(AMMO_BACK_MESSAGE);
  });
});
