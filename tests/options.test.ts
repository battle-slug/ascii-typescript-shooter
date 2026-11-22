// RenderOptions (src/core/options.ts, task 1.9): each option is defined once,
// with its URL key, URL policy, debug key, values, default and FrameMeta bit
// field. The URL can only turn the safety options on; the dev views (the
// threat preset and ?cvd=) are read from the URL in dev and preview builds only.

import { describe, expect, it } from 'vitest';
import {
  checkOptionPatch,
  DEFAULT_RENDER_OPTIONS,
  DEGRADE_LEVERS,
  DEGRADE_MAX,
  leverActive,
  OPTION_DEFS,
  OPTION_MASK,
  optionBits,
  optionPairs,
  optionsFromBits,
  optionsFromPairs,
  optionsFromQuery,
  toggleForDebugKey,
  urlValue,
  withMotionPreference,
  withOptions,
  type RenderOptions,
} from '../src/core/options.ts';
import { CVD_KINDS, THREAT_PRESETS } from '../src/core/typeset/palette.gen.ts';

const query = (q: string) => {
  const p = new URLSearchParams(q);
  return (k: string): string | null => p.get(k);
};

/** Every combination of every option's values. */
function* everyCombination(): Generator<RenderOptions> {
  const go = function* (i: number, o: RenderOptions): Generator<RenderOptions> {
    if (i === OPTION_DEFS.length) {
      yield o;
      return;
    }
    const d = OPTION_DEFS[i]!;
    for (const v of d.values) yield* go(i + 1, withOptions(o, { [d.name]: v }));
  };
  yield* go(0, DEFAULT_RENDER_OPTIONS);
}

const SAFETY = ['mono', 'reducedFlash', 'reducedMotion'] as const;

describe('OPTION_DEFS', () => {
  it('defines mono, reducedFlash, reducedMotion, threatPreset and cvd once each, with distinct URL and debug keys', () => {
    expect(OPTION_DEFS.map((d) => d.name)).toEqual([...SAFETY, 'threatPreset', 'cvd']);
    for (const field of ['urlKey', 'debugKey'] as const) expect(new Set(OPTION_DEFS.map((d) => d[field])).size).toBe(OPTION_DEFS.length);
    expect(OPTION_DEFS.map((d) => d.debugKey)).toEqual(['F6', 'F7', 'F8', 'F9', 'F10']);
  });

  it('values: false and true for the safety options, THREAT_PRESETS, and no cvd then CVD_KINDS; the default is the first', () => {
    for (const n of SAFETY) expect(OPTION_DEFS.find((d) => d.name === n)!.values).toEqual([false, true]);
    expect(OPTION_DEFS.find((d) => d.name === 'threatPreset')!.values).toEqual([...THREAT_PRESETS]);
    expect(OPTION_DEFS.find((d) => d.name === 'cvd')!.values).toEqual([null, ...CVD_KINDS]);
    for (const d of OPTION_DEFS) expect(d.default).toBe(d.values[0]);
    expect(DEFAULT_RENDER_OPTIONS).toEqual({ mono: false, reducedFlash: false, reducedMotion: false, threatPreset: 'default', cvd: null });
  });

  it('URL policy: the safety options turn on from the URL in every build; the threat preset and cvd views are dev-only', () => {
    expect(OPTION_DEFS.map((d) => [d.name, d.url])).toEqual([
      ['mono', 'on'],
      ['reducedFlash', 'on'],
      ['reducedMotion', 'on'],
      ['threatPreset', 'dev'],
      ['cvd', 'dev'],
    ]);
  });

  it('bit fields are disjoint and wide enough; the safety bits keep their Phase 0 values (committed hashes)', () => {
    let seen = 0;
    for (const d of OPTION_DEFS) {
      const mask = ((1 << d.width) - 1) << d.shift;
      expect(seen & mask, d.name).toBe(0);
      seen |= mask;
      expect(1 << d.width, d.name).toBeGreaterThanOrEqual(d.values.length);
    }
    expect(OPTION_MASK).toBe(seen);
    expect(SAFETY.map((n) => optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { [n]: true })))).toEqual([1, 2, 4]);
  });

  it('the defaults set no bits', () => {
    expect(optionBits(DEFAULT_RENDER_OPTIONS)).toBe(0);
  });

  it('optionsFromBits inverts optionBits for every combination, and rejects bits outside a field or past its values', () => {
    const seen = new Set<number>();
    for (const o of everyCombination()) {
      const bits = optionBits(o);
      seen.add(bits);
      expect(optionsFromBits(bits)).toEqual(o);
    }
    expect(seen.size).toBe(OPTION_DEFS.reduce((n, d) => n * d.values.length, 1));
    expect(optionsFromBits(OPTION_MASK + 1)).toBeNull();
    expect(optionsFromBits(1 << 30)).toBeNull();
  });
});

describe('checkOptionPatch (the Session path)', () => {
  it('accepts every value of every option, alone or together', () => {
    for (const d of OPTION_DEFS) for (const v of d.values) expect(checkOptionPatch({ [d.name]: v }), `${d.name}=${String(v)}`).toBeNull();
    expect(checkOptionPatch({ mono: true, threatPreset: 'tritan', cvd: 'd' })).toBeNull();
  });

  it('names an unknown key, a wrong type or a value outside the set', () => {
    expect(checkOptionPatch({ godMode: true })).toMatch(/unknown option 'godMode'/);
    expect(checkOptionPatch({ mono: 1 })).toMatch(/mono/);
    expect(checkOptionPatch({ threatPreset: 'sepia' })).toMatch(/threatPreset/);
    expect(checkOptionPatch({ cvd: 'x' })).toMatch(/cvd/);
    expect(checkOptionPatch({ cvd: undefined })).toMatch(/cvd/);
    expect(checkOptionPatch({ governor: false })).toMatch(/unknown option 'governor'/);
    expect(checkOptionPatch(null)).toMatch(/object/);
  });
});

describe('optionsFromQuery (the URL path)', () => {
  it('turns the safety options on with key=1, in production and dev builds', () => {
    for (const dev of [false, true]) for (const n of SAFETY) expect(optionsFromQuery(DEFAULT_RENDER_OPTIONS, query(`${n}=1`), dev)[n]).toBe(true);
  });

  it('never turns a safety option off, and ignores other values and unknown keys', () => {
    const on = withOptions(DEFAULT_RENDER_OPTIONS, { reducedMotion: true, reducedFlash: true });
    for (const dev of [false, true]) expect(optionsFromQuery(on, query('reducedMotion=0&reducedFlash=false&mono=yes&evil=1&governor=0'), dev)).toEqual(on);
  });

  it('reads the threat preset and cvd only in dev and preview builds (negative control: the same query in a dev build)', () => {
    const q = query('threatPreset=deutan&cvd=t');
    expect(optionsFromQuery(DEFAULT_RENDER_OPTIONS, q, false)).toEqual(DEFAULT_RENDER_OPTIONS);
    expect(optionsFromQuery(DEFAULT_RENDER_OPTIONS, q)).toEqual(DEFAULT_RENDER_OPTIONS);
    expect(optionsFromQuery(DEFAULT_RENDER_OPTIONS, q, true)).toEqual(withOptions(DEFAULT_RENDER_OPTIONS, { threatPreset: 'deutan', cvd: 't' }));
    expect(optionsFromQuery(DEFAULT_RENDER_OPTIONS, query('threatPreset=sepia&cvd=x'), true)).toEqual(DEFAULT_RENDER_OPTIONS);
  });

  it('urlValue is the query text that sets each value', () => {
    for (const d of OPTION_DEFS)
      for (const v of d.values.slice(1)) expect(optionsFromQuery(DEFAULT_RENDER_OPTIONS, query(`${d.urlKey}=${urlValue(d, v)}`), true)[d.name], `${d.name}=${String(v)}`).toBe(v);
  });
});

describe('withMotionPreference (prefers-reduced-motion)', () => {
  it('turns reduced motion on under reduce, and off without it unless the URL turned it on', () => {
    const off = DEFAULT_RENDER_OPTIONS;
    const mono = withOptions(off, { mono: true });
    expect(withMotionPreference(mono, true, false)).toEqual(withOptions(mono, { reducedMotion: true }));
    expect(withMotionPreference(withOptions(mono, { reducedMotion: true }), false, false)).toEqual(mono);
    expect(withMotionPreference(off, false, true).reducedMotion).toBe(true);
  });
});

describe('toggleForDebugKey (the debug-key path)', () => {
  it('steps the option bound to the key through its values and back to the default; null for other keys', () => {
    for (const d of OPTION_DEFS) {
      let o: RenderOptions = DEFAULT_RENDER_OPTIONS;
      const seen: unknown[] = [];
      for (let i = 0; i < d.values.length; i++) {
        o = toggleForDebugKey(o, d.debugKey)!;
        seen.push(o[d.name]);
      }
      expect(seen, d.name).toEqual([...d.values.slice(1), d.values[0]]);
      expect(o).toEqual(DEFAULT_RENDER_OPTIONS);
    }
    expect(toggleForDebugKey(DEFAULT_RENDER_OPTIONS, 'KeyW')).toBeNull();
  });
});

describe('replay header pairs', () => {
  it('round-trips options and the degrade step: the safety options always, the others only when not default', () => {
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
    const views = withOptions(DEFAULT_RENDER_OPTIONS, { threatPreset: 'protan', cvd: 'd' });
    expect(optionPairs(views).slice(3)).toEqual([
      { key: 'threatPreset', value: THREAT_PRESETS.indexOf('protan') },
      { key: 'cvd', value: 1 + CVD_KINDS.indexOf('d') },
    ]);
    for (const c of everyCombination()) expect(optionsFromPairs(optionPairs(c))).toEqual({ ok: true, options: c, degradeStep: 0 });
  });

  it('rejects unknown keys and out-of-range values', () => {
    expect(optionsFromPairs([{ key: 'godMode', value: 1 }])).toMatchObject({ ok: false });
    expect(optionsFromPairs([{ key: 'mono', value: 2 }])).toMatchObject({ ok: false });
    expect(optionsFromPairs([{ key: 'threatPreset', value: THREAT_PRESETS.length }])).toMatchObject({ ok: false });
    expect(optionsFromPairs([{ key: 'cvd', value: CVD_KINDS.length + 1 }])).toMatchObject({ ok: false });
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
