// The stage gate's matrix (tools/gate.ts, `npm run gate:stage1`). A gate run
// sets GLYPH_GATE=1 and the Stage 1 property tests that take a layout list or
// an option list widen to every layout preset and every option combination;
// `npm test` keeps their short lists. Node-only tests (process.env): never
// import this from a *.shared.test.ts.

import { LAYOUT_PRESET_IDS } from '../src/core/layout/presets.ts';
import { OPTION_DEFS, type RenderOptions } from '../src/core/options.ts';

/** True inside `npm run gate:stageN` (tools/gate.ts sets it for its Vitest run). */
export const GATE = globalThis.process?.env['GLYPH_GATE'] === '1';

/** Every layout preset in a gate run, else `quick`. */
export const gateLayouts = (quick: readonly string[]): readonly string[] => (GATE ? LAYOUT_PRESET_IDS : quick);

/** Every combination of every option's values (the full product of OPTION_DEFS), the defaults first. */
export function allOptionCombos(): readonly RenderOptions[] {
  let out: Record<string, unknown>[] = [{}];
  for (const d of OPTION_DEFS) out = out.flatMap((o) => d.values.map((v) => ({ ...o, [d.name]: v })));
  return out as unknown as RenderOptions[];
}

/** Every option combination in a gate run, else `quick`. */
export const gateOptionSets = <T>(quick: readonly T[]): readonly (T | RenderOptions)[] => (GATE ? allOptionCombos() : quick);

/** A per-test timeout, scaled up in a gate run (17 presets instead of 2 or 3, and the gate's other checks share the CPU). */
export const gateTimeout = (ms: number): number => (GATE ? ms * 20 : ms);
