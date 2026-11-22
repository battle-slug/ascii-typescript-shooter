// The browser harness (src/web/harness.ts) drives the game by ticks in
// lockstep (task 1.11): every stepTicks() tick is one sim tick, one typeset,
// one upload and one draw, and nothing runs between calls. A committed replay
// fed through it tick by tick reproduces the committed hash set, the frame on
// the GPU is the Session's frame, and while the context is lost the clock does
// not move. (Integration Scenario 2, loss during a hitscan warning, is 1.5b.)

import { afterEach, describe, expect, it } from 'vitest';
import { createMirrorScratch, renderMirror } from '../../src/core/render/frag-mirror.ts';
import { buildAtlas, PaletteRow } from '../../src/core/render/gpu-layout.ts';
import { panPxFor } from '../../src/core/render/pixel-map.ts';
import { firstDivergence, parseHashes, type TickHashes } from '../../src/core/replay/run.ts';
import { placeholderPalette } from '../../src/core/typeset/placeholder.ts';
import { createHarness, type Harness } from '../../src/web/harness.ts';
import { HASHES, level, replay } from '../determinism/shared.ts';
import { pixelMismatch } from './util.ts';

const LEVEL = level('typesetter-test');
let harness: Harness | null = null;
afterEach(() => {
  harness?.dispose();
  harness = null;
});

function start(seed: number): { h: Harness; canvas: HTMLCanvasElement } {
  const canvas = document.createElement('canvas');
  const r = createHarness(canvas, { level: LEVEL, seed, layout: 'pixel4a-portrait' });
  if (!r.ok) throw new Error(r.reason);
  harness = r.harness;
  return { h: r.harness, canvas };
}

const record = (h: Harness): TickHashes => ({ tick: h.session.tick, sim: h.session.simHash(), ...h.session.planeHashes() });

/** The presented frame, redrawn at its own pan through the test seam, against the mirror. */
async function presentedMatchesMirror(h: Harness, name: string): Promise<string | null> {
  const L = h.layout;
  const cells = h.session.frame('cells');
  const panPx = panPxFor(cells.meta.frac, L.cellW);
  const shader = new Uint8Array(L.devW * L.devH * 4);
  const mirror = new Uint8Array(L.devW * L.devH * 4);
  if (!h.renderer.renderAndRead({ panPx, shakeX: 0, shakeY: 0, palRow: PaletteRow.color }, shader)) return `${name}: renderAndRead failed`;
  const f = { grid: L, devW: L.devW, devH: L.devH, scene: cells.gpu, overlay: h.session.overlay.gpu, atlas: buildAtlas(), palette: placeholderPalette(), paletteRow: PaletteRow.color, panPx, shakeX: 0, shakeY: 0 };
  renderMirror(f, mirror, createMirrorScratch());
  return pixelMismatch(name, L.devW, L.devH, mirror, shader);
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
