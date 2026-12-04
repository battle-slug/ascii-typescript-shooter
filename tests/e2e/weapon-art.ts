// The weapon as the e2e tests expect it on the built page: its art's texels at
// rest or moved down inside its footprint (from the compiled pieces,
// typeset/weapon.ts, independently of drawWeapon), its drawn top row, and its
// pixels on screen against the CPU mirror of the twin's frame
// (render/frag-mirror.ts, the shader's mirror). The weapons are the rifle (1),
// the launcher (2), the fist (3) and the bomb (4).

import { expect } from 'vitest';
import { Role } from '../../src/core/cells/roles.ts';
import type { Layout } from '../../src/core/layout/solve.ts';
import { createMirrorScratch, shadePixel, type MirrorInput } from '../../src/core/render/frag-mirror.ts';
import { buildAtlas, PaletteRow } from '../../src/core/render/gpu-layout.ts';
import { panPxFor } from '../../src/core/render/pixel-map.ts';
import { SHOT_TRACE_GLYPH } from '../../src/core/typeset/shots.ts';
import { paletteTexture } from '../../src/core/typeset/palette.ts';
import { WEAPON_FLAGS, WEAPON_PIECES, weaponSize, type WeaponPiece } from '../../src/core/typeset/weapon.ts';
import { cellsOf, charAt, glyphChar, overlayAt, shown, type Game, type Look } from './page.ts';

/** A weapon's id: 1 the rifle, 2 the launcher, 3 the fist, 4 the bomb. */
export type Weapon = 1 | 2 | 3 | 4;

/**
 * Rows each weapon's art sits below the top of its footprint at rest, by id: the guns none, the fist one (the user's
 * answer on its rest pose: a dark rim above its knuckles, so its blow can rise), the bomb one (its throw is the fist's
 * blow). The tests' own numbers, not typeset/weapon.ts WEAPON_REST.
 */
export const REST_DOWN: readonly number[] = Object.freeze([0, 0, 0, 1, 1]);

/** The piece of `weapon` drawn on the layout's grid, and where its rectangle sits: rows rows − h.., columns (cols − w) >> 1... */
export function pieceOn(L: Pick<Layout, 'cols' | 'rows'>, weapon: Weapon): { readonly p: WeaponPiece; readonly r0: number; readonly c0: number } {
  const p = WEAPON_PIECES[weapon]?.[weaponSize(L.cols, L.rows)];
  if (p === undefined) throw new Error(`no weapon size fits ${L.cols}x${L.rows}`);
  return { p, r0: L.rows - p.h, c0: (L.cols - p.w) >> 1 };
}

/**
 * The overlay holds `weapon`'s art `down` rows below the top of its fixed footprint, at the bottom centre, and nothing
 * else of Role.weapon: the footprint is each column's cells from its first inked row down to the bottom row, and each
 * holds the piece's glyph and fg from `down` rows above (an opaque blank where that is above the column's first ink,
 * or a space in the art). With `trace`, the muzzle cell (the centre column's top, cols >> 1) holds a rifle trace's `'`
 * instead (a shot's first frames). The frame text shows the art glyph wherever the composite gives the weapon its cell
 * (every scene actor shows through it), and the art shows in at least `shownAtLeast` of its cells.
 */
export function expectWeaponDrawn(v: Look, weapon: Weapon, down: number, what: string, o: { readonly shownAtLeast?: number; readonly trace?: boolean } = {}): void {
  const { p, r0, c0 } = pieceOn(v, weapon);
  const want = new Map<string, { glyph: number; fg: number }>();
  for (let c = 0; c < p.w; c++) {
    const top = p.top[c] ?? p.h;
    for (let r = top; r < p.h; r++) {
      const src = r - down;
      want.set(`${c0 + c},${r0 + r}`, src < top ? { glyph: 0, fg: 0 } : { glyph: p.glyph[src * p.w + c] ?? -1, fg: p.fg[src * p.w + c] ?? -1 });
    }
  }
  const muzzle = `${v.cols >> 1},${r0 + (p.top[(v.cols >> 1) - c0] ?? p.h)}`;
  if (o.trace === true) {
    const [mc, mr] = muzzle.split(',').map(Number) as [number, number];
    expect(overlayAt(v, mc, mr), `${what}: the trace at the muzzle cell (${muzzle})`).toMatchObject({ glyph: SHOT_TRACE_GLYPH, role: Role.shotTrace });
    want.delete(muzzle);
  }
  const drawn = cellsOf(v, Role.weapon);
  expect(drawn.map(([c, r]) => `${c},${r}`).sort(), `${what}: the weapon's cells are its art's footprint`).toEqual([...want.keys()].sort());
  let artShown = 0;
  for (const [c, r] of drawn) {
    const w = want.get(`${c},${r}`);
    if (w === undefined) continue;
    expect(overlayAt(v, c, r), `${what}: the art ${down} rows down at (${c}, ${r})`).toEqual({ glyph: w.glyph, fg: w.fg, role: Role.weapon, flags: WEAPON_FLAGS });
    const ch = shown(v, c, r, w.glyph, Role.weapon);
    expect(charAt(v, c, r), `${what}: the frame text at the weapon's (${c}, ${r})`).toBe(ch);
    if (w.glyph !== 0 && ch === glyphChar(w.glyph)) artShown++;
  }
  expect(artShown, `${what}: the art shows in the frame text`).toBeGreaterThanOrEqual(o.shownAtLeast ?? 1);
}

/** expectWeaponDrawn at rest: the guns at the top of their footprint, the fist and the bomb one row down (REST_DOWN). */
export function expectWeaponAtRest(v: Look, weapon: Weapon, what: string, shownAtLeast = 1): void {
  expectWeaponDrawn(v, weapon, REST_DOWN[weapon] ?? 0, `${what}, at rest`, { shownAtLeast });
}

/** The weapon's top drawn row: its footprint's top less any lowering (every piece inks row 0; the fist's rim above its knuckles is a blank of its footprint). */
export function weaponTop(v: Look): number {
  const rows = cellsOf(v, Role.weapon).map(([, r]) => r);
  return rows.length === 0 ? v.rows : Math.min(...rows);
}

/**
 * The page's pixels over `weapon`'s rectangle (page.screenshot) against the CPU mirror of the twin's current frame,
 * its frame border as the twin's hurtBorder says (the page draws it from the Session's) and its map in the view's
 * lower-right corner (render/map-plate.ts; its square lies right of the widest weapon, so never over the rectangle):
 * each pixel ink or black where the mirror says (only ink against black is compared: a compositor may adjust colour;
 * the border's red, in the weapon's bottom rows, counts as ink). Returns the pixels that differ, the rectangle's size
 * and its ink pixels on screen.
 */
export async function weaponOnScreen(g: Game, weapon: Weapon): Promise<{ readonly differ: number; readonly pixels: number; readonly ink: number }> {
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
    map: t.map.plate,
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
