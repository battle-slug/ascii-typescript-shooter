// The browser harness (src/web/harness.ts) drives the game by ticks in
// lockstep (task 1.11): every stepTicks() tick is one sim tick, one typeset,
// one upload and one draw, and nothing runs between calls. A committed replay
// fed through it tick by tick reproduces the committed hash set, the frame on
// the GPU is the Session's frame, the map in the view's lower-right corner
// included (Session.map's plate, which the harness uploads with the layers:
// render/map-plate.ts, at the user's request, before Stage 2), and while the
// context is lost the clock does not move.
//
// Integration Scenario 2 (task 1.5b): the context is lost in the middle of a
// hitscan warning. The sim pauses (stepTicks returns 0) and the warning's tick
// count freezes; after the restore the frame is the pre-loss frame, as text and
// as re-uploaded pixels, and the shot still lands exactly WARN_TICKS sim ticks
// after the warning began. Its negative controls: the same calls without the
// loss let the shot land and change the frame, and a restore without the
// re-upload presents different pixels.
//
// The scenario's other two cases. (a) The context is lost during the boot
// compile: the harness comes up lost and paused, presents nothing, and the
// first frame presented after the restore is the tick-0 frame (the mirror's,
// with the committed tick-0 hashes); the replay then runs to its committed
// hashes and the warning still fires WARN_TICKS after it began. (b) The
// context is lost while the page is hidden (PAUSE_HIDDEN, from
// visibilitychange as in main.ts): neither the unhide nor the restore alone
// resumes the sim; after both it resumes at the same tick, the frame is the
// pre-hide frame, and the warning fires WARN_TICKS sim ticks after it began.

import { afterEach, describe, expect, it } from 'vitest';
import { mapHash } from '../../src/core/cells/planes.ts';
import { createMirrorScratch, renderMirror } from '../../src/core/render/frag-mirror.ts';
import { buildAtlas, PaletteRow } from '../../src/core/render/gpu-layout.ts';
import { panPxFor } from '../../src/core/render/pixel-map.ts';
import { firstDivergence, HASH_COLUMNS, parseHashes, type TickHashes } from '../../src/core/replay/run.ts';
import type { TickIntent } from '../../src/core/sim/input.ts';
import { Pause } from '../../src/core/sim/pause.ts';
import { WARN_TICKS } from '../../src/core/tuning.ts';
import { paletteTexture } from '../../src/core/typeset/palette.ts';
import { createRenderer } from '../../src/web/gl/renderer.ts';
import { createHarness, type Harness } from '../../src/web/harness.ts';
import { HASHES, level, replay } from '../determinism/shared.ts';
import { loseDuringBoot, pixelMismatch, readDrawingBuffer } from './util.ts';

const LEVEL = level('typesetter-test');
let harness: Harness | null = null;
afterEach(() => {
  harness?.dispose();
  harness = null;
  showPage();
});

/** Fakes the page's visibility as the browser reports it: document.hidden, then visibilitychange. */
function setHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
}
/** Drops the fake: document.hidden is the browser's again. */
function showPage(): void {
  if (Object.getOwnPropertyDescriptor(document, 'hidden') === undefined) return;
  delete (document as { hidden?: boolean }).hidden;
  document.dispatchEvent(new Event('visibilitychange'));
}

function start(seed: number): { h: Harness; canvas: HTMLCanvasElement } {
  const canvas = document.createElement('canvas');
  const r = createHarness(canvas, { level: LEVEL, seed, layout: 'pixel4a-portrait' });
  if (!r.ok) throw new Error(r.reason);
  harness = r.harness;
  return { h: r.harness, canvas };
}

/** A hash file's row for the harness's frame: the sim, the cell planes, and the map's plate (as replay/run.ts records them). */
const record = (h: Harness): TickHashes => ({ tick: h.session.tick, sim: h.session.simHash(), ...h.session.planeHashes(), map: mapHash(h.session.map.plate) });

/** The mirror's pixels for the Session's current frame at its own pan, its map included. */
function mirrorOf(h: Harness): Uint8Array {
  const L = h.layout;
  const cells = h.session.frame('cells');
  const panPx = panPxFor(cells.meta.frac, L.cellW);
  const mirror = new Uint8Array(L.devW * L.devH * 4);
  const f = { grid: L, devW: L.devW, devH: L.devH, scene: cells.gpu, overlay: h.session.overlay.gpu, atlas: buildAtlas(), palette: paletteTexture(), paletteRow: PaletteRow.color, panPx, shakeX: 0, shakeY: 0, border: false, map: h.session.map.plate };
  renderMirror(f, mirror, createMirrorScratch());
  return mirror;
}

/** The presented frame, redrawn at its own pan through the test seam, against the mirror. */
async function presentedMatchesMirror(h: Harness, name: string): Promise<string | null> {
  const L = h.layout;
  const panPx = panPxFor(h.session.frame('cells').meta.frac, L.cellW);
  const shader = new Uint8Array(L.devW * L.devH * 4);
  if (!h.renderer.renderAndRead({ panPx, shakeX: 0, shakeY: 0, palRow: PaletteRow.color, border: false }, shader)) return `${name}: renderAndRead failed`;
  return pixelMismatch(name, L.devW, L.devH, mirrorOf(h), shader);
}

/**
 * Resolves in the task after `type` fires. Resuming inside the dispatch (a
 * microtask after the listener) would be too early for a restore: the engine
 * only allows restoreContext once the loss event, with its preventDefault, is done.
 */
const after = (target: EventTarget, type: string): Promise<void> =>
  new Promise((resolve) => target.addEventListener(type, () => setTimeout(resolve, 0), { once: true }));

describe('the lockstep harness', () => {
  it('stepTicks runs exactly n ticks, one typeset each, and nothing between calls', async () => {
    const { h } = start(42);
    expect(h.session.tick).toBe(0);
    expect(h.stepTicks(5, { move: 1, strafe: 0, turnBam: 0, fire: 0, use: 0, weapon: 0 })).toBe(5);
    expect(h.session.tick).toBe(5);
    const text = h.frameText();
    expect(text).toBe(h.session.frame('text'));
    await new Promise((r) => setTimeout(r, 50)); // no clock of its own: time passing changes nothing
    expect(h.session.tick).toBe(5);
    expect(h.frameText()).toBe(text);
    expect(h.stepTicks(0)).toBe(0);
    expect(h.session.tick).toBe(5);
  });

  it('door-use fed tick by tick reproduces the committed hash set, and the GPU shows the Session frame', async () => {
    const rp = replay('door-use');
    const committed = parseHashes(HASHES.get('door-use') ?? '');
    if (!committed.ok) throw new Error(committed.reason);
    const { h } = start(rp.header.seed);
    const ticks: TickHashes[] = [record(h)];
    const checkAt = new Set([0, 100, 205]);
    const mismatches: string[] = [];
    const check = async (): Promise<void> => {
      if (!checkAt.has(h.session.tick)) return;
      const m = await presentedMatchesMirror(h, `harness-door-use-t${h.session.tick}`);
      if (m !== null) mismatches.push(m);
    };
    await check();
    for (const run of rp.runs) {
      for (let i = 0; i < run.count; i++) {
        expect(h.stepTicks(1, run.intent)).toBe(1);
        ticks.push(record(h));
        await check();
      }
    }
    // Every column of the hash file, the map's in the lower-right corner among them (render/map-plate.ts), compared.
    expect(HASH_COLUMNS).toContain('map');
    expect(Object.keys(ticks[0]!).sort()).toEqual([...HASH_COLUMNS].sort());
    const d = firstDivergence(committed.hashes, { ...committed.hashes, ticks });
    expect(d, d === null ? '' : `first divergence: tick ${d.tick}, layer ${d.layer}`).toBeNull();
    expect(mismatches, mismatches.join('\n')).toEqual([]);
  });

  it('while the context is lost stepTicks is a no-op; after the restore it resumes with the pre-loss frame', async () => {
    const { h, canvas } = start(42);
    h.stepTicks(30, { move: 0, strafe: 0, turnBam: 23_860_929, fire: 0, use: 0, weapon: 0 });
    const before = h.frameText();
    const lost = after(canvas, 'webglcontextlost');
    h.loseContext();
    await lost;
    expect(h.renderer.isLost()).toBe(true);
    expect(h.stepTicks(10)).toBe(0);
    expect(h.session.tick).toBe(30);
    expect(h.frameText()).toBe(before);
    const restored = after(canvas, 'webglcontextrestored');
    h.restoreContext();
    await restored;
    expect(h.renderer.isLost()).toBe(false);
    // The rebuild re-uploaded the pre-loss frame from CPU state.
    expect(await presentedMatchesMirror(h, 'harness-restored-t30')).toBeNull();
    expect(h.stepTicks(10)).toBe(10);
    expect(h.session.tick).toBe(40);
  });
});

/** The presented frame read back at its own pan (top row first). */
function readPresented(h: Harness): Uint8Array {
  const L = h.layout;
  const out = new Uint8Array(L.devW * L.devH * 4);
  const panPx = panPxFor(h.session.frame('cells').meta.frac, L.cellW);
  if (!h.renderer.renderAndRead({ panPx, shakeX: 0, shakeY: 0, palRow: PaletteRow.color, border: false }, out)) throw new Error('renderAndRead failed');
  return out;
}

const samePixels = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

/** Scenario 2's replay: the dim-room gunner's warning begins at tick 100 (tests/replays/warn-at-tick-100.replay.txt). */
const WARN_REPLAY = 'warn-at-tick-100';
const WARN_BEGINS = 100;
/** Ticks into the warning when the context is lost: tick 105, as the plan's scenario has it. */
const LOSS_INTO_WARNING = 5;
/** stepTicks calls made while the context is lost. */
const PAUSED_CALLS = 30;

/** The replay's intents, one per tick (intents[t] takes tick t to t + 1). */
function intentsOf(name: string): readonly TickIntent[] {
  const out: TickIntent[] = [];
  for (const run of replay(name).runs) for (let i = 0; i < run.count; i++) out.push(run.intent);
  return out;
}

interface Warning {
  readonly id: number;
  readonly attacker: number;
  /** The tick the warning began on (its tick count 0). */
  readonly began: number;
}

/** Feeds the replay one tick at a time to the tick-WARN_BEGINS warning, then LOSS_INTO_WARNING ticks into it. */
function driveIntoWarning(h: Harness, intents: readonly TickIntent[]): Warning {
  while (h.session.tick < WARN_BEGINS) expect(h.stepTicks(1, intents[h.session.tick])).toBe(1);
  const begun = h.session.state().warnings.find((x) => x.ticks === 0);
  if (begun === undefined) throw new Error(`${WARN_REPLAY}: no hitscan warning began on tick ${WARN_BEGINS}`);
  const w: Warning = { id: begun.id, attacker: begun.attacker, began: h.session.tick };
  for (let k = 1; k <= LOSS_INTO_WARNING; k++) {
    expect(h.stepTicks(1, intents[h.session.tick])).toBe(1);
    expect(h.session.state().warnings.find((x) => x.id === w.id)?.ticks).toBe(k);
    expect(h.session.state().hits).not.toContain(w.attacker);
  }
  expect(h.session.tick).toBe(WARN_BEGINS + LOSS_INTO_WARNING);
  return w;
}

/**
 * Steps on from the restore until every warning in `inProgress` has fired;
 * returns, by attacker, the sim ticks from each warning's start to its shot.
 */
function ticksToShots(h: Harness, intents: readonly TickIntent[], inProgress: readonly { readonly attacker: number; readonly ticks: number }[]): Map<number, number> {
  const began = new Map(inProgress.map((x) => [x.attacker, h.session.tick - x.ticks]));
  const out = new Map<number, number>();
  while (out.size < began.size && h.session.tick < intents.length) {
    expect(h.stepTicks(1, intents[h.session.tick])).toBe(1);
    for (const a of h.session.state().hits) {
      const b = began.get(a);
      if (b !== undefined && !out.has(a)) out.set(a, h.session.tick - b);
    }
  }
  return out;
}

describe('Integration Scenario 2: context loss during a hitscan warning', () => {
  it('the sim pauses mid-warning, the restore shows the pre-loss frame, and the shot lands WARN_TICKS sim ticks after the warning began', async () => {
    expect(LOSS_INTO_WARNING).toBeLessThan(WARN_TICKS);
    expect(LOSS_INTO_WARNING + PAUSED_CALLS).toBeGreaterThan(WARN_TICKS); // a running clock would fire the shot during the loss
    const intents = intentsOf(WARN_REPLAY);
    const { h, canvas } = start(replay(WARN_REPLAY).header.seed);
    const w = driveIntoWarning(h, intents);

    const tick = h.session.tick;
    const text = h.frameText();
    const annotated = h.session.frame('annotated');
    const warnings = h.session.state().warnings;
    const sim = h.session.simHash();
    const planes = h.session.planeHashes();
    expect(annotated.reverse.length, 'the warning cell is on screen').toBeGreaterThan(0);
    const pixels = readPresented(h);
    expect(await presentedMatchesMirror(h, 'scenario2-pre-loss')).toBeNull();

    const lost = after(canvas, 'webglcontextlost');
    h.loseContext();
    await lost;
    expect(h.renderer.isLost()).toBe(true);
    for (let i = 0; i < PAUSED_CALLS; i++) {
      expect(h.stepTicks(1, intents[h.session.tick])).toBe(0);
      expect(h.session.tick).toBe(tick);
      expect(h.session.state().warnings).toEqual(warnings); // the warning's tick count is frozen
      expect(h.session.state().hits).toEqual([]);
    }
    expect(h.session.simHash()).toBe(sim);
    expect(h.session.planeHashes()).toEqual(planes);

    const restored = after(canvas, 'webglcontextrestored');
    h.restoreContext();
    await restored;
    expect(h.renderer.isLost()).toBe(false);
    expect(h.frameText()).toBe(text);
    expect(h.session.frame('annotated').reverse).toEqual(annotated.reverse);
    // The rebuilt context shows the pre-loss frame: it was re-uploaded from CPU state.
    expect(await pixelMismatch('scenario2-restored-vs-pre-loss', h.layout.devW, h.layout.devH, pixels, readPresented(h))).toBeNull();
    expect(await presentedMatchesMirror(h, 'scenario2-restored')).toBeNull();

    // Every warning in progress at the loss (the tick-100 one, and one a tick from its shot) fires WARN_TICKS sim ticks after it began.
    expect(warnings.map((x) => x.attacker)).toContain(w.attacker);
    const shots = ticksToShots(h, intents, warnings);
    expect(Object.fromEntries(shots)).toEqual(Object.fromEntries(warnings.map((x) => [x.attacker, WARN_TICKS])));
  });

  it('negative control: the same calls without the loss run, the shot lands during them and the frame changes', () => {
    const intents = intentsOf(WARN_REPLAY);
    const { h } = start(replay(WARN_REPLAY).header.seed);
    const w = driveIntoWarning(h, intents);
    const text = h.frameText();
    const warnings = h.session.state().warnings;
    let ran = 0;
    let shot = -1;
    for (let i = 0; i < PAUSED_CALLS; i++) {
      ran += h.stepTicks(1, intents[h.session.tick]);
      if (shot < 0 && h.session.state().hits.includes(w.attacker)) shot = h.session.tick;
    }
    expect(ran).toBe(PAUSED_CALLS);
    expect(shot - w.began, 'the shot lands during the calls').toBe(WARN_TICKS);
    expect(h.session.state().warnings).not.toEqual(warnings);
    expect(h.frameText()).not.toBe(text);
  });

  it('negative control: a restore without the re-upload presents different pixels', async () => {
    const intents = intentsOf(WARN_REPLAY);
    const { h } = start(replay(WARN_REPLAY).header.seed);
    driveIntoWarning(h, intents);
    const pixels = readPresented(h);
    // A bare sink holding the same frame, its map included, whose CPU copies are dropped while it is lost.
    const canvas = document.createElement('canvas');
    const r = createRenderer(canvas, paletteTexture(), { lost: () => {}, restored: () => {}, failed: () => {} });
    if (!r.ok) throw new Error(r.reason);
    const bare = r.renderer;
    try {
      const L = h.layout;
      const cells = h.session.frame('cells');
      bare.setLayout(L);
      bare.upload(cells.gpu, h.session.overlay.gpu, h.session.map.plate);
      const read = (): Uint8Array => {
        const out = new Uint8Array(L.devW * L.devH * 4);
        if (!bare.renderAndRead({ panPx: panPxFor(cells.meta.frac, L.cellW), shakeX: 0, shakeY: 0, palRow: PaletteRow.color, border: false }, out)) throw new Error('renderAndRead failed');
        return out;
      };
      expect(samePixels(read(), pixels), 'the bare sink shows the same frame before the loss').toBe(true);
      const lost = after(canvas, 'webglcontextlost');
      bare.debugContext('lose');
      await lost;
      bare.setLayout(L); // drops the CPU copies: the restore has nothing to re-upload
      const restored = after(canvas, 'webglcontextrestored');
      bare.debugContext('restore');
      await restored;
      expect(bare.isLost()).toBe(false);
      expect(samePixels(read(), pixels)).toBe(false);
    } finally {
      bare.dispose();
    }
  });
});

describe('Integration Scenario 2, the other cases: a loss during the boot compile, and while hidden', () => {
  it('(a) lost during the boot compile: paused and nothing presented until the restore; the first presented frame is the tick-0 frame', async () => {
    const rp = replay(WARN_REPLAY);
    const committed = parseHashes(HASHES.get(WARN_REPLAY) ?? '');
    if (!committed.ok) throw new Error(committed.reason);
    const intents = intentsOf(WARN_REPLAY);
    const canvas = document.createElement('canvas');
    const probe = loseDuringBoot(canvas, 'compileShader');
    const lost = after(canvas, 'webglcontextlost');
    const r = createHarness(canvas, { level: LEVEL, seed: rp.header.seed, layout: 'pixel4a-portrait' });
    expect(probe.fired, 'the context was lost in the boot compile').toBe(true);
    expect(r.ok, r.ok ? '' : r.reason).toBe(true);
    if (!r.ok) return;
    const h = (harness = r.harness);
    expect(h.renderer.isLost()).toBe(true);
    expect(h.pauseMask & Pause.ctxLost).toBe(Pause.ctxLost);
    expect(h.stepTicks(1, intents[0])).toBe(0); // paused from the start, before the loss event
    await lost;
    for (let i = 0; i < PAUSED_CALLS; i++) expect(h.stepTicks(1, intents[0])).toBe(0);
    expect(h.session.tick).toBe(0);
    expect(probe.draws, 'presented before the context was ready').toBe(0);

    let first: Uint8Array | null = null;
    probe.afterDraw = (gl) => {
      first ??= readDrawingBuffer(gl, h.layout.devW, h.layout.devH);
    };
    const restored = after(canvas, 'webglcontextrestored');
    h.restoreContext();
    await restored;
    expect(h.renderer.isLost()).toBe(false);
    expect(h.pauseMask).toBe(0);
    expect(h.session.tick).toBe(0);
    expect(record(h), 'the tick-0 frame').toEqual(committed.hashes.ticks[0]);
    expect(first, 'presented on the restore').not.toBeNull();
    expect(await pixelMismatch('scenario2a-first-present', h.layout.devW, h.layout.devH, mirrorOf(h), first ?? new Uint8Array(0))).toBeNull();

    // The run goes on as if nothing happened: the committed hashes on every tick, and the tick-100 warning's shot WARN_TICKS after it began.
    const ticks: TickHashes[] = [record(h)];
    let attacker = -1;
    let shotAfter = -1;
    for (const intent of intents) {
      expect(h.stepTicks(1, intent)).toBe(1);
      ticks.push(record(h));
      if (h.session.tick === WARN_BEGINS) attacker = h.session.state().warnings.find((x) => x.ticks === 0)?.attacker ?? -1;
      if (attacker >= 0 && shotAfter < 0 && h.session.state().hits.includes(attacker)) shotAfter = h.session.tick - WARN_BEGINS;
    }
    const d = firstDivergence(committed.hashes, { ...committed.hashes, ticks });
    expect(d, d === null ? '' : `first divergence: tick ${d.tick}, layer ${d.layer}`).toBeNull();
    expect(attacker, `a warning began on tick ${WARN_BEGINS}`).toBeGreaterThanOrEqual(0);
    expect(shotAfter).toBe(WARN_TICKS);
  });

  for (const order of ['unhide, then restore', 'restore, then unhide'] as const) {
    it(`(b) lost while hidden (${order}): the sim resumes at the same tick with the pre-hide frame, and the shot lands WARN_TICKS after the warning began`, async () => {
      const intents = intentsOf(WARN_REPLAY);
      const { h, canvas } = start(replay(WARN_REPLAY).header.seed);
      const w = driveIntoWarning(h, intents);
      const tick = h.session.tick;
      const text = h.frameText();
      const reverse = h.session.frame('annotated').reverse;
      const warnings = h.session.state().warnings;
      const sim = h.session.simHash();
      const planes = h.session.planeHashes();
      expect(reverse.length, 'the warning cell is on screen').toBeGreaterThan(0);
      const pixels = readPresented(h);

      const frozen = (): void => {
        expect(h.stepTicks(1, intents[h.session.tick])).toBe(0);
        expect(h.session.tick).toBe(tick);
        expect(h.session.state().warnings).toEqual(warnings);
      };
      setHidden(true);
      expect(h.pauseMask).toBe(Pause.hidden);
      frozen();
      const lost = after(canvas, 'webglcontextlost');
      h.loseContext();
      await lost;
      expect(h.renderer.isLost()).toBe(true);
      expect(h.pauseMask).toBe(Pause.hidden | Pause.ctxLost);
      for (let i = 0; i < PAUSED_CALLS; i++) frozen();

      const restore = async (): Promise<void> => {
        const restored = after(canvas, 'webglcontextrestored');
        h.restoreContext();
        await restored;
        expect(h.renderer.isLost()).toBe(false);
      };
      if (order === 'unhide, then restore') {
        setHidden(false);
        expect(h.pauseMask, 'the unhide alone does not resume a lost context').toBe(Pause.ctxLost);
        frozen();
        await restore();
      } else {
        await restore();
        expect(h.pauseMask, 'the restore alone does not resume a hidden page').toBe(Pause.hidden);
        frozen();
        setHidden(false);
      }
      expect(h.pauseMask).toBe(0);
      expect(h.session.tick).toBe(tick);
      expect(h.session.simHash()).toBe(sim);
      expect(h.session.planeHashes()).toEqual(planes);
      expect(h.frameText()).toBe(text);
      expect(h.session.frame('annotated').reverse).toEqual(reverse);
      expect(await pixelMismatch('scenario2b-restored-vs-pre-hide', h.layout.devW, h.layout.devH, pixels, readPresented(h))).toBeNull();
      expect(await presentedMatchesMirror(h, 'scenario2b-restored')).toBeNull();

      expect(warnings.map((x) => x.attacker)).toContain(w.attacker);
      const shots = ticksToShots(h, intents, warnings);
      expect(Object.fromEntries(shots)).toEqual(Object.fromEntries(warnings.map((x) => [x.attacker, WARN_TICKS])));
    });
  }
});
