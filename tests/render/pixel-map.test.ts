// Pixel → cell mapping (plan: "WebGL2 sink", task 0.7). gl/shader.ts is written
// line by line from render/pixel-map.ts; render/frag-mirror.ts is built on it.

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Flag, isActorRole, Role, ROLE_COUNT } from '../../src/core/cells/roles.ts';
import { solveLayout } from '../../src/core/layout/solve.ts';
import {
  EXPOSED,
  LETTERBOX,
  createPixelHit,
  mapOverlayPixel,
  mapScenePixel,
  overlayWins,
  panPxFor,
  sceneOffsetX,
  sceneOffsetY,
  type PixelGrid,
} from '../../src/core/render/pixel-map.ts';

/** A small grid at scale s with the given margins. */
const grid = (s: number, cols: number, rows: number, marginX = 0, marginY = 0): PixelGrid => ({ cols, rows, cellW: 6 * s, cellH: 12 * s, marginX, marginY });

/** Scene texel index (row·(cols+2) + col) of a stored column index and row. */
const texel = (g: PixelGrid, storedCol: number, row: number): number => row * (g.cols + 2) + storedCol;

const hit = createPixelHit();
const scene = (g: PixelGrid, offX: number, offY: number, x: number, y: number): number => {
  mapScenePixel(g, offX, offY, x, y, hit);
  return hit.cell;
};

describe('panPxFor(frac, cellWpx)', () => {
  it('is 0 at frac = 0 and at most cellWpx − 1, non-decreasing in frac', () => {
    for (const s of [1, 2, 3, 4]) {
      const w = 6 * s;
      expect(panPxFor(0, w)).toBe(0);
      let prev = 0;
      for (let frac = 0; frac < 256; frac++) {
        const p = panPxFor(frac, w);
        expect(Number.isInteger(p)).toBe(true);
        expect(p).toBeGreaterThanOrEqual(prev);
        expect(p).toBeLessThanOrEqual(w - 1);
        prev = p;
      }
      expect(prev).toBe(w - 1);
    }
  });

  it('rounds (frac·cellWpx + 128) >> 8 below the clamp', () => {
    expect(panPxFor(128, 12)).toBe(6);
    expect(panPxFor(11, 12)).toBe(1); // (132 + 128) >> 8
    expect(panPxFor(10, 12)).toBe(0); // (120 + 128) >> 8
  });

  it('is the only pan formula: src/web calls it and nothing else computes frac·cellW', () => {
    const root = fileURLToPath(new URL('../../src', import.meta.url));
    const files: string[] = [];
    const walk = (d: string): void => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.ts')) files.push(p);
      }
    };
    walk(root);
    const offenders = files.filter((f) => !f.endsWith('pixel-map.ts') && /frac\s*\*\s*cellW|cellW\w*\s*\*\s*\w*frac/i.test(readFileSync(f, 'utf8')));
    expect(offenders.map((f) => relative(root, f))).toEqual([]);
    const renderer = readFileSync(join(root, 'web/gl/renderer.ts'), 'utf8');
    expect(renderer).toMatch(/import\s*\{[^}]*\bpanPxFor\b[^}]*\}\s*from\s*'[./]+core\/render\/pixel-map\.ts'/);
  });
});

describe('scene mapping and the spare columns', () => {
  it('with panPx = 0, pixel (6s·c, 0) maps to scene cell c + 1 (logical column c)', () => {
    for (const s of [1, 2, 3]) {
      const g = grid(s, 8, 3);
      for (let c = 0; c < g.cols; c++) expect(scene(g, 0, 0, 6 * s * c, 0)).toBe(texel(g, c + 1, 0));
    }
  });

  it('margins shift the grid: pixel (marginX + 6s·c, marginY + 12s·r) maps to (c + 1, r)', () => {
    const g = grid(2, 5, 4, 7, 3);
    for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) expect(scene(g, 0, 0, 7 + 12 * c, 3 + 24 * r)).toBe(texel(g, c + 1, r));
  });

  // Deviation from the plan bullet ("with panPx = 6s − 1, the leftmost visible
  // pixel reads spare column 0"): frac is colLeft256 & 255, the bearing of the
  // left screen edge past col0, so the pan adds (the shader's p + uPanPx) and
  // turning right slides the view left. With panPx = 6s − 1 the leftmost pixel
  // still reads logical column 0 and the rightmost reads spare column cols. Spare
  // column −1 is reached by a negative offset (shake), tested here too.
  it('with panPx = 6s − 1, the rightmost visible pixel reads spare column cols (index cols + 1)', () => {
    for (const s of [1, 2, 3]) {
      const g = grid(s, 8, 3, 5, 0);
      const pan = 6 * s - 1;
      const right = g.marginX + g.cols * g.cellW - 1;
      expect(scene(g, pan, 0, right, 0)).toBe(texel(g, g.cols + 1, 0));
      expect(scene(g, pan, 0, g.marginX, 0)).toBe(texel(g, 1, 0));
      expect(hit.gx).toBe(5); // the last font column of logical column 0
    }
  });

  it('with an offset of −(6s − 1), the leftmost visible pixel reads spare column −1 (index 0)', () => {
    for (const s of [1, 2, 3]) {
      const g = grid(s, 8, 3, 2, 0);
      expect(scene(g, -(6 * s - 1), 0, g.marginX, 0)).toBe(texel(g, 0, 0));
      expect(hit.px).toBe(1); // the spare's last device pixel column
      expect(hit.gx).toBe(Math.floor(1 / s));
    }
  });

  it('turning is continuous: the content read at each pixel never moves backwards and steps ≤ 1 px', () => {
    const s = 2;
    const w = 6 * s;
    const g = grid(s, 6, 1);
    // Content position at pixel x: (col0 + stored − 1)·cellW + the pixel inside the cell.
    const pos = (col0: number, frac: number, x: number): number => {
      mapScenePixel(g, sceneOffsetX(panPxFor(frac, w), 0, w), 0, x, 0, hit);
      return (col0 + (hit.cell % (g.cols + 2)) - 1) * w + hit.px;
    };
    for (const x of [0, 5, 11, 12, 40, 71]) {
      let prev = pos(10, 0, x);
      for (let k = 1; k < 3 * 256; k++) {
        const p = pos(10 + (k >> 8), k & 255, x);
        expect(p - prev).toBeGreaterThanOrEqual(0);
        expect(p - prev).toBeLessThanOrEqual(1);
        prev = p;
      }
    }
  });

  it('font pixel coordinates divide the in-cell device pixel by s', () => {
    const g = grid(3, 4, 2);
    mapScenePixel(g, 0, 0, 18 + 17, 36 + 35, hit);
    expect(hit.cell).toBe(texel(g, 2, 1));
    expect({ gx: hit.gx, gy: hit.gy, px: hit.px, py: hit.py }).toEqual({ gx: 5, gy: 11, px: 17, py: 35 });
  });
});

describe('letterbox', () => {
  it('pixels in the margins return −1 for both layers', () => {
    const L = solveLayout({ devW: 1366, devH: 768 }); // marginX 5, marginY 0
    const g: PixelGrid = L;
    const right = L.marginX + L.cols * L.cellW;
    const bottom = L.marginY + L.rows * L.cellH;
    expect(LETTERBOX).toBe(-1);
    for (const [x, y] of [[0, 0], [L.marginX - 1, 100], [right, 0], [L.devW - 1, L.devH - 1]] as const) {
      expect(scene(g, 3, 0, x, y), `${x},${y}`).toBe(LETTERBOX);
      mapOverlayPixel(g, x, y, hit);
      expect(hit.cell).toBe(LETTERBOX);
    }
    const tall = grid(1, 4, 2, 3, 4);
    for (const [x, y] of [[3, 3], [3, 4 + 24], [2, 4], [3 + 24, 4]] as const) expect(scene(tall, 0, 0, x, y), `${x},${y}`).toBe(LETTERBOX);
    expect(scene(tall, 0, 0, 3, 4)).toBe(texel(tall, 1, 0));
    expect(bottom).toBeLessThanOrEqual(L.devH);
  });
});

describe('overlay layer', () => {
  it('overlay cells are unpanned and unshaken: (x, y) → (floor(x/cellW), floor(y/cellH)), stride cols', () => {
    const g = grid(2, 7, 3, 4, 2);
    for (const [x, y] of [[4, 2], [4 + 11, 2 + 23], [4 + 12, 2], [4 + 7 * 12 - 1, 2 + 3 * 24 - 1]] as const) {
      mapOverlayPixel(g, x, y, hit);
      expect(hit.cell).toBe(Math.floor((y - 2) / 24) * g.cols + Math.floor((x - 4) / 12));
      expect({ px: hit.px, py: hit.py }).toEqual({ px: (x - 4) % 12, py: (y - 2) % 24 });
    }
  });

  it('a pan or shake that moves the scene leaves the overlay where it was', () => {
    const g = grid(2, 7, 3, 4, 2);
    const x = 4 + 1;
    expect(scene(g, 0, 0, x, 2)).toBe(texel(g, 1, 0));
    expect(scene(g, 11, 12, x, 2)).toBe(texel(g, 2, 0)); // panned by 11 px, shaken half a row
    mapOverlayPixel(g, x, 2, hit);
    expect(hit.cell).toBe(0);
  });
});

// The one exception (the aim mark over a creature body) and every combination: tests/cells/composite.test.ts.
describe('composite (R5a)', () => {
  it('the overlay wins unless the scene cell is an actor (priority 1–7)', () => {
    for (let role = 0; role < ROLE_COUNT; role++) {
      const flags = isActorRole(role) ? Flag.actor : 0;
      expect(overlayWins(flags, role, Role.weapon), `scene role ${role}`).toBe(!isActorRole(role));
    }
    for (const r of [Role.creatureLetter, Role.creatureBody, Role.projectileHead, Role.projectileTrail, Role.pickup, Role.marker]) expect(isActorRole(r)).toBe(true);
    for (const r of [Role.outline, Role.debris, Role.splatter, Role.architecture, Role.door, Role.empty]) expect(isActorRole(r)).toBe(false);
  });

  it('an empty overlay texel is transparent, even over an empty scene cell', () => {
    expect(overlayWins(0, Role.empty, Role.empty)).toBe(false);
    expect(overlayWins(Flag.actor, Role.creatureBody, Role.empty)).toBe(false);
  });

  it('only the actor flag decides, not other flag bits', () => {
    expect(overlayWins(Flag.reverse | Flag.debug, Role.architecture, Role.weapon)).toBe(true);
    expect(overlayWins(Flag.reverse | Flag.actor, Role.creatureLetter, Role.weapon)).toBe(false);
  });
});

describe('shake and bob clamp, black edges', () => {
  it('clamps |panPx + shakeX| < cellW and |shakeY| ≤ cellH', () => {
    for (const w of [6, 12, 18]) {
      for (const pan of [0, 1, w - 1]) {
        for (const sx of [-100, -w, -1, 0, 1, w, 100]) {
          const o = sceneOffsetX(pan, sx, w);
          expect(Math.abs(o)).toBeLessThan(w);
          if (Math.abs(pan + sx) < w) expect(o).toBe(pan + sx);
        }
      }
      const h = 2 * w;
      expect([-1000, -h - 1, -h, 0, h, h + 1, 1000].map((y) => sceneOffsetY(y, h))).toEqual([-h, -h, -h, 0, h, h, h]);
    }
  });

  it('every clamped horizontal offset stays inside the spare columns: no column is ever exposed', () => {
    const g = grid(2, 5, 2);
    for (let o = -(g.cellW - 1); o <= g.cellW - 1; o++) {
      for (let x = 0; x < g.cols * g.cellW; x++) {
        const cell = scene(g, o, 0, x, 0);
        expect(cell).toBeGreaterThanOrEqual(0);
        expect(cell % (g.cols + 2)).toBeLessThanOrEqual(g.cols + 1);
      }
    }
  });

  it('a vertical shake exposes edge rows beyond the texture, which are black (EXPOSED)', () => {
    const g = grid(1, 4, 3, 0, 0);
    const down = sceneOffsetY(100, g.cellH); // = cellH: the view moves up one row
    expect(scene(g, 0, down, 0, 0)).toBe(texel(g, 1, 1));
    expect(scene(g, 0, down, 0, 2 * g.cellH - 1)).toBe(texel(g, 1, 2));
    expect(scene(g, 0, down, 0, 2 * g.cellH)).toBe(EXPOSED);
    expect(scene(g, 0, down, 0, 3 * g.cellH - 1)).toBe(EXPOSED);
    const up = sceneOffsetY(-3, g.cellH);
    expect(scene(g, 0, up, 0, 0)).toBe(EXPOSED);
    expect(scene(g, 0, up, 0, 2)).toBe(EXPOSED);
    expect(scene(g, 0, up, 0, 3)).toBe(texel(g, 1, 0));
    expect(EXPOSED).not.toBe(LETTERBOX);
  });
});
