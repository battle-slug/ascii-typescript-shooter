// Boot, the single rAF owner, the pause mask and the text screen
// (plan: "Browser lifecycle and input", "Render cadence").
//
// - The game runs through core/session.ts, like the goldens and the tools:
//   each tick takes one TickIntent and steps the Session; a typeset frame is
//   uploaded to the GPU sink. The Session is created at the first layout,
//   and afresh by Play again after a death (newGame, the same call).
// - The text screen (#app) says why the game cannot run instead of leaving a
//   blank canvas: 'glyph needs WebGL2.' and the reason when the renderer fails
//   (at boot, after a restore, or with a replaced canvas), and 'glyph could
//   not start.' and the error's message when createSession throws at the
//   first layout or at Play again (a level the parser refuses, say; plan:
//   "Error & Failure Propagation"), which also stops measuring the stage, or
//   when ?bakeoff=1's createBakeoff refuses its scene at boot, before the
//   renderer exists. It hides #shell, which would cover it, the dialog with
//   it, disposed without resuming, so no tick runs.
// - The Session's dev formats (core/dev-formats.ts: the golden and annotated
//   frames, the plane hashes, state()'s summary and the snapshot codec behind
//   snapshot(), restore() and simHash()) are passed only behind __DEV_TOOLS__.
//   The page reads its frame as 'cells' and copy reads 'text'; state()'s
//   readers, the agent hook and the debug health readout, are dev-only; and
//   nothing here snapshots, restores or hashes the sim. So a production build
//   bundles none of the formats' code (the plan's page-size follow-up), and
//   its Session throws SessionError for each.
// - One rAF chain, owned here and gated by core/sim/pause.ts: only setPause()
//   cancels or requests it, and every resume primes the pacing loop.
// - The start and pause dialog (ui/dialog.ts) owns Pause.user. It opens at
//   boot, once the renderer exists and before the first kick, so no tick and no
//   rAF runs before Start; the tick-0 frame, presented at the first layout,
//   shows behind it, and layout changes, option changes and context restores
//   re-present it with no tick. Start is a resume like any other. Esc, a window
//   blur or a hidden page reopens it in 'paused' (a blur or a hide not in
//   lockstep), and the game stays paused until Resume. It lists the key
//   legend's player keys, from the same groups as the strip.
// - The death (R22, at the user's request: the player dies and the card says
//   so): at the end of frame(), after lockstep's return, a dead player
//   (Session.ammoState AMMO_DEAD) opens the dialog in 'dead' over the frame of
//   the death, a pause like any other. Lockstep never opens it: an agent's
//   clock sees a dead player as before, and production has no lockstep.
//   Play again (its button; Enter or a click) starts a new game in the page
//   (restart): a new Session as boot makes one, at the layout, the options
//   and the degrade step in force, uploaded and presented at once, then the
//   resume, whose first frame runs no tick. Everything in the Session starts
//   over (the tick, the player, every creature, pickup and door, immortal
//   mode, the kills, the border); the page's own parts stay (the layout and
//   its hysteresis, the options, the degrade latch, the pacing, the renderer,
//   the labels, the recorder). Every closure here reads `session` when it
//   runs; the agent's lockstep clock, the one that keeps it, never meets the
//   card. With ?record=1 (dev and preview) Play again reloads the page
//   instead: a recording is one game from tick 0.
// - Tick pacing is core/sim/loop.ts pace(); P is the median rAF delta over the
//   first PACE_MEASURE_MS after Start (the accumulator tier runs until then).
// - Layout: layout/measure.ts reports device pixels; core/layout/solve.ts solves
//   and settles (row hysteresis); a change is applied synchronously, re-rendering
//   at the current tick pose with no sim tick, before that paint.
// - Input (task 0.8): the keyboard only; input/devices.ts feeds
//   core/input/controls.ts while the pause mask is 0. Every pause releases the
//   held keys, and every resume drops all queued input (controls.ts
//   dropControls), so nothing pressed before or during a pause reaches the
//   first tick after it. Nothing captures or hides the cursor.
// - The key legend (ui/legend.ts, its table core/input/legend.ts): #legend,
//   a static strip below #view listing every key, for the whole session. It
//   mounts at boot, before the stage is first measured, so it is in the first
//   layout; the dialog, the copy fallback, #hint and the bottom dev bars sit
//   in #view and never cover it, and only the text screen hides it (with the
//   shell). Dev and preview builds add the dev keys to it, but not in a
//   ?perf=1 run: its strip is production's, so the grid it measures is too.
// - Immortal mode (Shift+I, sim state): its label and screen-reader status
//   line (ui/immortal.ts) mount in #view at boot, after the legend, and show
//   the Session's mode on every frame uploaded (uploadCurrent), and while it
//   is on its stats, the hits taken since the switch-on and the would-be
//   health (Session.immortalHits, .wouldHealth), so they follow the sim, never
//   the keydown; the text screen hides them with the shell.
// - The kill counter and the out-of-ammo signal (ui/status.ts, their text
//   core/input/status.ts): mounted in #view at boot, after immortal mode's,
//   in every build; the counter reads KILLS 0 from the mount, and
//   uploadCurrent shows the Session's kills and ammo state on every frame
//   uploaded. They lift above #hint while it shows (its ResizeObserver), and
//   the text screen hides them with the shell. The HP counter (R22's
//   stand-in, at the user's request: the player dies and the card says so)
//   mounts with them, at the view's top left, and uploadCurrent shows the
//   Session's health and armor (Session.health, .armor) with every frame
//   uploaded, so it reads HP 100 AR 0 behind the start dialog.
// - The frame border (R15's margins turn red for a moment when the player is
//   hit): uploadCurrent gives the renderer the Session's hurtBorder with every
//   frame uploaded, so the rAF frame, a layout or option change, a degrade
//   step, a replaced canvas and lockstep's frames all show it, a context
//   restore keeps it, and a pause keeps the last frame's. The shader draws it
//   (gl/shader.ts): no DOM, no CSS.
// - The map in the view's lower-right corner (core/render/map-plate.ts, at
//   the user's request, before Stage 2): uploadCurrent uploads the Session's
//   plate (Session.map.plate) with the frame's two layers, so every path that
//   uploads a frame draws it, a context restore re-uploads it, and a pause
//   keeps the last frame's. The shader draws it over its square: no DOM.
// - Copy as text (task 1.10, ui/copy.ts): Shift+C and the native copy event
//   copy the last presented frame; the fallback textarea sets PAUSE_MODAL.
//   Every buffer uploaded here is presented in the same task, so the
//   Session's current buffer is the frame on screen.
// - Options (core/options.ts, task 1.9): the URL turns the safety options on
//   (core/url-params.ts), and prefers-reduced-motion sets reduced motion, at
//   boot and on every change of the media query; dev and preview builds step
//   each option with its debug key (F6 mono, F7 reducedFlash, F8 reducedMotion,
//   F9 threatPreset, F10 cvd). Every change goes through applyOptions: the
//   Session re-renders at the current tick and the palette row and texture
//   follow (render-options.ts), so it shows on the next frame with no reload.
// - `?cvd=p|d|t` and `?threatPreset=` (dev and preview only): the cvd view
//   (palette row 3, the colour row under that simulation) and the threat preset row.
// - `?record=1` (dev and preview only): every tick's intent is recorded from
//   tick 0 (core/replay/recorder.ts) and offered as .replay.txt text by copy or
//   download (replay-ui.ts); key N marks the current tick. The header's options
//   are those in force at Start; its layout is `?layout=`, or RECORD_LAYOUT for
//   a measured one (the sim is layout-independent).
// - `?tier=30` (dev and preview only): the 30 Hz pacing tier from the start.
// - The font-trial harness (task 0.3; dev and preview only): `?font=<id>`
//   draws with a registered font's atlas (core/font/registry.ts; the size gate
//   measures only the shipped one); `?bakeoff=1` runs the bakeoff scene
//   (levels/bakeoff.txt) through core/trial/bakeoff.ts instead of the test
//   level: the harness turns the view, the controls do not move the player,
//   and from Start key R reveals the view for 15 ticks and T selects the next
//   trial (font-trial.ts, its bar mounted at Start); `?trials=<seed>` reseeds
//   the trial order.
// - Dev and preview builds only (behind __DEV_TOOLS__, compiled out of
//   production): `?agent=1` installs window.__glyph (agent-hook.ts; its
//   start() is the dialog's button, its read() the pause mask, the dialog's
//   state, the queued keys and the sim's state), with `&lockstep=1` the rAF
//   chain runs no ticks and the agent's clock advances the game, each tick on
//   the agent's intent or, with advance(n, 'keys'), on the keyboard's through
//   frame()'s own keyboardTick; `?perf=1` records frames
//   from Start (perf/recorder.ts: a held row grow is applied first, and every
//   pause reason set mid-run, the dialog, the copy fallback, a lost context or
//   a hidden page, logs a `pause` valued by its bit, which voids the run; its
//   key legend is production's); Shift+L loses the WebGL context and N marks
//   a ?record=1 tick (dev-keys.ts, which the legend lists too); a debug health
//   readout (debug-hud.ts) sits over the stage, except in a ?perf=1 run.
// - The degradation latch (core/perf/degrade.ts): each typeset frame's work
//   time feeds it once P is measured; when it engages a lever the Session's
//   degrade step follows, and when it is exhausted the pacing drops to the
//   30 Hz tier. Off in lockstep, where the step is set explicitly. Frames right
//   after a resume or a layout change are disturbed and not counted. While a
//   hitscan warning is active, a step change waits (the latch's hold input).

import levelText from '../../levels/typesetter-test.txt?raw';
import bakeoffText from '../../levels/bakeoff.txt?raw';
import { DEV_FORMATS } from '../core/dev-formats.ts';
import { fontFor } from '../core/font/registry.ts';
import { createControls, dropControls, releaseControls } from '../core/input/controls.ts';
import { AMMO_DEAD } from '../core/input/status.ts';
import { presetLayout } from '../core/layout/presets.ts';
import { createRowHysteresis, placeLayout, settleLayout, settleLayoutNow, solveLayout, type Layout } from '../core/layout/solve.ts';
import { parseLevel } from '../core/level/format.ts';
import { toggleForDebugKey, withMotionPreference, type RenderOptions } from '../core/options.ts';
import { createIntentRecorder, recordingHeader, type IntentRecorder } from '../core/replay/recorder.ts';
import { createDegradeLatch, degradeBudgetMs, feedWork } from '../core/perf/degrade.ts';
import { createLockstepClock, createSession, PhaseIndex, SessionError, type Session, type StepOptions } from '../core/session.ts';
import { IDLE_INTENT, takeIntent, type TickIntent } from '../core/sim/input.ts';
import { createLoopState, medianPeriod, pace, resume, selectTier, type PacingTier } from '../core/sim/loop.ts';
import { createPauseMask, frameStarted, kick, Pause, setPause, type FrameScheduler, type PauseBit } from '../core/sim/pause.ts';
import { createBakeoff, type Bakeoff } from '../core/trial/bakeoff.ts';
import { DEFAULT_TRIAL_SEED } from '../core/trial/trials.ts';
import { debugHudWanted } from '../core/url-params.ts';
import { PACE_MEASURE_MS, WARN_MAX } from '../core/tuning.ts';
import { installAgentHook, readPage } from './agent-hook.ts';
import { mountDebugHud } from './debug-hud.ts';
import { CONTEXT_LOSS_KEY, MARK_KEY, pressesKey } from './dev-keys.ts';
import { mountCredits } from './credits.ts';
import { mountTrialUi } from './font-trial.ts';
import { createRenderer, type Renderer } from './gl/renderer.ts';
import { attachDevices } from './input/devices.ts';
import { observeStage } from './layout/measure.ts';
import { createRecorder, mountRecorderUi, type Recorder } from './perf/recorder.ts';
import { createPaletteSync, paletteFor } from './render-options.ts';
import { mountReplayUi } from './replay-ui.ts';
import { mountCopy, presentedFrame } from './ui/copy.ts';
import { mountDialog, type DialogUi } from './ui/dialog.ts';
import { mountImmortal } from './ui/immortal.ts';
import { legendGroups, mountLegend, playerEntries } from './ui/legend.ts';
import { mountStatus } from './ui/status.ts';
import { readUrlOptions, type UrlParams } from './url.ts';
import { watchVisibility } from './visibility.ts';

/** The ?record=1 header's layout when the grid was measured, not a preset. */
const RECORD_LAYOUT = 'pixel4a-portrait';

/** The text screen's first sentence when the renderer fails. */
const NO_WEBGL2 = 'glyph needs WebGL2.';
/** The text screen's first sentence when the Session cannot be made. */
const NO_START = 'glyph could not start.';

/** If the context stays lost this long while visible, replace the canvas. */
const RESTORE_WATCHDOG_MS = 5000;
/** The per-tick step options, made once (the frame path allocates nothing per tick; tools/alloc-check.ts). */
const STEP_NO_RENDER: StepOptions = Object.freeze({ render: 'none' });

const app = document.getElementById('app');
/** The page: #shell (the safe area) > #view (the 3D view: #stage, the dialog, #hint, the copy fallback, the bottom dev bars), then #legend. */
const shell = document.getElementById('shell');
const view = document.getElementById('view');
const stage = document.getElementById('stage');
const hint = document.getElementById('hint');
const legend = document.getElementById('legend');

const tierNumber = (t: PacingTier): number => (t === 'acc' ? 0 : t);

/** ?bakeoff=1's harness over levels/bakeoff.txt, or the message of the RangeError createBakeoff throws for a scene it refuses (a level the parser refuses, say). */
function bakeoffOrReason(url: UrlParams): Bakeoff | string {
  try {
    return createBakeoff(bakeoffText, { seed: url.trialSeed ?? DEFAULT_TRIAL_SEED, font: fontFor(url.font).id, layout: url.layout ?? 'measured' });
  } catch (err) {
    return err instanceof RangeError ? err.message : String(err);
  }
}

function boot(): void {
  mountCredits(document);
  const canvas0 = stage?.querySelector('canvas');
  if (stage === null || !(canvas0 instanceof HTMLCanvasElement)) return;
  const url = readUrlOptions();
  const preset = url.layout === null ? undefined : presetLayout(url.layout);
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let options: RenderOptions = withMotionPreference(url.options, reduceMotion.matches, url.options.reducedMotion);
  const controls = createControls();
  const syncPalette = createPaletteSync(options);
  const lockstep = __DEV_TOOLS__ && url.lockstep;
  /** ?record=1: every tick's intent from tick 0, with the options at the start. */
  const rec: IntentRecorder | null = __DEV_TOOLS__ && url.record ? createIntentRecorder() : null;
  let recOptions = options;
  /** ?font=<id>: a registered font's rows for the atlas (undefined: the shipped font). */
  const fontRows = __DEV_TOOLS__ && url.font !== null ? fontFor(url.font).rows : undefined;
  /** The font-trial keys (R, T), from Start. */
  let trialKeys: ((code: string) => boolean) | null = null;
  /** The start and pause dialog, mounted before the first kick. */
  let dialog: DialogUi | null = null;
  /** The text screen: `why` (NO_WEBGL2 or NO_START), then `message`, instead of a blank canvas. It hides the whole shell, the dialog included. */
  function textScreen(why: string, message: string): void {
    dialog?.dispose();
    shell?.setAttribute('hidden', '');
    if (app !== null) app.textContent = `${why} ${message}`;
  }
  /** ?bakeoff=1: the font-trial harness over the bakeoff scene, or why createBakeoff refused the scene: then the text screen says so. */
  const trial = __DEV_TOOLS__ && url.bakeoff ? bakeoffOrReason(url) : null;
  if (typeof trial === 'string') {
    textScreen(NO_START, trial);
    return;
  }
  const bakeoff: Bakeoff | null = trial;
  bakeoff?.select(0);
  const level = bakeoff !== null ? bakeoffText : levelText;
  stage.removeAttribute('hidden');
  // The key legend, for the whole session: before the stage is first measured, so its height is in the first layout and never resizes the stage later.
  // The dialog lists the same groups' player entries. A ?perf=1 run's is production's, so the grid it measures is too.
  const keyGroups = legendGroups({ record: rec !== null, bakeoff: bakeoff !== null, perf: url.perf });
  if (legend !== null) mountLegend(legend, keyGroups);
  // Immortal mode's label and status line, over the 3D view: uploadCurrent shows the Session's mode and, while it is on, its hits and would-be health.
  const immortalUi = mountImmortal(view ?? document.body);
  // The HP counter at the view's top left, and the kill counter and the out-of-ammo signal over it in its bottom left (above #hint while it shows): uploadCurrent shows the Session's health, armor, kills and ammo state.
  const statusUi = mountStatus(view ?? document.body, hint);

  // ---------------------------------------------------------------------------
  // The Session (created at the first layout) and the perf recorder

  let session: Session | null = null;
  /** Start happened (the dialog's first close; an agent's __glyph.start() may come before the first layout). */
  let started = false;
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

  /**
   * Uploads the Session's current frame with its map, and shows its frame border (no DOM), its immortal mode with the
   * mode's hits and would-be health, its kills, its ammo state, and its health and armor (each a DOM write only when it
   * changed).
   */
  function uploadCurrent(): void {
    if (session === null) return;
    syncPalette(renderer, session.options);
    renderer.upload(session.frame('cells').gpu, session.overlay.gpu, session.map.plate);
    renderer.setBorder(session.hurtBorder);
    immortalUi.show(session.immortal, session.immortalHits, session.wouldHealth);
    statusUi.show(session.kills, session.ammoState);
    statusUi.showHealth(session.health, session.armor);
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
      textScreen(NO_WEBGL2, reason);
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
    const r = createRenderer(fresh, paletteFor(session?.options ?? options), events, fontRows);
    if (!r.ok) {
      textScreen(NO_WEBGL2, r.reason);
      return;
    }
    renderer = r.renderer;
    if (layout !== null) renderer.setLayout(layout);
    uploadCurrent();
    if (renderer.isLost()) {
      // Lost again while it started: its restore presents and resumes.
      armWatchdog();
      return;
    }
    presentCurrent();
    pause(Pause.ctxLost, false);
  }
  const created = createRenderer(canvas0, paletteFor(options), events, fontRows);
  if (!created.ok) {
    textScreen(NO_WEBGL2, created.reason);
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
      if (!newGame(next, options, 0)) return;
      if (__DEV_TOOLS__ && debugHudWanted(url)) hud = mountDebugHud(document);
      if (__DEV_TOOLS__ && rec !== null) {
        const parsed = parseLevel(level);
        const levelId = parsed.ok ? parsed.level.id : 'typesetter-test';
        mountReplayUi(rec, () => recordingHeader({ level: levelId, seed: 0, layout: url.layout ?? RECORD_LAYOUT, options: recOptions, degradeStep: 0, build: __BUILD_KIND__ }), view ?? document.body);
      }
      // A Start before the first layout (an early __glyph.start()): the recorder starts with the Session.
      if (__DEV_TOOLS__ && url.perf && started && recorder === null) startRecorder(next);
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

  /**
   * A new game, as boot makes it: tick 0 of the level at seed 0, at layout `at`, options `o` and degrade step `step`; the
   * first layout's, and Play again's (restart). False when createSession throws (a level the parser refuses, say): then
   * the text screen says why.
   */
  function newGame(at: Layout, o: RenderOptions, step: number): boolean {
    try {
      session = createSession({ level, seed: 0, layout: at, options: o, degradeStep: step, ...(url.perf ? { now: () => performance.now() } : {}), ...(bakeoff !== null ? { probe: bakeoff.probe } : {}), ...(__DEV_TOOLS__ ? { devFormats: DEV_FORMATS } : {}) });
      return true;
    } catch (err) {
      // Nothing is left to lay out: stop measuring the stage first, so hiding it from inside the measurer's callback leaves
      // no resize undelivered (a "ResizeObserver loop" error). Then the text screen, not #app alone: #shell covers it.
      measurer.dispose();
      textScreen(NO_START, err instanceof SessionError ? err.message : String(err));
      return false;
    }
  }

  /** Solves the measured stage and applies the result; `hold` false applies a held row grow at once (Start). */
  function settle(now: number, hold = true): void {
    if (measured === null) return;
    const [w, h] = measured;
    const target = preset === undefined ? solveLayout({ devW: w, devH: h }) : placeLayout(preset, w, h);
    const next = hold ? settleLayout(hysteresis, target, now) : settleLayoutNow(hysteresis, target);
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
  /** ?perf=1: the warning ids of a tick or a frame (Session.firedWarnIds, warnIds). */
  const warnIds = new Uint32Array(WARN_MAX);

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
      // Input queued before or during the pause never reaches the first tick after it.
      dropControls(controls);
    },
  };
  function pause(bit: PauseBit, on: boolean): void {
    if (on) {
      releaseControls(controls);
      // A pause mid-run makes a ?perf=1 run INVALID: each reason newly set from Start (the dialog, the copy fallback, a lost context, a hidden page) logs a `pause`, valued by its bit.
      if (recorder !== null && (pm.mask & bit) === 0) recorder.event(performance.now(), 'pause', bit);
    }
    setPause(pm, sched, bit, on);
  }

  /** A tick's intent as the sim takes it: the bakeoff scene's view is the harness's (it turns; the keys and an agent do not), and ?record=1 records it. */
  function simIntent(x: TickIntent): TickIntent {
    const y = __DEV_TOOLS__ && bakeoff !== null ? bakeoff.intent() : x;
    if (__DEV_TOOLS__) rec?.record(y);
    return y;
  }
  /**
   * A tick's intent from the keyboard, the one path for frame() and the agent's advance(n, 'keys'): the first tick
   * of a frame (or of a call) takes the latched presses, the weapon and the immortal toggle; later ticks the held keys.
   */
  function keyboardTick(first: boolean): TickIntent {
    return simIntent(takeIntent(controls.pending, first));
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
    // A frame's first tick takes the latched edges and weapon; 0 ticks consume nothing.
    let simMs = 0;
    for (let i = 0; i < r.ticks; i++) {
      s.step(keyboardTick(i === 0), STEP_NO_RENDER);
      simMs += s.phaseMs[PhaseIndex.sim] ?? 0;
      if (recorder !== null) recorder.warnFired(warnIds, s.firedWarnIds(warnIds));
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
          // Present what was uploaded, so the frame on screen is the one copy reads.
          uploadCurrent();
          presentCurrent();
        }
      }
      disturbed = false;
    }
    if (recorder !== null) {
      recorder.warnFrame(warnIds, s.warnIds(warnIds), r.typeset && r.present);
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
    // The player died (the sim ignores a dead player's keys, and the creatures stop): the dialog opens in 'dead' over this
    // frame, and its pause stops the ticks. After lockstep's return, so an agent's clock never meets it.
    if (s.ammoState === AMMO_DEAD) dialog?.die();
    kick(pm, sched);
  }

  // ---------------------------------------------------------------------------
  // Lifecycle: visibility, bfcache (no unload handlers), debug context loss

  let wasHidden = document.hidden;
  // visibilitychange, pagehide (hidden) and pageshow (after a re-measure): visibility.ts.
  watchVisibility(
    document,
    window,
    (hidden) => {
      pause(Pause.hidden, hidden);
      // pageshow and pagehide call this too: only a real change counts against a perf run.
      if (document.hidden !== wasHidden) recorder?.event(performance.now(), 'visibility', document.hidden ? 0 : 1);
      wasHidden = document.hidden;
      if (hidden) cancelWatchdog();
      else if (renderer.isLost()) armWatchdog();
    },
    () => measurer.remeasure(),
  );
  // Input: the keyboard, only while the mask is 0, released on blur and hide (devices.ts).
  attachDevices(controls, () => pm.mask === 0);
  // Copy as text: the frame on screen; the fallback textarea pauses (modal) and covers the 3D view only.
  const copyUi = mountCopy(document, {
    frame: () => (session === null ? null : presentedFrame(session)),
    modal: (open) => {
      pause(Pause.modal, open);
      // The fallback kept the focus while it was open; closed over the start or pause dialog (its Escape, its button or a slow
      // write's late success), it gives the dialog's button the focus back, not the page's body.
      if (!open) dialog?.focus();
    },
    ...(view === null ? {} : { host: view }),
  });

  // ---------------------------------------------------------------------------
  // Options: one path for the media query and the debug keys

  /** The options in force: the Session's (an agent may set them too) once it exists. */
  const current = (): RenderOptions => session?.options ?? options;
  /** Applies an option set: the Session re-renders at this tick, and the next frame shows it. */
  function applyOptions(next: RenderOptions): void {
    options = next;
    if (session === null) return;
    session.setOptions(next);
    uploadCurrent();
    presentCurrent();
  }
  reduceMotion.addEventListener('change', (e) => applyOptions(withMotionPreference(current(), e.matches, url.options.reducedMotion)));

  // ---------------------------------------------------------------------------
  // Start, and the start and pause dialog

  /** Start, the dialog's first close: the run begins. */
  function begin(): void {
    started = true;
    // A row grow held while the dialog was up applies now: settled in the run's first frames, it would log a resize and void a ?perf=1 run.
    settle(performance.now(), false);
    if (__DEV_TOOLS__ && rec !== null) recOptions = current();
    if (__DEV_TOOLS__ && bakeoff !== null) trialKeys = mountTrialUi(bakeoff, () => session?.tick ?? 0, view ?? document.body);
    if (__DEV_TOOLS__ && url.perf && layout !== null) startRecorder(layout);
  }
  /**
   * Play again, the dead card's close: a new game at the layout, options and degrade step in force (createSession takes
   * the step apart from the options), on screen at once; the resume after it runs no tick on its first frame. True when
   * the game may resume: false after the text screen, and with ?record=1 (dev and preview), whose recording is one game
   * from tick 0, where it reloads the page instead.
   */
  function restart(): boolean {
    if (__DEV_TOOLS__ && rec !== null) {
      location.reload();
      return false;
    }
    // A death needs a Session, and so a layout: without them there is nothing to start over.
    if (session === null || layout === null) return true;
    const { degradeStep, ...o } = session.options;
    if (!newGame(layout, o, degradeStep)) return false;
    uploadCurrent();
    presentCurrent();
    return true;
  }
  /** ?perf=1: the recorder and its bar, from Start, so nothing while the dialog was up voids the run; its header has the layout at Start. */
  function startRecorder(at: Layout): void {
    lastDpr = window.devicePixelRatio;
    recorder = createRecorder({ requestedTier: url.forceTier30 ? 30 : 60, dpr: lastDpr, devW: at.devW, devH: at.devH, layout: url.layout ?? 'measured' });
    mountRecorderUi(recorder, () => (url.forceTier30 ? 'floor' : 'mid'));
  }
  // The dialog owns Pause.user; pm and sched exist by now, and the first kick comes after it.
  dialog = mountDialog(view ?? document.body, {
    // A pause mid-run logs its `pause` in pause() (a ?perf=1 run's recorder exists from Start, so the start dialog logs none).
    opened: () => pause(Pause.user, true),
    closed: (state) => {
      if (state === 'start') begin();
      // Play again: a new game, then the resume (none after the text screen or a ?record=1 reload).
      if (state === 'dead' && !restart()) return;
      pause(Pause.user, false);
    },
    modalOpen: () => (pm.mask & Pause.modal) !== 0,
    // In lockstep the agent owns the clock: a blur or a hidden page does not pause.
    pauseOnLeave: !lockstep,
    // The strip's player keys, never its dev keys.
    keys: playerEntries(keyGroups),
  });

  if (__DEV_TOOLS__) {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      if (pressesKey(e, CONTEXT_LOSS_KEY)) renderer.debugContext('toggle');
      if (pressesKey(e, MARK_KEY) && rec !== null) rec.mark();
      if (trialKeys?.(e.code) === true) {
        e.preventDefault();
        return;
      }
      const toggled = toggleForDebugKey(current(), e.code);
      if (toggled !== null) {
        e.preventDefault();
        applyOptions(toggled);
      }
    });
    if (url.agent) {
      /** The running advance() call's intent, or 'keys': the keyboard's. */
      let next: TickIntent | 'keys' = IDLE_INTENT;
      const onFrame = (): void => {
        uploadCurrent();
        presentCurrent();
      };
      // The lockstep clock needs the Session, which exists from the first layout.
      let clock: ReturnType<typeof createLockstepClock> | null = null;
      let paused = false;
      const clockOf = (): ReturnType<typeof createLockstepClock> | null => {
        // Each tick takes the agent's intent, or frame()'s own keyboard tick, the call's first taking the latched presses.
        if (clock === null && session !== null) clock = createLockstepClock(session, (first) => (next === 'keys' ? keyboardTick(first) : simIntent(next)), onFrame);
        return clock;
      };
      installAgentHook({
        session: () => session,
        read: () => readPage(pm.mask, dialog?.state ?? null, controls, session),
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
        start: () => dialog?.resume(),
        loseContext: () => renderer.debugContext('lose'),
        restoreContext: () => renderer.debugContext('restore'),
        layout: () => layout,
        perf: () => recorder?.toRun() ?? null,
        copy: () => copyUi.copy(),
      });
    }
  }

  if (document.hidden) pause(Pause.hidden, true);
  // Lost during createRenderer: paused, with the watchdog, until the restore presents the frame uploaded meanwhile.
  if (renderer.isLost()) events.lost();
  kick(pm, sched);
}

boot();
