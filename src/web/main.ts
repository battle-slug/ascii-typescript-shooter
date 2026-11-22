// Boot, the single rAF owner, the pause mask and the no-WebGL2 screen
// (plan: "Browser lifecycle and input", "Render cadence").
//
// - The game runs through core/session.ts, like the goldens and the tools:
//   each tick takes one TickIntent and steps the Session; a typeset frame is
//   uploaded to the GPU sink. The Session is created at the first layout.
// - One rAF chain, owned here and gated by core/sim/pause.ts: only setPause()
//   cancels or requests it, and every resume primes the pacing loop.
// - Tick pacing is core/sim/loop.ts pace(); P is the median rAF delta over the
//   first PACE_MEASURE_MS (the accumulator tier runs until then).
// - Layout: layout/measure.ts reports device pixels; core/layout/solve.ts solves
//   and settles (row hysteresis); a change is applied synchronously, re-rendering
//   at the current tick pose with no sim tick, before that paint.
// - Input (task 0.8): input/devices.ts feeds core/input/controls.ts. Pointer-lock
//   loss sets PAUSE_LOCK_LOST; a lock clears it.
// - Options (core/options.ts): the URL turns safety options on, as does
//   prefers-reduced-motion; dev builds toggle them with debug keys. Each upload
//   picks the palette row from the Session's options (core/typeset/palette.ts).
// - `?cvd=p|d|t` (dev and preview only): palette row 3 holds the colour row
//   under that simulation, and every frame draws with it.
// - Dev and preview builds only (behind __DEV_TOOLS__, compiled out of
//   production): `?agent=1` installs window.__glyph (agent-hook.ts), with
//   `&lockstep=1` the rAF chain runs no ticks and the agent's clock advances
//   the game; `?perf=1` records frames (perf/recorder.ts); Shift+L loses the
//   WebGL context; a debug health readout (debug-hud.ts) sits over the stage.
// - The degradation latch (core/perf/degrade.ts): each typeset frame's work
//   time feeds it once P is measured; when it engages a lever the Session's
//   degrade step follows, and when it is exhausted the pacing drops to the
//   30 Hz tier. Off in lockstep, where the step is set explicitly. Frames right
//   after a resume or a layout change are disturbed and not counted. While a
//   hitscan warning is active, a step change waits (the latch's hold input).

import levelText from '../../levels/typesetter-test.txt?raw';
import { createControls } from '../core/input/controls.ts';
import { presetLayout } from '../core/layout/presets.ts';
import { createRowHysteresis, placeLayout, settleLayout, solveLayout, type Layout } from '../core/layout/solve.ts';
import { toggleForDebugKey, withOptions } from '../core/options.ts';
import { createDegradeLatch, degradeBudgetMs, feedWork } from '../core/perf/degrade.ts';
import { createLockstepClock, createSession, PhaseIndex, SessionError, type Session } from '../core/session.ts';
import { IDLE_INTENT, takeIntent, type TickIntent } from '../core/sim/input.ts';
import { createLoopState, medianPeriod, pace, resume, selectTier, type PacingTier } from '../core/sim/loop.ts';
import { createPauseMask, frameStarted, kick, Pause, setPause, type FrameScheduler, type PauseBit } from '../core/sim/pause.ts';
import { PACE_MEASURE_MS } from '../core/tuning.ts';
import { cvdRow, paletteRowFor, paletteTexture } from '../core/typeset/palette.ts';
import { installAgentHook } from './agent-hook.ts';
import { mountDebugHud } from './debug-hud.ts';
import { mountCredits } from './credits.ts';
import { createRenderer, type Renderer } from './gl/renderer.ts';
import { attachDevices } from './input/devices.ts';
import { observeStage } from './layout/measure.ts';
import { createRecorder, mountRecorderUi, type Recorder } from './perf/recorder.ts';
import { readUrlOptions } from './url.ts';

/** If the context stays lost this long while visible, replace the canvas. */
const RESTORE_WATCHDOG_MS = 5000;

const app = document.getElementById('app');
const stage = document.getElementById('stage');
const hint = document.getElementById('hint');

/** The text screen: names the requirement instead of showing a blank canvas. */
function textScreen(message: string): void {
  stage?.setAttribute('hidden', '');
  hint?.setAttribute('hidden', '');
  if (app !== null) app.textContent = `glyph needs WebGL2. ${message}`;
}

const tierNumber = (t: PacingTier): number => (t === 'acc' ? 0 : t);

function boot(): void {
  mountCredits(document);
  const canvas0 = stage?.querySelector('canvas');
  if (stage === null || !(canvas0 instanceof HTMLCanvasElement)) return;
  const url = readUrlOptions();
  const preset = url.layout === null ? undefined : presetLayout(url.layout);
  let options = withOptions(url.options, matchMedia('(prefers-reduced-motion: reduce)').matches ? { reducedMotion: true } : {});
  const controls = createControls();
  const cvd = __DEV_TOOLS__ ? url.cvd : null;
  const palette = paletteTexture('default', cvd === null ? null : cvdRow(cvd));
  const lockstep = __DEV_TOOLS__ && url.lockstep;
  stage.removeAttribute('hidden');

  // ---------------------------------------------------------------------------
  // The Session (created at the first layout) and the perf recorder

  let session: Session | null = null;
  let recorder: Recorder | null = null;
  /** The debug health readout (dev and preview only). */
  let hud: ((s: Session) => void) | null = null;
  let layout: Layout | null = null;
  const hysteresis = createRowHysteresis();
  let measured: [number, number] | null = null;
  /** One-way, render-only; disabled in lockstep (the agent sets the step). */
  const latch = createDegradeLatch(!lockstep);
  /** The next frame's work time is not representative (a resume, a layout change). */
  let disturbed = true;

  /** Uploads the Session's current frame. */
  function uploadCurrent(): void {
    if (session === null) return;
    renderer.setPaletteRow(paletteRowFor({ mono: session.options.mono, cvd }));
    renderer.upload(session.frame('cells').gpu, session.overlay.gpu);
    if (__DEV_TOOLS__ && hud !== null) hud(session);
  }

  // ---------------------------------------------------------------------------
  // GPU sink, context loss and the restore watchdog

  let renderer: Renderer;
  let watchdog = 0;
  const cancelWatchdog = (): void => {
    if (watchdog !== 0) clearTimeout(watchdog);
    watchdog = 0;
  };
  const armWatchdog = (): void => {
    cancelWatchdog();
    if (!document.hidden) watchdog = window.setTimeout(replaceCanvas, RESTORE_WATCHDOG_MS);
  };
  const events = {
    lost: (): void => {
      pause(Pause.ctxLost, true);
      armWatchdog();
    },
    restored: (): void => {
      cancelWatchdog();
      presentCurrent();
      pause(Pause.ctxLost, false);
    },
    failed: (reason: string): void => {
      cancelWatchdog();
      textScreen(reason);
    },
  };
  /** Draws the last uploaded frame (after a restore or a replaced canvas). */
  function presentCurrent(): void {
    if (session !== null) renderer.draw(session.frame('cells').meta.frac);
  }
  function replaceCanvas(): void {
    watchdog = 0;
    if (!renderer.isLost() || document.hidden || stage === null) return;
    renderer.dispose();
    const fresh = document.createElement('canvas');
    stage.replaceChildren(fresh);
    const r = createRenderer(fresh, palette, events);
    if (!r.ok) {
      textScreen(r.reason);
      return;
    }
    renderer = r.renderer;
    if (layout !== null) renderer.setLayout(layout);
    uploadCurrent();
    presentCurrent();
    pause(Pause.ctxLost, false);
  }
  const created = createRenderer(canvas0, palette, events);
  if (!created.ok) {
    textScreen(created.reason);
    return;
  }
  renderer = created.renderer;

  // ---------------------------------------------------------------------------
  // Layout: synchronous apply

  function applyLayout(next: Layout): void {
    const prev = layout;
    layout = next;
    disturbed = true;
    if (session === null) {
      try {
        session = createSession({ level: levelText, seed: 0, layout: next, options, ...(url.perf ? { now: () => performance.now() } : {}) });
      } catch (err) {
        if (app !== null) app.textContent = err instanceof SessionError ? err.message : String(err);
        return;
      }
      if (__DEV_TOOLS__) hud = mountDebugHud(document);
      if (__DEV_TOOLS__ && url.perf) {
        recorder = createRecorder({ requestedTier: url.forceTier30 ? 30 : 60, dpr: window.devicePixelRatio, devW: next.devW, devH: next.devH, layout: url.layout ?? 'measured' });
        mountRecorderUi(recorder, () => (url.forceTier30 ? 'floor' : 'mid'));
      }
    } else {
      // The layout re-render: a typeset at the current tick, no sim tick.
      session.setLayout(next);
      // Any layout change after the recorder started makes a perf run INVALID.
      if (recorder !== null && prev !== null) recorder.event(performance.now(), 'resize', next.cols * 10000 + next.rows);
    }
    if (next.hint) hint?.removeAttribute('hidden');
    else hint?.setAttribute('hidden', '');
    renderer.setLayout(next);
    if (__DEV_TOOLS__ && stage !== null) {
      // For agents and smoke tests: the applied layout, readable from the DOM.
      stage.dataset['layout'] = `dev=${next.devW}x${next.devH} s=${next.s} grid=${next.cols}x${next.rows} margin=${next.marginX},${next.marginY} dpr=${window.devicePixelRatio}`;
    }
    uploadCurrent();
    presentCurrent();
  }

  function settle(now: number): void {
    if (measured === null) return;
    const [w, h] = measured;
    const target = preset === undefined ? solveLayout({ devW: w, devH: h }) : placeLayout(preset, w, h);
    const next = settleLayout(hysteresis, target, now);
    if (next !== layout) applyLayout(next);
  }

  let lastDpr = window.devicePixelRatio;
  const measurer = observeStage(stage, (w, h) => {
    measured = [w, h];
    if (recorder !== null && window.devicePixelRatio !== lastDpr) recorder.event(performance.now(), 'dpr', window.devicePixelRatio);
    lastDpr = window.devicePixelRatio;
    settle(performance.now());
  });

  // ---------------------------------------------------------------------------
  // The rAF owner and the pause mask

  const loop = createLoopState();
  const pm = createPauseMask();
  let rafId = 0;
  let tier: PacingTier = url.forceTier30 ? 30 : 'acc';
  let P = 1000 / 60;
  const deltas = new Float64Array(1024);
  let nDeltas = 0;
  let measuredMs = 0;
  let pDone = false;
  let prevT = -1;
  let lastDropped = 0;

  const sched: FrameScheduler = {
    request: () => {
      rafId = requestAnimationFrame(frame);
    },
    cancel: () => {
      cancelAnimationFrame(rafId);
      rafId = 0;
    },
    resume: () => {
      resume(loop);
      prevT = -1;
      disturbed = true;
    },
  };
  function pause(bit: PauseBit, on: boolean): void {
    setPause(pm, sched, bit, on);
  }

  function frame(t: number): void {
    if (!frameStarted(pm)) return;
    if (hysteresis.pendingRows >= 0) settle(t);
    if (lockstep || session === null) {
      // Lockstep: only the agent's clock runs ticks; the rAF chain just presents.
      presentCurrent();
      kick(pm, sched);
      return;
    }
    const s = session;
    const w0 = performance.now();
    if (!pDone) {
      if (prevT >= 0 && nDeltas < deltas.length) {
        deltas[nDeltas++] = t - prevT;
        measuredMs += t - prevT;
      }
      if (measuredMs >= PACE_MEASURE_MS || nDeltas === deltas.length) {
        const before = tier;
        P = medianPeriod(deltas, nDeltas);
        tier = selectTier(tier, P, { latchExhausted: latch.exhausted, forceTier30: url.forceTier30 });
        pDone = true;
        if (recorder !== null && tier !== before) recorder.event(t, 'tier', tierNumber(tier));
      }
    }
    const delta = prevT >= 0 ? t - prevT : 0;
    prevT = t;
    const r = pace(loop, t, P, tier);
    // A frame's first tick takes the latched edges and mouse turn; 0 ticks consume nothing.
    let simMs = 0;
    for (let i = 0; i < r.ticks; i++) {
      s.step(takeIntent(controls.pending, i === 0), { render: 'none' });
      simMs += s.phaseMs[PhaseIndex.sim] ?? 0;
    }
    let castMs = 0;
    let typesetMs = 0;
    let uploadMs = 0;
    if (r.typeset) {
      s.render();
      castMs = s.phaseMs[PhaseIndex.cast] ?? 0;
      typesetMs = s.phaseMs[PhaseIndex.typeset] ?? 0;
      const u0 = recorder === null ? 0 : performance.now();
      uploadCurrent();
      uploadMs = recorder === null ? 0 : performance.now() - u0;
    }
    const d0 = recorder === null ? 0 : performance.now();
    if (r.present) presentCurrent();
    const end = performance.now();
    if (r.typeset && pDone) {
      // A hitscan warning on screen holds a step change until it ends (a lever never switches mid-warning).
      if (feedWork(latch, t, end - w0, degradeBudgetMs(tier), disturbed, s.activeWarnings > 0)) {
        if (latch.exhausted) {
          const before = tier;
          tier = selectTier(tier, P, { latchExhausted: true, forceTier30: url.forceTier30 });
          if (recorder !== null && tier !== before) recorder.event(t, 'tier', tierNumber(tier));
        } else {
          s.setOptions({ degradeStep: latch.step });
          uploadCurrent();
        }
      }
      disturbed = false;
    }
    if (recorder !== null) {
      const smp = recorder.sample;
      smp.t = t;
      smp.delta = delta;
      smp.work = end - w0;
      smp.sim = simMs;
      smp.cast = castMs;
      smp.typeset = typesetMs;
      smp.upload = uploadMs;
      smp.submit = end - d0;
      smp.ticks = r.ticks;
      smp.dropped = loop.droppedTicks - lastDropped;
      smp.tier = tierNumber(tier);
      lastDropped = loop.droppedTicks;
      recorder.commit();
    }
    kick(pm, sched);
  }

  // ---------------------------------------------------------------------------
  // Lifecycle: visibility, bfcache (no unload handlers), debug context loss

  let wasHidden = document.hidden;
  const onVisibility = (): void => {
    pause(Pause.hidden, document.hidden);
    // pageshow calls this too: only a real change counts against a perf run.
    if (document.hidden !== wasHidden) recorder?.event(performance.now(), 'visibility', document.hidden ? 0 : 1);
    wasHidden = document.hidden;
    if (document.hidden) cancelWatchdog();
    else if (renderer.isLost()) armWatchdog();
  };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', () => {
    pause(Pause.hidden, true);
    cancelWatchdog();
  });
  window.addEventListener('pageshow', () => {
    measurer.remeasure();
    onVisibility();
  });
  // Input. Release on blur and hide lives in devices.ts; lock loss pauses here.
  attachDevices(stage, controls, (change) => pause(Pause.lockLost, change === 'lost'));

  if (__DEV_TOOLS__) {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      if (e.code === 'KeyL' && e.shiftKey) renderer.debugContext('toggle');
      const toggled = toggleForDebugKey(options, e.code);
      if (toggled !== null) {
        e.preventDefault();
        options = toggled;
        session?.setOptions(toggled);
        uploadCurrent();
        presentCurrent();
      }
    });
    if (url.agent) {
      let next: TickIntent = IDLE_INTENT;
      const onFrame = (): void => {
        uploadCurrent();
        presentCurrent();
      };
      // The lockstep clock needs the Session, which exists from the first layout.
      let clock: ReturnType<typeof createLockstepClock> | null = null;
      let paused = false;
      const clockOf = (): ReturnType<typeof createLockstepClock> | null => {
        if (clock === null && session !== null) clock = createLockstepClock(session, () => next, onFrame);
        return clock;
      };
      installAgentHook({
        session: () => session,
        clock: {
          get paused() {
            return paused || pm.mask !== 0;
          },
          pause: () => (paused = true),
          resume: () => (paused = false),
          advance(ticks, intent = IDLE_INTENT) {
            const c = clockOf();
            if (c === null || paused || pm.mask !== 0 || !lockstep) return 0;
            next = intent;
            return c.advance(ticks);
          },
        },
        loseContext: () => renderer.debugContext('lose'),
        restoreContext: () => renderer.debugContext('restore'),
        layout: () => layout,
        perf: () => recorder?.toRun() ?? null,
      });
    }
  }

  if (document.hidden) pause(Pause.hidden, true);
  kick(pm, sched);
}

boot();
