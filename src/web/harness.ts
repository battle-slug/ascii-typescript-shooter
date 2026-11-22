// The lockstep harness for browser tests (plan module map; never in the
// shipped loop: main.ts does not import it). It owns a canvas, a GPU sink and a
// Session, and runs ticks only when a test calls stepTicks(): one typeset,
// upload and draw per tick, as core/session.ts createLockstepClock does. While
// the context is lost the clock is paused, so stepTicks() is a no-op; it
// resumes on restore with the pre-loss frame re-uploaded (Integration Scenario 2).
// setOptions() is main.ts's option path: the Session re-renders at the current
// tick and the palette row and texture follow (render-options.ts).
// Dev and preview builds only.

import type { Layout } from '../core/layout/solve.ts';
import { createLockstepClock, createSession, type LayoutInput, type LayoutPresetId, type Session } from '../core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../core/sim/input.ts';
import type { RenderOptions } from '../core/options.ts';
import { createRenderer, type Renderer } from './gl/renderer.ts';
import { createPaletteSync, paletteFor } from './render-options.ts';

export interface HarnessConfig {
  readonly level: string;
  readonly seed: number;
  readonly layout: LayoutPresetId | LayoutInput;
}

export interface Harness {
  readonly session: Session;
  readonly renderer: Renderer;
  readonly layout: Layout;
  /** Runs n ticks with `intent` (idle by default); returns the ticks run (0 while the context is lost). */
  stepTicks(n: number, intent?: TickIntent): number;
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
    renderer.upload(session.frame('cells').gpu, session.overlay.gpu);
    renderer.draw(session.frame('cells').meta.frac);
  };
  const clock = createLockstepClock(session, () => next, () => present());
  const created = createRenderer(canvas, paletteFor(session.options), {
    lost: () => clock.pause(),
    restored: () => {
      present();
      clock.resume();
    },
    failed: () => clock.pause(),
  });
  if (!created.ok) return created;
  const renderer = created.renderer;
  renderer.setLayout(session.layout);
  present();
  const harness: Harness = {
    session,
    renderer,
    get layout() {
      return session.layout;
    },
    stepTicks(n, intent = IDLE_INTENT) {
      next = intent;
      return clock.advance(n);
    },
    setOptions(o) {
      session.setOptions(o);
      present();
    },
    frameText: () => session.frame('text'),
    loseContext: () => renderer.debugContext('lose'),
    restoreContext: () => renderer.debugContext('restore'),
    dispose: () => renderer.dispose(),
  };
  return { ok: true, harness };
}
