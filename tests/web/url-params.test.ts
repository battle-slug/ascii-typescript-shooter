// The URL allowlist (src/core/url-params.ts, read by src/web/url.ts, task 1.9):
// the safety options only turn on, in every build; the dev and preview params
// (?cvd=, ?threatPreset=, ?record=1, ?layout=, ?tier=30, ?agent=1,
// ?lockstep=1, ?perf=1, and the font-trial harness's ?font=, ?bakeoff=1 and
// ?trials=) are ignored when the build flag (__DEV_TOOLS__) is off.

import { describe, expect, it } from 'vitest';
import { DEFAULT_RENDER_OPTIONS, withOptions } from '../../src/core/options.ts';
import { NO_DEV_PARAMS, parseUrlParams, URL_MAX_CHARS } from '../../src/core/url-params.ts';
import { FIXTURE_FONT } from '../font/fixture-font.ts';

const DEV_QUERY = '?cvd=d&threatPreset=tritan&record=1&layout=pixel4a-landscape&tier=30&agent=1&lockstep=1&perf=1&font=spleen-6x12&bakeoff=1&trials=17';
/** The fonts a dev build could offer once a second one is imported (the test fixture stands in for it). */
const FONTS = ['spleen-6x12', FIXTURE_FONT.id];

describe('parseUrlParams', () => {
  it('a production build ignores every dev and preview param', () => {
    const p = parseUrlParams(DEV_QUERY, false);
    expect(p).toEqual({ options: DEFAULT_RENDER_OPTIONS, ...NO_DEV_PARAMS });
    expect(NO_DEV_PARAMS).toEqual({ layout: null, forceTier30: false, record: false, agent: false, lockstep: false, perf: false, font: null, bakeoff: false, trialSeed: null });
    expect(parseUrlParams(`?font=${FIXTURE_FONT.id}&bakeoff=1&trials=3`, false, FONTS)).toEqual({ options: DEFAULT_RENDER_OPTIONS, ...NO_DEV_PARAMS });
  });

  it('negative control: a dev or preview build honours the same query', () => {
    expect(parseUrlParams(DEV_QUERY, true)).toEqual({
      options: withOptions(DEFAULT_RENDER_OPTIONS, { cvd: 'd', threatPreset: 'tritan' }),
      layout: 'pixel4a-landscape',
      forceTier30: true,
      record: true,
      agent: true,
      lockstep: true,
      perf: true,
      font: 'spleen-6x12',
      bakeoff: true,
      trialSeed: 17,
    });
  });

  it('?font= takes a registered font id only (dev and preview builds)', () => {
    expect(parseUrlParams(`?font=${FIXTURE_FONT.id}`, true, FONTS).font).toBe(FIXTURE_FONT.id);
    // The shipped registry has no fixture: its id is not on the allowlist.
    expect(parseUrlParams(`?font=${FIXTURE_FONT.id}`, true).font).toBeNull();
    for (const bad of ['tamzen-6x12', '', '__proto__', 'spleen-6x12%20', 'SPLEEN-6X12']) expect(parseUrlParams(`?font=${bad}`, true, FONTS).font, bad).toBeNull();
  });

  it('?trials=<seed> is a uint32 in plain decimal; ?bakeoff=1 only', () => {
    expect(parseUrlParams('?trials=0', true).trialSeed).toBe(0);
    expect(parseUrlParams('?trials=4294967295', true).trialSeed).toBe(4294967295);
    for (const bad of ['4294967296', '-1', '01', '1e3', '0x10', '', '1.5']) expect(parseUrlParams(`?trials=${bad}`, true).trialSeed, bad).toBeNull();
    expect(parseUrlParams('?bakeoff=yes', true).bakeoff).toBe(false);
  });

  it('turns the safety options on in every build, and never off', () => {
    for (const dev of [false, true]) {
      expect(parseUrlParams('?mono=1&reducedFlash=1&reducedMotion=1', dev).options).toEqual(withOptions(DEFAULT_RENDER_OPTIONS, { mono: true, reducedFlash: true, reducedMotion: true }));
      expect(parseUrlParams('?reducedFlash=0&reducedMotion=0&governor=0', dev).options).toEqual(DEFAULT_RENDER_OPTIONS);
    }
  });

  it('only allowlisted values: a preset layout id, tier 30, cvd p|d|t, record=1', () => {
    const p = parseUrlParams('?layout=pager&tier=120&cvd=x&record=yes&lockstep=1', true);
    expect(p).toEqual({ options: DEFAULT_RENDER_OPTIONS, ...NO_DEV_PARAMS });
    expect(parseUrlParams('?layout=__proto__', true).layout).toBeNull();
    expect(parseUrlParams('?layout=toString', true).layout).toBeNull();
  });

  it('the first of a repeated key wins, a leading ? is optional, and encoded text never matches', () => {
    expect(parseUrlParams('reducedFlash=1&reducedFlash=0', false).options.reducedFlash).toBe(true);
    expect(parseUrlParams('?tier=30&tier=60', true).forceTier30).toBe(true);
    expect(parseUrlParams('?tier=60&tier=30', true).forceTier30).toBe(false);
    expect(parseUrlParams('?mono=%31', false).options.mono).toBe(false);
  });

  it(`reads at most ${URL_MAX_CHARS} characters`, () => {
    const pad = `?x=${'a'.repeat(URL_MAX_CHARS)}`;
    expect(parseUrlParams(`${pad}&mono=1`, false).options.mono).toBe(false);
    expect(parseUrlParams(`?mono=1&${pad}`, false).options.mono).toBe(true);
  });
});
