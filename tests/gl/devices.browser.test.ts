// Keyboard only, in the browser (plan: "Browser lifecycle and input"):
// src/web/input/devices.ts over DOM events, in Chromium and WebKit.
//
// - Mouse, pen and touch input, on a stage-sized element or the document,
//   reaches no control: a click or a tap does not fire, a drag does not move or
//   turn, nothing asks for or leaves pointer lock, and the context menu is the
//   browser's. The cursor is never captured or hidden.
// - The control: the same listeners are live, since a key still drives the
//   controls by KeyboardEvent.code and prevents its default.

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

function mount(): { c: Controls; s: HTMLElement } {
  const s = document.createElement('div');
  Object.assign(s.style, { position: 'fixed', left: '0', top: '0', width: '400px', height: '300px' });
  document.body.append(s);
  stage = s;
  const c = createControls();
  devices = attachDevices(c);
  return { c, s };
}

afterEach(() => {
  devices?.dispose();
  devices = null;
  stage?.remove();
  stage = null;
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
