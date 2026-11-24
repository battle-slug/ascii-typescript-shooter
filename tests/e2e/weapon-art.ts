// The weapon as the e2e tests expect it on the built page: its art's texels at
// rest (from the compiled pieces, typeset/weapon.ts, independently of
// drawWeapon), its drawn top row, and its pixels on screen against the CPU
// mirror of the twin's frame (render/frag-mirror.ts, the shader's mirror).

import { expect } from 'vitest';
import { Role } from '../../src/core/cells/roles.ts';
import type { Layout } from '../../src/core/layout/solve.ts';
import { createMirrorScratch, shadePixel, type MirrorInput } from '../../src/core/render/frag-mirror.ts';
import { buildAtlas, PaletteRow } from '../../src/core/render/gpu-layout.ts';
import { panPxFor } from '../../src/core/render/pixel-map.ts';
import { paletteTexture } from '../../src/core/typeset/palette.ts';
import { WEAPON_FLAGS, WEAPON_PIECES, weaponSize, type WeaponPiece } from '../../src/core/typeset/weapon.ts';
import { cellsOf, charAt, glyphChar, overlayAt, shown, type Game, type Look } from './page.ts';

/** The piece of `weapon` drawn on the layout's grid, and where its rectangle sits: rows rows − h.., columns (cols − w) >> 1... */
export function pieceOn(L: Pick<Layout, 'cols' | 'rows'>, weapon: 1 | 2): { readonly p: WeaponPiece; readonly r0: number; readonly c0: number } {
  const p = WEAPON_PIECES[weapon]?.[weaponSize(L.cols, L.rows)];
  if (p === undefined) throw new Error(`no weapon size fits ${L.cols}x${L.rows}`);
  return { p, r0: L.rows - p.h, c0: (L.cols - p.w) >> 1 };
}

/**
 * The overlay holds `weapon`'s art at rest at the bottom centre, and nothing else of Role.weapon: in each column, from
 * its first inked row down to the bottom row, the piece's glyph and fg (an opaque blank where the art has a space).
 * The frame text shows the art glyph wherever the composite gives the weapon its cell (every scene actor shows
 * through it), and the art shows in at least `shownAtLeast` of its cells.
 */
export function expectWeaponAtRest(v: Look, weapon: 1 | 2, what: string, shownAtLeast = 1): void {
  const { p, r0, c0 } = pieceOn(v, weapon);
  const want = new Map<string, { glyph: number; fg: number }>();
  for (let c = 0; c < p.w; c++) for (let r = p.top[c] ?? p.h; r < p.h; r++) want.set(`${c0 + c},${r0 + r}`, { glyph: p.glyph[r * p.w + c] ?? -1, fg: p.fg[r * p.w + c] ?? -1 });
  const drawn = cellsOf(v, Role.weapon);
  expect(drawn.map(([c, r]) => `${c},${r}`).sort(), `${what}: the weapon's cells are its art's footprint at rest`).toEqual([...want.keys()].sort());
  let artShown = 0;
  for (const [c, r] of drawn) {
    const w = want.get(`${c},${r}`);
    if (w === undefined) continue;
    expect(overlayAt(v, c, r), `${what}: the art at (${c}, ${r})`).toEqual({ glyph: w.glyph, fg: w.fg, role: Role.weapon, flags: WEAPON_FLAGS });
    const ch = shown(v, c, r, w.glyph, Role.weapon);
    expect(charAt(v, c, r), `${what}: the frame text at the weapon's (${c}, ${r})`).toBe(ch);
    if (ch === glyphChar(w.glyph)) artShown++;
  }
  expect(artShown, `${what}: the art shows in the frame text`).toBeGreaterThanOrEqual(shownAtLeast);
}

/** The weapon's top drawn row: its art's top row less any lowering (the rifle's and the launcher's pieces ink row 0). */
export function weaponTop(v: Look): number {
  const rows = cellsOf(v, Role.weapon).map(([, r]) => r);
  return rows.length === 0 ? v.rows : Math.min(...rows);
}

/**
 * The page's pixels over `weapon`'s rectangle (page.screenshot) against the CPU mirror of the twin's current frame,
 * its frame border as the twin's hurtBorder says (the page draws it from the Session's): each pixel ink or black
 * where the mirror says (only ink against black is compared: a compositor may adjust colour; the border's red, in
 * the weapon's bottom rows, counts as ink). Returns the pixels that differ, the rectangle's size and its ink pixels
 * on screen.
 */
export async function weaponOnScreen(g: Game, weapon: 1 | 2): Promise<{ readonly differ: number; readonly pixels: number; readonly ink: number }> {
  const L = g.layout;
  const { p, r0, c0 } = pieceOn(L, weapon);
  const x = L.marginX + c0 * L.cellW;
  const y = L.marginY + r0 * L.cellH;
  const w = p.w * L.cellW;
  const h = p.h * L.cellH;
  const ink = await g.inkAt(x, y, w, h);
  const t = g.twin();
  const cells = t.frame('cells');
  const f: MirrorInput = {
    grid: L,
    devW: L.devW,
    devH: L.devH,
    scene: cells.gpu,
    overlay: t.overlay.gpu,
    atlas: buildAtlas(),
    palette: paletteTexture(),
    paletteRow: PaletteRow.color,
    panPx: panPxFor(cells.meta.frac, L.cellW),
    shakeX: 0,
    shakeY: 0,
    border: t.hurtBorder,
  };
  const k = createMirrorScratch();
  const px = new Uint8Array(4);
  let differ = 0;
  let onScreen = 0;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      shadePixel(f, x + i, y + j, k, px, 0);
      const mirrorInk = (px[0] ?? 0) !== 0 || (px[1] ?? 0) !== 0 || (px[2] ?? 0) !== 0 ? 1 : 0;
      if (mirrorInk !== ink[j * w + i]) differ++;
      onScreen += ink[j * w + i] ?? 0;
    }
  }
  return { differ, pixels: w * h, ink: onScreen };
}
