// Copy-as-text input rules (task 1.10, plan "Copy as text (origin R18)"):
// Shift+C copies and key repeat is ignored; the native copy event acts only on
// a collapsed selection outside the fallback textarea and form fields; the
// feedback message names the frame or the fallback.

import { describe, expect, it } from 'vitest';
import {
  COPY_FEEDBACK_DEADLINE_MS,
  COPY_KEY_CODE,
  COPY_MESSAGE_MS,
  COPY_GIVE_UP_MS,
  COPY_PENDING_MS,
  copyMessage,
  isCopyShortcut,
  nativeCopyActs,
  type CopyKey,
  type CopyTarget,
} from '../../src/core/input/copy.ts';

const key = (over: Partial<CopyKey> = {}): CopyKey => ({ code: COPY_KEY_CODE, shiftKey: true, ctrlKey: false, metaKey: false, altKey: false, repeat: false, ...over });

describe('the copy shortcut', () => {
  it('is Shift+C by physical key, outside form fields', () => {
    expect(COPY_KEY_CODE).toBe('KeyC');
    expect(isCopyShortcut(key(), 'other')).toBe(true);
    expect(isCopyShortcut(key(), 'fallback')).toBe(true);
  });

  it('ignores key repeat', () => {
    expect(isCopyShortcut(key({ repeat: true }), 'other')).toBe(false);
  });

  it('needs Shift and no other modifier (Ctrl/Cmd+C is the native copy event)', () => {
    expect(isCopyShortcut(key({ shiftKey: false }), 'other')).toBe(false);
    expect(isCopyShortcut(key({ ctrlKey: true }), 'other')).toBe(false);
    expect(isCopyShortcut(key({ metaKey: true }), 'other')).toBe(false);
    expect(isCopyShortcut(key({ altKey: true }), 'other')).toBe(false);
  });

  it('is another key or typing in a form field: no copy', () => {
    expect(isCopyShortcut(key({ code: 'KeyV' }), 'other')).toBe(false);
    expect(isCopyShortcut(key(), 'field')).toBe(false);
  });
});

describe('the native copy event', () => {
  const TARGETS: readonly CopyTarget[] = ['other', 'field', 'fallback'];

  it('acts only with a collapsed selection outside the fallback textarea and form fields', () => {
    const acts = TARGETS.flatMap((t) => [true, false].map((collapsed) => [t, collapsed, nativeCopyActs(collapsed, t)] as const));
    expect(acts).toEqual([
      ['other', true, true],
      ['other', false, false],
      ['field', true, false],
      ['field', false, false],
      ['fallback', true, false],
      ['fallback', false, false],
    ]);
  });
});

describe('feedback', () => {
  it('shows within the 200 ms deadline and stays long enough to read', () => {
    expect(COPY_FEEDBACK_DEADLINE_MS).toBe(200);
    expect(COPY_MESSAGE_MS).toBeGreaterThan(COPY_FEEDBACK_DEADLINE_MS);
    // A write still pending at COPY_PENDING_MS shows the pending message, so a message is always up by the deadline;
    // only a rejection, or a write still pending at COPY_GIVE_UP_MS, opens the fallback.
    expect(COPY_PENDING_MS).toBeGreaterThan(0);
    expect(COPY_PENDING_MS).toBeLessThan(COPY_FEEDBACK_DEADLINE_MS);
    expect(COPY_GIVE_UP_MS).toBeGreaterThanOrEqual(10 * COPY_FEEDBACK_DEADLINE_MS);
  });

  it('names the frame size on success and the fallback on failure, in printable ASCII', () => {
    expect(copyMessage('copied', 40, 63)).toBe('copied the view as text (40x63)');
    expect(copyMessage('failed', 40, 63)).toBe('copy failed: the text is selected below, copy it with Ctrl+C or Cmd+C');
    expect(copyMessage('pending', 40, 63)).toBe('copying the view as text...');
    for (const m of [copyMessage('copied', 1, 1), copyMessage('failed', 1, 1), copyMessage('pending', 1, 1)]) expect(m).toMatch(/^[\x20-\x7E]+$/);
  });
});
