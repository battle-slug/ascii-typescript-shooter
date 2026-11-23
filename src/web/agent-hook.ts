// window.__glyph (plan: "Session API and agent interfaces"): dev and preview
// builds only, with `?agent=1`; compiled out of production (main.ts installs it
// behind __DEV_TOOLS__, and tests/build/dist.test.ts checks the built page).
//
//   session              the live Session (core/session.ts)
//   start()              the start and pause dialog's button (ui/dialog.ts): Start, or
//                        Resume after a pause. Until then clock.paused is true and
//                        advance() returns 0, as while the page is hidden
//   clock                pause(), resume(), advance(ticks, intent?): in lockstep
//                        (`&lockstep=1`) the only thing that runs ticks, one typeset each
//   frameText()          the current frame as copy text
//   copy()               copies the frame text through ui/copy.ts (Shift+C's path);
//                        resolves with the text, or rejects when the fallback opened
//   loseContext()        WEBGL_lose_context; restoreContext() brings it back
//   layout()             the applied layout
//   perf()               the perf recorder's run (with `&perf=1`), or null
// `?agent=1&lockstep=1&layout=<preset>`, then start(), gives frames byte-equal
// to Node's Session for the same replay and tick.

import type { CopyOutcome } from '../core/input/copy.ts';
import type { Layout } from '../core/layout/solve.ts';
import type { PerfRun } from '../core/perf/stats.ts';
import type { Session } from '../core/session.ts';
import type { TickIntent } from '../core/sim/input.ts';

export interface AgentClock {
  readonly paused: boolean;
  pause(): void;
  resume(): void;
  advance(ticks: number, intent?: TickIntent): number;
}

export interface AgentDeps {
  readonly session: () => Session | null;
  /** The dialog's button: Start, or Resume. */
  readonly start: () => void;
  readonly clock: AgentClock;
  readonly loseContext: () => void;
  readonly restoreContext: () => void;
  readonly layout: () => Layout | null;
  readonly perf: () => PerfRun | null;
  /** ui/copy.ts copy(): writeText is called before it returns. */
  readonly copy: () => Promise<CopyOutcome>;
}

export interface GlyphHook {
  readonly session: Session | null;
  start(): void;
  readonly clock: AgentClock;
  frameText(): string;
  copy(): Promise<string>;
  loseContext(): void;
  restoreContext(): void;
  layout(): Layout | null;
  perf(): PerfRun | null;
}

declare global {
  interface Window {
    __glyph?: GlyphHook;
  }
}

export function installAgentHook(deps: AgentDeps): GlyphHook {
  const text = (): string => deps.session()?.frame('text') ?? '';
  const hook: GlyphHook = Object.freeze({
    get session() {
      return deps.session();
    },
    start: deps.start,
    clock: deps.clock,
    frameText: text,
    async copy() {
      const t = text();
      if ((await deps.copy()) !== 'copied') throw new Error('copy failed: the fallback textarea is open');
      return t;
    },
    loseContext: deps.loseContext,
    restoreContext: deps.restoreContext,
    layout: deps.layout,
    perf: deps.perf,
  });
  window.__glyph = hook;
  return hook;
}
