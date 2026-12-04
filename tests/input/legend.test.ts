// The key legend's table (src/core/input/legend.ts; the strip under the 3D view
// is src/web/ui/legend.ts, tested in tests/gl/legend.browser.test.ts). It is
// generated from the bindings: the game keys (controls.ts KEY_BUTTONS and
// KEY_WEAPONS), the Shift keys that turn and strafe fast (controls.ts
// FAST_KEYS), the immortal toggle (controls.ts IMMORTAL_KEY, with Shift), the
// copy shortcut (copy.ts COPY_KEY_CODE, with Shift) and the pause key
// (dialog.ts PAUSE_KEY_CODE).
//
// - Every key the page binds is listed exactly once, no entry names a key it
//   does not bind, and every button and every weapon has a key, listed with
//   its action: the guns' keys under weapon, the fist's under fist, the bomb's
//   under bomb, both Shift keys under fast; a planted stale entry fails (the
//   negative controls).
// - Each key does what its entry says, pressed on a fresh Controls as
//   devices.ts presses it (Shift's level from the keydown's shiftKey, then the
//   key), or by the copy and pause rules (copy with exactly its Shift, the
//   pause key with Shift held or not); the table, string by string, and
//   every string printable ASCII. The fast entry's two keys, both labelled
//   Shift, show as one (shownKeys); every other entry shows every key.
// - FAST_HINT, the start dialog's sentence on Shift, names what the table
//   names: the Shift keys' label and the two actions Shift speeds.
// - Discovery: every key from A to Z, 0 to 9, the arrows, Space, Enter,
//   NumpadEnter, Escape, Tab and F1 to F12, with and without Shift, and the
//   Shift keys themselves, that does anything on a fresh Controls or by the
//   copy and pause rules is a bound key, so a binding added without its
//   legend entry fails here (negative controls: with Shift+I or the Shift keys
//   left out of the bound keys, they are found). Fast counts as Shift's own,
//   never as the key pressed with it.

import { describe, expect, it } from 'vitest';
import { createControls, FAST_KEYS, IMMORTAL_KEY, isGameKey, KEY_BUTTONS, KEY_WEAPONS, keyDown, syncShift } from '../../src/core/input/controls.ts';
import { COPY_KEY_CODE, isCopyShortcut } from '../../src/core/input/copy.ts';
import { isPauseKey, PAUSE_KEY_CODE } from '../../src/core/input/dialog.ts';
import { FAST_HINT, keyLabel, legendGroupsWith, legendKey, PLAYER_LEGEND, playerLegend, shownKeys, type LegendEntry, type LegendKey, type LegendRun } from '../../src/core/input/legend.ts';
import { Button, createPendingInput } from '../../src/core/sim/input.ts';

const PRINTABLE = /^[\x20-\x7E]+$/;

/** A listed key as one string: its code, with `Shift+` when it is held with Shift. */
const keyId = (k: LegendKey): string => (k.shift ? `Shift+${k.code}` : k.code);

/** Every key the page binds, as keyId writes it: the game keys, the Shift keys, the immortal toggle and the copy shortcut (with Shift) and the pause key. */
const BOUND: readonly string[] = [...KEY_BUTTONS.map((k) => k.code), ...FAST_KEYS, ...KEY_WEAPONS.map((k) => k.code), `Shift+${IMMORTAL_KEY.code}`, `Shift+${COPY_KEY_CODE}`, PAUSE_KEY_CODE];

/** The entry a weapon's keys are listed under: the rifle's and the launcher's under weapon, the fist's and the bomb's under their own. */
const WEAPON_ACTION: ReadonlyMap<number, string> = new Map([
  [1, 'weapon'],
  [2, 'weapon'],
  [3, 'fist'],
  [4, 'bomb'],
]);

/** Whether a listed key drives button `bit`: Fast's keys are the Shift keys (controls.ts FAST_KEYS, a level, no game key), every other button's KEY_BUTTONS'. */
const drives = (k: LegendKey, bit: number): boolean => (bit === Button.Fast ? FAST_KEYS.includes(k.code) : KEY_BUTTONS.some((b) => b.code === k.code && b.button === bit));

/** What is wrong with a legend table, against the bindings (`bound`, BOUND by default); [] when nothing is. */
function problems(table: readonly LegendEntry[], bound: readonly string[] = BOUND): string[] {
  const out: string[] = [];
  const listed = table.flatMap((e) => e.keys.map(keyId));
  for (const b of bound) {
    const n = listed.filter((x) => x === b).length;
    if (n !== 1) out.push(`${b} is listed ${n} times`);
  }
  for (const x of listed) if (!bound.includes(x)) out.push(`${x} is not bound`);
  const keys = table.flatMap((e) => e.keys).filter((k) => !k.shift);
  for (const [name, bit] of Object.entries(Button)) if (!keys.some((k) => drives(k, bit))) out.push(`${name} has no key`);
  for (const w of [1, 2, 3, 4]) if (!keys.some((k) => KEY_WEAPONS.some((b) => b.code === k.code && b.weapon === w))) out.push(`weapon ${w} has no key`);
  for (const e of table) {
    if (e.keys.length === 0) out.push(`${e.action} lists no key`);
    for (const k of e.keys) {
      const w = k.shift ? undefined : KEY_WEAPONS.find((b) => b.code === k.code)?.weapon;
      if (w !== undefined && e.action !== WEAPON_ACTION.get(w)) out.push(`${keyId(k)} picks weapon ${w} but is listed under ${e.action}`);
      if (!k.shift && FAST_KEYS.includes(k.code) && e.action !== 'fast') out.push(`${keyId(k)} holds Fast but is listed under ${e.action}`);
    }
    for (const k of e.keys) if (k.label !== legendKey(k.code, k.shift).label) out.push(`${JSON.stringify(k.label)} does not name ${keyId(k)}`);
    for (const s of [e.action, ...e.keys.map((k) => k.label)]) if (!PRINTABLE.test(s)) out.push(`${JSON.stringify(s)} is not printable ASCII`);
  }
  return out;
}

const NAMES = new Map<number, string>(Object.entries(Button).map(([name, bit]) => [bit, name]));
const press = (k: LegendKey, shift: boolean) => ({ code: k.code, shiftKey: shift, ctrlKey: false, metaKey: false, altKey: false, repeat: false });

/** A fresh Controls' pending input after one keydown of `code`, with Shift or not, as devices.ts takes it: Shift's level from its shiftKey, then the key. */
function pendingAfter(code: string, shift: boolean) {
  const c = createControls();
  syncShift(c, shift);
  keyDown(c, code, false, shift);
  return c.pending;
}

/**
 * What a listed key does: the button it holds (a Shift key's own keydown, which reports Shift, holds Fast), the weapon it
 * picks or the immortal toggle it latches on a fresh Controls, or 'copy' or 'pause' by those rules.
 */
function effect(k: LegendKey): string {
  if (FAST_KEYS.includes(k.code)) return NAMES.get(pendingAfter(k.code, true).held) ?? 'nothing';
  if (!isGameKey(k.code)) {
    // The page's own keys: copy needs exactly its listed Shift; the pause key pauses with Shift held and without, as players
    // hold Shift through play.
    if (isCopyShortcut(press(k, k.shift), 'other') && !isCopyShortcut(press(k, !k.shift), 'other')) return 'copy';
    if (isPauseKey(press(k, k.shift)) && isPauseKey(press(k, !k.shift))) return 'pause';
    return 'nothing';
  }
  // The immortal toggle needs exactly its listed Shift too: Shift+I latches it, plain I nothing.
  if (pendingAfter(k.code, k.shift).immortal === 1 && pendingAfter(k.code, !k.shift).immortal === 0) return 'immortal';
  if (k.shift) return 'a game key listed with Shift';
  const p = pendingAfter(k.code, false);
  return p.weapon !== 0 ? `weapon ${p.weapon}` : (NAMES.get(p.held) ?? `buttons ${p.held}`);
}

/** The codes the discovery test presses: A to Z, 0 to 9, the arrows, Space, Enter, NumpadEnter, Escape, Tab, F1 to F12 and the Shift keys. */
const CODES: readonly string[] = [
  ...[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((l) => `Key${l}`),
  ...Array.from({ length: 10 }, (_, d) => `Digit${d}`),
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Enter', 'NumpadEnter', 'Escape', 'Tab',
  ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
  'ShiftLeft', 'ShiftRight',
];

/**
 * Every key, as keyId writes it, that does anything: changes a fresh Controls' pending input, or is the copy or pause key.
 * Fast is Shift's own (a Shift key's keydown reports Shift, and holds it), never the key pressed with Shift: Shift+Q holds
 * Fast, as Shift alone does, and Q nothing, so it is not found.
 */
function discovered(): string[] {
  const idle = JSON.stringify(createPendingInput());
  const out: string[] = [];
  for (const code of CODES) {
    const shiftKey = FAST_KEYS.includes(code);
    for (const shift of [false, true]) {
      const k = press({ code, shift, label: '' }, shift);
      const p = pendingAfter(code, shift);
      const own = shiftKey ? p : { ...p, held: p.held & ~Button.Fast };
      if (JSON.stringify(own) !== idle || isCopyShortcut(k, 'other') || isPauseKey(k)) out.push(shift && !shiftKey ? `Shift+${code}` : code);
    }
  }
  return out;
}

/** The discovered keys `bound` misses. A game key that does the same with Shift (Shift+W moves like W) is bound by its plain code. */
const unbound = (bound: readonly string[]): string[] => discovered().filter((id) => !bound.includes(id) && !(id.startsWith('Shift+') && bound.includes(id.slice(6)) && discovered().includes(id.slice(6))));

/** The table's entry that lists a key driving `bit`. */
const entryOf = (bit: number): LegendEntry | undefined => PLAYER_LEGEND.find((e) => e.keys.some((k) => !k.shift && drives(k, bit)));

/** What a sentence on Shift fails to name, against the table: the fast entry's key as shown (Shift), the turn's and the strafe's actions, and its own. */
function hintProblems(hint: string): string[] {
  const [fast, turn, strafe] = [Button.Fast, Button.TurnLeft, Button.StrafeLeft].map(entryOf);
  if (fast === undefined || turn === undefined || strafe === undefined) return ['the table has no fast, turn or strafe entry'];
  const words = [...shownKeys(fast).map((k: LegendKey) => k.label), turn.action, strafe.action, fast.action];
  return words.filter((w) => !new RegExp(`\\b${w}\\b`).test(hint)).map((w) => `${JSON.stringify(hint)} does not name ${w}`);
}

describe('the key legend', () => {
  it('lists every key the page binds exactly once and nothing else; every button and every weapon has a key, under its action (the fist under fist, the bomb under bomb, both Shift keys under fast)', () => {
    expect(problems(PLAYER_LEGEND)).toEqual([]);
  });

  it('negative controls: a planted stale entry fails, and so does a dropped, doubled or misnamed one', () => {
    const entry = (action: string, ...keys: LegendKey[]): LegendEntry => ({ keys, action });
    const without = (action: string): LegendEntry[] => PLAYER_LEGEND.filter((e) => e.action !== action);
    const relabel = (action: string, label: string): LegendEntry[] => PLAYER_LEGEND.map((e) => (e.action === action ? { ...e, keys: e.keys.map((k) => ({ ...k, label })) } : e));
    const cases: [string, LegendEntry[], string[]][] = [
      ['a stale entry: a key the game does not bind', [...PLAYER_LEGEND, entry('jump', legendKey('KeyQ'))], ['KeyQ is not bound']],
      ['a stale code: use on F, not E', PLAYER_LEGEND.map((e) => (e.action === 'use' ? entry('use', legendKey('KeyF')) : e)), ['KeyE is listed 0 times', 'KeyF is not bound', 'Use has no key']],
      ['a dropped entry: no use', without('use'), ['KeyE is listed 0 times', 'Use has no key']],
      ['no fast entry', without('fast'), ['ShiftLeft is listed 0 times', 'ShiftRight is listed 0 times', 'Fast has no key']],
      ['one Shift key only', PLAYER_LEGEND.map((e) => (e.action === 'fast' ? entry('fast', legendKey(FAST_KEYS[0] ?? '')) : e)), ['ShiftRight is listed 0 times']],
      ['the Shift keys under turn', without('fast').map((e) => (e.action === 'turn' ? { ...e, keys: [...e.keys, ...FAST_KEYS.map((c) => legendKey(c))] } : e)), ['ShiftLeft holds Fast but is listed under turn', 'ShiftRight holds Fast but is listed under turn']],
      ['a dropped weapon key', PLAYER_LEGEND.map((e) => (e.action === 'weapon' ? { ...e, keys: e.keys.slice(0, 1) } : e)), ['Digit2 is listed 0 times', 'weapon 2 has no key']],
      ['no fist entry: 1/2 weapon alone', without('fist'), ['Digit3 is listed 0 times', 'weapon 3 has no key']],
      [
        'the fist folded into weapon: 1/2/3 weapon',
        without('fist').map((e) => (e.action === 'weapon' ? { ...e, keys: [...e.keys, legendKey('Digit3')] } : e)),
        ['Digit3 picks weapon 3 but is listed under weapon'],
      ],
      ['a gun under fist', PLAYER_LEGEND.map((e) => (e.action === 'fist' ? entry('fist', legendKey('Digit1')) : e.action === 'weapon' ? entry('weapon', legendKey('Digit3'), legendKey('Digit2')) : e)), ['Digit3 picks weapon 3 but is listed under weapon', 'Digit1 picks weapon 1 but is listed under fist']],
      ['no bomb entry', without('bomb'), ['Digit4 is listed 0 times', 'weapon 4 has no key']],
      [
        'the bomb folded into the fist: 3/4 fist',
        without('bomb').map((e) => (e.action === 'fist' ? { ...e, keys: [...e.keys, legendKey('Digit4')] } : e)),
        ['Digit4 picks weapon 4 but is listed under fist'],
      ],
      ['the bomb under weapon: 1/2/4 weapon', without('bomb').map((e) => (e.action === 'weapon' ? { ...e, keys: [...e.keys, legendKey('Digit4')] } : e)), ['Digit4 picks weapon 4 but is listed under weapon']],
      ['a doubled key', [...PLAYER_LEGEND, entry('forward', legendKey('KeyW'))], ['KeyW is listed 2 times']],
      ['copy without its Shift', PLAYER_LEGEND.map((e) => (e.action === 'copy' ? entry(e.action, legendKey(COPY_KEY_CODE)) : e)), ['Shift+KeyC is listed 0 times', 'KeyC is not bound']],
      ['immortal without its Shift', PLAYER_LEGEND.map((e) => (e.action === 'immortal' ? entry(e.action, legendKey(IMMORTAL_KEY.code)) : e)), ['Shift+KeyI is listed 0 times', 'KeyI is not bound']],
      ['no immortal', without('immortal'), ['Shift+KeyI is listed 0 times']],
      ['no pause', without('pause'), ['Escape is listed 0 times']],
      ['a label that names another key', relabel('fire', 'Enter'), ['"Enter" does not name Space']],
      ['a label that is not printable ASCII', relabel('pause', 'Esc →'), ['"Esc →" does not name Escape', '"Esc →" is not printable ASCII']],
      ['an entry with no key', [...PLAYER_LEGEND, entry('jump')], ['jump lists no key']],
    ];
    for (const [what, table, want] of cases) expect(problems(table), what).toEqual(want);
  });

  it('each key does what its entry says: on a fresh Controls, or by the copy and pause rules', () => {
    expect(PLAYER_LEGEND.map((e) => [e.action, e.keys.map(effect)])).toEqual([
      ['forward', ['Forward', 'Forward']],
      ['back', ['Back', 'Back']],
      ['strafe', ['StrafeLeft', 'StrafeRight']],
      ['turn', ['TurnLeft', 'TurnRight']],
      ['fast', ['Fast', 'Fast']],
      ['fire', ['Fire']],
      ['use', ['Use']],
      ['weapon', ['weapon 1', 'weapon 2']],
      ['fist', ['weapon 3']],
      ['bomb', ['weapon 4']],
      ['immortal', ['immortal']],
      ['copy', ['copy']],
      ['pause', ['pause']],
    ]);
  });

  it('discovery: every key that does anything, with or without Shift, is a bound key, and every bound key does something; a binding left out of BOUND, or a legend without the fist, the bomb or Shift, is found (the controls)', () => {
    expect(unbound(BOUND)).toEqual([]);
    const found = discovered();
    for (const b of BOUND) expect(found, b).toContain(b);
    expect(found, '3 picks the fist (Shift+3 too)').toEqual(expect.arrayContaining(['Digit3', 'Shift+Digit3']));
    expect(found, '4 picks the bomb (Shift+4 too)').toEqual(expect.arrayContaining(['Digit4', 'Shift+Digit4']));
    // Fast is Shift's own: either Shift key's keydown holds it, and Q pressed with Shift does nothing more.
    expect(found, 'either Shift key holds Fast').toEqual(expect.arrayContaining([...FAST_KEYS]));
    expect(pendingAfter('KeyQ', true).held, 'Shift+Q holds what Shift alone does').toBe(Button.Fast);
    expect(found, 'and Q nothing').not.toContain('Shift+KeyQ');
    // The negative controls: the bound keys without Shift+I, or without the Shift keys; the legend without its fist or fast entry.
    expect(unbound(BOUND.filter((b) => b !== `Shift+${IMMORTAL_KEY.code}`))).toEqual(['Shift+KeyI']);
    expect(problems(PLAYER_LEGEND, BOUND.filter((b) => b !== `Shift+${IMMORTAL_KEY.code}`))).toEqual(['Shift+KeyI is not bound']);
    expect(unbound(BOUND.filter((b) => !FAST_KEYS.includes(b)))).toEqual([...FAST_KEYS]);
    expect(problems(PLAYER_LEGEND.filter((e) => e.action !== 'fist'))).toEqual(['Digit3 is listed 0 times', 'weapon 3 has no key']);
    expect(problems(PLAYER_LEGEND.filter((e) => e.action !== 'bomb'))).toEqual(['Digit4 is listed 0 times', 'weapon 4 has no key']);
    expect(problems(PLAYER_LEGEND.filter((e) => e.action !== 'fast'))).toEqual(['ShiftLeft is listed 0 times', 'ShiftRight is listed 0 times', 'Fast has no key']);
  });

  it('the table, string by string: the pairs grouped (A/D strafe, Left/Right turn, 1/2 weapon), Shift fast after the turn (both Shift keys), then 3 fist and 4 bomb; Shift+I after the weapons; Shift+C, which copies the view as text, is "copy"', () => {
    expect(PLAYER_LEGEND.map((e) => [e.keys.map((k) => k.label), e.action])).toEqual([
      [['W', 'Up'], 'forward'],
      [['S', 'Down'], 'back'],
      [['A', 'D'], 'strafe'],
      [['Left', 'Right'], 'turn'],
      [['Shift', 'Shift'], 'fast'],
      [['Space'], 'fire'],
      [['E'], 'use'],
      [['1', '2'], 'weapon'],
      [['3'], 'fist'],
      [['4'], 'bomb'],
      [['Shift+I'], 'immortal'],
      [['Shift+C'], 'copy'],
      [['Esc'], 'pause'],
    ]);
  });

  it('shows the fast entry as one Shift and every other entry whole (shownKeys); the entry keeps both Shift keys, so the strip shows Shift fast, not Shift/Shift fast (the control: the labels as listed)', () => {
    expect(PLAYER_LEGEND.map((e) => [shownKeys(e).map((k: LegendKey) => k.label), e.action])).toEqual([
      [['W', 'Up'], 'forward'],
      [['S', 'Down'], 'back'],
      [['A', 'D'], 'strafe'],
      [['Left', 'Right'], 'turn'],
      [['Shift'], 'fast'],
      [['Space'], 'fire'],
      [['E'], 'use'],
      [['1', '2'], 'weapon'],
      [['3'], 'fist'],
      [['4'], 'bomb'],
      [['Shift+I'], 'immortal'],
      [['Shift+C'], 'copy'],
      [['Esc'], 'pause'],
    ]);
    for (const e of PLAYER_LEGEND) if (e.action !== 'fast') expect(shownKeys(e), e.action).toEqual(e.keys);
    const fast = PLAYER_LEGEND.find((e) => e.action === 'fast');
    expect(fast?.keys.map((k) => k.code), 'both Shift keys, in the table').toEqual([...FAST_KEYS]);
    expect(fast === undefined ? [] : shownKeys(fast).map((k: LegendKey) => k.code), 'the first shows').toEqual([FAST_KEYS[0]]);
    // The control: every key as listed prints the label twice.
    expect(fast?.keys.map((k) => k.label).join('/')).toBe('Shift/Shift');
  });

  it("FAST_HINT, the start dialog's sentence on Shift, names the Shift keys' label and the actions Shift speeds, as the table has them; printable ASCII (negative control: a sentence naming Alt fails)", () => {
    expect(hintProblems(FAST_HINT)).toEqual([]);
    expect(FAST_HINT).toMatch(PRINTABLE);
    expect(hintProblems('Hold Alt to turn and strafe fast.')).toEqual(['"Hold Alt to turn and strafe fast." does not name Shift']);
    expect(hintProblems('Hold Shift to turn fast.')).toEqual(['"Hold Shift to turn fast." does not name strafe']);
  });

  it('every label and action is printable ASCII (negative control: an arrow or an ellipsis is not)', () => {
    for (const e of PLAYER_LEGEND) for (const s of [e.action, ...e.keys.map((k) => k.label)]) expect(s, e.action).toMatch(PRINTABLE);
    expect('← turn').not.toMatch(PRINTABLE);
    expect('copy…').not.toMatch(PRINTABLE);
  });

  it('is frozen', () => {
    expect(Object.isFrozen(PLAYER_LEGEND)).toBe(true);
    for (const e of PLAYER_LEGEND) {
      expect(Object.isFrozen(e), e.action).toBe(true);
      expect(Object.isFrozen(e.keys), e.action).toBe(true);
      for (const k of e.keys) expect(Object.isFrozen(k), k.code).toBe(true);
    }
  });
});

describe('key labels', () => {
  it('name the physical key, as KeyboardEvent.code does, in printable ASCII', () => {
    const cases: [string, string][] = [
      ['KeyW', 'W'],
      ['KeyE', 'E'],
      ['ArrowUp', 'Up'],
      ['ArrowDown', 'Down'],
      ['ArrowLeft', 'Left'],
      ['ArrowRight', 'Right'],
      ['Digit1', '1'],
      ['Digit2', '2'],
      ['Digit3', '3'],
      ['Space', 'Space'],
      ['ShiftLeft', 'Shift'],
      ['ShiftRight', 'Shift'],
      ['Escape', 'Esc'],
      ['F6', 'F6'],
      ['F10', 'F10'],
      ['Numpad1', 'Numpad1'],
    ];
    for (const [code, label] of cases) expect(keyLabel(code), code).toBe(label);
  });

  it('a key held with Shift is Shift+<label>', () => {
    expect(legendKey('KeyC', true)).toEqual({ code: 'KeyC', shift: true, label: 'Shift+C' });
    expect(legendKey(IMMORTAL_KEY.code, IMMORTAL_KEY.shift).label).toBe('Shift+I');
    expect(legendKey('KeyL', true).label).toBe('Shift+L');
    expect(legendKey('KeyN')).toEqual({ code: 'KeyN', shift: false, label: 'N' });
    expect(Object.isFrozen(legendKey('KeyN'))).toBe(true);
  });
});

describe('the player legend for a run', () => {
  it('lists every entry; without the game keys (?bakeoff=1: the harness turns the view, the keys drive nothing) only copy and pause, and no Shift, which only speeds them', () => {
    expect(playerLegend({ gameKeys: true })).toBe(PLAYER_LEGEND);
    const pageKeys = playerLegend({ gameKeys: false });
    expect(pageKeys.map((e) => e.action)).toEqual(['copy', 'pause']);
    for (const e of pageKeys) for (const k of e.keys) expect(isGameKey(k.code) || FAST_KEYS.includes(k.code), k.code).toBe(false);
    expect(Object.isFrozen(pageKeys)).toBe(true);
  });
});

describe("the strip's groups for a run (legendGroupsWith, given the dev entries of the build: src/web/ui/legend.ts)", () => {
  /** A dev or preview build's dev entries (any will do: the rule never reads them). */
  const DEV: readonly LegendEntry[] = [
    { keys: [legendKey('F6')], action: 'mono' },
    { keys: [legendKey('KeyL', true)], action: 'context loss' },
  ];
  const run = (over: Partial<LegendRun> = {}): LegendRun => ({ record: false, bakeoff: false, perf: false, ...over });
  /** Production's strip: its build has no dev entries. */
  const PRODUCTION = legendGroupsWith(run(), []);

  it("production's is the player's keys only", () => {
    expect(PRODUCTION).toEqual([{ kind: 'player', entries: PLAYER_LEGEND }]);
  });

  it('a dev or preview run lists the player keys, then the dev entries; under ?bakeoff=1 copy and pause, then the dev entries', () => {
    const plain = [{ kind: 'player', entries: PLAYER_LEGEND }, { kind: 'dev', entries: DEV }];
    expect(legendGroupsWith(run(), DEV)).toEqual(plain);
    expect(legendGroupsWith(run({ record: true }), DEV)).toEqual(plain);
    expect(legendGroupsWith(run({ bakeoff: true }), DEV)).toEqual([{ kind: 'player', entries: playerLegend({ gameKeys: false }) }, { kind: 'dev', entries: DEV }]);
  });

  it("a ?perf=1 run's strip is production's, whatever dev entries its build has, so it measures production's grid; the control: the same build's plain run lists them", () => {
    for (const r of [run({ perf: true }), run({ perf: true, record: true })]) expect(legendGroupsWith(r, DEV), JSON.stringify(r)).toEqual(PRODUCTION);
    // With ?bakeoff=1 too: copy and pause, and still no dev entry.
    expect(legendGroupsWith(run({ perf: true, bakeoff: true }), DEV)).toEqual([{ kind: 'player', entries: playerLegend({ gameKeys: false }) }]);
    expect(legendGroupsWith(run(), DEV)).not.toEqual(PRODUCTION);
  });
});
