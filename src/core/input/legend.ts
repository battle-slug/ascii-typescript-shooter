// The key legend's table: every key the page binds for the player, with an
// ASCII label and what it does, for the strip under the 3D view (and the start
// and pause dialog); src/web/ui/legend.ts renders it. Pure, and generated from
// the bindings, so the legend never lists a key the page does not bind and
// never misses one it does (tests/input/legend.test.ts, with a discovery test
// that presses every letter, digit, arrow and function key, with and without
// Shift, and the Shift keys themselves):
// - the game keys: controls.ts KEY_BUTTONS and KEY_WEAPONS;
// - the Shift keys, held for the full turn and strafe rates: controls.ts
//   FAST_KEYS;
// - the immortal mode toggle: controls.ts IMMORTAL_KEY, Shift+I;
// - the copy shortcut: copy.ts COPY_KEY_CODE, with Shift (isCopyShortcut);
// - the pause key: dialog.ts PAUSE_KEY_CODE, Escape (isPauseKey).
//
// - Entries group pairs: A/D strafe (left, right), Left/Right turn, 1/2 weapon.
//   Shift fast comes right after the turn (R22's keyboard stand-ins, at the
//   user's request: either Shift key held turns and strafes at the full rates,
//   and without it both are slower). Its keys are both Shift keys, ShiftLeft
//   and ShiftRight, each labelled Shift: the strip and the dialog show them as
//   one (shownKeys), and the entry keeps both codes, so every bound key is
//   still listed exactly once. Shift is no game key: it speeds the turn and
//   the strafe, and changes no other key.
//   The fist's key has an entry of its own after the guns', 3 fist, so the
//   strip and the dialog name the melee attack (requirement R24's inventory,
//   at the user's request) before the ammo runs out, and so has the bomb's
//   after it, 4 bomb (R24, at the user's request); a rebinding moves the
//   entries, which take their keys from KEY_WEAPONS. Space stays "fire": it
//   fires, strikes or throws with the weapon in hand. A button with no key
//   drops its entry, which the tests catch.
// - Actions are short: Shift+C, which copies the view as text, is "copy", and
//   Shift is "fast", after the user's "faster". On a 360 px phone the thirteen
//   entries take three compact lines of the strip (index.html), so
//   production's strip takes at most 3 rows of the grid on every layout
//   preset; a dev or preview build's, with its dev keys, at most 5
//   (tests/gl/legend.browser.test.ts).
// - FAST_HINT is the start dialog's sentence on Shift (core/input/dialog.ts
//   startIntro): it names the Shift keys' label and the two actions they
//   speed, as the table does.
// - Labels name the physical key, as the bindings do (KeyboardEvent.code): W is
//   the key in the W position of a US layout, whatever another layout prints
//   on it. They are printable ASCII: Up, not an arrow glyph.
// - Under ?bakeoff=1 the harness turns the view and the game keys drive
//   nothing, so that legend leaves them out, and Shift with them, since it
//   only speeds them (playerLegend, gameKeys false).
// - The dev and preview keys (F6 to F10, Shift+L, N, R and T) are not here:
//   OPTION_DEFS is core-render's and TRIAL_KEYS is src/web's, and this project
//   imports neither. src/web/ui/legend.ts adds them behind __DEV_TOOLS__, and
//   legendGroupsWith puts them after the player's, but never in a ?perf=1
//   run, whose strip is production's, so the grid it measures is too.
// - UI text, not sim tuning: none of it goes in tuning.ts, whose hash is in
//   every golden header.

import { Button, type ButtonBit } from '../sim/input.ts';
import { FAST_KEYS, IMMORTAL_KEY, isGameKey, KEY_BUTTONS, KEY_WEAPONS } from './controls.ts';
import { COPY_KEY_CODE } from './copy.ts';
import { PAUSE_KEY_CODE } from './dialog.ts';

/** One key of a legend entry. */
export interface LegendKey {
  /** KeyboardEvent.code. */
  readonly code: string;
  /** Held with Shift (the immortal toggle, the copy shortcut). */
  readonly shift: boolean;
  /** Its name, printable ASCII: W, Up, Space, Shift (either Shift key), Shift+I, Shift+C, Esc. */
  readonly label: string;
}

/** One entry: its keys in the order shown (a pair: left then right, or 1 then 2; two keys labelled alike show once: shownKeys) and what they do. */
export interface LegendEntry {
  readonly keys: readonly LegendKey[];
  /** Printable ASCII, one or two short words: forward, copy. */
  readonly action: string;
}

/**
 * A key's name from its KeyboardEvent.code: KeyW is W, Digit1 is 1, ArrowUp is Up, ShiftLeft and ShiftRight are Shift,
 * Escape is Esc; any other code names itself (Space, F6).
 */
export function keyLabel(code: string): string {
  const m = /^(?:Key([A-Z])|Digit([0-9])|Arrow(Up|Down|Left|Right)|(Shift)(?:Left|Right))$/.exec(code);
  if (m !== null) return m[1] ?? m[2] ?? m[3] ?? m[4] ?? code;
  return code === 'Escape' ? 'Esc' : code;
}

/** A legend key: `code`, held with Shift or not, labelled Shift+<name> when it is. */
export function legendKey(code: string, shift = false): LegendKey {
  return Object.freeze({ code, shift, label: shift ? `Shift+${keyLabel(code)}` : keyLabel(code) });
}

/**
 * The keys an entry shows, in order: a key whose label the key before it already shows is left out, so the fast entry's
 * ShiftLeft and ShiftRight show as one Shift. The entry itself keeps every key it lists.
 */
export function shownKeys(e: LegendEntry): readonly LegendKey[] {
  return e.keys.filter((k, i) => k.label !== e.keys[i - 1]?.label);
}

const entry = (action: string, keys: readonly LegendKey[]): LegendEntry => Object.freeze({ keys: Object.freeze([...keys]), action });

/** The button entries, in order: each lists the keys of its buttons, a pair its first button's then its second's. */
const BUTTON_ENTRIES: readonly (readonly [action: string, buttons: readonly ButtonBit[]])[] = [
  ['forward', [Button.Forward]],
  ['back', [Button.Back]],
  ['strafe', [Button.StrafeLeft, Button.StrafeRight]],
  ['turn', [Button.TurnLeft, Button.TurnRight]],
  ['fast', [Button.Fast]],
  ['fire', [Button.Fire]],
  ['use', [Button.Use]],
];

/** A button's keys: Fast's are the Shift keys (controls.ts FAST_KEYS: a level, no game key), every other button's the game keys that drive it. */
const buttonKeys = (buttons: readonly ButtonBit[]): LegendKey[] =>
  buttons.flatMap((b) => (b === Button.Fast ? FAST_KEYS : KEY_BUTTONS.filter((k) => k.button === b).map((k) => k.code)).map((code) => legendKey(code)));

/** The fist's and the bomb's weapon ids (TickIntent.weapon 3 and 4): each one's keys are listed under its own name, the guns' (1 and 2) as weapon. */
const FIST = 3;
const BOMB = 4;
/** The keys that pick a weapon from `lo` to `hi`. */
const weaponKeys = (lo: number, hi: number): LegendKey[] => KEY_WEAPONS.filter((k) => k.weapon >= lo && k.weapon <= hi).map((k) => legendKey(k.code));

/**
 * The player's keys: the game keys (Shift fast after the turn, the guns' 1/2 weapon, then 3 fist, then 4 bomb, then
 * immortal mode's Shift+I), then copy (the view as text: Shift+C, as isCopyShortcut wants) and pause (Esc).
 */
export const PLAYER_LEGEND: readonly LegendEntry[] = Object.freeze(
  [
    ...BUTTON_ENTRIES.map(([action, buttons]) => entry(action, buttonKeys(buttons))),
    entry('weapon', weaponKeys(1, FIST - 1)),
    entry('fist', weaponKeys(FIST, FIST)),
    entry('bomb', weaponKeys(BOMB, BOMB)),
    entry('immortal', [legendKey(IMMORTAL_KEY.code, IMMORTAL_KEY.shift)]),
    entry('copy', [legendKey(COPY_KEY_CODE, true)]),
    entry('pause', [legendKey(PAUSE_KEY_CODE)]),
  ].filter((e) => e.keys.length > 0),
);

/**
 * The start dialog's sentence on Shift (core/input/dialog.ts startIntro), while the dialog lists the game keys: the fast
 * entry's key and the two entries it speeds, turn and strafe (tests/input/legend.test.ts checks it against the table).
 */
export const FAST_HINT = 'Hold Shift to turn and strafe fast.';

/** The page's own keys, copy and pause: the entries with no game key and no Shift key (Shift only speeds game keys). */
const PAGE_LEGEND: readonly LegendEntry[] = Object.freeze(PLAYER_LEGEND.filter((e) => !e.keys.some((k) => isGameKey(k.code) || FAST_KEYS.includes(k.code))));

/**
 * The player's legend for a run: every entry, or, with gameKeys false (?bakeoff=1,
 * where the harness turns the view and the game keys drive nothing), copy and pause only.
 */
export function playerLegend(run: { readonly gameKeys: boolean }): readonly LegendEntry[] {
  return run.gameKeys ? PLAYER_LEGEND : PAGE_LEGEND;
}

/** A group of the strip's entries: the player's keys, or the dev and preview keys (src/web/ui/legend.ts). */
export interface LegendGroup {
  readonly kind: 'player' | 'dev';
  readonly entries: readonly LegendEntry[];
}

/** What a run changes in the strip: ?record=1 (N marks a tick), ?bakeoff=1 (R and T run the trials; the game keys drive nothing) and ?perf=1. */
export interface LegendRun {
  readonly record: boolean;
  readonly bakeoff: boolean;
  /** ?perf=1, an R20 perf run: the strip is production's. */
  readonly perf: boolean;
}

/**
 * The strip's groups for a run, given the dev entries of its build (src/web/ui/legend.ts; none in production): the player's
 * keys (copy and pause only under ?bakeoff=1), then the dev entries. Never in a ?perf=1 run: its strip is production's, so
 * the grid R20's work gates measure is production's too (the dev group costs a portrait phone 1 or 2 rows, about 1 to 4% of
 * its cells: tests/gl/legend.browser.test.ts), as the debug readout is kept out of it (url-params.ts debugHudWanted).
 */
export function legendGroupsWith(run: LegendRun, dev: readonly LegendEntry[]): readonly LegendGroup[] {
  const player: LegendGroup = { kind: 'player', entries: playerLegend({ gameKeys: !run.bakeoff }) };
  return run.perf || dev.length === 0 ? [player] : [player, { kind: 'dev', entries: dev }];
}
