// Per-trial glyph assignment for the font acceptance trials (task 0.3;
// docs/testing/device-protocol.md "The 40 trials"): src/core/trial/trials.ts
// draws each trial's glyph, case, eccentricity and flanker from a seed, under
// the protocol's quotas, and the committed recording sheet is the default seed's.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ROLE_RULES } from '../../src/core/cells/roles.ts';
import { RESERVED_GLYPHS, SHARED_GLYPHS } from '../../src/core/typeset/classes.ts';
import {
  DEFAULT_TRIAL_SEED,
  ECCENTRICITIES,
  FLANKER_QUOTA,
  FLANKERS,
  generateTrials,
  IDENTITY_CANDIDATES,
  RESERVED_PAIRS,
  TRIAL_COUNT,
  trialSheetRows,
  type Trial,
} from '../../src/core/trial/trials.ts';

const PROTOCOL = fileURLToPath(new URL('../../docs/testing/device-protocol.md', import.meta.url));
const count = <T>(xs: readonly T[], p: (x: T) => boolean): number => xs.filter(p).length;
const letters = (ts: readonly Trial[]): Trial[] => ts.filter((t) => t.kind === 'letter');
const reserved = (ts: readonly Trial[]): Trial[] => ts.filter((t) => t.kind === 'reserved');

/** Every protocol quota the trials of one seed must meet; the first broken one, or null. */
function quotaBreak(ts: readonly Trial[]): string | null {
  if (ts.length !== TRIAL_COUNT) return `${ts.length} trials`;
  if (ts.some((t, i) => t.n !== i + 1)) return 'trials not numbered 1..40 in order';
  const ls = letters(ts);
  if (ls.length !== 2 * IDENTITY_CANDIDATES.length) return `${ls.length} letter trials`;
  for (const ch of IDENTITY_CANDIDATES) {
    const lo = ls.filter((t) => t.glyph === ch);
    const up = ls.filter((t) => t.glyph === ch.toUpperCase());
    if (lo.length !== 1 || up.length !== 1) return `letter ${ch}: ${lo.length} lowercase, ${up.length} uppercase`;
    if ((lo[0]!.ecc === 0) === (up[0]!.ecc === 0)) return `letter ${ch}: not one case at 0° and the other off-centre`;
  }
  const rs = reserved(ts);
  if (rs.length !== RESERVED_PAIRS.length) return `${rs.length} reserved trials`;
  for (const [i, pair] of RESERVED_PAIRS.entries()) {
    const r = rs.filter((t) => t.pair === i);
    if (r.length !== 1 || !pair.includes(r[0]!.glyph)) return `pair ${pair.join('/')}: ${r.length} trials`;
  }
  if (count(rs, (t) => t.ecc === 0) !== 4) return 'reserved trials at 0° are not 4';
  for (const e of ECCENTRICITIES) {
    const want = e === 0 ? 20 : 5;
    if (count(ts, (t) => t.ecc === e) !== want) return `${count(ts, (t) => t.ecc === e)} trials at ${e}°`;
  }
  for (const [group, quota] of Object.entries(FLANKER_QUOTA)) {
    const g = ts.filter((t) => Math.abs(t.ecc) === Number(group));
    for (const [k, f] of FLANKERS.entries()) if (count(g, (t) => t.flanker === f) !== quota[k]) return `|${group}°| ${f}: ${count(g, (t) => t.flanker === f)}, want ${quota[k]}`;
  }
  return null;
}

describe('the trial sets', () => {
  it('candidates and pairs are the protocol lists: 16 identity letters, 8 reserved glyphs against shared look-alikes', () => {
    expect(IDENTITY_CANDIDATES).toBe('abdefghjkmnpqrty');
    expect(ROLE_RULES.creatureLetter.glyphs).toBe(IDENTITY_CANDIDATES + IDENTITY_CANDIDATES.toUpperCase());
    expect(RESERVED_PAIRS.map((p) => p.join(''))).toEqual(['{(', '!|', '=+', '^"', '~-', '@#', '&%', '*+']);
    for (const [r, alike] of RESERVED_PAIRS) {
      expect(RESERVED_GLYPHS, r).toContain(r);
      expect(SHARED_GLYPHS, alike).toContain(alike);
    }
  });

  it('the quotas add up: 20 at 0°, 10 at ±2°, 10 at ±4°; 15 alone, 13 brick, 12 tone', () => {
    expect(TRIAL_COUNT).toBe(2 * IDENTITY_CANDIDATES.length + RESERVED_PAIRS.length);
    const sum = (k: number): number => Object.values(FLANKER_QUOTA).reduce((s, q) => s + q[k]!, 0);
    expect(FLANKERS.map((_, k) => sum(k))).toEqual([15, 13, 12]);
    expect(Object.values(FLANKER_QUOTA).map((q) => q.reduce((a, b) => a + b, 0))).toEqual([20, 10, 10]);
  });
});

describe('generateTrials', () => {
  it('meets every protocol quota, for the default seed and 200 others', () => {
    for (let seed = 0; seed <= 200; seed++) expect(quotaBreak(generateTrials(seed)), `seed ${seed}`).toBeNull();
    expect(quotaBreak(generateTrials(DEFAULT_TRIAL_SEED))).toBeNull();
  });

  it('negative control: the quota check catches a swapped case, a lost pair and a moved flanker', () => {
    const ts = generateTrials(DEFAULT_TRIAL_SEED);
    const lo = ts.findIndex((t) => t.kind === 'letter' && t.ecc === 0);
    const swapped = ts.map((t, i) => (i === lo ? { ...t, ecc: 2 as const } : t));
    expect(quotaBreak(swapped)).not.toBeNull();
    const r = ts.findIndex((t) => t.kind === 'reserved');
    expect(quotaBreak(ts.map((t, i) => (i === r ? { ...t, glyph: 'x' } : t)))).not.toBeNull();
    const f = ts.findIndex((t) => t.flanker === 'alone');
    expect(quotaBreak(ts.map((t, i) => (i === f ? { ...t, flanker: 'tone' as const } : t)))).not.toBeNull();
  });

  it('is deterministic in the seed, and different seeds give different orders', () => {
    expect(generateTrials(7)).toEqual(generateTrials(7));
    const a = generateTrials(1).map((t) => t.glyph).join('');
    const b = generateTrials(2).map((t) => t.glyph).join('');
    expect(a).not.toBe(b);
    expect(() => generateTrials(-1)).toThrow(RangeError);
    expect(() => generateTrials(1.5)).toThrow(RangeError);
  });

  it('draws the case shown at 0° and the reserved-or-look-alike choice from the seed, not a fixed rule', () => {
    const upperAtZero = new Set<string>();
    const shown = new Set<string>();
    for (let seed = 0; seed < 32; seed++) {
      const ts = generateTrials(seed);
      upperAtZero.add(ts.filter((t) => t.kind === 'letter' && t.ecc === 0 && t.glyph === t.glyph.toUpperCase()).map((t) => t.glyph).join(''));
      shown.add(reserved(ts).map((t) => t.glyph).sort().join(''));
    }
    expect(upperAtZero.size).toBeGreaterThan(20);
    expect(shown.size).toBeGreaterThan(20);
  });
});

describe('the recording sheet', () => {
  it('docs/testing/device-protocol.md carries the default seed\'s 40 trials, in order', () => {
    const doc = readFileSync(PROTOCOL, 'utf8').split('\n');
    const rows = doc.filter((l) => /^\| \d+ \| /.test(l));
    expect(rows).toEqual(trialSheetRows(generateTrials(DEFAULT_TRIAL_SEED)));
    expect(doc.join('\n')).toContain(`seed ${DEFAULT_TRIAL_SEED}`);
  });

  it('a sheet row names the trial, eccentricity, flanker, glyph and what the tester names', () => {
    const t: Trial = { n: 3, glyph: '|', kind: 'reserved', pair: 1, ecc: -4, flanker: 'brick' };
    expect(trialSheetRows([t])).toEqual(['| 3 | -4° | brick | `\\|` | which of `!` or `\\|` | | |']);
    expect(trialSheetRows([{ n: 1, glyph: 'n', kind: 'letter', pair: -1, ecc: 2, flanker: 'alone' }])).toEqual(['| 1 | +2° | alone | `n` | letter + case | | |']);
  });
});
