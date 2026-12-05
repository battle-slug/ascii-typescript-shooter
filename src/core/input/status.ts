// The kill counter's and the out-of-ammo signal's text, the signal's state,
// and the rule its status line speaks by (origin R24, at the user's request:
// "Add a counter of monsters killed", and a clear "out of ammo" signal), and
// the top line's text (R22's stand-in, at the user's request: the player dies
// and the card says so; one full line in every build, at the user's request
// of 2026-12-03: "I prefer to have the top line only with all data"). Pure:
// src/web/ui/status.ts shows the counter at the bottom left of the 3D view
// and the signal stacked over it, says the signal's changes to a screen
// reader, and shows the top line at the top left.
//
// - Page text, never cells: the view's letters belong to creatures and it
//   shows no digits (requirement R3), and cells would put them into copy as
//   text, the goldens and the plane hashes, as for the IMMORTAL label
//   (immortal.ts).
// - The signal's state is one integer, derived from the encoded player (alive,
//   ammo, the weapon in hand and the refill count, sim/actors.ts stepRefill),
//   so the Session reads it with no state of its own (Session.ammoState):
//   AMMO_OFF from LAUNCHER_AMMO + 1 rounds; AMMO_LOW at 1 to LAUNCHER_AMMO,
//   where 2 is refused (the launcher cannot fire); at 0, AMMO_OUT with a gun in
//   hand or AMMO_OUT_FIST with the fist, plus the seconds to the refill;
//   AMMO_DEAD for a dead player, whose refill is frozen (hidden, and silent).
//   So a kind is state >> 3, and the seconds are state & 7.
// - Low reaches LAUNCHER_AMMO, which is REFILL_AMMO (tests/tuning.test.ts pins
//   REFILL_AMMO <= LAUNCHER_AMMO): the refill turns OUT OF AMMO into LOW AMMO
//   in place, so with fire held the box never blinks off; it hides at
//   LAUNCHER_AMMO + 1 rounds (a pickup or a drop) or at death.
// - The countdown (refillSeconds) is ceil((REFILL_TICKS + 1 − count) /
//   TICK_HZ): 5 on the tick the last round goes (the spend's own tick counts
//   1), then 4, 3, 2 and 1, TICK_HZ ticks each, to the tick before the rounds
//   land. A count of 0 at 0 rounds (a state from before the count) would read
//   6 and refill a tick later: it is clamped to REFILL_TICKS / TICK_HZ.
// - The status line speaks by dry spell, never by the countdown (statusSays,
//   statusSaid). A spell starts when the signal first shows and ends at
//   LAUNCHER_AMMO + 1 rounds or at death. Within it: low from off says
//   AMMO_LOW_MESSAGE once; the spell's first out says AMMO_OUT_MESSAGE once;
//   off after an out says AMMO_BACK_MESSAGE once (a pickup or a drop: the
//   refill alone gives REFILL_AMMO rounds, still low). Nothing else speaks: the
//   refill's out to low, a later out, a swap between a gun and the fist at 0,
//   the countdown, a death. What was said is the page's own memory, not render
//   state: a restore shows the restored state at the next upload, and the line
//   may speak once more.
// - The keys are the bindings' (controls.ts KEY_WEAPONS, named as the legend
//   names them, legend.ts keyLabel) and the numbers tuning.ts's, so a
//   rebinding or a retune moves the text with them. Printable ASCII, the
//   signal's lines joined by a line feed (tests/input/status.test.ts). UI
//   text, not sim tuning: none of it goes in tuning.ts, whose hash is in every
//   golden header.

import { Tag } from '../render/contracts.ts';
import { LAUNCHER_AMMO, REFILL_AMMO, REFILL_TICKS, TICK_HZ } from '../tuning.ts';
import { KEY_WEAPONS } from './controls.ts';
import { keyLabel } from './legend.ts';

/** The signal's states, kind·8 + the seconds to the refill: off, out with a gun in hand (+ seconds), out with the fist (+ seconds), low, dead. */
export const AMMO_OFF = 0;
export const AMMO_OUT = 8;
export const AMMO_OUT_FIST = 16;
export const AMMO_LOW = 24;
export const AMMO_DEAD = 32;

/** What the status line has said in the dry spell: none (no spell), the low message, the out message. */
export const SAID_NONE = 0;
export const SAID_LOW = 1;
export const SAID_OUT = 2;

/** The countdown's first second, REFILL_TICKS / TICK_HZ. */
const SECONDS = (REFILL_TICKS / TICK_HZ) | 0;
/** The weapon ids of the launcher and the fist (TickIntent.weapon). */
const LAUNCHER = 2;
const FIST = 3;
/** The key that selects weapon `w`, as the legend names it. */
const keyOf = (w: number): string => keyLabel(KEY_WEAPONS.find((k) => k.weapon === w)?.code ?? '');
const LAUNCHER_KEY = keyOf(LAUNCHER);
const FIST_KEY = keyOf(FIST);

/** What a screen reader hears: entering low, the dry spell's first out, and the ammo back after an out. */
export const AMMO_LOW_MESSAGE = `Low ammo: ${LAUNCHER_KEY} needs ${LAUNCHER_AMMO}.`;
export const AMMO_OUT_MESSAGE = `Out of ammo. ${REFILL_AMMO} more in ${SECONDS} seconds; ${FIST_KEY} is the fist; kills drop ammo.`;
export const AMMO_BACK_MESSAGE = 'Ammo back.';

/**
 * The whole seconds to the refill at refill count `refill` (sim/actors.ts ActorState.refillT, 1 on the tick the last
 * round goes, up to REFILL_TICKS): ceil((REFILL_TICKS + 1 − refill) / TICK_HZ), at most REFILL_TICKS / TICK_HZ. Integers
 * only, so no double crosses the call.
 */
export function refillSeconds(refill: number): number {
  const s = ((REFILL_TICKS + TICK_HZ - refill) / TICK_HZ) | 0;
  return s < SECONDS ? s : SECONDS;
}

/** The signal's state for a player alive or not, with `ammo` rounds, weapon `weapon` in hand and refill count `refill`. */
export function ammoStateOf(alive: boolean, ammo: number, weapon: number, refill: number): number {
  if (!alive) return AMMO_DEAD;
  if (ammo > LAUNCHER_AMMO) return AMMO_OFF;
  if (ammo > 0) return AMMO_LOW;
  return (weapon === FIST ? AMMO_OUT_FIST : AMMO_OUT) + refillSeconds(refill);
}

/** The signal shows in state `state`: every state but off and dead. */
export const ammoShown = (state: number): boolean => state !== AMMO_OFF && state !== AMMO_DEAD;

/** The signal's lines in state `state`, joined by a line feed; '' while it is hidden. */
export function ammoText(state: number): string {
  const kind = state >> 3;
  if (state === AMMO_LOW) return `LOW AMMO\n${LAUNCHER_KEY} needs ${LAUNCHER_AMMO}`;
  if (kind !== AMMO_OUT >> 3 && kind !== AMMO_OUT_FIST >> 3) return '';
  const countdown = `OUT OF AMMO\n+${REFILL_AMMO} in ${state & 7}s`;
  return kind === AMMO_OUT >> 3 ? `${countdown}\n${FIST_KEY} fist` : countdown;
}

/** The kill counter's text. */
export const killsText = (kills: number): string => `KILLS ${kills}`;

/**
 * The top line's text, from Session.health (never below 0), .armor, .ammo, .weapon and .keys (the Tag.key1..3 bits):
 * HP h AR a AM m Wn K123, each key's number while it is held, else '-'.
 */
export const lineText = (health: number, armor: number, ammo: number, weapon: number, keys: number): string =>
  `HP ${health} AR ${armor} AM ${ammo} W${weapon} K${[Tag.key1, Tag.key2, Tag.key3].map((t, i) => ((keys & t) !== 0 ? i + 1 : '-')).join('')}`;

/** What the status line says when the signal's state changes to `state`, having said `said` in this dry spell: a message, or '' for nothing. */
export function statusSays(said: number, state: number): string {
  if (state === AMMO_OFF) return said === SAID_OUT ? AMMO_BACK_MESSAGE : '';
  if (state === AMMO_DEAD) return '';
  if (state === AMMO_LOW) return said === SAID_NONE ? AMMO_LOW_MESSAGE : '';
  return said === SAID_OUT ? '' : AMMO_OUT_MESSAGE;
}

/** What the status line has said in the dry spell after the change to `state`: none again at off or death, which end it. */
export function statusSaid(said: number, state: number): number {
  if (state === AMMO_OFF || state === AMMO_DEAD) return SAID_NONE;
  if (state === AMMO_LOW) return said === SAID_NONE ? SAID_LOW : said;
  return SAID_OUT;
}
