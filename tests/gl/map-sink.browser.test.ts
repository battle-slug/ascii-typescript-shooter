// The map in the view's lower-right corner (render/map-plate.ts, at the user's request, before Stage 2) through the
// real fragment shader (web/gl/shader.ts: uMap, uMapH and its mapPlate block) against its TS mirror
// (render/frag-mirror.ts MirrorInput.map), byte for byte at zero tolerance, in Chromium and WebKit. The sink draws
// the plate over its square at the grid's lower right, on the glyphs' own pixel grid, in the frame's palette row: a
// plate pixel holds a palette entry + 1, and a black one (0) keeps the pixel's ground, black or the frame border's
// band. It covers every scene and overlay pixel in its square but a scene cell's hitscan warning or projectile head
// (render/map-pierce.ts MAP_PIERCE: R5's second exception, beside the aim mark's).
//
// - Session frames: four (the pen's crowd on the map, mid-turn, and two with a projectile head in the map's square,
//   one on each size of map below) × three grids (50 × 26 at 2× and 3×, a 7-row map of 84 font px; 113 × 9 at 2×,
//   a 3-row map of 36 font px) × even and odd margins × pans 0, 1 and the last step × colour and mono × the border
//   off and on: the shader equals the mirror with the Session's map, uploaded from the plate's own array (MAP_MAX²
//   bytes, the frame's its first size²). And the map is drawn, in its square only: the mirror with it against the
//   mirror without it.
// - The composite: a plate of every value, black included, over the largest map's square (24 × 12 cells at 2×, a
//   plate of MAP_MAX font px), whose cells hold every scene role 0-31 with every flag set, each under an overlay
//   texel: only a hitscan warning (a creature letter in reverse video) and a projectile head show through, as they
//   show with no map, and every other pixel is the plate's; MAP_PIERCE says the same. Shaken, the rows and columns
//   the shake moves are the plate's too.
// - A context loss and restore keeps the map: the rebuilt sink re-uploads the last plate, the one uploaded before
//   the loss or while lost. An upload without a plate draws no map (upload's map defaults to none, as
//   tests/gl/sink.browser.test.ts's sweep has it), and a layout change shows none until the next upload.
// A mismatch writes both buffers as PNGs to tests/.out/.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCellBuffer, createOverlayBuffer, Flag, writeCell, writeOverlayCell, type ReadonlyU8 } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { placeLayout, solveLayout, type Layout } from '../../src/core/layout/solve.ts';
import { createMirrorScratch, renderMirror } from '../../src/core/render/frag-mirror.ts';
import { buildAtlas, CELL_H, CELL_W, PAL_W, PaletteRow } from '../../src/core/render/gpu-layout.ts';
import { mapPierces } from '../../src/core/render/map-pierce.ts';
import { MAP_MAX, MAP_ROWS_MAX } from '../../src/core/render/map-plate.ts';
import { runReplay } from '../../src/core/replay/run.ts';
import type { Session } from '../../src/core/session.ts';
import type { RenderShot } from '../../src/web/gl/renderer.ts';
import { level, replay } from '../determinism/shared.ts';
import { createRig, pixelMismatch, testPalette, type GlRig } from './util.ts';

const ATLAS = buildAtlas();
const PALETTE = testPalette();
const LEVEL = level('typesetter-test');
const g = (ch: string): number => ch.charCodeAt(0) - 0x20;
const scratch = createMirrorScratch();

/** A map's plate as the sink takes it: size × size font px, row-major, 0 black or a palette entry + 1 (size 0: none). */
interface Plate {
  readonly px: ReadonlyU8;
  readonly size: number;
}

/** Layers, a plate and a layout to draw. */
interface Frame {
  readonly L: Layout;
  readonly scene: ReadonlyU8;
  readonly overlay: ReadonlyU8;
  readonly map: Plate;
}

let rig: GlRig;
beforeAll(() => {
  rig = createRig(PALETTE);
});
afterAll(() => rig.renderer.dispose());

const shot = (panPx: number, palRow: number, border: boolean, shakeX = 0, shakeY = 0): RenderShot => ({ panPx, shakeX, shakeY, palRow, border });

/** The mirror's pixels for `f` drawn with `s`: with its map, or (withMap false) with none. */
function mirrorOf(f: Frame, s: RenderShot, withMap = true): Uint8Array {
  const out = new Uint8Array(f.L.devW * f.L.devH * 4);
  const input = { grid: f.L, devW: f.L.devW, devH: f.L.devH, scene: f.scene, overlay: f.overlay, atlas: ATLAS, palette: PALETTE, paletteRow: s.palRow, panPx: s.panPx, shakeX: s.shakeX, shakeY: s.shakeY, border: s.border };
  renderMirror(withMap ? { ...input, map: f.map } : input, out, scratch);
  return out;
}

/** The sink's pixels for the frame `r` last uploaded, drawn with `s` (renderAndRead). */
function shaderOf(r: GlRig, L: Layout, s: RenderShot): Uint8Array {
  const out = new Uint8Array(L.devW * L.devH * 4).fill(0x5a);
  expect(r.renderer.renderAndRead(s, out), 'renderAndRead').toBe(true);
  return out;
}

/** The device pixels where `a` and `b` differ, [x, y]. */
function differing(L: Layout, a: Uint8Array, b: Uint8Array): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < L.devW * L.devH; i++) {
    const o = i * 4;
    if (a[o] !== b[o] || a[o + 1] !== b[o + 1] || a[o + 2] !== b[o + 2] || a[o + 3] !== b[o + 3]) out.push([i % L.devW, Math.floor(i / L.devW)]);
  }
  return out;
}

/** The square a plate of `size` font px covers on `L`: device px [x0, x1) × [y0, y1), flush with the grid's lower right. */
function squareOf(L: Layout, size: number): { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number } {
  const x1 = L.marginX + L.cols * L.cellW;
  const y1 = L.marginY + L.rows * L.cellH;
  return { x0: x1 - size * L.s, y0: y1 - size * L.s, x1, y1 };
}

/** The grid of `base` letterboxed by margins (mx, my); `extra` px more on the right and bottom. */
const withMargin = (base: Layout, mx: number, my: number, extra: number): Layout => placeLayout(base, base.cols * base.cellW + 2 * mx + extra, base.rows * base.cellH + 2 * my + extra);

// 50 × 26 at 2× and 3× (tests/gl/sink.browser.test.ts's portrait grids) and the shortest grid with a map, 113 × 9.
const GRIDS: readonly Layout[] = [solveLayout({ devW: 600, devH: 624 }), solveLayout({ devW: 900, devH: 936 }), solveLayout({ devW: 1366, devH: 216 })];
const MARGINS = [
  ['even', 2, 4, 0],
  ['odd', 3, 5, 1],
] as const;
/**
 * The pen's crowd on the map (crowd-alert, in the corridor's opening above the crowd room), mid-turn (turn-sweep),
 * and a projectile head in the map's square: a gunner's shell over the 7-row map (warn-at-tick-100) and over the
 * 3-row map (weapon-switch).
 */
const FRAMES = [
  ['crowd-alert', 930],
  ['turn-sweep', 100],
  ['warn-at-tick-100', 163],
  ['weapon-switch', 60],
] as const;

/** The scene cells under the map's square of `s`'s current frame that show through it (render/map-pierce.ts), at its stored columns. */
function piercing(s: Session): number {
  const { c0, r0, h } = s.map.rect;
  const cells = s.frame('cells');
  const stride = cells.meta.cols + 2;
  let n = 0;
  for (let r = r0; h > 0 && r < r0 + h; r++) {
    for (let c = c0; c < c0 + 2 * h; c++) {
      const o = (r * stride + c + 1) * 4;
      if (mapPierces(cells.gpu[o + 2] ?? 0, cells.gpu[o + 3] ?? 0)) n++;
    }
  }
  return n;
}

describe('Session frames: the shader equals the mirror with the map', () => {
  it('the grids: 50 × 26 at 2× and 3× with a 7-row map (84 font px), 113 × 9 at 2× with a 3-row map (36 font px)', () => {
    const s = runReplay(replay('turn-sweep'), LEVEL, { to: 100 }).session;
    const got = GRIDS.map((L) => {
      s.setLayout(L);
      return [L.cols, L.rows, L.s, s.map.rect.h, s.map.plate.size];
    });
    expect(got).toEqual([
      [50, 26, 2, 7, 84],
      [50, 26, 3, 7, 84],
      [113, 9, 2, 3, 36],
    ]);
  });

  it('a projectile head lies under the map: warn-at-tick-100@163 on 50 × 26, weapon-switch@60 on 113 × 9', () => {
    const at = (name: string, tick: number, L: Layout): number => {
      const s = runReplay(replay(name), LEVEL, { to: tick }).session;
      s.setLayout(L);
      return piercing(s);
    };
    expect(at('warn-at-tick-100', 163, GRIDS[0]!)).toBeGreaterThan(0);
    expect(at('warn-at-tick-100', 163, GRIDS[1]!)).toBeGreaterThan(0);
    expect(at('weapon-switch', 60, GRIDS[2]!)).toBeGreaterThan(0);
  });

  for (const grid of GRIDS) {
    for (const [name, tick] of FRAMES) {
      it(`${name}@${tick} on ${grid.cols} × ${grid.rows} at ${grid.s}×: even and odd margins × pans 0, 1 and ${grid.cellW - 1} × colour and mono × the border off and on`, async () => {
        const session = runReplay(replay(name), LEVEL, { to: tick }).session;
        const failures: string[] = [];
        let shots = 0;
        for (const [parity, mx, my, extra] of MARGINS) {
          const L = withMargin(grid, mx, my, extra);
          session.setLayout(L);
          const cells = session.frame('cells');
          const plate = session.map.plate;
          expect(plate.size, 'a map row is a cell high').toBe(CELL_H * session.map.rect.h);
          expect(plate.size).toBeGreaterThan(0);
          expect(plate.px.length, "the plate's own array: the largest plate's bytes").toBe(MAP_MAX * MAP_MAX);
          const f: Frame = { L, scene: cells.gpu, overlay: session.overlay.gpu, map: plate };
          rig.renderer.setLayout(L);
          rig.renderer.upload(f.scene, f.overlay, f.map);
          // The map is drawn, and only in its square.
          const sq = squareOf(L, plate.size);
          const drawn = differing(L, mirrorOf(f, shot(0, PaletteRow.color, false), false), mirrorOf(f, shot(0, PaletteRow.color, false)));
          expect(drawn.length, `${parity} margins: the map draws pixels`).toBeGreaterThan(0);
          expect(
            drawn.filter(([x, y]) => x < sq.x0 || y < sq.y0 || x >= sq.x1 || y >= sq.y1),
            `${parity} margins: only in its square`,
          ).toEqual([]);
          for (const panPx of [0, 1, L.cellW - 1]) {
            for (const palRow of [PaletteRow.color, PaletteRow.mono]) {
              for (const border of [false, true]) {
                const s = shot(panPx, palRow, border);
                const m = await pixelMismatch(`map-${name}-t${tick}-${L.cols}x${L.rows}-s${L.s}-${parity}-pan${panPx}-row${palRow}-${border ? 'on' : 'off'}`, L.devW, L.devH, mirrorOf(f, s), shaderOf(rig, L, s));
                shots++;
                if (m !== null) failures.push(m);
              }
            }
          }
        }
        expect(failures, failures.join('\n')).toEqual([]);
        expect(shots).toBe(MARGINS.length * 3 * 2 * 2);
      });
    }
  }
});

describe('the composite: a plate over every scene role and flag set', () => {
  // The largest map's square is the whole grid: 2·MAP_ROWS_MAX × MAP_ROWS_MAX cells at 2×, a plate of MAP_MAX font px.
  const COLS = 2 * MAP_ROWS_MAX;
  const ROWS = MAP_ROWS_MAX;
  const S = 2;
  const L = { ...placeLayout(solveLayout({ devW: 1, devH: 1 }), COLS * CELL_W * S, ROWS * CELL_H * S), s: S, cellW: CELL_W * S, cellH: CELL_H * S, cols: COLS, rows: ROWS, marginX: 0, marginY: 0 } satisfies Layout;
  /** Every value: black (0) on a lattice through every cell, a palette entry + 1 at every other pixel, each entry somewhere. */
  const plate: Plate = (() => {
    const px = new Uint8Array(MAP_MAX * MAP_MAX);
    for (let t = 0; t < MAP_MAX; t++) for (let u = 0; u < MAP_MAX; u++) px[t * MAP_MAX + u] = (u + t) % 4 === 0 ? 0 : 1 + ((u * 7 + t * 13) % PAL_W);
    return { px, size: MAP_MAX };
  })();
  /** Half `h` of the combinations: cell i < 256 holds scene role 16h + (i >> 4) with flags i & 15; the rest are empty. */
  const comboOf = (h: number, i: number): { readonly role: number; readonly flags: number } => (i < 256 ? { role: 16 * h + (i >> 4), flags: i & 15 } : { role: Role.empty, flags: 0 });
  /** Half h's scene, `s` in fg 5 in every cell with its combination, under an overlay texel each (weapon art `o` in fg 60), and the plate. */
  function comboFrame(h: number): Frame {
    const scene = createCellBuffer({ cols: COLS, rows: ROWS });
    const overlay = createOverlayBuffer(COLS, ROWS);
    for (let i = 0; i < COLS * ROWS; i++) {
      const { role, flags } = comboOf(h, i);
      writeCell(scene, i % COLS, Math.floor(i / COLS), g('s'), 5, role, flags);
      writeOverlayCell(overlay, i % COLS, Math.floor(i / COLS), g('o'), 60, Role.weapon, Flag.overlay);
    }
    return { L, scene: scene.gpu, overlay: overlay.gpu, map: plate };
  }
  /** What shows through the map, as the request's corner reads: a hitscan warning (a creature letter in reverse video) and a projectile head. */
  const showsThrough = (role: number, flags: number): boolean => (role === Role.creatureLetter && (flags & Flag.reverse) !== 0) || role === Role.projectileHead;

  it('the grid is the square of the largest plate', () => {
    expect([L.devW, L.devH]).toEqual([MAP_MAX * S, MAP_MAX * S]);
    expect(COLS * ROWS).toBeGreaterThanOrEqual(256);
  });

  it('MAP_PIERCE says the same over every scene role 0-31 and flag set 0-15', () => {
    const differ: string[] = [];
    for (let role = 0; role < 32; role++) for (let flags = 0; flags < 16; flags++) if (mapPierces(role, flags) !== showsThrough(role, flags)) differ.push(`role ${role} flags ${flags}`);
    expect(differ).toEqual([]);
  });

  for (const h of [0, 1]) {
    for (const palRow of [PaletteRow.color, PaletteRow.mono]) {
      it(`scene roles ${16 * h}-${16 * h + 15} × flags 0-15, ${palRow === PaletteRow.color ? 'colour' : 'mono'}: only a warning and a projectile head show through, and every other pixel is the plate's`, async () => {
        const f = comboFrame(h);
        const s = shot(0, palRow, false);
        rig.renderer.setLayout(L);
        rig.renderer.upload(f.scene, f.overlay);
        const bare = shaderOf(rig, L, s);
        rig.renderer.upload(f.scene, f.overlay, f.map);
        const drawn = shaderOf(rig, L, s);
        expect(await pixelMismatch(`map-composite-roles${16 * h}-row${palRow}`, L.devW, L.devH, mirrorOf(f, s), drawn)).toBeNull();
        // The rule from the plate and the frame drawn with no map alone: a cell that shows through is as it is with no map, every other pixel the plate's.
        const want = new Uint8Array(drawn.length);
        for (let y = 0; y < L.devH; y++) {
          for (let x = 0; x < L.devW; x++) {
            const o = (y * L.devW + x) * 4;
            const { role, flags } = comboOf(h, Math.floor(y / L.cellH) * COLS + Math.floor(x / L.cellW));
            if (showsThrough(role, flags)) {
              want.set(bare.subarray(o, o + 4), o);
              continue;
            }
            const v = plate.px[Math.floor(y / S) * MAP_MAX + Math.floor(x / S)] ?? 0;
            const p = (palRow * PAL_W + v - 1) * 4;
            want[o] = v === 0 ? 0 : (PALETTE[p] ?? 0);
            want[o + 1] = v === 0 ? 0 : (PALETTE[p + 1] ?? 0);
            want[o + 2] = v === 0 ? 0 : (PALETTE[p + 2] ?? 0);
            want[o + 3] = 255;
          }
        }
        expect(await pixelMismatch(`map-composite-rule-roles${16 * h}-row${palRow}`, L.devW, L.devH, want, drawn)).toBeNull();
        let through = 0;
        for (let i = 0; i < COLS * ROWS; i++) if (showsThrough(comboOf(h, i).role, comboOf(h, i).flags)) through++;
        expect(through, 'the cells that show through: 8 warnings (the reverse bit with every other flag set) and 16 heads').toBe(h === 0 ? 24 : 0);
      });
    }
  }

  it('shaken, the rows and columns the shake moves under the map are the plate’s too: the shader equals the mirror', async () => {
    const f = comboFrame(0);
    rig.renderer.setLayout(L);
    rig.renderer.upload(f.scene, f.overlay, f.map);
    const failures: string[] = [];
    for (const [sx, sy] of [
      [5, L.cellH],
      [-7, -L.cellH],
      [3, 13],
      [100, -500],
    ] as const) {
      const s = shot(L.cellW - 1, PaletteRow.color, true, sx, sy);
      const m = await pixelMismatch(`map-composite-shake${sx},${sy}`, L.devW, L.devH, mirrorOf(f, s), shaderOf(rig, L, s));
      if (m !== null) failures.push(m);
    }
    expect(failures, failures.join('\n')).toEqual([]);
  });
});

describe('a context loss and restore keeps the map', () => {
  /** Resolves in the task after `type` fires: restoreContext is allowed only once the loss dispatch is done. */
  const after = (target: EventTarget, type: string): Promise<void> => new Promise((resolve) => target.addEventListener(type, () => setTimeout(resolve, 0), { once: true }));
  /** A Session frame on 50 × 26 at 2× with odd margins: its layers and its plate, copied. */
  function frameAt(name: string, tick: number): Frame {
    const s = runReplay(replay(name), LEVEL, { to: tick }).session;
    const L = withMargin(GRIDS[0]!, 3, 5, 1);
    s.setLayout(L);
    return { L, scene: s.frame('cells').gpu.slice(), overlay: s.overlay.gpu.slice(), map: { px: s.map.plate.px.slice(), size: s.map.plate.size } };
  }

  it('the rebuilt sink draws the last plate uploaded: the one before the loss, then one uploaded while lost', async () => {
    const a = frameAt('crowd-alert', 930);
    const b = frameAt('door-use', 205);
    const r = createRig(PALETTE);
    const cycle = async (whileLost: (() => void) | null): Promise<void> => {
      const lost = after(r.canvas, 'webglcontextlost');
      r.renderer.debugContext('lose');
      await lost;
      expect(r.renderer.isLost()).toBe(true);
      whileLost?.();
      const restored = after(r.canvas, 'webglcontextrestored');
      r.renderer.debugContext('restore');
      await restored;
      expect(r.renderer.isLost()).toBe(false);
    };
    try {
      const s = shot(0, PaletteRow.color, false);
      r.renderer.setLayout(a.L);
      r.renderer.upload(a.scene, a.overlay, a.map);
      expect(await pixelMismatch('map-restore-before', a.L.devW, a.L.devH, mirrorOf(a, s), shaderOf(r, a.L, s))).toBeNull();
      await cycle(null);
      const kept = shaderOf(r, a.L, s);
      expect(await pixelMismatch('map-restore-kept', a.L.devW, a.L.devH, mirrorOf(a, s), kept)).toBeNull();
      expect(differing(a.L, mirrorOf(a, s, false), kept).length, 'the restored frame holds the map').toBeGreaterThan(0);
      await cycle(() => r.renderer.upload(b.scene, b.overlay, b.map));
      const latest = shaderOf(r, b.L, s);
      expect(await pixelMismatch('map-restore-uploaded-while-lost', b.L.devW, b.L.devH, mirrorOf(b, s), latest)).toBeNull();
      expect(differing(b.L, mirrorOf(b, s, false), latest).length, 'the restored frame holds the map uploaded while lost').toBeGreaterThan(0);
      expect(differing(b.L, mirrorOf(a, s), latest).length, 'not the one before').toBeGreaterThan(0);
      expect(r.events).toEqual(['lost', 'restored', 'lost', 'restored']);
    } finally {
      r.renderer.dispose();
    }
  });

  it('an upload without a plate draws no map after one with it, and a layout change shows none until the next upload', async () => {
    const a = frameAt('crowd-alert', 930);
    const s = shot(0, PaletteRow.color, false);
    rig.renderer.setLayout(a.L);
    rig.renderer.upload(a.scene, a.overlay, a.map);
    expect(differing(a.L, mirrorOf(a, s, false), shaderOf(rig, a.L, s)).length, 'with it').toBeGreaterThan(0);
    rig.renderer.upload(a.scene, a.overlay);
    expect(await pixelMismatch('map-upload-none', a.L.devW, a.L.devH, mirrorOf(a, s, false), shaderOf(rig, a.L, s))).toBeNull();
    rig.renderer.upload(a.scene, a.overlay, a.map);
    rig.renderer.setLayout(a.L);
    const empty: Frame = { L: a.L, scene: createCellBuffer({ cols: a.L.cols, rows: a.L.rows }).gpu, overlay: createOverlayBuffer(a.L.cols, a.L.rows).gpu, map: { px: new Uint8Array(0), size: 0 } };
    expect(await pixelMismatch('map-after-layout', a.L.devW, a.L.devH, mirrorOf(empty, s), shaderOf(rig, a.L, s))).toBeNull();
  });
});
