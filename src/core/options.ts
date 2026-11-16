// RenderOptions (plan: "Session API and agent interfaces"): each option is
// defined once, with its URL key, debug key, default and FrameMeta.options bit.
// Every path that sets an option (the URL, a debug key, Session.setOptions, a
// replay header) goes through these helpers, so all of them give one frame.
//
// - The URL can only turn options on (safety and accessibility), never off.
// - Options are render-only: they never reach the sim, so simHash ignores them.
// - Phase 0 has mono, reducedFlash and reducedMotion; weapon and threatPreset
//   arrive with the weapon art and the threat palette.
//
// The degrade step is not a user option: the latch sets it in the browser, and
// Session.setOptions({ degradeStep }) sets it in lockstep (the latch is off
// there). Levers are named, never numbered: step k engages the first k levers.

export interface RenderOptions {
  readonly mono: boolean;
  readonly reducedFlash: boolean;
  /** Defaults to prefers-reduced-motion in the browser (src/web). */
  readonly reducedMotion: boolean;
}

export type RenderOptionName = keyof RenderOptions;

export interface OptionDef {
  readonly name: RenderOptionName;
  /** `?<urlKey>=1` turns it on. */
  readonly urlKey: string;
  /** KeyboardEvent.code that toggles it (dev and preview builds). */
  readonly debugKey: string;
  /** FrameMeta.options bit. */
  readonly bit: number;
  readonly default: boolean;
}

const def = (name: RenderOptionName, debugKey: string, bit: number): OptionDef => Object.freeze({ name, urlKey: name, debugKey, bit, default: false });

export const OPTION_DEFS: readonly OptionDef[] = Object.freeze([def('mono', 'F6', 1), def('reducedFlash', 'F7', 2), def('reducedMotion', 'F8', 4)]);

export const DEFAULT_RENDER_OPTIONS: RenderOptions = Object.freeze({ mono: false, reducedFlash: false, reducedMotion: false });

/** A copy of `base` with `patch` applied (unknown keys ignored). */
export function withOptions(base: RenderOptions, patch: Partial<RenderOptions>): RenderOptions {
  return Object.freeze({
    mono: patch.mono ?? base.mono,
    reducedFlash: patch.reducedFlash ?? base.reducedFlash,
    reducedMotion: patch.reducedMotion ?? base.reducedMotion,
  });
}

/** FrameMeta.options for these options. */
export function optionBits(o: RenderOptions): number {
  let bits = 0;
  for (let i = 0; i < OPTION_DEFS.length; i++) {
    const d = OPTION_DEFS[i] as OptionDef;
    if (o[d.name]) bits |= d.bit;
  }
  return bits;
}

/** FrameMeta.options bits → options, or null when a bit is not an option's. */
export function optionsFromBits(bits: number): RenderOptions | null {
  const patch: { -readonly [K in RenderOptionName]?: boolean } = {};
  let known = 0;
  for (const d of OPTION_DEFS) {
    known |= d.bit;
    patch[d.name] = (bits & d.bit) !== 0;
  }
  return (bits & ~known) !== 0 ? null : withOptions(DEFAULT_RENDER_OPTIONS, patch);
}

/** The URL path: `?key=1` turns an option on; nothing turns one off. */
export function optionsFromQuery(base: RenderOptions, get: (key: string) => string | null): RenderOptions {
  const patch: { -readonly [K in RenderOptionName]?: boolean } = {};
  for (const d of OPTION_DEFS) if (get(d.urlKey) === '1') patch[d.name] = true;
  return withOptions(base, patch);
}

/** The debug-key path: the options with the key's option toggled, or null for an unbound key. */
export function toggleForDebugKey(o: RenderOptions, code: string): RenderOptions | null {
  const d = OPTION_DEFS.find((x) => x.debugKey === code);
  return d === undefined ? null : withOptions(o, { [d.name]: !o[d.name] });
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
// Replay header `options=k:v,...`

export interface OptionPair {
  readonly key: string;
  readonly value: number;
}

export type OptionsParse =
  | { readonly ok: true; readonly options: RenderOptions; readonly degradeStep: number }
  | { readonly ok: false; readonly reason: string };

/** Header pairs → options. Every option key and `degradeStep` are optional; unknown keys are rejected. */
export function optionsFromPairs(pairs: readonly OptionPair[]): OptionsParse {
  const patch: { -readonly [K in RenderOptionName]?: boolean } = {};
  let degradeStep = 0;
  for (const p of pairs) {
    if (p.key === 'degradeStep') {
      if (!isDegradeStep(p.value)) return { ok: false, reason: `degradeStep must be 0..${DEGRADE_MAX}` };
      degradeStep = p.value;
      continue;
    }
    const d = OPTION_DEFS.find((x) => x.urlKey === p.key);
    if (d === undefined) return { ok: false, reason: `unknown option '${p.key.slice(0, 32)}'` };
    if (p.value !== 0 && p.value !== 1) return { ok: false, reason: `option ${d.name} must be 0 or 1` };
    patch[d.name] = p.value === 1;
  }
  return { ok: true, options: withOptions(DEFAULT_RENDER_OPTIONS, patch), degradeStep };
}

/** Options → header pairs: every option, then degradeStep when it is not 0. */
export function optionPairs(o: RenderOptions, degradeStep = 0): OptionPair[] {
  const out: OptionPair[] = OPTION_DEFS.map((d) => ({ key: d.urlKey, value: o[d.name] ? 1 : 0 }));
  if (degradeStep !== 0) out.push({ key: 'degradeStep', value: degradeStep });
  return out;
}
