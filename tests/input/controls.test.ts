import { describe, expect, it } from 'vitest';
import {
  createControls,
  keyDown,
  keyUp,
  lockGestureFor,
  mouseButton,
  mouseMove,
  pointerLockChanged,
  releaseControls,
  touchDropped,
  touchEnd,
  touchMoveTo,
  touchStart,
  type Controls,
} from '../../src/core/input/controls.ts';
import { lockIssued } from '../../src/core/input/pointer-lock.ts';
import { Button, IDLE_INTENT, intentsForFrame, takeIntent } from '../../src/core/sim/input.ts';
import { KEY_TURN_BAM_PER_TICK, MOUSE_BAM_PER_COUNT, TOUCH_DEAD_PX, TOUCH_TURN_BAM_PER_PX } from '../../src/core/tuning.ts';

const W = 400;

function lockedControls(): Controls {
  const c = createControls();
  lockGestureFor(c);
  lockIssued(c.lock, true);
  pointerLockChanged(c, true);
  mouseMove(c, 1); // the first move after locking is dropped
  return c;
}

describe('keyboard', () => {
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

  it('Space fires, E uses, 1 and 2 select a weapon', () => {
    const c = createControls();
    keyDown(c, 'Space', false);
    keyDown(c, 'KeyE', false);
    keyDown(c, 'Digit2', false);
    expect(takeIntent(c.pending, true)).toEqual({ ...IDLE_INTENT, fire: 1, use: 1, weapon: 2 });
    keyDown(c, 'Digit1', false);
    expect(takeIntent(c.pending, true).weapon).toBe(1);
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

  it('a held key does not re-latch an edge when a second source presses the same button', () => {
    const l = lockedControls();
    expect(l.pending.pressed).toBe(0);
    // Combined levels: the key and the mouse button are separate sources of Fire.
    keyDown(l, 'Space', false);
    takeIntent(l.pending, true);
    mouseButton(l, 0, true);
    expect(l.pending.pressed).toBe(0);
    keyUp(l, 'Space');
    expect(takeIntent(l.pending, true).fire).toBe(1); // the mouse still holds it
    mouseButton(l, 0, false);
    expect(takeIntent(l.pending, true).fire).toBe(0);
  });
});

describe('mouse', () => {
  it('turns by MOUSE_BAM_PER_COUNT only while locked', () => {
    const c = createControls();
    mouseMove(c, 10);
    expect(takeIntent(c.pending, true).turnBam).toBe(0);
    const l = lockedControls();
    mouseMove(l, 10);
    expect(takeIntent(l.pending, true).turnBam).toBe(Math.trunc(10 * MOUSE_BAM_PER_COUNT));
  });

  it('the primary button fires only while locked; other buttons do nothing', () => {
    const c = createControls();
    mouseButton(c, 0, true);
    expect(takeIntent(c.pending, true).fire).toBe(0);
    const l = lockedControls();
    mouseButton(l, 2, true);
    expect(takeIntent(l.pending, true).fire).toBe(0);
    mouseButton(l, 0, true);
    mouseButton(l, 0, false);
    expect(takeIntent(l.pending, true).fire).toBe(1); // the edge survives the release
  });

  it('a gesture asks for a lock; losing it releases every held input and keeps latched edges', () => {
    const l = lockedControls();
    keyDown(l, 'KeyW', false);
    mouseButton(l, 0, true);
    mouseMove(l, 10);
    expect(pointerLockChanged(l, false)).toBe('lost');
    const [first, second] = intentsForFrame(l.pending, 2);
    expect(first).toMatchObject({ move: 1, fire: 1, turnBam: Math.trunc(10 * MOUSE_BAM_PER_COUNT) });
    expect(second).toEqual(IDLE_INTENT);
    // The key is no longer held by the game: its keyup is harmless, a repeat is ignored.
    keyDown(l, 'KeyW', true);
    expect(takeIntent(l.pending, true)).toEqual(IDLE_INTENT);
    keyUp(l, 'KeyW');
    expect(lockGestureFor(l)).toEqual({ unadjusted: true });
  });
});

describe('touch', () => {
  it('the move half drives move and strafe levels, with a press edge', () => {
    const c = createControls();
    touchStart(c, 1, 50, 300, 0, W);
    touchMoveTo(c, 1, 50, 300 - TOUCH_DEAD_PX - 1);
    expect(c.pending.pressed).toBe(Button.Forward);
    expect(intentsForFrame(c.pending, 2).map((x) => x.move)).toEqual([1, 1]);
    touchEnd(c, 1, 10_000);
    expect(takeIntent(c.pending, true)).toEqual(IDLE_INTENT);
  });

  it('the turn half turns by TOUCH_TURN_BAM_PER_PX, carrying the fraction', () => {
    const c = createControls();
    touchStart(c, 2, 350, 300, 0, W);
    touchMoveTo(c, 2, 355, 300);
    touchMoveTo(c, 2, 360, 300);
    expect(takeIntent(c.pending, true).turnBam).toBe(Math.trunc(10 * TOUCH_TURN_BAM_PER_PX));
    touchMoveTo(c, 2, 340, 300);
    expect(takeIntent(c.pending, true).turnBam).toBeLessThan(0);
  });

  it('a tap fires once, as an edge with no level', () => {
    const c = createControls();
    touchStart(c, 3, 350, 300, 0, W);
    touchEnd(c, 3, 1);
    const [first, second] = intentsForFrame(c.pending, 2);
    expect(first!.fire).toBe(1);
    expect(second!.fire).toBe(0);
  });

  it('a dropped pointer (pointercancel, lostpointercapture) clears its levels and never taps', () => {
    const c = createControls();
    touchStart(c, 1, 50, 300, 0, W);
    touchMoveTo(c, 1, 50, 300 - TOUCH_DEAD_PX - 1);
    takeIntent(c.pending, true);
    touchDropped(c, 1);
    touchEnd(c, 1, 1);
    expect(takeIntent(c.pending, true)).toEqual(IDLE_INTENT);
  });

  it('releaseControls (blur, hide) drops touches and keys, keeps latched edges', () => {
    const c = createControls();
    touchStart(c, 1, 50, 300, 0, W);
    touchMoveTo(c, 1, 50, 300 - TOUCH_DEAD_PX - 1);
    keyDown(c, 'KeyD', false);
    releaseControls(c);
    const [first, second] = intentsForFrame(c.pending, 2);
    expect(first).toMatchObject({ move: 1, strafe: 1 });
    expect(second).toEqual(IDLE_INTENT);
    touchMoveTo(c, 1, 50, 0);
    expect(takeIntent(c.pending, true)).toEqual(IDLE_INTENT);
  });
});
