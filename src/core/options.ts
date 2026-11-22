// RenderOptions (plan: "Session API and agent interfaces"; task 1.9): each
// option is defined once, with its URL key and URL policy, its debug key, its
// values (the first is the default) and its FrameMeta.options bit field. Every
// path that sets an option (the URL, a debug key, Session.setOptions, a replay
// header, a snapshot) goes through these helpers, so all of them give one frame.
//
// - URL policy 'on': a safety or accessibility option (mono, reducedFlash,
//   reducedMotion). `?key=1` turns it on in every build; nothing turns it off.
// - URL policy 'dev': a debug view (the threat preset row, the ?cvd= row), read
//   from the URL in dev and preview builds only. #4's settings menu owns the
//   threat preset for players.
// - Options are render-only: they never reach the sim, so simHash ignores them.
//   On the CPU they change nothing but FrameMeta.options; the GPU sink picks
//   its palette row (and rows 2 and 3) from them (typeset/palette.ts).
// - `weapon` (show, lower, hide) arrives with the weapon art (Stage 2).
//
// The degrade step is not a user option: the latch sets it in the browser, and
// Session.setOptions({ degradeStep }) sets it in lockstep (the latch is off
// there). Levers are named, never numbered: step k engages the first k levers.

import { CVD_KINDS, THREAT_PRESETS } from './typeset/palette.gen.ts';

export type ThreatPresetName = (typeof THREAT_PRESETS)[number];
export type CvdKind = (typeof CVD_KINDS)[number];

export interface RenderOptions {
  readonly mono: boolean;
  /** "Reduce screen flashes". */
  readonly reducedFlash: boolean;
  /** Defaults to prefers-reduced-motion in the browser (withMotionPreference). */
  readonly reducedMotion: boolean;
  /** Palette row 2: the colour row with the creature families replaced. */
  readonly threatPreset: ThreatPresetName;
  /** The `?cvd=` debug view: palette row 3, the colour row under a CVD simulation (dev and preview only). */
  readonly cvd: CvdKind | null;
}

export type RenderOptionName = keyof RenderOptions;

export interface OptionDef<N extends RenderOptionName = RenderOptionName> {
  readonly name: N;
  /** `?<urlKey>=<value>` (urlValue). */
  readonly urlKey: string;
  /** 'on': honoured in every build, and only turns the option on. 'dev': dev and preview builds only. */
  readonly url: 'on' | 'dev';
  /** KeyboardEvent.code that steps it to its next value (dev and preview builds). */
  readonly debugKey: string;
  /** Its values, in debug-key order; values[0] is the default. */
  readonly values: readonly RenderOptions[N][];
  readonly default: RenderOptions[N];
  /** FrameMeta.options bits: the value's index, `width` bits from bit `shift`. */
  readonly shift: number;
  readonly width: number;
}

type AnyDef = { [N in RenderOptionName]: OptionDef<N> }[RenderOptionName];

function def<N extends RenderOptionName>(name: N, url: 'on' | 'dev', debugKey: string, values: readonly RenderOptions[N][], shift: number, width: number): OptionDef<N> {
  return Object.freeze({ name, urlKey: name, url, debugKey, values: Object.freeze([...values]), default: values[0] as RenderOptions[N], shift, width });
}

const BOOL: readonly boolean[] = [false, true];

// The safety bits keep their Phase 0 values (1, 2, 4): committed hashes and goldens carry them.
export const OPTION_DEFS: readonly AnyDef[] = Object.freeze([
  def('mono', 'on', 'F6', BOOL, 0, 1),
  def('reducedFlash', 'on', 'F7', BOOL, 1, 1),
  def('reducedMotion', 'on', 'F8', BOOL, 2, 1),
  def('threatPreset', 'dev', 'F9', THREAT_PRESETS, 3, 2),
  def('cvd', 'dev', 'F10', [null, ...CVD_KINDS], 5, 2),
] as AnyDef[]);

/** Every FrameMeta.options bit an option owns. */
export const OPTION_MASK: number = OPTION_DEFS.reduce((m, d) => m | (((1 << d.width) - 1) << d.shift), 0);

export const DEFAULT_RENDER_OPTIONS: RenderOptions = Object.freeze({ mono: false, reducedFlash: false, reducedMotion: false, threatPreset: 'default', cvd: null });

type Mutable = { -readonly [K in RenderOptionName]: RenderOptions[K] };

/** A copy of `base` with `patch` applied (unknown keys and undefined values ignored; values are not checked: see checkOptionPatch). */
export function withOptions(base: RenderOptions, patch: Partial<RenderOptions>): RenderOptions {
  return Object.freeze({
    mono: patch.mono ?? base.mono,
    reducedFlash: patch.reducedFlash ?? base.reducedFlash,
    reducedMotion: patch.reducedMotion ?? base.reducedMotion,
    threatPreset: patch.threatPreset ?? base.threatPreset,
    cvd: patch.cvd === undefined ? base.cvd : patch.cvd,
  });
}

const valueIndex = (d: AnyDef, v: unknown): number => (d.values as readonly unknown[]).indexOf(v);

const findDef = (name: string): AnyDef | undefined => OPTION_DEFS.find((d) => d.name === name);

/**
 * Checks an untrusted option patch (Session.setOptions, createSession): null
 * when every key is an option and every value one of its values, else the
 * reason. `degradeStep` is not an option; the caller checks it.
 */
export function checkOptionPatch(patch: unknown, allow: readonly string[] = []): string | null {
  if (typeof patch !== 'object' || patch === null) return 'options must be an object';
  for (const k of Object.keys(patch)) {
    if (allow.includes(k)) continue;
    const d = findDef(k);
    if (d === undefined) return `unknown option '${k.slice(0, 32)}'`;
    const v = (patch as Record<string, unknown>)[k];
    if (valueIndex(d, v) < 0) return `option ${d.name} must be one of ${d.values.map((x) => JSON.stringify(x)).join(', ')}`;
  }
  return null;
}

/** FrameMeta.options for these options. */
export function optionBits(o: RenderOptions): number {
  let bits = 0;
  for (let i = 0; i < OPTION_DEFS.length; i++) {
    const d = OPTION_DEFS[i] as AnyDef;
    bits |= valueIndex(d, o[d.name]) << d.shift;
  }
  return bits;
}

/** FrameMeta.options bits → options, or null when a bit is no option's or a field names no value. */
export function optionsFromBits(bits: number): RenderOptions | null {
  if (!Number.isInteger(bits) || bits < 0 || (bits & ~OPTION_MASK) !== 0) return null;
  const out = { ...DEFAULT_RENDER_OPTIONS } as Mutable;
  for (const d of OPTION_DEFS) {
    const i = (bits >> d.shift) & ((1 << d.width) - 1);
    if (i >= d.values.length) return null;
    (out as Record<string, unknown>)[d.name] = d.values[i];
  }
  return Object.freeze(out);
}

/** The URL text for one of an option's values: '1' for on, else the value itself. */
export function urlValue<N extends RenderOptionName>(d: OptionDef<N>, v: RenderOptions[N]): string {
  return typeof v === 'boolean' ? (v ? '1' : '0') : String(v);
}

/**
 * The URL path (core/url-params.ts): `?key=1` turns a safety option on, in
 * every build; nothing turns one off. The dev views (`?threatPreset=`,
 * `?cvd=`) are read only when `devTools` (the __DEV_TOOLS__ build flag) is set.
 */
export function optionsFromQuery(base: RenderOptions, get: (key: string) => string | null, devTools = false): RenderOptions {
  const patch: Partial<Mutable> = {};
  for (const d of OPTION_DEFS) {
    const text = get(d.urlKey);
    if (text === null) continue;
    if (d.url === 'on') {
      if (text === '1') (patch as Record<string, unknown>)[d.name] = true;
      continue;
    }
    if (!devTools) continue;
    const v = (d.values as readonly unknown[]).find((x) => x !== null && typeof x !== 'boolean' && String(x) === text);
    if (v !== undefined) (patch as Record<string, unknown>)[d.name] = v;
  }
  return withOptions(base, patch);
}

/**
 * prefers-reduced-motion: reduced motion is on under `reduce`, and off without
 * it unless the URL turned it on (`urlOn`; the URL never turns it off). Called
 * at boot and on every change of the media query.
 */
export function withMotionPreference(o: RenderOptions, prefersReduced: boolean, urlOn: boolean): RenderOptions {
  return withOptions(o, { reducedMotion: prefersReduced || urlOn });
}

/** The debug-key path: the options with the key's option stepped to its next value, or null for an unbound key. */
export function toggleForDebugKey(o: RenderOptions, code: string): RenderOptions | null {
  const d = OPTION_DEFS.find((x) => x.debugKey === code);
  if (d === undefined) return null;
  const next = d.values[(valueIndex(d, o[d.name]) + 1) % d.values.length];
  return withOptions(o, { [d.name]: next } as Partial<RenderOptions>);
}

// ---------------------------------------------------------------------------
// Degradation levers

export const DEGRADE_LEVERS = Object.freeze(['degrade.rangeCut', 'degrade.cellLight'] as const);
export type DegradeLever = (typeof DEGRADE_LEVERS)[number];
/** The highest degrade step: every lever engaged. */
export const DEGRADE_MAX = DEGRADE_LEVERS.length;

/** Whether `lever` is engaged at degrade step `step`. */
export const leverActive = (step: number, lever: DegradeLever): boolean => DEGRADE_LEVERS.indexOf(lever) < step;

export const isDegradeStep = (v: number): boolean => Number.isInteger(v) && v >= 0 && v <= DEGRADE_MAX;

// ---------------------------------------------------------------------------
// Replay header `options=k:v,...`: each option's value index

export interface OptionPair {
  readonly key: string;
  readonly value: number;
}

export type OptionsParse =
  | { readonly ok: true; readonly options: RenderOptions; readonly degradeStep: number }
  | { readonly ok: false; readonly reason: string };

/** Header pairs → options. Every option key and `degradeStep` are optional; unknown keys are rejected. */
export function optionsFromPairs(pairs: readonly OptionPair[]): OptionsParse {
  const patch: Partial<Mutable> = {};
  let degradeStep = 0;
  for (const p of pairs) {
    if (p.key === 'degradeStep') {
      if (!isDegradeStep(p.value)) return { ok: false, reason: `degradeStep must be 0..${DEGRADE_MAX}` };
      degradeStep = p.value;
      continue;
    }
    const d = OPTION_DEFS.find((x) => x.urlKey === p.key);
    if (d === undefined) return { ok: false, reason: `unknown option '${p.key.slice(0, 32)}'` };
    if (!Number.isInteger(p.value) || p.value < 0 || p.value >= d.values.length) return { ok: false, reason: `option ${d.name} must be 0..${d.values.length - 1}` };
    (patch as Record<string, unknown>)[d.name] = d.values[p.value];
  }
  return { ok: true, options: withOptions(DEFAULT_RENDER_OPTIONS, patch), degradeStep };
}

/** Options → header pairs: the safety options always, any other option when not its default, then degradeStep when not 0. */
export function optionPairs(o: RenderOptions, degradeStep = 0): OptionPair[] {
  const out: OptionPair[] = [];
  for (const d of OPTION_DEFS) {
    const i = valueIndex(d, o[d.name]);
    if (d.url === 'on' || i !== 0) out.push({ key: d.urlKey, value: i });
  }
  if (degradeStep !== 0) out.push({ key: 'degradeStep', value: degradeStep });
  return out;
}
