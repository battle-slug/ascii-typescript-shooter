// Keyboard only, in the browser (plan: "Browser lifecycle and input"):
// src/web/input/devices.ts over DOM events, in Chromium and WebKit.
//
// - Mouse, pen and touch input, on a stage-sized element or the document,
//   reaches no control: a click or a tap does not fire, a drag does not move or
//   turn, nothing asks for or leaves pointer lock, and the context menu is the
//   browser's. The cursor is never captured or hidden.
// - The control: the same listeners are live, since a key still drives the
//   controls by KeyboardEvent.code and prevents its default.
// - The keyboard takes game keys only while the game runs: while paused (the
//   injected predicate; main.ts passes the pause mask at 0) and for keys aimed
//   at a form field or a button, a key latches nothing and keeps its default,
//   so the copy fallback's textarea keeps its arrows and a button its Space.
//   A keyup still releases a held key, so none sticks.
// - Shift+I latches the immortal toggle, with its Shift read from the event;
//   plain I is a game key that latches nothing. With Ctrl, Meta or Alt it is
//   the browser's (Ctrl+Shift+I opens DevTools), and a repeat does nothing.
// - Shift, either key, is a level the key events set (Button.Fast in the held
//   buttons, never a press): every keydown the game takes sets it from its
//   shiftKey, Shift's own and repeats included, and a keyup clears it when it
//   reports no Shift or is a Shift key's own, whatever it reports, in any
//   state; blur, a hidden page and pagehide release it, and while paused no
//   keydown sets it. Shift's events keep their defaults: it is no game key.

import { afterEach, describe, expect, it } from 'vitest';
import { createControls, type Controls } from '../../src/core/input/controls.ts';
import { Button, createPendingInput, keyTurnBam, takeIntent } from '../../src/core/sim/input.ts';
import { KEY_TURN_BAM_PER_TICK } from '../../src/core/tuning.ts';
import { attachDevices, type Devices } from '../../src/web/input/devices.ts';

let devices: Devices | null = null;
let stage: HTMLElement | null = null;
const restores: (() => void)[] = [];

/** Replaces a prototype method with a call counter, restored after the test. */
function spy(proto: object, name: string): { calls: number } {
  const counter = { calls: 0 };
  const own = Object.getOwnPropertyDescriptor(proto, name);
  Object.defineProperty(proto, name, {
    configurable: true,
    writable: true,
    value: () => {
      counter.calls += 1;
    },
  });
  restores.push(() => {
    if (own === undefined) Reflect.deleteProperty(proto, name);
    else Object.defineProperty(proto, name, own);
  });
  return counter;
}

function mount(active: () => boolean = () => true): { c: Controls; s: HTMLElement } {
  devices?.dispose();
  stage?.remove();
  const s = document.createElement('div');
  Object.assign(s.style, { position: 'fixed', left: '0', top: '0', width: '400px', height: '300px' });
  document.body.append(s);
  stage = s;
  const c = createControls();
  devices = attachDevices(c, active);
  return { c, s };
}

/** Dispatches a keydown or keyup at `target` (bubbling to the window); returns whether its default was prevented. */
function key(target: EventTarget, type: 'keydown' | 'keyup', code: string, over: KeyboardEventInit = {}): boolean {
  const e = new KeyboardEvent(type, { code, bubbles: true, cancelable: true, ...over });
  target.dispatchEvent(e);
  return e.defaultPrevented;
}

/** Elements a test added (form fields, buttons), removed after it. */
const added: HTMLElement[] = [];
function add<K extends keyof HTMLElementTagNameMap>(tag: K): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  document.body.append(el);
  added.push(el);
  return el;
}

afterEach(() => {
  devices?.dispose();
  devices = null;
  stage?.remove();
  stage = null;
  for (const el of added.splice(0)) el.remove();
  for (const restore of restores.splice(0).reverse()) restore();
});

describe('keyboard only', () => {
  it('mouse, pen and touch input reach no control, never touch pointer lock, and leave the context menu alone', () => {
    const lock = spy(Element.prototype, 'requestPointerLock');
    const unlock = spy(Document.prototype, 'exitPointerLock');
    const { c, s } = mount();
    const at = { clientX: 100, clientY: 150, bubbles: true, cancelable: true, composed: true };
    for (const pointerType of ['mouse', 'pen', 'touch']) {
      // A click or tap, then a drag up the left half (the old move half) and across.
      s.dispatchEvent(new PointerEvent('pointerdown', { ...at, pointerType, pointerId: 7, isPrimary: true, button: 0, buttons: 1 }));
      s.dispatchEvent(new PointerEvent('pointerup', { ...at, pointerType, pointerId: 7, isPrimary: true, button: 0 }));
      s.dispatchEvent(new PointerEvent('pointerdown', { ...at, pointerType, pointerId: 8, button: 0, buttons: 1 }));
      s.dispatchEvent(new PointerEvent('pointermove', { ...at, clientX: 300, clientY: 40, pointerType, pointerId: 8, buttons: 1 }));
      expect(c.pending, `${pointerType}: a held drag`).toEqual(createPendingInput());
      s.dispatchEvent(new PointerEvent('pointerup', { ...at, clientX: 300, clientY: 40, pointerType, pointerId: 8, button: 0 }));
    }
    s.dispatchEvent(new MouseEvent('mousedown', { ...at, button: 0, buttons: 1 }));
    document.dispatchEvent(new MouseEvent('mousemove', { ...at, movementX: 50, buttons: 1 }));
    s.dispatchEvent(new MouseEvent('mouseup', { ...at, button: 0 }));
    s.dispatchEvent(new MouseEvent('click', { ...at, button: 0 }));
    const menu = new MouseEvent('contextmenu', { ...at, button: 2 });
    s.dispatchEvent(menu);
    expect(menu.defaultPrevented, "the context menu is the browser's").toBe(false);
    expect({ requestPointerLock: lock.calls, exitPointerLock: unlock.calls }).toEqual({ requestPointerLock: 0, exitPointerLock: 0 });
    expect(c.pending).toEqual(createPendingInput());
    expect(c.keys).toEqual([]);
    // The control: the keyboard still reaches the controls through the same listeners.
    const down = new KeyboardEvent('keydown', { code: 'KeyW', key: 'w', bubbles: true, cancelable: true });
    window.dispatchEvent(down);
    expect(down.defaultPrevented, 'a game key prevents its default').toBe(true);
    expect(c.pending.held).toBe(Button.Forward);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', key: 'w', bubbles: true, cancelable: true }));
    expect(c.pending.held).toBe(0);
  });
});

describe('Shift+I', () => {
  it("latches the immortal toggle and prevents its default; plain I prevents its default and latches nothing; with Ctrl, Meta or Alt it is the browser's; a repeat latches nothing; while a keydown reports Shift, Fast is held, as on every key", () => {
    const { c } = mount(() => true);
    expect(key(window, 'keydown', 'KeyI', { key: 'I', shiftKey: true }), 'Shift+I').toBe(true);
    expect(c.pending).toEqual({ ...createPendingInput(), held: Button.Fast, immortal: 1 });
    expect(key(window, 'keyup', 'KeyI', { key: 'I', shiftKey: true })).toBe(true);
    c.pending.immortal = 0;
    expect(key(window, 'keydown', 'KeyI', { key: 'i' }), 'plain I').toBe(true);
    expect(c.pending).toEqual(createPendingInput());
    for (const chord of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      expect(key(window, 'keydown', 'KeyI', { key: 'I', shiftKey: true, ...chord }), JSON.stringify(chord)).toBe(false);
      expect(c.pending.immortal, JSON.stringify(chord)).toBe(0);
    }
    expect(key(window, 'keydown', 'KeyI', { key: 'I', shiftKey: true, repeat: true }), 'a repeat').toBe(true);
    expect(c.pending, 'a repeat: no toggle, Fast held while it reports Shift').toEqual({ ...createPendingInput(), held: Button.Fast });
  });
});

describe('Shift, either key: a level the key events set', () => {
  const shiftDown = (code: string, over: KeyboardEventInit = {}): boolean => key(window, 'keydown', code, { key: 'Shift', shiftKey: true, ...over });

  it("a Shift keydown holds Fast, never as a press, and its keyup releases it; either key; Shift's own events keep their defaults", () => {
    const { c } = mount(() => true);
    for (const code of ['ShiftLeft', 'ShiftRight']) {
      expect(shiftDown(code), `${code} down: its default kept`).toBe(false);
      expect({ held: c.pending.held, pressed: c.pending.pressed, keys: c.keys }, `${code} down`).toEqual({ held: Button.Fast, pressed: 0, keys: [] });
      expect(key(window, 'keydown', 'ArrowLeft', { key: 'ArrowLeft', shiftKey: true }), 'ArrowLeft with Shift').toBe(true);
      expect({ held: c.pending.held, pressed: c.pending.pressed }, 'Fast held with the turn, never pressed').toEqual({ held: Button.TurnLeft | Button.Fast, pressed: Button.TurnLeft });
      expect(takeIntent(c.pending, true).turnBam, `${code}: the full turn`).toBe(-KEY_TURN_BAM_PER_TICK);
      key(window, 'keyup', 'ArrowLeft', { key: 'ArrowLeft', shiftKey: true });
      expect(c.pending.held, "ArrowLeft's keyup with Shift: Fast kept").toBe(Button.Fast);
      expect(key(window, 'keyup', code, { key: 'Shift' }), `${code} up: its default kept`).toBe(false);
      expect(c.pending.held, `${code} up`).toBe(0);
      takeIntent(c.pending, true);
    }
  });

  it('a ShiftLeft or ShiftRight keyup that still reports Shift releases it too, with ArrowLeft still held: no keyup leaves the fast rates on', () => {
    for (const code of ['ShiftLeft', 'ShiftRight']) {
      const { c } = mount(() => true);
      shiftDown(code);
      key(window, 'keydown', 'ArrowLeft', { key: 'ArrowLeft', shiftKey: true });
      expect(c.pending.held, code).toBe(Button.TurnLeft | Button.Fast);
      key(window, 'keyup', code, { key: 'Shift', shiftKey: true });
      expect({ held: c.pending.held, keys: c.keys }, `${code} up, reporting Shift still`).toEqual({ held: Button.TurnLeft, keys: ['ArrowLeft'] });
      expect(takeIntent(c.pending, true).turnBam, `${code} up: the slow turn`).toBe(-keyTurnBam(1, false));
    }
  });

  it('a Shift whose keyup was lost is released by the next keyup that reports no Shift, or by the next keydown that reports none; a Shift repeat sets it again', () => {
    const { c } = mount(() => true);
    shiftDown('ShiftLeft');
    key(window, 'keydown', 'KeyW', { key: 'W', shiftKey: true });
    // ShiftLeft's keyup is lost (another window took it); W's keyup reports no Shift.
    key(window, 'keyup', 'KeyW', { key: 'w' });
    expect(c.pending.held, 'the next keyup without Shift').toBe(0);
    shiftDown('ShiftLeft');
    expect(c.pending.held).toBe(Button.Fast);
    // Lost again; the next keydown reports no Shift.
    key(window, 'keydown', 'ArrowLeft', { key: 'ArrowLeft' });
    expect(c.pending.held, 'the next keydown without Shift').toBe(Button.TurnLeft);
    // A held Shift's key repeat (Windows repeats it) sets the level again.
    shiftDown('ShiftLeft', { repeat: true });
    expect(c.pending.held, 'a Shift repeat').toBe(Button.TurnLeft | Button.Fast);
  });

  it('while paused no keydown sets it, Shift\'s own or another key\'s; running again, the next key that reports Shift does (a Shift held through the dialog counts from the next key); a keyup without Shift clears it in any state', () => {
    let running = false;
    const { c } = mount(() => running);
    expect(shiftDown('ShiftLeft'), 'paused: its default kept').toBe(false);
    key(document.body, 'keydown', 'KeyW', { key: 'W', shiftKey: true });
    expect(c.pending, 'paused').toEqual(createPendingInput());
    running = true;
    key(window, 'keydown', 'ArrowLeft', { key: 'ArrowLeft', shiftKey: true });
    expect(c.pending.held, 'the next key, Shift still down').toBe(Button.TurnLeft | Button.Fast);
    running = false;
    key(window, 'keyup', 'ShiftLeft', { key: 'Shift' });
    expect(c.pending.held, "Shift's keyup while paused clears it").toBe(Button.TurnLeft);
    running = true;
    shiftDown('ShiftRight');
    running = false;
    key(window, 'keyup', 'KeyQ', { key: 'q' });
    expect(c.pending.held, 'any keyup without Shift, while paused').toBe(Button.TurnLeft);
  });

  it('after a blur a Shift still down counts again from the next key that reports it; one released while the window was blurred, its keyup lost, is slow from the next key, which reports none', () => {
    const { c } = mount(() => true);
    shiftDown('ShiftLeft');
    window.dispatchEvent(new Event('blur'));
    expect(c.pending.held, 'the blur released it').toBe(0);
    key(window, 'keydown', 'ArrowLeft', { key: 'ArrowLeft', shiftKey: true });
    expect(c.pending.held, 'still down: the next key reports Shift').toBe(Button.TurnLeft | Button.Fast);
    window.dispatchEvent(new Event('blur'));
    // A frame takes the press the blur kept; Shift is released while blurred, its keyup sent to another window.
    takeIntent(c.pending, true);
    key(window, 'keydown', 'ArrowRight', { key: 'ArrowRight' });
    expect(c.pending.held, 'released while blurred').toBe(Button.TurnRight);
    expect(takeIntent(c.pending, true).turnBam, 'the slow turn').toBe(keyTurnBam(1, false));
  });

  it('blur, a hidden page and pagehide release it with the keys; with Ctrl, Meta or Alt its keydown holds nothing (the browser\'s)', () => {
    for (const how of ['blur', 'pagehide', 'hidden'] as const) {
      const { c } = mount(() => true);
      shiftDown('ShiftLeft');
      key(window, 'keydown', 'ArrowLeft', { key: 'ArrowLeft', shiftKey: true });
      expect(c.pending.held, how).toBe(Button.TurnLeft | Button.Fast);
      if (how === 'hidden') {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        try {
          document.dispatchEvent(new Event('visibilitychange'));
        } finally {
          delete (document as { hidden?: boolean }).hidden;
        }
      } else window.dispatchEvent(new Event(how));
      expect({ held: c.pending.held, shift: c.shift, keys: c.keys }, how).toEqual({ held: 0, shift: false, keys: [] });
    }
    const { c } = mount(() => true);
    for (const chord of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      expect(shiftDown('ShiftLeft', chord), JSON.stringify(chord)).toBe(false);
      expect(c.pending.held, JSON.stringify(chord)).toBe(0);
    }
  });
});

describe('the keyboard takes game keys only while the game runs', () => {
  const GAME_KEYS = ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyE', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'KeyI'];

  it('while paused, no game key latches or loses its default, and a keyup still releases; running again, keys count, and each of them is a game key there (the control)', () => {
    let running = true;
    const { c } = mount(() => running);
    expect(key(window, 'keydown', 'KeyW'), 'running: a game key prevents its default').toBe(true);
    expect(c.pending.held).toBe(Button.Forward);
    running = false;
    for (const code of GAME_KEYS) {
      for (const shiftKey of [false, true]) {
        expect(key(document.body, 'keydown', code, { shiftKey }), `${code} down while paused, shift ${shiftKey}`).toBe(false);
        expect(key(document.body, 'keyup', code, { shiftKey }), `${code} up while paused, shift ${shiftKey}`).toBe(false);
      }
    }
    // W was held into the pause: its keyup released it, so nothing sticks; the edge it latched while running stays.
    expect(c.keys).toEqual([]);
    expect(c.pending).toEqual({ ...createPendingInput(), pressed: Button.Forward });
    c.pending.pressed = 0;
    running = true;
    expect(key(document.body, 'keydown', 'Space')).toBe(true);
    expect(c.pending).toEqual({ held: Button.Fire, pressed: Button.Fire, weapon: 0, immortal: 0, turn: 0 });
    // The control: running, every key above is a game key, its keydown and keyup prevented, so none passed the paused
    // check by being no game key at all; 3 latches the fist.
    for (const code of GAME_KEYS) {
      expect(key(document.body, 'keydown', code), `${code} down while running`).toBe(true);
      expect(key(document.body, 'keyup', code), `${code} up while running`).toBe(true);
    }
    expect(key(document.body, 'keydown', 'Digit3')).toBe(true);
    expect(c.pending.weapon).toBe(3);
  });

  it('a game key aimed at a form field or a button latches nothing and keeps its default; a key held on the page is released by its keyup there', () => {
    const { c } = mount(() => true);
    const area = add('textarea');
    const input = add('input');
    const select = add('select');
    const button = add('button');
    const editable = add('div');
    editable.contentEditable = 'true';
    for (const target of [area, input, select, button, editable]) {
      for (const [code, shift] of [['ArrowLeft', false], ['ArrowRight', true], ['Space', false], ['KeyW', false], ['Digit2', false], ['KeyI', true]] as const) {
        expect(key(target, 'keydown', code, { shiftKey: shift }), `${code} down on ${target.tagName}`).toBe(false);
        expect(key(target, 'keyup', code, { shiftKey: shift }), `${code} up on ${target.tagName}`).toBe(false);
      }
    }
    expect(c.pending).toEqual(createPendingInput());
    expect(c.keys).toEqual([]);
    // Held on the page, released while a button has focus: the keyup reaches the controls, so the key never sticks.
    expect(key(document.body, 'keydown', 'KeyA')).toBe(true);
    expect(c.pending.held).toBe(Button.StrafeLeft);
    expect(key(button, 'keyup', 'KeyA')).toBe(false);
    expect(c.pending.held).toBe(0);
    expect(c.keys).toEqual([]);
  });
});
