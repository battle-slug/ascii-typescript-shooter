// Node pixel goldens for render/frag-mirror.ts (task 0.7): unit-level
// characterizations of the fragment shader's TS mirror, outside the Session.
// From task 1.11 the real shader is checked against this mirror byte for byte.
// Each dump is reviewed by eye; accept a reviewed change with `npm run golden:accept`.
// The cases draw with the frame border off, except the three `-border` cases:
// the same frames with it on (R15's margins on a player hit), its rule in
// tests/render/frame-border.test.ts.
//
// The map in the view's lower-right corner (render/map-plate.ts, at the user's
// request, before Stage 2; MirrorInput.map, the shader's mapPlate block): one
// golden, tests/golden/render/map.pixels.txt, an 8 x 4 grid under a 3-row map
// (6 x 3 cells at the lower right) at 2x and then 3x. Its 36-px plate holds a
// mark of every kind, hand-placed in map-plate.ts's bitmaps and colours: the
// rim, walls, a shut door's block, a shut locked door (its bars and its key's
// sign), health, ammo, armor, the three keys, a gunner's and a spitter's dot
// and the arrowhead. In the square a hitscan warning and a projectile head show
// through; a creature body, a pickup and weapon art there are covered. And its
// rule: the plate in the frame's palette row, black as the ground (the band's
// colour while the border shows), every scene role and flag set but those two
// covered, and nothing changed outside the square or with no plate.

import { describe, expect, it } from 'vitest';
import { createCellBuffer, createOverlayBuffer, Flag, FLAGS, ROLE, TEXEL_BYTES, writeCell, writeOverlayCell, type CellBuffer, type OverlayBuffer } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { PickupKind } from '../../src/core/render/contracts.ts';
import { renderMirror, type MirrorInput } from '../../src/core/render/frag-mirror.ts';
import { ATLAS_INK, ATLAS_W, BORDER_FG, buildAtlas, CELL_H, CELL_W, PAL_W, PaletteRow, SIGNAL_WHITE } from '../../src/core/render/gpu-layout.ts';
import { MAP_CREATURE, MAP_DOOR, MAP_KEY, MAP_MAX, MAP_PICKUP, MAP_PLAYER, MAP_RIM, MAP_VALUES, MAP_WALL, mapRadius, MARK_BARS, MARK_ENEMY, MARK_PICKUP, MARK_PLAYER, type MapMark } from '../../src/core/render/map-plate.ts';
import { inBorder, panPxFor, type PixelGrid } from '../../src/core/render/pixel-map.ts';
import { paletteTexture } from '../../src/core/typeset/palette.ts';

const ATLAS = buildAtlas();
const PALETTE = paletteTexture();
const g = (ch: string): number => ch.charCodeAt(0) - 0x20;

interface Case {
  name: string;
  s: number;
  cols: number;
  rows: number;
  devW: number;
  devH: number;
  frac: number;
  shakeX: number;
  shakeY: number;
  scene: (b: CellBuffer) => void;
  overlay?: (o: OverlayBuffer) => void;
  /** The frame border shows: the letterbox and the grid's outer BORDER_FONT_PX font px take BORDER_FG where black. */
  border?: boolean;
  /** The map's plate over its square at the grid's lower right (MirrorInput.map). */
  map?: () => Plate;
}

/** A map's plate as the mirror takes it: size x size font px, row-major, 0 black or a palette entry + 1. */
interface Plate {
  readonly px: Uint8Array<ArrayBuffer>;
  readonly size: number;
}

/** A 4×2 scene: logical 'Ab#.' / 'x|yz', spares '<' and '>', 'b' reversed, shades 0..3. */
function sceneA(b: CellBuffer): void {
  const rows = ['<Ab#.>', '<x|yz>'];
  rows.forEach((line, r) => [...line].forEach((ch, i) => writeCell(b, i - 1, r, g(ch), (i + r) % 4, Role.architecture, ch === 'b' ? Flag.reverse : 0)));
}

const CASES: Case[] = [
  { name: 's1-pan0', s: 1, cols: 4, rows: 2, devW: 27, devH: 28, frac: 0, shakeX: 0, shakeY: 0, scene: sceneA },
  { name: 's1-pan3', s: 1, cols: 4, rows: 2, devW: 27, devH: 28, frac: 128, shakeX: 0, shakeY: 0, scene: sceneA },
  { name: 's1-shake', s: 1, cols: 4, rows: 2, devW: 24, devH: 24, frac: 0, shakeX: -100, shakeY: 20, scene: sceneA },
  {
    name: 's2-overlay',
    s: 2,
    cols: 3,
    rows: 1,
    devW: 36,
    devH: 24,
    frac: 0,
    shakeX: 0,
    shakeY: 0,
    scene: (b) => {
      writeCell(b, 0, 0, g('#'), 1, Role.architecture, 0);
      writeCell(b, 1, 0, g('E'), 3, Role.creatureLetter, Flag.actor);
      writeCell(b, 2, 0, g('+'), 2, Role.pickup, Flag.actor);
    },
    overlay: (o) => {
      writeOverlayCell(o, 0, 0, g('='), 0, Role.weapon, Flag.overlay);
      writeOverlayCell(o, 1, 0, g('='), 0, Role.weapon, Flag.overlay);
    },
  },
];
// The border on: the letterbox at odd margins and the band, rows the shake exposes, and weapon art in the band.
for (const name of ['s1-pan0', 's1-shake', 's2-overlay']) {
  const cs = CASES.find((c) => c.name === name);
  if (cs !== undefined) CASES.push({ ...cs, name: `${name}-border`, border: true });
}

/** The map case's scene cells that show through the map: a warning (a creature letter in reverse video) at (2, 2) and a projectile head at (7, 3). */
function sceneMap(b: CellBuffer): void {
  const rows = ['<#|.#.:#|>', '<:.#|.#.:>', '<#.:#|.#.>', '<|#.:#.|#>'];
  rows.forEach((line, r) => [...line].forEach((ch, i) => writeCell(b, i - 1, r, g(ch), 4 + ((i + r) % 3), Role.architecture, 0)));
  // Outside the square: a warning, drawn as ever.
  writeCell(b, 1, 2, g('M'), 29, Role.creatureLetter, Flag.reverse | Flag.actor);
  // In the square: a warning and a projectile head, which show through it; a creature body and a pickup, which it covers.
  writeCell(b, 2, 2, g('M'), 29, Role.creatureLetter, Flag.reverse | Flag.actor);
  writeCell(b, 7, 3, g('*'), 45, Role.projectileHead, Flag.actor);
  writeCell(b, 4, 2, g('#'), 29, Role.creatureBody, Flag.actor);
  writeCell(b, 6, 1, g('+'), 41, Role.pickup, Flag.actor);
}

/** Weapon art on the bottom row, outside the square and in it. */
function overlayMap(o: OverlayBuffer): void {
  for (const c of [0, 1, 3, 4]) writeOverlayCell(o, c, 3, g('='), 60, Role.weapon, Flag.overlay);
}

/** The map case's plate: 36 font px (CELL_H x 3 rows) in the largest plate's array, as Session.map's is; a mark of every kind, inside the disc. */
function mapFixture(): Plate {
  const size = 3 * CELL_H;
  const px = new Uint8Array(MAP_MAX * MAP_MAX);
  const c = size / 2;
  const r = mapRadius(size);
  const d2 = (u: number, t: number): number => (u + 0.5 - c) * (u + 0.5 - c) + (t + 0.5 - c) * (t + 0.5 - c);
  /** Value v at (u, t) when its centre lies on the disc, as drawMap puts it. */
  const put = (u: number, t: number, v: number): void => {
    if (d2(u, t) <= r * r) px[t * size + u] = v;
  };
  const mark = (m: MapMark, u0: number, t0: number, v: number): void => {
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (m.ink[y * m.w + x] === 1) put(u0 + x, t0 + y, v);
  };
  // The rim: the ring of pixel centres just outside the disc.
  for (let t = 0; t < size; t++) for (let u = 0; u < size; u++) if (d2(u, t) > r * r && d2(u, t) <= (r + 1) * (r + 1)) px[t * size + u] = MAP_RIM;
  // A wall's line with a shut door's block in its gap, and a wall down the right.
  for (let u = 5; u <= 12; u++) put(u, 14, MAP_WALL);
  for (let u = 16; u <= 22; u++) put(u, 14, MAP_WALL);
  for (let t = 15; t <= 27; t++) put(29, t, MAP_WALL);
  for (let t = 13; t <= 15; t++) for (let u = 13; u <= 15; u++) put(u, t, MAP_DOOR);
  // The keys and health above; ammo, armor and key 2's shut locked door below; a dot each side of the arrowhead.
  mark(MARK_PICKUP[PickupKind.key1]!, 8, 8, MAP_KEY[0]!);
  mark(MARK_PICKUP[PickupKind.key2]!, 11, 8, MAP_KEY[1]!);
  mark(MARK_PICKUP[PickupKind.key3]!, 16, 8, MAP_KEY[2]!);
  mark(MARK_PICKUP[PickupKind.health]!, 21, 8, MAP_PICKUP);
  mark(MARK_PICKUP[PickupKind.ammo]!, 7, 21, MAP_PICKUP);
  mark(MARK_PICKUP[PickupKind.armor]!, 13, 21, MAP_PICKUP);
  mark(MARK_BARS[1]!, 19, 21, MAP_DOOR);
  mark(MARK_PICKUP[PickupKind.key2]!, 21, 21, MAP_KEY[1]!);
  mark(MARK_ENEMY, 9, 16, MAP_CREATURE[0]!);
  mark(MARK_ENEMY, 25, 16, MAP_CREATURE[1]!);
  mark(MARK_PLAYER, 16, 16, MAP_PLAYER);
  return { px, size };
}

/** The map case at 2x and at 3x (margins 3 and 2). */
const MAP_CASES: Case[] = [
  { name: 'map', s: 2, cols: 8, rows: 4, devW: 102, devH: 100, frac: 0, shakeX: 0, shakeY: 0, scene: sceneMap, overlay: overlayMap, map: mapFixture },
  { name: 'map', s: 3, cols: 8, rows: 4, devW: 150, devH: 148, frac: 0, shakeX: 0, shakeY: 0, scene: sceneMap, overlay: overlayMap, map: mapFixture },
];

function input(cs: Case): { f: MirrorInput; grid: PixelGrid } {
  const cellW = 6 * cs.s;
  const cellH = 12 * cs.s;
  const grid: PixelGrid = {
    cols: cs.cols,
    rows: cs.rows,
    cellW,
    cellH,
    marginX: Math.floor((cs.devW - cs.cols * cellW) / 2),
    marginY: Math.floor((cs.devH - cs.rows * cellH) / 2),
  };
  const b = createCellBuffer({ cols: cs.cols, rows: cs.rows, frac: cs.frac });
  cs.scene(b);
  const o = createOverlayBuffer(cs.cols, cs.rows);
  cs.overlay?.(o);
  const f: MirrorInput = {
    grid,
    devW: cs.devW,
    devH: cs.devH,
    scene: b.gpu,
    overlay: o.gpu,
    atlas: ATLAS,
    palette: PALETTE,
    paletteRow: PaletteRow.color,
    panPx: panPxFor(b.meta.frac, cellW),
    shakeX: cs.shakeX,
    shakeY: cs.shakeY,
    border: cs.border === true,
    ...(cs.map === undefined ? {} : { map: cs.map() }),
  };
  return { f, grid };
}

/** Text dump: a header, a colour legend ('.' is black), then one character per pixel. */
function dump(cs: Case, f: MirrorInput, px: Uint8Array): string {
  const legend = new Map<string, string>([['000000', '.']]);
  const KEYS = 'abcdefghijklmnopqrstuvwxyz';
  const rows: string[] = [];
  for (let y = 0; y < f.devH; y++) {
    let line = '';
    for (let x = 0; x < f.devW; x++) {
      const i = (y * f.devW + x) * 4;
      const hex = [px[i]!, px[i + 1]!, px[i + 2]!].map((v) => v.toString(16).padStart(2, '0')).join('');
      if (!legend.has(hex)) legend.set(hex, KEYS[legend.size - 1]!);
      line += legend.get(hex)!;
    }
    rows.push(line);
  }
  const g = f.grid;
  return [
    `pixel-dump=1 case=${cs.name} s=${cs.s} cols=${g.cols} rows=${g.rows} dev=${f.devW}x${f.devH} margin=${g.marginX},${g.marginY} frac=${cs.frac} panPx=${f.panPx} shake=${cs.shakeX},${cs.shakeY}${f.border ? ' border=1' : ''}${f.map === undefined ? '' : ` map=${f.map.size}`}`,
    ...[...legend].map(([hex, k]) => `${k}=#${hex}`),
    ...rows,
    '',
  ].join('\n');
}

describe('frag-mirror pixel goldens', () => {
  for (const cs of CASES) {
    it(`${cs.name} matches tests/golden/render/${cs.name}.pixels.txt`, async () => {
      const { f } = input(cs);
      const px = new Uint8Array(f.devW * f.devH * 4);
      renderMirror(f, px);
      await expect(dump(cs, f, px)).toMatchFileSnapshot(`../golden/render/${cs.name}.pixels.txt`);
    });
  }

  it('map at 2x and 3x matches tests/golden/render/map.pixels.txt', async () => {
    const dumps = MAP_CASES.map((cs) => {
      const { f } = input(cs);
      const px = new Uint8Array(f.devW * f.devH * 4);
      renderMirror(f, px);
      return dump(cs, f, px);
    });
    await expect(dumps.join('')).toMatchFileSnapshot('../golden/render/map.pixels.txt');
  });
});

describe('frag-mirror invariants', () => {
  it('a reverse-video cell fills with SIGNAL_WHITE and draws its glyph in fg (the warning cell)', () => {
    const fg = 29; // a creature shade
    const b = createCellBuffer({ cols: 1, rows: 1 });
    writeCell(b, 0, 0, g('M'), fg, Role.creatureLetter, Flag.reverse | Flag.actor);
    const grid: PixelGrid = { cols: 1, rows: 1, cellW: 6, cellH: 12, marginX: 0, marginY: 0 };
    const f: MirrorInput = { grid, devW: 6, devH: 12, scene: b.gpu, overlay: createOverlayBuffer(1, 1).gpu, atlas: ATLAS, palette: PALETTE, paletteRow: PaletteRow.color, panPx: 0, shakeX: 0, shakeY: 0, border: false };
    const px = new Uint8Array(6 * 12 * 4);
    renderMirror(f, px);
    const rgb = (fgi: number): number[] => [...PALETTE.subarray((PaletteRow.color * PAL_W + fgi) * 4, (PaletteRow.color * PAL_W + fgi) * 4 + 3)];
    let ink = 0;
    for (let y = 0; y < 12; y++) {
      for (let x = 0; x < 6; x++) {
        const isInk = ATLAS[y * ATLAS_W + g('M') * CELL_W + x] === ATLAS_INK;
        ink += isInk ? 1 : 0;
        expect([...px.subarray((y * 6 + x) * 4, (y * 6 + x) * 4 + 3)], `(${x}, ${y})`).toEqual(isInk ? rgb(fg) : rgb(SIGNAL_WHITE));
      }
    }
    expect(ink).toBeGreaterThan(0);
  });

  it('letterbox pixels are opaque black; every pixel is opaque', () => {
    const cs = CASES[0]!;
    const { f, grid } = input(cs);
    const px = new Uint8Array(f.devW * f.devH * 4);
    renderMirror(f, px);
    for (let y = 0; y < f.devH; y++) {
      for (let x = 0; x < f.devW; x++) {
        const i = (y * f.devW + x) * 4;
        expect(px[i + 3]).toBe(255);
        const inside = x >= grid.marginX && x < grid.marginX + grid.cols * grid.cellW && y >= grid.marginY && y < grid.marginY + grid.rows * grid.cellH;
        if (!inside) expect([px[i], px[i + 1], px[i + 2]]).toEqual([0, 0, 0]);
      }
    }
  });

  it('a scale-s frame is the scale-1 frame with every pixel blown up s×s', () => {
    const one = { ...CASES[0]!, devW: 24, devH: 24 };
    const three = { ...one, s: 3, devW: 72, devH: 72 };
    const a = input(one).f;
    const b = input(three).f;
    const pa = new Uint8Array(a.devW * a.devH * 4);
    const pb = new Uint8Array(b.devW * b.devH * 4);
    renderMirror(a, pa);
    renderMirror(b, pb);
    for (let y = 0; y < b.devH; y++) for (let x = 0; x < b.devW; x++) expect(pb[(y * b.devW + x) * 4]).toBe(pa[(Math.floor(y / 3) * a.devW + Math.floor(x / 3)) * 4]);
  });
});

describe('the map in the mirror (MirrorInput.map: the shader\'s mapPlate block)', () => {
  /** What shows through the map, as the request's corner reads: a hitscan warning (a creature letter in reverse video) and a projectile head. */
  const showsThrough = (role: number, flags: number): boolean => (role === Role.creatureLetter && (flags & Flag.reverse) !== 0) || role === Role.projectileHead;
  /** The RGB of plate value v in palette row `row`: black for 0, else entry v - 1. */
  const plateRgb = (row: number, v: number): string => (v === 0 ? '0,0,0' : [...PALETTE.subarray((row * PAL_W + v - 1) * 4, (row * PAL_W + v - 1) * 4 + 3)].join());
  const rgbAt = (px: Uint8Array, devW: number, x: number, y: number): string => [...px.subarray((y * devW + x) * 4, (y * devW + x) * 4 + 3)].join();
  /** f rendered: the mirror's pixels. */
  const render = (f: MirrorInput): Uint8Array => {
    const px = new Uint8Array(f.devW * f.devH * 4);
    renderMirror(f, px);
    return px;
  };
  /** f without its map. */
  const bare = (f: MirrorInput): MirrorInput => {
    const { map: _, ...rest } = f;
    return rest;
  };
  /** The scene texel's (role, flags) under device pixel (x, y) of an unpanned, unshaken frame. */
  const sceneAt = (f: MirrorInput, x: number, y: number): readonly [number, number] => {
    const gr = f.grid;
    const at = (Math.floor((y - gr.marginY) / gr.cellH) * (gr.cols + 2) + Math.floor((x - gr.marginX) / gr.cellW) + 1) * TEXEL_BYTES;
    return [f.scene[at + ROLE] ?? 0, f.scene[at + FLAGS] ?? 0];
  };
  /** Collects the pixels that break a rule: their count and the first few. */
  const misses = (): { n: number; first: string[]; add(what: string, got: string, want: string): void } => ({
    n: 0,
    first: [],
    add(what, got, want) {
      if (got === want) return;
      this.n++;
      if (this.first.length < 5) this.first.push(`${what}: ${got}, not ${want}`);
    },
  });

  it('the golden\'s plate holds every value a plate holds, and nothing in the band\'s inset', () => {
    const p = mapFixture();
    expect(new Set(p.px.subarray(0, p.size * p.size))).toEqual(new Set([0, ...MAP_VALUES]));
    let inset = 0;
    for (let t = 0; t < p.size; t++) for (let u = 0; u < p.size; u++) if (Math.min(u, t, p.size - 1 - u, p.size - 1 - t) < 3 && p.px[t * p.size + u] !== 0) inset++;
    expect(inset).toBe(0);
  });

  it('its square at the grid\'s lower right shows the plate, a font px as s x s device px in its value\'s colour in the frame\'s palette row and black as the ground; outside it, and on a warning or a projectile head, the frame is as with no map', () => {
    for (const cs of MAP_CASES) {
      for (const row of [PaletteRow.color, PaletteRow.mono]) {
        const f: MirrorInput = { ...input(cs).f, paletteRow: row };
        const plate = f.map!;
        const gr = f.grid;
        const withMap = render(f);
        const without = render(bare(f));
        const x1 = gr.marginX + gr.cols * gr.cellW;
        const y1 = gr.marginY + gr.rows * gr.cellH;
        const x0 = x1 - plate.size * cs.s;
        const y0 = y1 - plate.size * cs.s;
        const m = misses();
        let shown = 0;
        let through = 0;
        for (let y = 0; y < f.devH; y++) {
          for (let x = 0; x < f.devW; x++) {
            const what = `${cs.s}x row ${row} (${x}, ${y})`;
            const inSquare = x >= x0 && y >= y0 && x < x1 && y < y1;
            if (!inSquare || showsThrough(...sceneAt(f, x, y))) {
              if (inSquare) through++;
              m.add(what, rgbAt(withMap, f.devW, x, y), rgbAt(without, f.devW, x, y));
              continue;
            }
            shown++;
            m.add(what, rgbAt(withMap, f.devW, x, y), plateRgb(row, plate.px[Math.floor((y - y0) / cs.s) * plate.size + Math.floor((x - x0) / cs.s)] ?? 0));
          }
        }
        expect(m.first, `${m.n} pixels`).toEqual([]);
        // Two of the square's 18 cells show through: the warning and the head.
        expect([shown, through]).toEqual([16 * CELL_W * CELL_H * cs.s * cs.s, 2 * CELL_W * CELL_H * cs.s * cs.s]);
      }
    }
  });

  it('over every scene role 0-31 and flag set 0-15, each under weapon art: only a warning and a projectile head show through (render/map-pierce.ts MAP_PIERCE)', () => {
    // The largest plate over a 24 x 12 grid at 1x: its square is the whole grid. Black on a lattice, every entry + 1 elsewhere.
    const cols = 24;
    const rows = 12;
    const px = new Uint8Array(MAP_MAX * MAP_MAX);
    for (let t = 0; t < MAP_MAX; t++) for (let u = 0; u < MAP_MAX; u++) px[t * MAP_MAX + u] = (u + t) % 4 === 0 ? 0 : 1 + ((u * 7 + t * 13) % PAL_W);
    const grid: PixelGrid = { cols, rows, cellW: CELL_W, cellH: CELL_H, marginX: 0, marginY: 0 };
    const m = misses();
    let through = 0;
    for (const h of [0, 1]) {
      const b = createCellBuffer({ cols, rows });
      const o = createOverlayBuffer(cols, rows);
      const combo = (i: number): readonly [number, number] => (i < 256 ? [16 * h + (i >> 4), i & 15] : [Role.empty, 0]);
      for (let i = 0; i < cols * rows; i++) {
        writeCell(b, i % cols, Math.floor(i / cols), g('s'), 5, combo(i)[0], combo(i)[1]);
        writeOverlayCell(o, i % cols, Math.floor(i / cols), g('o'), 60, Role.weapon, Flag.overlay);
      }
      const f: MirrorInput = { grid, devW: cols * CELL_W, devH: rows * CELL_H, scene: b.gpu, overlay: o.gpu, atlas: ATLAS, palette: PALETTE, paletteRow: PaletteRow.color, panPx: 0, shakeX: 0, shakeY: 0, border: false, map: { px, size: MAP_MAX } };
      const withMap = render(f);
      const without = render(bare(f));
      for (let i = 0; i < cols * rows; i++) {
        const [role, flags] = combo(i);
        const pierced = showsThrough(role, flags);
        if (pierced) through++;
        for (let y = Math.floor(i / cols) * CELL_H; y < (Math.floor(i / cols) + 1) * CELL_H; y++) {
          for (let x = (i % cols) * CELL_W; x < ((i % cols) + 1) * CELL_W; x++) {
            m.add(`role ${role} flags ${flags} (${x}, ${y})`, rgbAt(withMap, f.devW, x, y), pierced ? rgbAt(without, f.devW, x, y) : plateRgb(PaletteRow.color, px[y * MAP_MAX + x] ?? 0));
          }
        }
      }
    }
    expect(m.first, `${m.n} pixels`).toEqual([]);
    expect(through, 'the reverse bit with each of 8 other flag sets on a creature letter, and a projectile head with all 16').toBe(24);
  });

  it('with the border on, its black pixels in the band take BORDER_FG, as the frame\'s other black pixels there do; the plate\'s ink keeps its colour', () => {
    for (const cs of MAP_CASES) {
      const off = input(cs).f;
      const on: MirrorInput = { ...off, border: true };
      const a = render(off);
      const b = render(on);
      const plate = off.map!;
      const gr = off.grid;
      const x1 = gr.marginX + gr.cols * gr.cellW;
      const y1 = gr.marginY + gr.rows * gr.cellH;
      const x0 = x1 - plate.size * cs.s;
      const y0 = y1 - plate.size * cs.s;
      const m = misses();
      let red = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          if (showsThrough(...sceneAt(off, x, y))) continue;
          const v = plate.px[Math.floor((y - y0) / cs.s) * plate.size + Math.floor((x - x0) / cs.s)] ?? 0;
          const band = inBorder(gr, x, y);
          if (v === 0 && band) red++;
          m.add(`${cs.s}x (${x}, ${y})`, rgbAt(b, on.devW, x, y), v === 0 && band ? plateRgb(PaletteRow.color, BORDER_FG + 1) : rgbAt(a, off.devW, x, y));
        }
      }
      expect(m.first, `${m.n} pixels`).toEqual([]);
      expect(red, `${cs.s}x: the band along the square's right and bottom edges`).toBeGreaterThan(0);
    }
  });

  it('no map, or a plate of size 0, draws the frame as before', () => {
    for (const cs of MAP_CASES) {
      const f = input(cs).f;
      const none = render(bare(f));
      expect(render({ ...f, map: { px: new Uint8Array(MAP_MAX * MAP_MAX).fill(7), size: 0 } })).toEqual(none);
      expect(render(f)).not.toEqual(none);
    }
  });
});
