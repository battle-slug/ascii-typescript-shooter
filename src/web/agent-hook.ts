// window.__glyph (plan: "Session API and agent interfaces"): dev and preview
// builds only, with `?agent=1`; compiled out of production (main.ts installs it
// behind __DEV_TOOLS__, and tests/build/dist.test.ts checks the built page).
//
//   session              the live Session (core/session.ts)
//   start()              the start and pause dialog's button (ui/dialog.ts): Start,
//                        Resume after a pause, or Play again after a death (the
//                        dead card opens on the page's own loop only, never in
//                        lockstep; Play again makes a new Session, which session
//                        then reads). Until then clock.paused is true and
//                        advance() returns 0, as while the page is hidden
//   clock                pause(), resume(), advance(ticks, intent?): in lockstep
//                        (`&lockstep=1`) the only thing that runs ticks, one typeset each.
//                        Each tick takes `intent` (IDLE_INTENT by default), or with
//                        'keys' the keyboard's: frame()'s own keyboard tick (main.ts),
//                        whose first tick in a call takes the latched presses, so
//                        advance(1, 'keys') is one 60 Hz frame
//   read()               the page's state: the tick, the pause mask and its reasons,
//                        the dialog's state ('dead' while the dead card is up), the
//                        keyboard's queued input and session.state(); a fresh
//                        JSON-safe object on each call, which never steps or renders
//   frameText()          the current frame as copy text
//   copy()               copies the frame text through ui/copy.ts (Shift+C's path);
//                        resolves with the text, or rejects when the fallback opened
//   loseContext()        WEBGL_lose_context; restoreContext() brings it back
//   layout()             the applied layout
//   perf()               the perf recorder's run (with `&perf=1`), or null
// `?agent=1&lockstep=1&layout=<preset>`, then start(), gives frames byte-equal
// to Node's Session for the same replay and tick.

import type { Controls } from '../core/input/controls.ts';
import type { CopyOutcome } from '../core/input/copy.ts';
import type { DialogState } from '../core/input/dialog.ts';
import type { Layout } from '../core/layout/solve.ts';
import type { PerfRun } from '../core/perf/stats.ts';
import type { Session, SimSummary } from '../core/session.ts';
import type { TickIntent } from '../core/sim/input.ts';
import { Pause } from '../core/sim/pause.ts';

export interface AgentClock {
  readonly paused: boolean;
  pause(): void;
  resume(): void;
  /** Runs `ticks` ticks in lockstep, each on `intent`, or on the keyboard's with 'keys'; 0 while paused. Returns the ticks run. */
  advance(ticks: number, intent?: TickIntent | 'keys'): number;
}

/** read(): what the page holds now. Every field is a copy, and the object survives JSON. */
export interface AgentRead {
  /** The Session's tick (0 before the first layout). */
  readonly tick: number;
  /** The pause mask (core/sim/pause.ts): 0 while the game runs. */
  readonly mask: number;
  /** The mask's reasons, one flag each: the dialog, the copy fallback, a hidden page, a lost WebGL context. */
  readonly pause: { readonly user: boolean; readonly modal: boolean; readonly hidden: boolean; readonly ctxLost: boolean };
  /** The start and pause dialog: 'start', 'paused' or 'dead' while it is up, null while playing. */
  readonly dialog: DialogState | null;
  /**
   * The keyboard's input queued for the next tick (core/input/controls.ts): the game keys held, in press order, the
   * buttons they hold (sim/input.ts Button bits), the buttons pressed since the last first tick, the latched weapon and
   * the latched immortal toggle. Button.Fast, 256, is in `held` while Shift's level is set: either Shift key down as
   * the last key event the game took reported it (web/input/devices.ts: every keydown it takes sets the level from its
   * shiftKey, every keyup clears it when it reports no Shift or is a Shift key's own; controls.ts syncShift, shiftUp),
   * not whether a Shift key is down now. So a Shift held through Start, a pause or a blur counts from the next keydown
   * the game takes, and a lost Shift keyup leaves the level set until a key event reports no Shift. It is never in
   * `pressed` or `keys`: Shift is a level, no game key.
   */
  readonly controls: { readonly keys: readonly string[]; readonly held: number; readonly pressed: number; readonly weapon: 0 | 1 | 2 | 3 | 4; readonly immortal: 0 | 1 };
  /** session.state(), or null before the first layout. */
  readonly state: SimSummary | null;
}

export interface AgentDeps {
  readonly session: () => Session | null;
  /** The dialog's button: Start, or Resume. */
  readonly start: () => void;
  readonly clock: AgentClock;
  /** The page's state (main.ts: readPage over the pause mask, the dialog, the controls and the Session). */
  readonly read: () => AgentRead;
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
  read(): AgentRead;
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

/** read()'s object, built afresh from the page's parts: it copies the held keys, and session.state() is new on each call. */
export function readPage(mask: number, dialog: DialogState | null, controls: Controls, session: Session | null): AgentRead {
  const p = controls.pending;
  return {
    tick: session?.tick ?? 0,
    mask,
    pause: { user: (mask & Pause.user) !== 0, modal: (mask & Pause.modal) !== 0, hidden: (mask & Pause.hidden) !== 0, ctxLost: (mask & Pause.ctxLost) !== 0 },
    dialog,
    controls: { keys: [...controls.keys], held: p.held, pressed: p.pressed, weapon: p.weapon, immortal: p.immortal },
    state: session?.state() ?? null,
  };
}

export function installAgentHook(deps: AgentDeps): GlyphHook {
  const text = (): string => deps.session()?.frame('text') ?? '';
  const hook: GlyphHook = Object.freeze({
    get session() {
      return deps.session();
    },
    start: deps.start,
    clock: deps.clock,
    read: deps.read,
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
