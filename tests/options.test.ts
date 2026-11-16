// RenderOptions (src/core/options.ts): each option is defined once, with its URL
// key, debug key, default and meta bit; the URL can only turn options on.

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RENDER_OPTIONS,
  DEGRADE_LEVERS,
  DEGRADE_MAX,
  leverActive,
  OPTION_DEFS,
  optionBits,
  optionPairs,
  optionsFromBits,
  optionsFromPairs,
  optionsFromQuery,
  toggleForDebugKey,
  withOptions,
} from '../src/core/options.ts';

const query = (q: string) => {
  const p = new URLSearchParams(q);
  return (k: string): string | null => p.get(k);
};

describe('OPTION_DEFS', () => {
  it('defines mono, reducedFlash and reducedMotion once each, with distinct keys and bits', () => {
    expect(OPTION_DEFS.map((d) => d.name)).toEqual(['mono', 'reducedFlash', 'reducedMotion']);
    for (const field of ['urlKey', 'debugKey', 'bit'] as const) expect(new Set(OPTION_DEFS.map((d) => d[field])).size).toBe(OPTION_DEFS.length);
    for (const d of OPTION_DEFS) expect(d.bit & (d.bit - 1)).toBe(0);
  });

  it('defaults are all off, and the defaults set no bits', () => {
    expect(Object.values(DEFAULT_RENDER_OPTIONS).every((v) => v === false)).toBe(true);
    expect(optionBits(DEFAULT_RENDER_OPTIONS)).toBe(0);
  });

  it('optionsFromBits inverts optionBits and rejects unknown bits', () => {
    for (let bits = 0; bits < 8; bits++) expect(optionBits(optionsFromBits(bits)!)).toBe(bits);
    expect(optionsFromBits(8)).toBeNull();
  });

  it('optionBits ORs the bit of each option that is on', () => {
    for (const d of OPTION_DEFS) expect(optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { [d.name]: true }))).toBe(d.bit);
    const all = withOptions(DEFAULT_RENDER_OPTIONS, { mono: true, reducedFlash: true, reducedMotion: true });
    expect(optionBits(all)).toBe(OPTION_DEFS.reduce((a, d) => a | d.bit, 0));
  });
});

describe('optionsFromQuery (the URL path)', () => {
  it('turns options on with key=1', () => {
    for (const d of OPTION_DEFS) expect(optionsFromQuery(DEFAULT_RENDER_OPTIONS, query(`${d.urlKey}=1`))[d.name]).toBe(true);
  });

  it('never turns an option off, and ignores other values and unknown keys', () => {
    const on = withOptions(DEFAULT_RENDER_OPTIONS, { reducedMotion: true });
    expect(optionsFromQuery(on, query('reducedMotion=0&mono=yes&evil=1'))).toEqual(on);
  });
});

describe('toggleForDebugKey (the debug-key path)', () => {
  it('toggles the option bound to the key, and returns null for other keys', () => {
    for (const d of OPTION_DEFS) {
      const on = toggleForDebugKey(DEFAULT_RENDER_OPTIONS, d.debugKey);
      expect(on?.[d.name]).toBe(true);
      expect(toggleForDebugKey(on!, d.debugKey)).toEqual(DEFAULT_RENDER_OPTIONS);
    }
    expect(toggleForDebugKey(DEFAULT_RENDER_OPTIONS, 'KeyW')).toBeNull();
  });
});

describe('replay header pairs', () => {
  it('round-trips options and the degrade step', () => {
    const o = withOptions(DEFAULT_RENDER_OPTIONS, { mono: true });
    const pairs = optionPairs(o, 1);
    expect(pairs).toEqual([
      { key: 'mono', value: 1 },
      { key: 'reducedFlash', value: 0 },
      { key: 'reducedMotion', value: 0 },
      { key: 'degradeStep', value: 1 },
    ]);
    expect(optionsFromPairs(pairs)).toEqual({ ok: true, options: o, degradeStep: 1 });
    expect(optionsFromPairs([])).toEqual({ ok: true, options: DEFAULT_RENDER_OPTIONS, degradeStep: 0 });
  });

  it('rejects unknown keys and out-of-range values', () => {
    expect(optionsFromPairs([{ key: 'godMode', value: 1 }])).toMatchObject({ ok: false });
    expect(optionsFromPairs([{ key: 'mono', value: 2 }])).toMatchObject({ ok: false });
    expect(optionsFromPairs([{ key: 'degradeStep', value: DEGRADE_MAX + 1 }])).toMatchObject({ ok: false });
  });
});

describe('degrade levers', () => {
  it('are named, in order, and step k engages the first k', () => {
    expect(DEGRADE_LEVERS).toEqual(['degrade.rangeCut', 'degrade.cellLight']);
    expect(DEGRADE_MAX).toBe(DEGRADE_LEVERS.length);
    expect(leverActive(0, 'degrade.rangeCut')).toBe(false);
    expect(leverActive(1, 'degrade.rangeCut')).toBe(true);
    expect(leverActive(1, 'degrade.cellLight')).toBe(false);
    expect(leverActive(2, 'degrade.cellLight')).toBe(true);
  });
});
