import { describe, expect, it } from 'vitest';
import { createControls, keyDown, keyUp, releaseControls } from '../../src/core/input/controls.ts';
import { Button, createPendingInput, IDLE_INTENT, intentsForFrame, takeIntent } from '../../src/core/sim/input.ts';
import { KEY_TURN_BAM_PER_TICK } from '../../src/core/tuning.ts';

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
    releaseControls(c);
    const [first, second] = intentsForFrame(c.pending, 2);
    expect(first).toEqual({ ...IDLE_INTENT, move: 1, strafe: 1, fire: 1 });
    expect(second).toEqual(IDLE_INTENT);
    // The keys are no longer held by the game: a repeat is ignored, a keyup is harmless.
    keyDown(c, 'KeyW', true);
    expect(takeIntent(c.pending, true)).toEqual(IDLE_INTENT);
    expect(keyUp(c, 'KeyW')).toBe(true);
    expect(takeIntent(c.pending, true)).toEqual(IDLE_INTENT);
  });
});
