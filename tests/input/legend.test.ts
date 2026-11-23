// The key legend's table (src/core/input/legend.ts; the strip under the 3D view
// is src/web/ui/legend.ts, tested in tests/gl/legend.browser.test.ts). It is
// generated from the bindings: the game keys (controls.ts KEY_BUTTONS and
// KEY_WEAPONS), the copy shortcut (copy.ts COPY_KEY_CODE, with Shift) and the
// pause key (dialog.ts PAUSE_KEY_CODE).
//
// - Every key the page binds is listed exactly once, no entry names a key it
//   does not bind, and every button and both weapons have a key; a planted
//   stale entry fails (the negative controls).
// - Each key does what its entry says, on a fresh Controls or by the copy and
//   pause rules; the table, string by string, and every string printable ASCII.

import { describe, expect, it } from 'vitest';
import { createControls, isGameKey, KEY_BUTTONS, KEY_WEAPONS, keyDown } from '../../src/core/input/controls.ts';
import { COPY_KEY_CODE, isCopyShortcut } from '../../src/core/input/copy.ts';
import { isPauseKey, PAUSE_KEY_CODE } from '../../src/core/input/dialog.ts';
import { keyLabel, legendGroupsWith, legendKey, PLAYER_LEGEND, playerLegend, type LegendEntry, type LegendKey, type LegendRun } from '../../src/core/input/legend.ts';
import { Button } from '../../src/core/sim/input.ts';

const PRINTABLE = /^[\x20-\x7E]+$/;

/** A listed key as one string: its code, with `Shift+` when it is held with Shift. */
const keyId = (k: LegendKey): string => (k.shift ? `Shift+${k.code}` : k.code);

/** Every key the page binds, as keyId writes it: the game keys, the copy shortcut (with Shift) and the pause key. */
const BOUND: readonly string[] = [...KEY_BUTTONS.map((k) => k.code), ...KEY_WEAPONS.map((k) => k.code), `Shift+${COPY_KEY_CODE}`, PAUSE_KEY_CODE];

/** What is wrong with a legend table, against the bindings; [] when nothing is. */
function problems(table: readonly LegendEntry[]): string[] {
  const out: string[] = [];
  const listed = table.flatMap((e) => e.keys.map(keyId));
  for (const b of BOUND) {
    const n = listed.filter((x) => x === b).length;
    if (n !== 1) out.push(`${b} is listed ${n} times`);
  }
  for (const x of listed) if (!BOUND.includes(x)) out.push(`${x} is not bound`);
  const keys = table.flatMap((e) => e.keys).filter((k) => !k.shift);
  for (const [name, bit] of Object.entries(Button)) if (!keys.some((k) => KEY_BUTTONS.some((b) => b.code === k.code && b.button === bit))) out.push(`${name} has no key`);
  for (const w of [1, 2]) if (!keys.some((k) => KEY_WEAPONS.some((b) => b.code === k.code && b.weapon === w))) out.push(`weapon ${w} has no key`);
  for (const e of table) {
    if (e.keys.length === 0) out.push(`${e.action} lists no key`);
    for (const k of e.keys) if (k.label !== legendKey(k.code, k.shift).label) out.push(`${JSON.stringify(k.label)} does not name ${keyId(k)}`);
    for (const s of [e.action, ...e.keys.map((k) => k.label)]) if (!PRINTABLE.test(s)) out.push(`${JSON.stringify(s)} is not printable ASCII`);
  }
  return out;
}

const NAMES = new Map<number, string>(Object.entries(Button).map(([name, bit]) => [bit, name]));
const press = (k: LegendKey, shift: boolean) => ({ code: k.code, shiftKey: shift, ctrlKey: false, metaKey: false, altKey: false, repeat: false });

/** What a listed key does: the button it holds or the weapon it picks on a fresh Controls, or 'copy' or 'pause' by those rules. */
function effect(k: LegendKey): string {
  if (!isGameKey(k.code)) {
    // The page's own keys: they need exactly the listed Shift.
    if (isCopyShortcut(press(k, k.shift), 'other') && !isCopyShortcut(press(k, !k.shift), 'other')) return 'copy';
    if (isPauseKey(press(k, k.shift)) && !isPauseKey(press(k, !k.shift))) return 'pause';
    return 'nothing';
  }
  if (k.shift) return 'a game key listed with Shift';
  const c = createControls();
  keyDown(c, k.code, false);
  return c.pending.weapon !== 0 ? `weapon ${c.pending.weapon}` : (NAMES.get(c.pending.held) ?? `buttons ${c.pending.held}`);
}

describe('the key legend', () => {
  it('lists every key the page binds exactly once and nothing else; every button and both weapons have a key', () => {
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
      ['a dropped weapon key', PLAYER_LEGEND.map((e) => (e.action === 'weapon' ? { ...e, keys: e.keys.slice(0, 1) } : e)), ['Digit2 is listed 0 times', 'weapon 2 has no key']],
      ['a doubled key', [...PLAYER_LEGEND, entry('forward', legendKey('KeyW'))], ['KeyW is listed 2 times']],
      ['copy without its Shift', PLAYER_LEGEND.map((e) => (e.action === 'copy' ? entry(e.action, legendKey(COPY_KEY_CODE)) : e)), ['Shift+KeyC is listed 0 times', 'KeyC is not bound']],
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
      ['fire', ['Fire']],
      ['use', ['Use']],
      ['weapon', ['weapon 1', 'weapon 2']],
      ['copy', ['copy']],
      ['pause', ['pause']],
    ]);
  });

  it('the table, string by string: the pairs grouped (A/D strafe, Left/Right turn, 1/2 weapon); Shift+C, which copies the view as text, is "copy"', () => {
    expect(PLAYER_LEGEND.map((e) => [e.keys.map((k) => k.label), e.action])).toEqual([
      [['W', 'Up'], 'forward'],
      [['S', 'Down'], 'back'],
      [['A', 'D'], 'strafe'],
      [['Left', 'Right'], 'turn'],
      [['Space'], 'fire'],
      [['E'], 'use'],
      [['1', '2'], 'weapon'],
      [['Shift+C'], 'copy'],
      [['Esc'], 'pause'],
    ]);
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
      ['Space', 'Space'],
      ['Escape', 'Esc'],
      ['F6', 'F6'],
      ['F10', 'F10'],
      ['Numpad1', 'Numpad1'],
    ];
    for (const [code, label] of cases) expect(keyLabel(code), code).toBe(label);
  });

  it('a key held with Shift is Shift+<label>', () => {
    expect(legendKey('KeyC', true)).toEqual({ code: 'KeyC', shift: true, label: 'Shift+C' });
    expect(legendKey('KeyL', true).label).toBe('Shift+L');
    expect(legendKey('KeyN')).toEqual({ code: 'KeyN', shift: false, label: 'N' });
    expect(Object.isFrozen(legendKey('KeyN'))).toBe(true);
  });
});

describe('the player legend for a run', () => {
  it('lists every entry; without the game keys (?bakeoff=1: the harness turns the view, the keys drive nothing) only copy and pause', () => {
    expect(playerLegend({ gameKeys: true })).toBe(PLAYER_LEGEND);
    const pageKeys = playerLegend({ gameKeys: false });
    expect(pageKeys.map((e) => e.action)).toEqual(['copy', 'pause']);
    for (const e of pageKeys) for (const k of e.keys) expect(isGameKey(k.code), k.code).toBe(false);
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
