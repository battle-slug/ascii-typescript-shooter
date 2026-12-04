import { describe, expect, it } from 'vitest';
import { createControls, dropControls, FAST_KEYS, IMMORTAL_KEY, isGameKey, KEY_BUTTONS, KEY_WEAPONS, keyDown, keyUp, releaseControls, shiftUp, syncShift } from '../../src/core/input/controls.ts';
import { Button, createPendingInput, IDLE_INTENT, intentsForFrame, keyTurnBam, takeIntent, type TickIntent } from '../../src/core/sim/input.ts';
import { createPauseMask, kick, Pause, setPause, type FrameScheduler, type PauseBit } from '../../src/core/sim/pause.ts';
import { KEY_STRAFE_SLOW, KEY_TURN_BAM_PER_TICK } from '../../src/core/tuning.ts';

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
      ['Digit4', 4],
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
      expect(c.pending, code).toEqual({ held: button, pressed: button, weapon: 0, immortal: 0, turn: 0 });
    }
    for (const { code, weapon } of KEY_WEAPONS) {
      const c = createControls();
      expect(isGameKey(code), code).toBe(true);
      keyDown(c, code, false);
      expect(c.pending, code).toEqual({ held: 0, pressed: 0, weapon, immortal: 0, turn: 0 });
    }
    // KeyI is a game key, with or without its Shift: its default is prevented while playing, as W's is.
    expect(isGameKey(IMMORTAL_KEY.code)).toBe(true);
    // Own codes only: an Object.prototype name is no key; no digit past 4 picks anything.
    for (const code of ['KeyQ', 'KeyC', 'KeyJ', 'KeyK', 'Escape', 'Enter', 'Tab', 'ShiftLeft', 'ShiftRight', 'F6', 'Digit0', 'Digit5', 'Digit9', 'Numpad4', 'toString', 'constructor', '__proto__', '']) expect(isGameKey(code), code).toBe(false);
  });

  it('the Shift keys are frozen data too: FAST_KEYS, ShiftLeft and ShiftRight, which hold Fast; neither is a game key, and their keydown and keyup are no game key\'s', () => {
    expect(FAST_KEYS).toEqual(['ShiftLeft', 'ShiftRight']);
    expect(Object.isFrozen(FAST_KEYS)).toBe(true);
    for (const code of FAST_KEYS) {
      const c = createControls();
      expect([isGameKey(code), keyDown(c, code, false, true), keyUp(c, code)], code).toEqual([false, false, false]);
      expect(c.pending, `${code}: keyDown alone holds nothing (the level is syncShift's)`).toEqual(createPendingInput());
    }
  });
});

describe('keyboard', () => {
  it("is the only source: the controls hold the pending input, the held keys and Shift's level, nothing else", () => {
    const c = createControls();
    expect(Object.keys(c).sort()).toEqual(['keys', 'pending', 'shift']);
    expect(c.pending).toEqual(createPendingInput());
    expect(c.keys).toEqual([]);
    expect(c.shift).toBe(false);
  });

  it('WASD moves and strafes; the arrow keys turn (and up/down move): without Shift A and D strafe KEY_STRAFE_SLOW of a walk and the turn starts fine; with either Shift key, a whole walk and KEY_TURN_BAM_PER_TICK; W, S, Up and Down never change', () => {
    const FINE = keyTurnBam(1, false);
    expect(keyTurnBam(2, false), 'a hold\'s second tick is fine too').toBe(FINE);
    const cases: [string, Partial<typeof IDLE_INTENT>, Partial<typeof IDLE_INTENT>][] = [
      ['KeyW', { move: 1 }, { move: 1 }],
      ['KeyS', { move: -1 }, { move: -1 }],
      ['KeyA', { strafe: -KEY_STRAFE_SLOW }, { strafe: -1 }],
      ['KeyD', { strafe: KEY_STRAFE_SLOW }, { strafe: 1 }],
      ['ArrowLeft', { turnBam: -FINE }, { turnBam: -KEY_TURN_BAM_PER_TICK }],
      ['ArrowRight', { turnBam: FINE }, { turnBam: KEY_TURN_BAM_PER_TICK }],
      ['ArrowUp', { move: 1 }, { move: 1 }],
      ['ArrowDown', { move: -1 }, { move: -1 }],
    ];
    for (const shift of [null, ...FAST_KEYS]) {
      for (const [code, slow, fast] of cases) {
        const c = createControls();
        if (shift !== null) syncShift(c, true);
        expect(keyDown(c, code, false, shift !== null)).toBe(true);
        const want = { ...IDLE_INTENT, ...(shift === null ? slow : fast) };
        expect(intentsForFrame(c.pending, 2), `${code}, Shift ${shift ?? 'up'}`).toEqual([want, want]);
        expect(keyUp(c, code)).toBe(true);
        expect(takeIntent(c.pending, true)).toEqual(IDLE_INTENT);
      }
    }
  });

  it("Shift is a level: syncShift(true) holds Fast, which never enters pressed or the held keys, so a Shift tap between two ticks changes nothing; syncShift(false) releases it; Shift alone is the idle intent", () => {
    const c = createControls();
    syncShift(c, true);
    expect({ pending: c.pending, keys: c.keys, shift: c.shift }).toEqual({ pending: { ...createPendingInput(), held: Button.Fast }, keys: [], shift: true });
    expect(intentsForFrame(c.pending, 2), 'Shift alone').toEqual([IDLE_INTENT, IDLE_INTENT]);
    keyDown(c, 'ArrowLeft', false, true);
    expect(c.pending, 'with ArrowLeft: Fast held, never pressed').toMatchObject({ held: Button.TurnLeft | Button.Fast, pressed: Button.TurnLeft });
    expect(takeIntent(c.pending, true).turnBam).toBe(-KEY_TURN_BAM_PER_TICK);
    syncShift(c, false);
    expect(c.pending, 'released').toMatchObject({ held: Button.TurnLeft, pressed: 0 });
    expect(takeIntent(c.pending, true).turnBam, 'the hold goes on, at its slow value').toBe(-keyTurnBam(2, false));
    // A Shift tap between two ticks: no edge, so the next tick is slow.
    syncShift(c, true);
    syncShift(c, false);
    expect(c.pending.pressed, 'no edge').toBe(0);
    expect(takeIntent(c.pending, true).turnBam).toBe(-keyTurnBam(3, false));
  });

  it('shiftUp: a keyup that reports no Shift clears it; a ShiftLeft or ShiftRight keyup clears it even when it still reports Shift; a keyup of another key that reports Shift keeps it', () => {
    const held = (): number => {
      const c = createControls();
      syncShift(c, true);
      keyDown(c, 'KeyD', false, true);
      return c.pending.held;
    };
    expect(held()).toBe(Button.StrafeRight | Button.Fast);
    for (const [code, shift, kept] of [
      ['KeyW', false, false],
      ['KeyQ', false, false],
      ['KeyD', false, false],
      ['ShiftLeft', false, false],
      ['ShiftRight', false, false],
      ['ShiftLeft', true, false],
      ['ShiftRight', true, false],
      ['KeyW', true, true],
      ['KeyQ', true, true],
      ['ArrowLeft', true, true],
    ] as const) {
      const c = createControls();
      syncShift(c, true);
      keyDown(c, 'KeyD', false, true);
      shiftUp(c, code, shift);
      expect({ shift: c.shift, fast: (c.pending.held & Button.Fast) !== 0, strafe: (c.pending.held & Button.StrafeRight) !== 0 }, `${code} up, shiftKey ${shift}`).toEqual({ shift: kept, fast: kept, strafe: true });
    }
  });

  it('both Shift keys held, by their events: releasing one clears the level (the guard), and the next keydown that reports Shift, a repeat of a held key among them, sets it again; releasing the other clears it for good', () => {
    // As devices.ts calls them: syncShift before every keydown, shiftUp on every keyup.
    const c = createControls();
    syncShift(c, true); // ShiftLeft's keydown
    syncShift(c, true); // ShiftRight's keydown
    syncShift(c, true); // ArrowLeft's
    keyDown(c, 'ArrowLeft', false, true);
    expect(takeIntent(c.pending, true).turnBam, 'both held: fast').toBe(-KEY_TURN_BAM_PER_TICK);
    shiftUp(c, 'ShiftRight', true); // ShiftLeft still down, and the keyup says so
    expect(takeIntent(c.pending, false).turnBam, 'one released: slow until the next key event that reports Shift').toBe(-keyTurnBam(2, false));
    syncShift(c, true); // ArrowLeft's repeat, which reports Shift
    expect(keyDown(c, 'ArrowLeft', true, true), "ArrowLeft's repeat").toBe(true);
    expect(takeIntent(c.pending, false).turnBam, 'fast again').toBe(-KEY_TURN_BAM_PER_TICK);
    shiftUp(c, 'ShiftLeft', false);
    expect(takeIntent(c.pending, false).turnBam, 'both released').toBe(-keyTurnBam(4, false));
  });

  it('a lost Shift keyup heals on the next key event that reports no Shift: a keydown or a keyup of any key', () => {
    for (const heal of ['keydown', 'keyup'] as const) {
      // As devices.ts calls them: syncShift before every keydown, shiftUp on every keyup.
      const c = createControls();
      syncShift(c, true); // ShiftLeft's keydown
      syncShift(c, true); // W's, with Shift
      keyDown(c, 'KeyW', false, true);
      // Shift's keyup never arrives; the next key event reports no Shift.
      if (heal === 'keyup') {
        shiftUp(c, 'KeyW', false);
        keyUp(c, 'KeyW');
      } else syncShift(c, false); // KeyQ's keydown, no game key
      expect([c.shift, c.pending.held & Button.Fast], `${heal}: healed`).toEqual([false, 0]);
      syncShift(c, false);
      keyDown(c, 'ArrowLeft', false, false);
      expect(takeIntent(c.pending, true).turnBam, `${heal}: the next turn is slow`).toBe(-keyTurnBam(1, false));
    }
  });

  it('Space fires, E uses, 1, 2, 3 and 4 select a weapon: 3 the fist, 4 the bomb; the last press before a tick wins', () => {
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
    expect(keyDown(c, 'Digit4', false)).toBe(true);
    expect(c.keys, 'the bomb’s key is never held either').toEqual(['Space', 'KeyE']);
    expect(takeIntent(c.pending, true)).toEqual({ ...IDLE_INTENT, fire: 1, use: 1, weapon: 4 });
    keyDown(c, 'Digit4', false);
    keyDown(c, 'Digit3', false);
    expect(takeIntent(c.pending, true).weapon, '4 then 3 before a tick: the fist').toBe(3);
    keyDown(c, 'Digit3', false);
    keyDown(c, 'Digit4', false);
    expect(takeIntent(c.pending, true).weapon, '3 then 4 before a tick: the bomb').toBe(4);
    expect(keyDown(c, 'Digit3', true), 'a repeat').toBe(true);
    expect(takeIntent(c.pending, true).weapon, 'a repeat latches nothing').toBe(0);
  });

  it('Shift+I latches a toggle for the next first tick and I holds nothing; plain I is a game key that latches nothing; Shift held alone toggles nothing', () => {
    const c = createControls();
    expect(keyDown(c, IMMORTAL_KEY.code, false, true)).toBe(true);
    expect(c.pending).toEqual({ ...createPendingInput(), immortal: 1 });
    expect(c.keys, 'never held').toEqual([]);
    const s = createControls();
    syncShift(s, true);
    expect(s.pending, 'Shift alone: Fast held, no toggle').toEqual({ ...createPendingInput(), held: Button.Fast });
    syncShift(s, true);
    expect(keyDown(s, IMMORTAL_KEY.code, false, true), 'Shift+I with Shift held').toBe(true);
    expect(s.pending, 'one toggle, Fast held').toEqual({ ...createPendingInput(), held: Button.Fast, immortal: 1 });
    expect(intentsForFrame(s.pending, 2)).toEqual([{ ...IDLE_INTENT, toggleImmortal: 1 }, IDLE_INTENT]);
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

  it('Shift changes no other key than the turn and the strafe: Shift+W moves like W, Shift+S like S, Shift+Space fires, Shift+2 picks weapon 2, Shift+3 the fist, Shift+4 the bomb, Shift+E uses, in its level and in the keydown alike', () => {
    for (const shift of [false, true]) {
      const c = createControls();
      syncShift(c, shift);
      for (const code of ['KeyW', 'Space', 'Digit2', 'KeyE']) keyDown(c, code, false, shift);
      expect(takeIntent(c.pending, true), `shift ${shift}`).toEqual({ ...IDLE_INTENT, move: 1, fire: 1, weapon: 2, use: 1 });
      expect(keyDown(c, 'Digit3', false, shift), `shift ${shift}`).toBe(true);
      expect(takeIntent(c.pending, true), `shift ${shift}`).toEqual({ ...IDLE_INTENT, move: 1, fire: 1, weapon: 3, use: 1 });
      expect(keyDown(c, 'Digit4', false, shift), `shift ${shift}`).toBe(true);
      expect(takeIntent(c.pending, true), `shift ${shift}`).toEqual({ ...IDLE_INTENT, move: 1, fire: 1, weapon: 4, use: 1 });
      keyUp(c, 'KeyW');
      keyDown(c, 'KeyS', false, shift);
      expect(takeIntent(c.pending, true).move, `S, shift ${shift}`).toBe(-1);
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

  it('releaseControls (blur, hide) drops every held key and Shift, and keeps latched edges', () => {
    const c = createControls();
    syncShift(c, true);
    keyDown(c, 'KeyW', false, true);
    keyDown(c, 'KeyD', false, true);
    keyDown(c, 'Space', false, true);
    keyDown(c, 'KeyI', false, true);
    releaseControls(c);
    expect([c.shift, c.pending.held], 'Shift released with the keys').toEqual([false, 0]);
    const [first, second] = intentsForFrame(c.pending, 2);
    // D's latched press, taken without Shift: the slow strafe, KEY_STRAFE_SLOW of a walk.
    expect(first).toEqual({ ...IDLE_INTENT, move: 1, strafe: KEY_STRAFE_SLOW, fire: 1, toggleImmortal: 1 });
    expect(second).toEqual(IDLE_INTENT);
    // The keys are no longer held by the game: a repeat is ignored, a keyup is harmless.
    keyDown(c, 'KeyW', true);
    expect(takeIntent(c.pending, true)).toEqual(IDLE_INTENT);
    expect(keyUp(c, 'KeyW')).toBe(true);
    expect(takeIntent(c.pending, true)).toEqual(IDLE_INTENT);
  });

  it("dropControls (every resume) drops all queued input: held keys and Shift, latched edges, the weapon, the immortal toggle and the turn key's hold", () => {
    const c = createControls();
    keyDown(c, 'ArrowRight', false);
    takeIntent(c.pending, true);
    takeIntent(c.pending, false);
    keyUp(c, 'ArrowRight');
    syncShift(c, true);
    keyDown(c, 'KeyW', false, true);
    keyDown(c, 'ArrowLeft', false, true);
    keyDown(c, 'Space', false, true);
    keyUp(c, 'Space'); // pressed and released between two ticks: a latched edge only
    keyDown(c, 'KeyE', false, true);
    keyDown(c, 'Digit2', false, true);
    keyDown(c, 'KeyI', false, true);
    expect(c.pending).toEqual({ held: Button.Forward | Button.TurnLeft | Button.Use | Button.Fast, pressed: Button.Forward | Button.TurnLeft | Button.Fire | Button.Use, weapon: 2, immortal: 1, turn: 2 });
    dropControls(c);
    expect(c.pending).toEqual(createPendingInput());
    expect(c.keys).toEqual([]);
    expect(c.shift, 'Shift dropped: it counts again from the next key that reports it').toBe(false);
    expect(intentsForFrame(c.pending, 2)).toEqual([IDLE_INTENT, IDLE_INTENT]);
    // A key still down is not held any more: its repeat brings nothing back, and its keyup is harmless.
    keyDown(c, 'KeyW', true);
    expect(keyUp(c, 'KeyW')).toBe(true);
    expect(takeIntent(c.pending, true)).toEqual(IDLE_INTENT);
    // Pressed again after the drop, it counts as usual; a turn key starts its hold afresh, fine.
    keyDown(c, 'KeyW', false);
    expect(takeIntent(c.pending, true)).toEqual({ ...IDLE_INTENT, move: 1 });
    keyDown(c, 'ArrowRight', false);
    expect([takeIntent(c.pending, true).turnBam, c.pending.turn]).toEqual([keyTurnBam(1, false), 1]);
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
      // The control: the release alone leaves the latched presses (D, the slow strafe without Shift; Space), the weapon and the toggle for that tick.
      expect(firstTickAfter(bit, false), `bit ${bit}`).toEqual({ ...IDLE_INTENT, strafe: KEY_STRAFE_SLOW, fire: 1, weapon: 1, toggleImmortal: 1 });
    }
  });
});
