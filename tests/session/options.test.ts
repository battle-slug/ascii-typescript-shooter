// Render options through the Session (task 1.9). Every option is render-only:
// - URL, debug-key and Session parity: one option set gives one frame, however it was set;
// - toggling options every TOGGLE_EVERY ticks over the stress replay never changes simHash;
// - any option set leaves the gpu, entity and depth arrays (and the overlay) as
//   they are; meta differs only in its option bits;
// - toggling options mid-replay passes the flash checker (its core module), and
//   the same toggled run without the governor still FAILs (negative control);
// - each option takes effect on the frame typeset right after it is set.

import { describe, expect, it } from 'vitest';
import type { CellView } from '../../src/core/cells/buffer.ts';
import { DEFAULT_RENDER_OPTIONS, OPTION_DEFS, optionBits, toggleForDebugKey, urlValue, withOptions, type OptionDef, type RenderOptions } from '../../src/core/options.ts';
import { runFlashCheck } from '../../src/core/replay/flash-check.ts';
import { firstDivergence, runReplay } from '../../src/core/replay/run.ts';
import { createSession, SessionError, type Session } from '../../src/core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { parseUrlParams } from '../../src/core/url-params.ts';
import { level, REPLAY_TIMEOUT_MS, replay } from '../determinism/shared.ts';
import { STRESS, STRESS_LEVEL, STRESS_TIMEOUT_MS } from '../replay/flash-stress.ts';
import { gateLayouts, gateOptionSets, gateTimeout } from '../gate-matrix.ts';

const LEVEL = level('typesetter-test');
const WALK = replay('walk-route');
const PORTRAIT = 'pixel4a-portrait';
/** Ticks between option toggles in the toggled runs (twice a second). */
const TOGGLE_EVERY = 30;

const open = (options: Partial<RenderOptions> = {}): Session => createSession({ level: LEVEL, seed: 42, layout: PORTRAIT, name: 'test', options });
const walkIntents = (): TickIntent[] => WALK.runs.flatMap((r) => Array.from({ length: r.count }, () => r.intent));

/** Each option at each of its non-default values, then every option at its last value. */
const OPTION_SETS: readonly Partial<RenderOptions>[] = [
  ...OPTION_DEFS.flatMap((d) => d.values.slice(1).map((v) => ({ [d.name]: v }) as Partial<RenderOptions>)),
  Object.fromEntries(OPTION_DEFS.map((d) => [d.name, d.values.at(-1)])) as Partial<RenderOptions>,
];
const label = (o: Partial<RenderOptions>): string => JSON.stringify(o);

/** The query that sets `o` (dev build: every option has a URL key there). */
const queryFor = (o: Partial<RenderOptions>): string =>
  `?${OPTION_DEFS.filter((d) => Object.hasOwn(o, d.name))
    .map((d) => `${d.urlKey}=${urlValue(d, o[d.name] as RenderOptions[typeof d.name])}`)
    .join('&')}`;

/** Presses each option's debug key until it reaches its value in `o`. */
function pressKeysFor(s: Session, o: Partial<RenderOptions>): void {
  for (const d of OPTION_DEFS as readonly OptionDef[]) {
    if (!Object.hasOwn(o, d.name)) continue;
    for (let i = 0; i < d.values.length && s.options[d.name] !== o[d.name]; i++) s.setOptions(toggleForDebugKey(s.options, d.debugKey)!);
    expect(s.options[d.name]).toBe(o[d.name]);
  }
}

/** The next option set of a toggled run: step one option (round robin) to its next value. */
function stepOne(s: Session, k: number): void {
  const d = OPTION_DEFS[k % OPTION_DEFS.length]!;
  s.setOptions(toggleForDebugKey(s.options, d.debugKey)!);
}

describe('URL, debug-key and Session parity', () => {
  it.each(OPTION_SETS.map((o) => [label(o), o] as const))('%s: identical frames, at once and after 120 more ticks', (_, o) => {
    const viaSession = open();
    viaSession.setOptions(o);
    const viaUrl = open(parseUrlParams(queryFor(o), true).options);
    const viaKey = open();
    pressKeysFor(viaKey, o);
    expect(viaSession.options).toMatchObject(o);
    for (const s of [viaUrl, viaKey]) expect(s.frame('golden')).toBe(viaSession.frame('golden'));
    const script = walkIntents().slice(0, 120);
    for (const s of [viaSession, viaUrl, viaKey]) s.step(script);
    for (const s of [viaUrl, viaKey]) expect(s.frame('golden')).toBe(viaSession.frame('golden'));
  }, REPLAY_TIMEOUT_MS);

  it('createSession and setOptions reject a bad option, changing nothing', () => {
    expect(() => open({ threatPreset: 'sepia' } as unknown as Partial<RenderOptions>)).toThrow(SessionError);
    const s = open();
    const f = s.frame('golden');
    expect(() => s.setOptions({ cvd: 'x' } as unknown as Partial<RenderOptions>)).toThrow(SessionError);
    expect(() => s.setOptions({ mono: 1 } as unknown as Partial<RenderOptions>)).toThrow(SessionError);
    expect(s.options).toMatchObject(DEFAULT_RENDER_OPTIONS);
    expect(s.frame('golden')).toBe(f);
  });

  it('every option takes effect on the frame typeset when it is set: its bits are in that frame', () => {
    const s = open();
    s.step(walkIntents().slice(0, 30));
    const typesets = s.typesets;
    for (const o of OPTION_SETS) {
      s.setOptions(o);
      expect(s.frame('cells').meta.options, label(o)).toBe(optionBits(withOptions(s.options, {})));
      s.setOptions(DEFAULT_RENDER_OPTIONS);
    }
    expect(s.typesets).toBe(typesets + 2 * OPTION_SETS.length);
    expect(s.tick).toBe(30);
  });
});

describe('render-only', () => {
  it(`toggling options every ${TOGGLE_EVERY} ticks over the stress replay leaves every tick's simHash unchanged`, () => {
    const plain = runReplay(STRESS, STRESS_LEVEL).hashes;
    let k = 0;
    const bits = new Set<number>();
    const toggled = runReplay(STRESS, STRESS_LEVEL, {
      onTick: (s, tick) => {
        if (tick % TOGGLE_EVERY === 0) stepOne(s, k++);
        bits.add(s.frame('cells').meta.options);
      },
    }).hashes;
    // The toggles reached the frames: many option sets were shown.
    expect(bits.size).toBeGreaterThan(OPTION_DEFS.length);
    expect(toggled.ticks.length).toBe(plain.ticks.length);
    const sim = (h: typeof plain): number[] => h.ticks.map((t) => t.sim);
    expect(sim(toggled)).toEqual(sim(plain));
  }, STRESS_TIMEOUT_MS);

  it('negative control: one changed intent mid-replay is a sim divergence the same comparison finds', () => {
    const plain = runReplay(WALK, LEVEL).hashes;
    const at = 100;
    const runs = [...WALK.runs];
    let t = 0;
    const out = [] as { intent: TickIntent; count: number }[];
    for (const r of runs) {
      if (t <= at && at < t + r.count) {
        if (at > t) out.push({ intent: r.intent, count: at - t });
        out.push({ intent: { ...IDLE_INTENT, turnBam: 1 << 24 }, count: 1 });
        if (t + r.count > at + 1) out.push({ intent: r.intent, count: t + r.count - at - 1 });
      } else out.push(r);
      t += r.count;
    }
    const bent = runReplay({ ...WALK, runs: out }, LEVEL).hashes;
    const d = firstDivergence(plain, bent);
    expect(d).toMatchObject({ tick: at + 1, layer: 'sim' });
  }, REPLAY_TIMEOUT_MS);

  const same = (a: CellView, b: CellView, o: Partial<RenderOptions>, tick: number): void => {
    const what = `${label(o)} at tick ${tick}`;
    expect(Buffer.from(b.gpu).equals(Buffer.from(a.gpu)), `${what}: gpu`).toBe(true);
    expect(Buffer.from(b.entity.buffer).equals(Buffer.from(a.entity.buffer)), `${what}: entity`).toBe(true);
    expect(Buffer.from(b.depth.buffer).equals(Buffer.from(a.depth.buffer)), `${what}: depth`).toBe(true);
    const { options: ao, ...am } = a.meta;
    const { options: bo, ...bm } = b.meta;
    expect(bm, `${what}: meta`).toEqual(am);
    expect(ao, what).toBe(0);
    expect(bo, what).toBe(optionBits(withOptions(DEFAULT_RENDER_OPTIONS, o)));
  };

  it('colour and mono (and every option set): the gpu, entity, depth and overlay arrays are identical; meta differs only in its option bits', () => {
    const base = open();
    const others = OPTION_SETS.map((o) => [o, open(o)] as const);
    const script = walkIntents();
    for (let t = 0; t <= script.length; t += 75) {
      const a = base.frame('cells');
      for (const [o, s] of others) {
        same(a, s.frame('cells'), o, t);
        expect(Buffer.from(s.overlay.gpu).equals(Buffer.from(base.overlay.gpu)), `${label(o)} overlay at ${t}`).toBe(true);
      }
      const next = script.slice(t, t + 75);
      if (next.length === 0) break;
      base.step(next);
      for (const [, s] of others) s.step(next);
    }
  }, REPLAY_TIMEOUT_MS);

  // The stage gate's matrix (tests/gate-matrix.ts): in a gate run every preset
  // and every option combination, set on one session at each sampled tick.
  // Since no option changes these arrays, the gate's per-frame checks at the
  // default options (R2/R3, copy, actors, turning) hold for every combination.
  describe.each(gateLayouts([PORTRAIT]))('at %s', (layout) => {
    const sets = gateOptionSets(OPTION_SETS);
    it(`${sets.length} option sets, each set mid-run on one session: the same arrays as the default options; meta differs only in its option bits`, () => {
      const s = createSession({ level: LEVEL, seed: 42, layout, name: 'test' });
      const script = walkIntents();
      let compared = 0;
      for (let t = 0; t <= script.length; t += 75) {
        const f = s.frame('cells');
        const a: CellView = { gpu: f.gpu.slice(), entity: f.entity.slice(), depth: f.depth.slice(), meta: { ...f.meta } };
        const overlay = Buffer.from(s.overlay.gpu.slice());
        const sim = s.simHash();
        for (const o of sets) {
          s.setOptions({ ...DEFAULT_RENDER_OPTIONS, ...o });
          same(a, s.frame('cells'), o, t);
          expect(Buffer.from(s.overlay.gpu).equals(overlay), `${label(o)} overlay at ${t}`).toBe(true);
          compared++;
        }
        s.setOptions(DEFAULT_RENDER_OPTIONS);
        expect(s.simHash()).toBe(sim);
        const next = script.slice(t, t + 75);
        if (next.length === 0) break;
        s.step(next);
      }
      expect(compared).toBeGreaterThanOrEqual(sets.length * 6);
    }, gateTimeout(REPLAY_TIMEOUT_MS));
  });

  it('negative control: the same comparison sees a frame one tick apart as different', () => {
    const a = open();
    const b = open();
    b.step(walkIntents().slice(0, 10));
    const ga = Buffer.from(a.frame('cells').gpu);
    expect(Buffer.from(b.frame('cells').gpu).equals(ga)).toBe(false);
  });
});

describe('toggling options mid-replay and the flash checker', () => {
  const toggling = () => {
    let k = 0;
    return (s: Session, tick: number): void => {
      if (tick % TOGGLE_EVERY === 0) stepOne(s, k++);
    };
  };

  it(`the stress replay with an option stepped every ${TOGGLE_EVERY} ticks: no FAIL at gain 1 or at the headroom gain`, () => {
    const r = runFlashCheck(STRESS, STRESS_LEVEL, { layout: PORTRAIT, onTick: toggling() });
    // Every toggle re-rendered a frame, and the checker saw it too.
    expect(r.real.frames).toBe(STRESS.ticks + 1 + Math.floor(STRESS.ticks / TOGGLE_EVERY));
    expect(r.real.verdict, JSON.stringify(r.real)).not.toBe('FAIL');
    expect(r.headroom.verdict, JSON.stringify(r.headroom)).not.toBe('FAIL');
  }, STRESS_TIMEOUT_MS);

  it('negative control: the same toggled run without the governor FAILs at the headroom gain', () => {
    const r = runFlashCheck(STRESS, STRESS_LEVEL, { layout: PORTRAIT, onTick: toggling(), governor: false });
    expect(r.headroom.verdict).toBe('FAIL');
  }, STRESS_TIMEOUT_MS);
});
