// The dev keys main.ts handles itself, dev and preview builds only: main.ts
// reads them behind __DEV_TOOLS__, so production compiles them out. One
// definition for main.ts's handler and the key legend's dev group
// (ui/legend.ts), so the two never disagree. The other dev keys are data where
// they act: F6 to F10 are core/options.ts OPTION_DEFS[].debugKey, and R and T
// are font-trial.ts TRIAL_KEYS.

import { legendKey, type LegendKey } from '../core/input/legend.ts';

// Pure calls, so a production build, where nothing reads them, drops them.
/** Shift+L loses the WebGL context, or restores a lost one. */
export const CONTEXT_LOSS_KEY: LegendKey = /* @__PURE__ */ legendKey('KeyL', true);
/** N marks the current tick with ?record=1 (a `# mark n<k>` line). */
export const MARK_KEY: LegendKey = /* @__PURE__ */ legendKey('KeyN');

/** True when a keydown presses `k`: its code, with Shift if `k` needs it, with or without Shift if not. */
export function pressesKey(e: { readonly code: string; readonly shiftKey: boolean }, k: LegendKey): boolean {
  return e.code === k.code && (e.shiftKey || !k.shift);
}
