// Immortal mode's indicator text (src/core/input/immortal.ts; the DOM label is
// src/web/ui/immortal.ts, tested in tests/gl/immortal.browser.test.ts): the
// label the page shows while the mode is on, what a screen reader hears on
// each change, and the stats the label holds while the mode is on (requirement
// R22's immortal mode, at the user's request: "the alternative stats should be
// shown with number of hits taken and health going negative accordingly").
// Printable ASCII, and never the game's working or public name.
//
// - The stats: HITS n, the hits taken since the switch-on, over HP n, the
//   health at the switch-on less what those hits would have taken, below 0
//   with an ASCII hyphen-minus. Two lines joined by a line feed.
// - Every line is at most 11 characters for every number the ledger can hold
//   (render/hit-record.ts LEDGER_MAX, 999,999: the hits up to it, and the
//   health from 100 down to 1 less it, since the real health is at least 1
//   while the mode is on), so the box's widest is bounded. The control: a
//   7-digit cap gives a 12-character line.

import { describe, expect, it } from 'vitest';
import { IMMORTAL_LABEL, immortalMessage, immortalStats } from '../../src/core/input/immortal.ts';
import { LEDGER_MAX } from '../../src/core/render/hit-record.ts';
import { PLAYER_MAX_HEALTH } from '../../src/core/tuning.ts';

const PRINTABLE = /^[\x20-\x7E]+$/;

/** The longest line the stats can show. */
const STATS_LINE_MAX = 11;

/**
 * Every stats text for hits and health the ledger can hold under `cap`: the hits 0, every power of ten up to the cap
 * and the cap; the health the real health's highest (PLAYER_MAX_HEALTH) and lowest while alive (1), 0, each power of
 * ten below 0 down to the cap's, and the lowest, 1 − cap.
 */
function statsTexts(cap: number): string[] {
  const powers: number[] = [];
  for (let p = 1; p <= cap; p *= 10) powers.push(p);
  const hits = [0, ...powers, cap];
  const health = [PLAYER_MAX_HEALTH, 1, 0, ...powers.map((p) => -p), 1 - cap];
  return hits.flatMap((h) => health.map((hp) => immortalStats(h, hp)));
}

const longestLine = (texts: readonly string[]): number => Math.max(...texts.flatMap((t) => t.split('\n').map((l) => l.length)));

describe("immortal mode's indicator text", () => {
  it('the label is IMMORTAL; the announcements say on and off', () => {
    expect(IMMORTAL_LABEL).toBe('IMMORTAL');
    expect(immortalMessage(true)).toBe('Immortal mode on');
    expect(immortalMessage(false)).toBe('Immortal mode off');
  });

  it('the stats: HITS n over HP n, HP below 0 with an ASCII minus; at the switch-on, a few hits, below 0, an hour idle on the page, and at the cap', () => {
    for (const [hits, health, text] of [
      [0, 100, 'HITS 0\nHP 100'],
      [0, 70, 'HITS 0\nHP 70'],
      [3, 80, 'HITS 3\nHP 80'],
      [14, 0, 'HITS 14\nHP 0'],
      [15, -4, 'HITS 15\nHP -4'],
      [4364, -30012, 'HITS 4364\nHP -30012'],
      [LEDGER_MAX, PLAYER_MAX_HEALTH - LEDGER_MAX, 'HITS 999999\nHP -999899'],
      [LEDGER_MAX, 1 - LEDGER_MAX, 'HITS 999999\nHP -999998'],
    ] as const) {
      expect(immortalStats(hits, health), `${hits} hits, health ${health}`).toBe(text);
    }
  });

  it(`every line of the stats is at most ${STATS_LINE_MAX} characters at every power of ten to LEDGER_MAX (${LEDGER_MAX}); a 7-digit cap is not (the control)`, () => {
    const texts = statsTexts(LEDGER_MAX);
    expect(longestLine(texts), 'the longest line, the hits at the cap').toBe(STATS_LINE_MAX);
    expect(texts).toContain('HITS 999999\nHP -999998');
    expect(LEDGER_MAX).toBe(999_999);
    // The control: the cap one digit longer.
    expect(longestLine(statsTexts(9_999_999))).toBeGreaterThan(STATS_LINE_MAX);
  });

  it('every string and every line of the stats is printable ASCII and names no game (negative controls: an arrow, a curly quote and a U+2212 minus are not printable ASCII)', () => {
    for (const s of [IMMORTAL_LABEL, immortalMessage(true), immortalMessage(false)]) {
      expect(s).toMatch(PRINTABLE);
      expect(s.toLowerCase()).not.toContain('doom');
    }
    for (const t of statsTexts(LEDGER_MAX)) {
      const lines = t.split('\n');
      expect(lines, JSON.stringify(t)).toHaveLength(2);
      for (const line of lines) expect(line, JSON.stringify(t)).toMatch(PRINTABLE);
      expect(t.toLowerCase()).not.toContain('doom');
    }
    expect('on →').not.toMatch(PRINTABLE);
    expect('‘on’').not.toMatch(PRINTABLE);
    // The control: HP below 0 written with the typographic minus sign.
    const minus = immortalStats(15, -4).split('\n')[1]?.replace('-', '−') ?? '';
    expect(minus).toBe('HP −4');
    expect(minus).not.toMatch(PRINTABLE);
  });
});
