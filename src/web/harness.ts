// The lockstep harness for browser tests (plan module map; never in the
// shipped loop: main.ts does not import it). It owns a canvas, a GPU sink and a
// Session, and runs ticks only when a test calls stepTicks(): one typeset,
// upload and draw per tick, as core/session.ts createLockstepClock does. Each
// upload is main.ts's: the two layers and the map's plate (Session.map.plate).
// The product's pause mask (core/sim/pause.ts) gates it: PAUSE_CTX_LOST while
// the context is lost (from the start, if it was lost during createRenderer)
// and PAUSE_HIDDEN while the page is hidden (visibility.ts, as in main.ts).
// While any bit is set stepTicks() is a no-op; the restore re-uploads and
// presents the pre-loss frame and clears only its own bit (Integration Scenario 2).
// setOptions() is main.ts's option path: the Session re-renders at the current
// tick and the palette row and texture follow (render-options.ts).
// Dev and preview builds only. Its Session carries the dev formats
// (core/dev-formats.ts createSession): the tests read state(), planeHashes(),
// the annotated frame and the sim hash through it.

import { createSession } from '../core/dev-formats.ts';
import type { Layout } from '../core/layout/solve.ts';
import { createLockstepClock, type LayoutInput, type LayoutPresetId, type Session } from '../core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../core/sim/input.ts';
import type { RenderOptions } from '../core/options.ts';
import { createPauseMask, Pause, setPause, type FrameScheduler, type PauseBit } from '../core/sim/pause.ts';
import { createRenderer, type Renderer } from './gl/renderer.ts';
import { createPaletteSync, paletteFor } from './render-options.ts';
import { watchVisibility } from './visibility.ts';

export interface HarnessConfig {
  readonly level: string;
  readonly seed: number;
  readonly layout: LayoutPresetId | LayoutInput;
}

export interface Harness {
  readonly session: Session;
  readonly renderer: Renderer;
  readonly layout: Layout;
  /** Runs n ticks with `intent` (idle by default); returns the ticks run (0 while paused: the context lost or the page hidden). */
  stepTicks(n: number, intent?: TickIntent): number;
  /** The pause mask's bits (core/sim/pause.ts Pause); 0 when stepTicks runs. */
  readonly pauseMask: number;
  /** Sets render options as main.ts does: re-rendered, uploaded and drawn at the current tick. */
  setOptions(o: Partial<RenderOptions>): void;
  frameText(): string;
  loseContext(): void;
  restoreContext(): void;
  dispose(): void;
}

export type HarnessResult = { readonly ok: true; readonly harness: Harness } | { readonly ok: false; readonly reason: string };

export function createHarness(canvas: HTMLCanvasElement, cfg: HarnessConfig): HarnessResult {
  if (!__DEV_TOOLS__) return { ok: false, reason: 'the harness exists in dev and preview builds only' };
  const session = createSession(cfg);
  let next: TickIntent = IDLE_INTENT;
  const syncPalette = createPaletteSync(session.options);
  const present = (): void => {
    syncPalette(renderer, session.options);
    renderer.upload(session.frame('cells').gpu, session.overlay.gpu, session.map.plate);
    renderer.draw(session.frame('cells').meta.frac);
  };
  const clock = createLockstepClock(session, () => next, () => present());
  // No rAF here: the mask alone gates stepTicks().
  const pm = createPauseMask();
  const sched: FrameScheduler = { request: () => {}, cancel: () => {}, resume: () => {} };
  const pause = (bit: PauseBit, on: boolean): void => setPause(pm, sched, bit, on);
  const created = createRenderer(canvas, paletteFor(session.options), {
    lost: () => pause(Pause.ctxLost, true),
    restored: () => {
      present();
      pause(Pause.ctxLost, false);
    },
    failed: () => pause(Pause.ctxLost, true),
  });
  if (!created.ok) return created;
  const renderer = created.renderer;
  // Lost during createRenderer: paused until the restore, which presents the frame uploaded below.
  if (renderer.isLost()) pause(Pause.ctxLost, true);
  const unwatch = watchVisibility(document, window, (hidden) => pause(Pause.hidden, hidden));
  if (document.hidden) pause(Pause.hidden, true);
  renderer.setLayout(session.layout);
  present();
  const harness: Harness = {
    session,
    renderer,
    get layout() {
      return session.layout;
    },
    stepTicks(n, intent = IDLE_INTENT) {
      if (pm.mask !== 0) return 0;
      next = intent;
      return clock.advance(n);
    },
    get pauseMask() {
      return pm.mask;
    },
    setOptions(o) {
      session.setOptions(o);
      present();
    },
    frameText: () => session.frame('text'),
    loseContext: () => renderer.debugContext('lose'),
    restoreContext: () => renderer.debugContext('restore'),
    dispose: () => {
      unwatch();
      renderer.dispose();
    },
  };
  return { ok: true, harness };
}
