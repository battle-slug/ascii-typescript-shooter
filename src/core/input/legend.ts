// The key legend's table: every key the page binds for the player, with an
// ASCII label and what it does, for the strip under the 3D view (and the start
// and pause dialog); src/web/ui/legend.ts renders it. Pure, and generated from
// the bindings, so the legend never lists a key the page does not bind and
// never misses one it does (tests/input/legend.test.ts):
// - the game keys: controls.ts KEY_BUTTONS and KEY_WEAPONS;
// - the copy shortcut: copy.ts COPY_KEY_CODE, with Shift (isCopyShortcut);
// - the pause key: dialog.ts PAUSE_KEY_CODE, Escape (isPauseKey).
//
// - Entries group pairs: A/D strafe (left, right), Left/Right turn, 1/2 weapon.
//   A button with no key drops its entry, which the tests catch.
// - Actions are short: Shift+C, which copies the view as text, is "copy". On a
//   360 px phone the whole table fits the strip's two lines, so the strip
//   takes at most 3 rows of the grid (tests/gl/legend.browser.test.ts).
// - Labels name the physical key, as the bindings do (KeyboardEvent.code): W is
//   the key in the W position of a US layout, whatever another layout prints
//   on it. They are printable ASCII: Up, not an arrow glyph.
// - Under ?bakeoff=1 the harness turns the view and the game keys drive
//   nothing, so that legend leaves them out (playerLegend, gameKeys false).
// - The dev and preview keys (F6 to F10, Shift+L, N, R and T) are not here:
//   OPTION_DEFS is core-render's and TRIAL_KEYS is src/web's, and this project
//   imports neither. src/web/ui/legend.ts adds them behind __DEV_TOOLS__.
// - UI text, not sim tuning: none of it goes in tuning.ts, whose hash is in
//   every golden header.

import { Button, type ButtonBit } from '../sim/input.ts';
import { isGameKey, KEY_BUTTONS, KEY_WEAPONS } from './controls.ts';
import { COPY_KEY_CODE } from './copy.ts';
import { PAUSE_KEY_CODE } from './dialog.ts';

/** One key of a legend entry. */
export interface LegendKey {
  /** KeyboardEvent.code. */
  readonly code: string;
  /** Held with Shift (the copy shortcut). */
  readonly shift: boolean;
  /** Its name, printable ASCII: W, Up, Space, Shift+C, Esc. */
  readonly label: string;
}

/** One entry: its keys in the order shown (a pair: left then right, or 1 then 2) and what they do. */
export interface LegendEntry {
  readonly keys: readonly LegendKey[];
  /** Printable ASCII, one or two short words: forward, copy. */
  readonly action: string;
}

/** A key's name from its KeyboardEvent.code: KeyW is W, Digit1 is 1, ArrowUp is Up, Escape is Esc; any other code names itself (Space, F6). */
export function keyLabel(code: string): string {
  const m = /^(?:Key([A-Z])|Digit([0-9])|Arrow(Up|Down|Left|Right))$/.exec(code);
  if (m !== null) return m[1] ?? m[2] ?? m[3] ?? code;
  return code === 'Escape' ? 'Esc' : code;
}

/** A legend key: `code`, held with Shift or not, labelled Shift+<name> when it is. */
export function legendKey(code: string, shift = false): LegendKey {
  return Object.freeze({ code, shift, label: shift ? `Shift+${keyLabel(code)}` : keyLabel(code) });
}

const entry = (action: string, keys: readonly LegendKey[]): LegendEntry => Object.freeze({ keys: Object.freeze([...keys]), action });

/** The button entries, in order: each lists the keys of its buttons, a pair its first button's then its second's. */
const BUTTON_ENTRIES: readonly (readonly [action: string, buttons: readonly ButtonBit[]])[] = [
  ['forward', [Button.Forward]],
  ['back', [Button.Back]],
  ['strafe', [Button.StrafeLeft, Button.StrafeRight]],
  ['turn', [Button.TurnLeft, Button.TurnRight]],
  ['fire', [Button.Fire]],
  ['use', [Button.Use]],
];

const buttonKeys = (buttons: readonly ButtonBit[]): LegendKey[] => buttons.flatMap((b) => KEY_BUTTONS.filter((k) => k.button === b).map((k) => legendKey(k.code)));

/** The player's keys: the game keys, then copy (the view as text: Shift+C, as isCopyShortcut wants) and pause (Esc). */
export const PLAYER_LEGEND: readonly LegendEntry[] = Object.freeze(
  [
    ...BUTTON_ENTRIES.map(([action, buttons]) => entry(action, buttonKeys(buttons))),
    entry('weapon', KEY_WEAPONS.map((k) => legendKey(k.code))),
    entry('copy', [legendKey(COPY_KEY_CODE, true)]),
    entry('pause', [legendKey(PAUSE_KEY_CODE)]),
  ].filter((e) => e.keys.length > 0),
);

/** The page's own keys, copy and pause: the entries with no game key. */
const PAGE_LEGEND: readonly LegendEntry[] = Object.freeze(PLAYER_LEGEND.filter((e) => !e.keys.some((k) => isGameKey(k.code))));

/**
 * The player's legend for a run: every entry, or, with gameKeys false (?bakeoff=1,
 * where the harness turns the view and the game keys drive nothing), copy and pause only.
 */
export function playerLegend(run: { readonly gameKeys: boolean }): readonly LegendEntry[] {
  return run.gameKeys ? PLAYER_LEGEND : PAGE_LEGEND;
}
