// Node pixel goldens for render/frag-mirror.ts (task 0.7): unit-level
// characterizations of the fragment shader's TS mirror, outside the Session.
// From task 1.11 the real shader is checked against this mirror byte for byte.
// Each dump is reviewed by eye; accept a reviewed change with `npm run golden:accept`.
// The cases draw with the frame border off, except the three `-border` cases:
// the same frames with it on (R15's margins on a player hit), its rule in
// tests/render/frame-border.test.ts.

import { describe, expect, it } from 'vitest';
import { createCellBuffer, createOverlayBuffer, Flag, writeCell, writeOverlayCell, type CellBuffer, type OverlayBuffer } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { renderMirror, type MirrorInput } from '../../src/core/render/frag-mirror.ts';
import { ATLAS_INK, ATLAS_W, buildAtlas, CELL_W, PAL_W, PaletteRow, SIGNAL_WHITE } from '../../src/core/render/gpu-layout.ts';
import { panPxFor, type PixelGrid } from '../../src/core/render/pixel-map.ts';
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
    `pixel-dump=1 case=${cs.name} s=${cs.s} cols=${g.cols} rows=${g.rows} dev=${f.devW}x${f.devH} margin=${g.marginX},${g.marginY} frac=${cs.frac} panPx=${f.panPx} shake=${cs.shakeX},${cs.shakeY}${f.border ? ' border=1' : ''}`,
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
