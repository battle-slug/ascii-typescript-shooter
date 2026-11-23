// Immortal mode's indicator text (src/core/input/immortal.ts; the DOM label is
// src/web/ui/immortal.ts, tested in tests/gl/immortal.browser.test.ts): the
// label the page shows while the mode is on, and what a screen reader hears on
// each change. Printable ASCII, and never the game's working or public name.

import { describe, expect, it } from 'vitest';
import { IMMORTAL_LABEL, immortalMessage } from '../../src/core/input/immortal.ts';

const PRINTABLE = /^[\x20-\x7E]+$/;

describe("immortal mode's indicator text", () => {
  it('the label is IMMORTAL; the announcements say on and off', () => {
    expect(IMMORTAL_LABEL).toBe('IMMORTAL');
    expect(immortalMessage(true)).toBe('Immortal mode on');
    expect(immortalMessage(false)).toBe('Immortal mode off');
  });

  it('every string is printable ASCII and names no game (negative control: an arrow or a curly quote is not printable ASCII)', () => {
    for (const s of [IMMORTAL_LABEL, immortalMessage(true), immortalMessage(false)]) {
      expect(s).toMatch(PRINTABLE);
      expect(s.toLowerCase()).not.toContain('doom');
    }
    expect('on →').not.toMatch(PRINTABLE);
    expect('‘on’').not.toMatch(PRINTABLE);
  });
});
