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

import { afterEach, describe, expect, it } from 'vitest';
import { createControls, type Controls } from '../../src/core/input/controls.ts';
import { Button, createPendingInput } from '../../src/core/sim/input.ts';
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
  it('latches the immortal toggle and prevents its default; plain I prevents its default and latches nothing; with Ctrl, Meta or Alt it is the browser\'s; a repeat latches nothing', () => {
    const { c } = mount(() => true);
    expect(key(window, 'keydown', 'KeyI', { key: 'I', shiftKey: true }), 'Shift+I').toBe(true);
    expect(c.pending).toEqual({ ...createPendingInput(), immortal: 1 });
    expect(key(window, 'keyup', 'KeyI', { key: 'I', shiftKey: true })).toBe(true);
    c.pending.immortal = 0;
    expect(key(window, 'keydown', 'KeyI', { key: 'i' }), 'plain I').toBe(true);
    expect(c.pending).toEqual(createPendingInput());
    for (const chord of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      expect(key(window, 'keydown', 'KeyI', { key: 'I', shiftKey: true, ...chord }), JSON.stringify(chord)).toBe(false);
      expect(c.pending.immortal, JSON.stringify(chord)).toBe(0);
    }
    expect(key(window, 'keydown', 'KeyI', { key: 'I', shiftKey: true, repeat: true }), 'a repeat').toBe(true);
    expect(c.pending).toEqual(createPendingInput());
  });
});

describe('the keyboard takes game keys only while the game runs', () => {
  const GAME_KEYS = ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyE', 'Digit1', 'Digit2', 'Digit3', 'KeyI'];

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
    expect(c.pending).toEqual({ held: Button.Fire, pressed: Button.Fire, weapon: 0, immortal: 0 });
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
