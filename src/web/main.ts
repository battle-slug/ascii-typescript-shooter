// Boot, the single rAF owner, the pause mask and the no-WebGL2 screen
// (plan: "Browser lifecycle and input", "Render cadence").
//
// - One rAF chain, owned here and gated by core/sim/pause.ts: only setPause()
//   cancels or requests it, and every resume primes the pacing loop.
// - Tick pacing is core/sim/loop.ts pace(); P is the median rAF delta over the
//   first PACE_MEASURE_MS (the accumulator tier runs until then).
// - Layout: layout/measure.ts reports device pixels; core/layout/solve.ts solves
//   and settles (row hysteresis); a change is applied synchronously, re-rendering
//   at the current tick pose with no sim tick, before that paint.
// - Input (task 0.8): input/devices.ts feeds core/input/controls.ts; each tick
//   takes one TickIntent (sim/input.ts) and steps the player stand-in
//   (sim/player.ts). Pointer-lock loss sets PAUSE_LOCK_LOST; a lock clears it.
// - Phase 0: the placeholder typesetter draws the player stand-in's view.

import levelText from '../../levels/typesetter-test.txt?raw';
import { createControls } from '../core/input/controls.ts';
import { createOverlayBuffer, createCellBuffer, type CellBuffer, type OverlayBuffer } from '../core/cells/buffer.ts';
import { presetLayout } from '../core/layout/presets.ts';
import { createRowHysteresis, fovFor, placeLayout, settleLayout, solveLayout, type Layout } from '../core/layout/solve.ts';
import { parseLevel } from '../core/level/format.ts';
import { castFrame, createCaster, type Caster } from '../core/render/caster.ts';
import { createProjection, renderYawFor } from '../core/render/projection.ts';
import { takeIntent } from '../core/sim/input.ts';
import { createLoopState, medianPeriod, pace, resume, selectTier, type PacingTier } from '../core/sim/loop.ts';
import { createPauseMask, frameStarted, kick, Pause, setPause, type FrameScheduler, type PauseBit } from '../core/sim/pause.ts';
import { createPlayer, playerPose, stepPlayer } from '../core/sim/player.ts';
import { createWorld, tickWorld } from '../core/sim/world.ts';
import { MAX_RANGE, PACE_MEASURE_MS } from '../core/tuning.ts';
import { placeholderPalette, playerStart, typesetPlaceholder } from '../core/typeset/placeholder.ts';
import { createRenderer, type Renderer } from './gl/renderer.ts';
import { attachDevices } from './input/devices.ts';
import { observeStage } from './layout/measure.ts';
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

function boot(): void {
  const canvas0 = stage?.querySelector('canvas');
  if (stage === null || !(canvas0 instanceof HTMLCanvasElement)) return;
  const parsed = parseLevel(levelText);
  if (!parsed.ok) {
    if (app !== null) app.textContent = `level error at ${parsed.line}:${parsed.col}: ${parsed.reason}`;
    return;
  }
  const url = readUrlOptions();
  const preset = url.layout === null ? undefined : presetLayout(url.layout);
  const world = createWorld(parsed.level);
  const start = playerStart(parsed.level);
  const player = createPlayer(world, start.pose.x, start.pose.y, start.yaw);
  const bodies = [player.body];
  const controls = createControls();
  const palette = placeholderPalette();
  stage.removeAttribute('hidden');

  // ---------------------------------------------------------------------------
  // Render state (rebuilt on a column or row change)

  let layout: Layout | null = null;
  let layoutId = 0;
  let caster: Caster | null = null;
  let buf: CellBuffer | null = null;
  let overlay: OverlayBuffer | null = null;
  let tick = 0;
  const hysteresis = createRowHysteresis();
  let measured: [number, number] | null = null;

  /** Casts and typesets the current tick pose into buf. */
  function typesetNow(): void {
    if (caster === null || buf === null) return;
    const ry = renderYawFor(caster.proj, player.yaw);
    castFrame(caster, world.grid, playerPose(player), ry, MAX_RANGE);
    typesetPlaceholder(caster, world.grid, ry, tick, layoutId, buf);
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
    if (buf !== null) renderer.draw(buf.meta.frac);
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
    if (buf !== null && overlay !== null) renderer.upload(buf.gpu, overlay.gpu);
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
    const regrid = layout === null || layout.cols !== next.cols || layout.rows !== next.rows || fovFor(layout) !== fovFor(next);
    layout = next;
    if (regrid) {
      // A column change rebuilds M, the direction table and the column-keyed buffers.
      layoutId = (layoutId + 1) & 0xffff;
      const proj = createProjection(next.cols, next.rows, fovFor(next));
      caster = createCaster(proj);
      buf = createCellBuffer({ cols: next.cols, rows: next.rows, M: proj.M });
      overlay = createOverlayBuffer(next.cols, next.rows);
    }
    if (next.hint) hint?.removeAttribute('hidden');
    else hint?.setAttribute('hidden', '');
    renderer.setLayout(next);
    if (__DEV_TOOLS__ && stage !== null) {
      // For agents and smoke tests: the applied layout, readable from the DOM.
      stage.dataset['layout'] = `dev=${next.devW}x${next.devH} s=${next.s} grid=${next.cols}x${next.rows} margin=${next.marginX},${next.marginY} dpr=${window.devicePixelRatio}`;
    }
    // The layout re-render: a typeset with elapsedTicks = 0, then upload and draw before this paint.
    typesetNow();
    if (buf !== null && overlay !== null) renderer.upload(buf.gpu, overlay.gpu);
    presentCurrent();
  }

  function settle(now: number): void {
    if (measured === null) return;
    const [w, h] = measured;
    const target = preset === undefined ? solveLayout({ devW: w, devH: h }) : placeLayout(preset, w, h);
    const next = settleLayout(hysteresis, target, now);
    if (next !== layout) applyLayout(next);
  }

  const measurer = observeStage(stage, (w, h) => {
    measured = [w, h];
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
    },
  };
  function pause(bit: PauseBit, on: boolean): void {
    setPause(pm, sched, bit, on);
  }

  function frame(t: number): void {
    if (!frameStarted(pm)) return;
    if (hysteresis.pendingRows >= 0) settle(t);
    if (!pDone) {
      if (prevT >= 0 && nDeltas < deltas.length) {
        deltas[nDeltas++] = t - prevT;
        measuredMs += t - prevT;
      }
      if (measuredMs >= PACE_MEASURE_MS || nDeltas === deltas.length) {
        P = medianPeriod(deltas, nDeltas);
        tier = selectTier(tier, P, { latchExhausted: false, forceTier30: url.forceTier30 });
        pDone = true;
      }
    }
    prevT = t;
    const r = pace(loop, t, P, tier);
    // A frame's first tick takes the latched edges and mouse turn; 0 ticks consume nothing.
    for (let i = 0; i < r.ticks; i++) {
      stepPlayer(world, player, takeIntent(controls.pending, i === 0));
      tickWorld(world, bodies);
      tick += 1;
    }
    if (r.typeset) {
      typesetNow();
      if (buf !== null && overlay !== null) renderer.upload(buf.gpu, overlay.gpu);
    }
    if (r.present) presentCurrent();
    kick(pm, sched);
  }

  // ---------------------------------------------------------------------------
  // Lifecycle: visibility, bfcache (no unload handlers), debug context loss

  const onVisibility = (): void => {
    pause(Pause.hidden, document.hidden);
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
      if (e.code === 'KeyL' && e.shiftKey && !e.repeat) renderer.debugLoseContext();
    });
  }

  if (document.hidden) pause(Pause.hidden, true);
  kick(pm, sched);
}

boot();
