import { describe, expect, it } from 'vitest';
import { createControls, dropControls, IMMORTAL_KEY, isGameKey, KEY_BUTTONS, KEY_WEAPONS, keyDown, keyUp, releaseControls } from '../../src/core/input/controls.ts';
import { Button, createPendingInput, IDLE_INTENT, intentsForFrame, takeIntent, type TickIntent } from '../../src/core/sim/input.ts';
import { createPauseMask, kick, Pause, setPause, type FrameScheduler, type PauseBit } from '../../src/core/sim/pause.ts';
import { KEY_TURN_BAM_PER_TICK } from '../../src/core/tuning.ts';

describe('the bindings', () => {
  it('are exported as frozen data, in legend order: the keys that drive a button and the keys that pick a weapon', () => {
    expect(KEY_BUTTONS.map((k) => [k.code, k.button])).toEqual([
      ['KeyW', Button.Forward],
      ['ArrowUp', Button.Forward],
      ['KeyS', Button.Back],
      ['ArrowDown', Button.Back],
      ['KeyA', Button.StrafeLeft],
      ['KeyD', Button.StrafeRight],
      ['ArrowLeft', Button.TurnLeft],
      ['ArrowRight', Button.TurnRight],
      ['Space', Button.Fire],
      ['KeyE', Button.Use],
    ]);
    expect(KEY_WEAPONS.map((k) => [k.code, k.weapon])).toEqual([
      ['Digit1', 1],
      ['Digit2', 2],
      ['Digit3', 3],
    ]);
    for (const table of [KEY_BUTTONS, KEY_WEAPONS]) {
      expect(Object.isFrozen(table)).toBe(true);
      for (const k of table) expect(Object.isFrozen(k), k.code).toBe(true);
    }
    const codes = [...KEY_BUTTONS, ...KEY_WEAPONS, IMMORTAL_KEY].map((k) => k.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('the immortal toggle is frozen data too: KeyI with Shift (Shift+I), which the key legend reads', () => {
    expect(IMMORTAL_KEY).toEqual({ code: 'KeyI', shift: true });
    expect(Object.isFrozen(IMMORTAL_KEY)).toBe(true);
  });

  it('are the game keys: isGameKey and keyDown follow the data, and nothing else is one', () => {
    for (const { code, button } of KEY_BUTTONS) {
      const c = createControls();
      expect(isGameKey(code), code).toBe(true);
      keyDown(c, code, false);
      expect(c.pending, code).toEqual({ held: button, pressed: button, weapon: 0, immortal: 0 });
    }
    for (const { code, weapon } of KEY_WEAPONS) {
      const c = createControls();
      expect(isGameKey(code), code).toBe(true);
      keyDown(c, code, false);
      expect(c.pending, code).toEqual({ held: 0, pressed: 0, weapon, immortal: 0 });
    }
    // KeyI is a game key, with or without its Shift: its default is prevented while playing, as W's is.
    expect(isGameKey(IMMORTAL_KEY.code)).toBe(true);
    // Own codes only: an Object.prototype name is no key; no digit past 3 picks anything.
    for (const code of ['KeyQ', 'KeyC', 'KeyJ', 'KeyK', 'Escape', 'Enter', 'Tab', 'ShiftLeft', 'F6', 'Digit0', 'Digit4', 'Digit9', 'Numpad3', 'toString', 'constructor', '__proto__', '']) expect(isGameKey(code), code).toBe(false);
  });
});

describe('keyboard', () => {
  it('is the only source: the controls hold the pending input and the held keys, nothing else', () => {
    const c = createControls();
    expect(Object.keys(c).sort()).toEqual(['keys', 'pending']);
    expect(c.pending).toEqual(createPendingInput());
    expect(c.keys).toEqual([]);
  });

  it('WASD moves and strafes; the arrow keys turn (and up/down move)', () => {
    const cases: [string, Partial<typeof IDLE_INTENT>][] = [
      ['KeyW', { move: 1 }],
      ['KeyS', { move: -1 }],
      ['KeyA', { strafe: -1 }],
      ['KeyD', { strafe: 1 }],
      ['ArrowLeft', { turnBam: -KEY_TURN_BAM_PER_TICK }],
      ['ArrowRight', { turnBam: KEY_TURN_BAM_PER_TICK }],
      ['ArrowUp', { move: 1 }],
      ['ArrowDown', { move: -1 }],
    ];
    for (const [code, want] of cases) {
      const c = createControls();
      expect(keyDown(c, code, false)).toBe(true);
      expect(intentsForFrame(c.pending, 2)).toEqual([
        { ...IDLE_INTENT, ...want },
        { ...IDLE_INTENT, ...want },
      ]);
      expect(keyUp(c, code)).toBe(true);
      expect(takeIntent(c.pending, true)).toEqual(IDLE_INTENT);
    }
  });

  it('Space fires, E uses, 1, 2 and 3 select a weapon: 3 the fist; the last press before a tick wins', () => {
    const c = createControls();
    keyDown(c, 'Space', false);
    keyDown(c, 'KeyE', false);
    keyDown(c, 'Digit2', false);
    expect(takeIntent(c.pending, true)).toEqual({ ...IDLE_INTENT, fire: 1, use: 1, weapon: 2 });
    keyDown(c, 'Digit1', false);
    expect(takeIntent(c.pending, true).weapon).toBe(1);
    expect(keyDown(c, 'Digit3', false)).toBe(true);
    expect(c.pending).toEqual({ ...createPendingInput(), held: Button.Fire | Button.Use, weapon: 3 });
    expect(c.keys, 'a weapon key is never held').toEqual(['Space', 'KeyE']);
    expect(takeIntent(c.pending, true)).toEqual({ ...IDLE_INTENT, fire: 1, use: 1, weapon: 3 });
    expect(keyUp(c, 'Digit3'), 'its keyup is a game key and releases nothing').toBe(true);
    keyDown(c, 'Digit3', false);
    keyDown(c, 'Digit1', false);
    expect(takeIntent(c.pending, true).weapon, '3 then 1 before a tick: the rifle').toBe(1);
    keyDown(c, 'Digit2', false);
    keyDown(c, 'Digit3', false);
    expect(takeIntent(c.pending, true).weapon, '2 then 3 before a tick: the fist').toBe(3);
    expect(keyDown(c, 'Digit3', true), 'a repeat').toBe(true);
    expect(takeIntent(c.pending, true).weapon, 'a repeat latches nothing').toBe(0);
  });

  it('Shift+I latches a toggle for the next first tick and holds nothing; plain I is a game key that latches nothing', () => {
    const c = createControls();
    expect(keyDown(c, IMMORTAL_KEY.code, false, true)).toBe(true);
    expect(c.pending).toEqual({ ...createPendingInput(), immortal: 1 });
    expect(c.keys, 'never held').toEqual([]);
    expect(keyUp(c, IMMORTAL_KEY.code)).toBe(true);
    expect(intentsForFrame(c.pending, 2)).toEqual([{ ...IDLE_INTENT, toggleImmortal: 1 }, IDLE_INTENT]);
    // Plain I: a game key (its default is prevented), and nothing else.
    expect(keyDown(c, IMMORTAL_KEY.code, false)).toBe(true);
    expect(keyDown(c, IMMORTAL_KEY.code, false, false)).toBe(true);
    expect(c.pending).toEqual(createPendingInput());
    expect(c.keys).toEqual([]);
    expect(takeIntent(c.pending, true)).toEqual(IDLE_INTENT);
  });

  it('Shift+I as a key repeat toggles nothing; two presses before a tick cancel, three toggle', () => {
    const c = createControls();
    expect(keyDown(c, 'KeyI', true, true)).toBe(true);
    expect(c.pending.immortal).toBe(0);
    const after = (n: number): 0 | 1 | undefined => {
      for (let i = 0; i < n; i++) keyDown(c, 'KeyI', false, true);
      return takeIntent(c.pending, true).toggleImmortal;
    };
    expect([after(1), after(2), after(3)]).toEqual([1, 0, 1]);
  });

  it('Shift changes no other key: Shift+W moves like W, Shift+Space fires, Shift+2 picks weapon 2, Shift+3 the fist, Shift+E uses', () => {
    for (const shift of [false, true]) {
      const c = createControls();
      for (const code of ['KeyW', 'Space', 'Digit2', 'KeyE']) keyDown(c, code, false, shift);
      expect(takeIntent(c.pending, true), `shift ${shift}`).toEqual({ ...IDLE_INTENT, move: 1, fire: 1, weapon: 2, use: 1 });
      expect(keyDown(c, 'Digit3', false, shift), `shift ${shift}`).toBe(true);
      expect(takeIntent(c.pending, true), `shift ${shift}`).toEqual({ ...IDLE_INTENT, move: 1, fire: 1, weapon: 3, use: 1 });
    }
  });

  it('other keys are not game keys and change nothing', () => {
    const c = createControls();
    expect(keyDown(c, 'KeyQ', false)).toBe(false);
    expect(keyDown(c, 'Escape', false)).toBe(false);
    expect(keyUp(c, 'KeyQ')).toBe(false);
    expect(takeIntent(c.pending, true)).toEqual(IDLE_INTENT);
  });

  it('ignores key repeat: no new edge, and no level for a key that is not held', () => {
    const c = createControls();
    keyDown(c, 'Space', false);
    keyUp(c, 'Space');
    expect(takeIntent(c.pending, true).fire).toBe(1);
    // A repeat for a key the game does not hold (say, after a blur release) is ignored.
    expect(keyDown(c, 'Space', true)).toBe(true);
    expect(takeIntent(c.pending, true).fire).toBe(0);
    expect(keyDown(c, 'KeyW', true)).toBe(true);
    expect(takeIntent(c.pending, true).move).toBe(0);
    // A repeat of a held key keeps the level and adds no edge.
    keyDown(c, 'Space', false);
    takeIntent(c.pending, true);
    keyDown(c, 'Space', true);
    expect(c.pending.pressed).toBe(0);
    expect(takeIntent(c.pending, false).fire).toBe(1);
  });

  it('two keys on one button: releasing one keeps the button held', () => {
    const c = createControls();
    keyDown(c, 'KeyW', false);
    keyDown(c, 'ArrowUp', false);
    keyUp(c, 'KeyW');
    expect(takeIntent(c.pending, true).move).toBe(1);
    keyUp(c, 'ArrowUp');
    expect(takeIntent(c.pending, true).move).toBe(0);
  });

  it('a held button does not re-latch an edge when a second key presses it', () => {
    const c = createControls();
    keyDown(c, 'KeyW', false);
    expect(c.pending.pressed).toBe(Button.Forward);
    takeIntent(c.pending, true);
    keyDown(c, 'ArrowUp', false);
    expect(c.pending.pressed).toBe(0);
    keyUp(c, 'KeyW');
    keyUp(c, 'ArrowUp');
    expect(takeIntent(c.pending, true)).toEqual(IDLE_INTENT);
  });

  it('releaseControls (blur, hide) drops every held key and keeps latched edges', () => {
    const c = createControls();
    keyDown(c, 'KeyW', false);
    keyDown(c, 'KeyD', false);
    keyDown(c, 'Space', false);
    keyDown(c, 'KeyI', false, true);
    releaseControls(c);
    const [first, second] = intentsForFrame(c.pending, 2);
    expect(first).toEqual({ ...IDLE_INTENT, move: 1, strafe: 1, fire: 1, toggleImmortal: 1 });
    expect(second).toEqual(IDLE_INTENT);
    // The keys are no longer held by the game: a repeat is ignored, a keyup is harmless.
    keyDown(c, 'KeyW', true);
    expect(takeIntent(c.pending, true)).toEqual(IDLE_INTENT);
    expect(keyUp(c, 'KeyW')).toBe(true);
    expect(takeIntent(c.pending, true)).toEqual(IDLE_INTENT);
  });

  it('dropControls (every resume) drops all queued input: held keys, latched edges, the weapon and the immortal toggle', () => {
    const c = createControls();
    keyDown(c, 'KeyW', false);
    keyDown(c, 'ArrowLeft', false);
    keyDown(c, 'Space', false);
    keyUp(c, 'Space'); // pressed and released between two ticks: a latched edge only
    keyDown(c, 'KeyE', false);
    keyDown(c, 'Digit2', false);
    keyDown(c, 'KeyI', false, true);
    expect(c.pending).toEqual({ held: Button.Forward | Button.TurnLeft | Button.Use, pressed: Button.Forward | Button.TurnLeft | Button.Fire | Button.Use, weapon: 2, immortal: 1 });
    dropControls(c);
    expect(c.pending).toEqual(createPendingInput());
    expect(c.keys).toEqual([]);
    expect(intentsForFrame(c.pending, 2)).toEqual([IDLE_INTENT, IDLE_INTENT]);
    // A key still down is not held any more: its repeat brings nothing back, and its keyup is harmless.
    keyDown(c, 'KeyW', true);
    expect(keyUp(c, 'KeyW')).toBe(true);
    expect(takeIntent(c.pending, true)).toEqual(IDLE_INTENT);
    // Pressed again after the drop, it counts as usual.
    keyDown(c, 'KeyW', false);
    expect(takeIntent(c.pending, true)).toEqual({ ...IDLE_INTENT, move: 1 });
  });

  it('input queued before a pause never reaches the first tick after the resume, for every pause reason (main.ts: release on pause, drop on resume)', () => {
    /** A held key, a press latched between two ticks and a weapon, then a pause and its resume: the first tick's intent. */
    const firstTickAfter = (bit: PauseBit, drop: boolean): TickIntent => {
      const c = createControls();
      const pm = createPauseMask();
      const sched: FrameScheduler = { request: () => {}, cancel: () => {}, resume: () => (drop ? dropControls(c) : undefined) };
      kick(pm, sched);
      keyDown(c, 'KeyD', false);
      keyDown(c, 'Space', false);
      keyUp(c, 'Space');
      keyDown(c, 'Digit1', false);
      keyDown(c, 'KeyI', false, true);
      releaseControls(c); // main.ts pause(bit, true): the held keys go, the edges stay
      setPause(pm, sched, bit, true);
      setPause(pm, sched, bit, false);
      expect(pm.mask).toBe(0);
      return takeIntent(c.pending, true);
    };
    for (const bit of Object.values(Pause)) {
      expect(firstTickAfter(bit, true), `bit ${bit}`).toEqual(IDLE_INTENT);
      // The control: the release alone leaves the latched presses (D, Space), the weapon and the toggle for that tick.
      expect(firstTickAfter(bit, false), `bit ${bit}`).toEqual({ ...IDLE_INTENT, strafe: 1, fire: 1, weapon: 1, toggleImmortal: 1 });
    }
  });
});
