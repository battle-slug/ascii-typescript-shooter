// A creature hit by the player's shot turns red for a moment, on the built
// page (R9; in mono R11's dimming), with real keys at 1280x720 CSS px and dpr
// 1, ?agent=1&lockstep=1. The hit is the fire test's: 7 ticks of ArrowLeft,
// then a tap of Space, hit gunner 1 on tick 8 (20 to 15), 8 cells off, drawn
// as its 3-row figure. It is then winding up its shot at the player (its
// hitscan warning, which fires on tick 16), and a hit never cancels a
// wind-up, so the moment shows both cues the hit has on a creature:
// - tick 8 to 19 (HURT_TICKS ticks from the hit): every cell of entity 1 in
//   the tint (HURT_TINT), whatever its light, but its letter while its warning
//   lasts (to tick 15), which keeps its reverse video in a hit warning's ink
//   (HURT_WARN); uppercase; in its attack pose while it attacks, then in its
//   pain pose (CREATURE_ART's, found on its cells through the page's entity
//   plane, and shown in the frame text); on tick 20 none of it, its walk pose;
//   the frames are the twin's;
// - on screen (page.ts rgbAt), the pixels of its body's ink (its cells but
//   its letter's, through the mirror's mapping of the twin's frame,
//   render/frag-mirror.ts and render/pixel-map.ts) have a mean R − G at least
//   30 above tick 7's for those 12 ticks, and are back within 10 on tick 20.
// The kill: Space held from tick 8 hits gunner 1 on ticks 8, 14, 20 and 26,
// and the fourth kills it. It stays drawn where it fell, red, uppercase and in
// pain, on every typeset before M, the first multiple of SIZE_EPOCH_TICKS at
// or after the kill + HURT_TICKS (40), and is gone from M. Where it fell is
// where its last live typeset (tick 25) drew it: the shot kills it before it
// steps on tick 26, so every typeset of the hold draws exactly tick 25's cells
// (one outline per slot: only the pose changes).
// Mono (?mono=1, honoured in every build): the same hit darkens its body's ink
// to the tint's grey for those 12 ticks, at least 20 below tick 7's, and its
// warning letter's ink to a hit warning's grey while the warning lasts; back
// on tick 20.

import { describe, expect, it } from 'vitest';
import { FLAGS, GLYPH, overlayWins, ROLE, TEXEL_BYTES } from '../../src/core/cells/buffer.ts';
import { Flag } from '../../src/core/cells/roles.ts';
import { FONT_GLYPHS } from '../../src/core/font/glyphs.gen.ts';
import type { Layout } from '../../src/core/layout/solve.ts';
import { ATLAS_W, buildAtlas, CELL_W } from '../../src/core/render/gpu-layout.ts';
import { HURT_TICKS } from '../../src/core/render/hit-record.ts';
import { createPixelHit, mapOverlayPixel, mapScenePixel, panPxFor, sceneOffsetX, sceneOffsetY } from '../../src/core/render/pixel-map.ts';
import type { Session, SimSummary } from '../../src/core/session.ts';
import { IDLE_INTENT } from '../../src/core/sim/input.ts';
import { GUNNER_HEALTH, KEY_TURN_BAM_PER_TICK as K, RIFLE_DAMAGE } from '../../src/core/tuning.ts';
import { SPECIES_LETTERS } from '../../src/core/typeset/classes.ts';
import { CREATURE_ART, LETTER_MARK, Pose, POSE_COUNT, SIZE_EPOCH_TICKS, SLOT_COUNT, type PoseId } from '../../src/core/typeset/creature-art.ts';
import { HURT_TINT, HURT_WARN } from '../../src/core/typeset/palette.gen.ts';
import { intent, startAndSetup } from './keys.ts';
import { charAt, overlayAt, sceneAt, shown, stateOf, useBrowser, type Game, type Look } from './page.ts';

const LEFT = intent({ turnBam: -K });
const FIRE = intent({ fire: 1 });
/** Gunner 1: its entity id, and its species' art (CREATURE_ART's first: the gunner, hitscan). */
const GUNNER = 1;
const ART = CREATURE_ART[0] ?? [];
const UPPER = SPECIES_LETTERS.hitscan.toUpperCase().charCodeAt(0) - 0x20;
const LOWER = SPECIES_LETTERS.hitscan.charCodeAt(0) - 0x20;
const ATLAS = buildAtlas();
/** The hit's tick: the fire test's tap of Space after 7 ticks of ArrowLeft. */
const HIT = 8;

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Entity e's scene cells in the look: [logical column, row] (the spare columns too), and their scene texel indices. */
function entityCells(v: Look, e: number): { readonly at: readonly (readonly [number, number])[]; readonly index: ReadonlySet<number> } {
  const at: [number, number][] = [];
  const index = new Set<number>();
  for (let r = 0; r < v.rows; r++) {
    for (let c = -1; c <= v.cols; c++) {
      const i = r * v.stride + c + 1;
      if (v.entity[i] !== e) continue;
      at.push([c, r]);
      index.add(i);
    }
  }
  return { at, index };
}

/** What the gunner's cells hold: the CREATURE_ART slot and pose whose footprint inside the grid is exactly its cells, with their glyphs, its letter in the art's letter cell; null when none. */
function drawnArt(v: Look, at: readonly (readonly [number, number])[]): { readonly slot: number; readonly pose: PoseId; readonly letter: readonly [number, number] } | null {
  const letters = at.filter(([c, r]) => [UPPER, LOWER].includes(sceneAt(v, c, r).glyph));
  if (letters.length !== 1) return null;
  const [lc, lr] = letters[0] as readonly [number, number];
  const mine = new Set(at.map(([c, r]) => `${c},${r}`));
  for (let slot = 0; slot < SLOT_COUNT; slot++) {
    const art = ART[slot];
    if (art === undefined) continue;
    const top = lr - art.letterR;
    const left = lc - art.letterC;
    const fp: [number, number][] = [];
    for (let r = 0; r < art.h; r++) for (let c = 0; c < art.w; c++) if ((art.glyph[r * art.w + c] ?? 0) !== 0 && top + r >= 0 && top + r < v.rows && left + c >= -1 && left + c <= v.cols) fp.push([left + c, top + r]);
    if (fp.length !== at.length || !fp.every(([c, r]) => mine.has(`${c},${r}`))) continue;
    for (let p = 0; p < POSE_COUNT; p++) {
      const holds = fp.every(([c, r]) => {
        const g = art.glyph[p * art.h * art.w + (r - top) * art.w + (c - left)] ?? 0;
        return g === LETTER_MARK ? c === lc && r === lr : sceneAt(v, c, r).glyph === g;
      });
      if (holds) return { slot, pose: p as PoseId, letter: [lc, lr] };
    }
  }
  return null;
}

const gunnerOf = (s: SimSummary): SimSummary['actors'][number] => {
  const a = s.actors.find((x) => x.id === GUNNER);
  if (a === undefined) throw new Error('no gunner 1');
  return a;
};

/**
 * The look's checks of the gunner while it is red: drawn as its art, uppercase, every cell in the tint but a warning
 * letter's (a hit warning's ink, reverse video kept), the frame text showing it; its pose: attack while it attacks,
 * else pain. The pose.
 */
function expectRed(v: Look, what: string): PoseId {
  const { at } = entityCells(v, GUNNER);
  expect(at.length, `${what}: gunner 1 is drawn`).toBeGreaterThan(0);
  const art = drawnArt(v, at);
  expect(art, `${what}: its cells hold one of its art's frames`).not.toBeNull();
  const { pose, letter } = art as NonNullable<typeof art>;
  const [lc, lr] = letter;
  const attacking = gunnerOf(stateOf(v)).state === 'attacking';
  expect(pose, `${what}: its pose (${attacking ? 'attacking: a hit never cancels a wind-up' : 'hit'})`).toBe(attacking ? Pose.attack : Pose.pain);
  expect(sceneAt(v, lc, lr).glyph, `${what}: its letter uppercase`).toBe(UPPER);
  for (const [c, r] of at) {
    const t = sceneAt(v, c, r);
    const warn = c === lc && r === lr && (t.flags & Flag.reverse) !== 0;
    expect({ at: [c, r], fg: t.fg }, `${what}: ${warn ? "its warning's ink, a hit warning's" : 'the tint'}`).toEqual({ at: [c, r], fg: warn ? HURT_WARN : HURT_TINT });
    if (c >= 0 && c < v.cols) expect(charAt(v, c, r), `${what}: the frame text at (${c}, ${r})`).toBe(shown(v, c, r, overlayAt(v, c, r).glyph, overlayAt(v, c, r).role));
  }
  expect((sceneAt(v, lc, lr).flags & Flag.reverse) !== 0, `${what}: its letter reversed exactly while it attacks (its warning)`).toBe(attacking);
  return pose;
}

/** The device pixels of `r` where the composite shows the glyph ink of one of `cells` (scene texel indices) in the twin's frame, as frag-mirror.ts shadePixel maps them: indices into r, row-major. */
function inkPixels(t: Session, L: Layout, cells: ReadonlySet<number>, r: Rect): number[] {
  const f = t.frame('cells');
  const scene = f.gpu;
  const overlay = t.overlay.gpu;
  const offX = sceneOffsetX(panPxFor(f.meta.frac, L.cellW), 0, L.cellW);
  const offY = sceneOffsetY(0, L.cellH);
  const sh = createPixelHit();
  const oh = createPixelHit();
  const out: number[] = [];
  for (let j = 0; j < r.h; j++) {
    for (let i = 0; i < r.w; i++) {
      mapScenePixel(L, offX, offY, r.x + i, r.y + j, sh);
      mapOverlayPixel(L, r.x + i, r.y + j, oh);
      if (sh.cell < 0 || oh.cell < 0 || !cells.has(sh.cell)) continue;
      const s = sh.cell * TEXEL_BYTES;
      if (overlayWins(scene[s + FLAGS] ?? 0, scene[s + ROLE] ?? 0, overlay[oh.cell * TEXEL_BYTES + ROLE] ?? 0)) continue;
      const glyph = Math.min(scene[s + GLYPH] ?? 0, FONT_GLYPHS - 1);
      if ((ATLAS[sh.gy * ATLAS_W + glyph * CELL_W + sh.gx] ?? 0) > 127) out.push(j * r.w + i);
    }
  }
  return out;
}

/** The gunner on screen now: the means over its body's ink pixels and over its letter's (R − G, and grey: the mean of the channels), and how many each. */
interface OnScreen {
  readonly body: { readonly n: number; readonly redness: number; readonly grey: number };
  readonly letter: { readonly n: number; readonly redness: number; readonly grey: number };
}

async function onScreen(g: Game, v: Look): Promise<OnScreen> {
  const L = g.layout;
  const { at, index } = entityCells(v, GUNNER);
  const art = drawnArt(v, at);
  if (art === null) throw new Error('gunner 1 is not drawn as its art');
  const [lc, lr] = art.letter;
  const letterCell = lr * v.stride + lc + 1;
  const body = new Set([...index].filter((i) => i !== letterCell));
  // Its cells' rectangle, a cell wider each side for the pan, inside the canvas.
  const cs = at.map(([c]) => c);
  const rs = at.map(([, r]) => r);
  const x0 = Math.max(0, L.marginX + (Math.min(...cs) - 1) * L.cellW);
  const x1 = Math.min(L.devW, L.marginX + (Math.max(...cs) + 2) * L.cellW);
  const y0 = L.marginY + Math.min(...rs) * L.cellH;
  const y1 = L.marginY + (Math.max(...rs) + 1) * L.cellH;
  const r: Rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  const t = g.twin();
  const screen = await g.rgbAt(r.x, r.y, r.w, r.h);
  const mean = (px: readonly number[]): OnScreen['body'] => {
    let redness = 0;
    let grey = 0;
    for (const q of px) {
      const R = screen[q * 3] ?? 0;
      const G = screen[q * 3 + 1] ?? 0;
      const B = screen[q * 3 + 2] ?? 0;
      redness += R - G;
      grey += (R + G + B) / 3;
    }
    return { n: px.length, redness: redness / px.length, grey: grey / px.length };
  };
  return { body: mean(inkPixels(t, L, body, r)), letter: mean(inkPixels(t, L, new Set([letterCell]), r)) };
}

/** Starts, then 7 keyboard ticks of ArrowLeft: the fire test's aim at gunner 1, 8 cells off; the look on tick 7. */
async function aimAtGunner(g: Game): Promise<Look> {
  await startAndSetup(g);
  await g.down('ArrowLeft');
  let v: Look | null = null;
  for (let i = 0; i < 7; i++) v = await g.advanceKeys(LEFT);
  await g.up('ArrowLeft');
  const at7 = v as Look;
  expect(gunnerOf(stateOf(at7)), 'tick 7: gunner 1 unhurt, winding up its shot at the player').toMatchObject({ health: GUNNER_HEALTH, state: 'attacking' });
  return at7;
}

describe('a creature hit turns red, on the built page', () => {
  const browser = useBrowser();

  it("ArrowLeft for 7 ticks, then a tap of Space: gunner 1, hit on tick 8 (20 to 15), is red for HURT_TICKS ticks in its attack pose, then its pain pose, its warning letter in a hit warning's ink, its body's pixels redder by 30 or more; back on tick 20; the frames the twin's", async () => {
    const g = await browser.open();
    const v7 = await aimAtGunner(g);
    expect(entityCells(v7, GUNNER).at.some(([c, r]) => [HURT_TINT, HURT_WARN].includes(sceneAt(v7, c, r).fg)), 'tick 7: no cell red').toBe(false);
    const base = await onScreen(g, v7);
    expect(base.body.n, "tick 7: its body's ink pixels").toBeGreaterThan(100);
    await g.press('Space');
    const poses: PoseId[] = [];
    for (let t = HIT; t < HIT + HURT_TICKS; t++) {
      const v = await g.advanceKeys(t === HIT ? FIRE : IDLE_INTENT);
      expect(v.read.tick).toBe(t);
      if (t === HIT) expect(gunnerOf(stateOf(v)).health, 'tick 8: the hit').toBe(GUNNER_HEALTH - RIFLE_DAMAGE);
      poses.push(expectRed(v, `tick ${t}`));
      await g.expectTwinFrame(`tick ${t}`);
      const now = await onScreen(g, v);
      expect(now.body.redness, `tick ${t}: its body's mean R − G on screen, against tick 7's ${base.body.redness.toFixed(1)}`).toBeGreaterThanOrEqual(base.body.redness + 30);
    }
    expect(poses, 'attack while its warning lasts (to tick 15), then pain').toEqual([...Array<PoseId>(8).fill(Pose.attack), ...Array<PoseId>(4).fill(Pose.pain)]);
    const v20 = await g.advanceKeys(IDLE_INTENT);
    expect(v20.read.tick).toBe(HIT + HURT_TICKS);
    const { at } = entityCells(v20, GUNNER);
    expect(at.filter(([c, r]) => [HURT_TINT, HURT_WARN].includes(sceneAt(v20, c, r).fg)), `tick ${HIT + HURT_TICKS}: no cell red`).toEqual([]);
    expect(drawnArt(v20, at)?.pose, `tick ${HIT + HURT_TICKS}: alerted, walking`).toBeOneOf([Pose.walkA, Pose.walkB]);
    await g.expectTwinFrame(`tick ${HIT + HURT_TICKS}`);
    const back = await onScreen(g, v20);
    expect(Math.abs(back.body.redness - base.body.redness), `tick ${HIT + HURT_TICKS}: its body's mean R − G back (${back.body.redness.toFixed(1)} against ${base.body.redness.toFixed(1)})`).toBeLessThanOrEqual(10);
  });

  it('Space held after 7 ticks of ArrowLeft: hits on ticks 8, 14, 20 and 26 kill gunner 1, which stays drawn where it fell, red and in pain, on every typeset before M (40), and is gone from M', async () => {
    const g = await browser.open();
    const v7 = await aimAtGunner(g);
    const base = await onScreen(g, v7);
    await g.down('Space');
    const hits: number[] = [];
    let health = GUNNER_HEALTH;
    let kill = 0;
    let gone = 0;
    /** Its last live typeset: where it stood and the cells it was drawn in. */
    let stood: { readonly x: number; readonly y: number; readonly at: readonly (readonly [number, number])[] } | null = null;
    for (let t = HIT; gone < 3; t++) {
      const v = await g.advanceKeys(FIRE);
      expect(v.read.tick).toBe(t);
      const a = gunnerOf(stateOf(v));
      if (a.health < health) hits.push(t);
      health = a.health;
      if (kill === 0 && a.state === 'dead') {
        kill = t;
        expect({ x: a.x, y: a.y }, `tick ${t}: killed before it steps, it fell where it stood on tick ${t - 1}`).toEqual({ x: stood?.x, y: stood?.y });
      }
      const m = kill === 0 ? Infinity : Math.ceil((kill + HURT_TICKS) / SIZE_EPOCH_TICKS) * SIZE_EPOCH_TICKS;
      if (t < m) {
        expect(expectRed(v, `tick ${t}${kill === 0 ? '' : ', dying'}`), `tick ${t}: dying, pain`).toBe(kill === 0 && a.state === 'attacking' ? Pose.attack : Pose.pain);
        const { at } = entityCells(v, GUNNER);
        if (kill === 0) stood = { x: a.x, y: a.y, at };
        else expect(at, `tick ${t}: dying, drawn where it fell: tick ${kill - 1}'s cells`).toEqual(stood?.at);
        if (t === m - 1) {
          await g.expectTwinFrame(`tick ${t}: the hold's last typeset`);
          expect((await onScreen(g, v)).body.redness, `tick ${t}: its body's mean R − G on screen`).toBeGreaterThanOrEqual(base.body.redness + 30);
        }
      } else {
        expect(entityCells(v, GUNNER).at, `tick ${t}: gone from M`).toEqual([]);
        if (t === m) await g.expectTwinFrame(`tick ${t}: M`);
        gone++;
      }
      expect(t, 'the kill and its hold within 60 ticks').toBeLessThan(HIT + 60);
    }
    await g.up('Space');
    expect({ hits, kill, health }, 'four hits, the fourth the kill').toEqual({ hits: [8, 14, 20, 26], kill: 26, health: 0 });
    expect(Math.ceil((kill + HURT_TICKS) / SIZE_EPOCH_TICKS) * SIZE_EPOCH_TICKS, 'M').toBe(40);
  });

  it("mono (?mono=1): the same hit darkens gunner 1's body to the tint's grey for HURT_TICKS ticks, and its warning letter's ink to a hit warning's grey while the warning lasts; back on tick 20", async () => {
    const g = await browser.open({ mono: true });
    const v7 = await aimAtGunner(g);
    const base = await onScreen(g, v7);
    expect(Math.min(base.body.n, base.letter.n), 'tick 7: ink pixels of each').toBeGreaterThan(20);
    expect(Math.abs(base.body.redness), 'tick 7: grey, mono').toBe(0);
    await g.press('Space');
    for (let t = HIT; t < HIT + HURT_TICKS; t++) {
      const v = await g.advanceKeys(t === HIT ? FIRE : IDLE_INTENT);
      expect(v.read.tick).toBe(t);
      if (t === HIT) expect(gunnerOf(stateOf(v)).health, 'tick 8: the hit').toBe(GUNNER_HEALTH - RIFLE_DAMAGE);
      const now = await onScreen(g, v);
      expect(now.body.grey, `tick ${t}: its body's mean grey on screen, against tick 7's ${base.body.grey.toFixed(1)}`).toBeLessThanOrEqual(base.body.grey - 20);
      if (gunnerOf(stateOf(v)).state === 'attacking') expect(now.letter.grey, `tick ${t}: its warning letter's ink, against tick 7's ${base.letter.grey.toFixed(1)}`).toBeLessThanOrEqual(base.letter.grey - 20);
      if (t === HIT) await g.expectTwinFrame('mono, tick 8');
    }
    const v20 = await g.advanceKeys(IDLE_INTENT);
    expect(v20.read.tick).toBe(HIT + HURT_TICKS);
    await g.expectTwinFrame(`mono, tick ${HIT + HURT_TICKS}`);
    const back = await onScreen(g, v20);
    expect(Math.abs(back.body.grey - base.body.grey), `tick ${HIT + HURT_TICKS}: its body's mean grey back (${back.body.grey.toFixed(1)} against ${base.body.grey.toFixed(1)})`).toBeLessThanOrEqual(10);
  });
});
