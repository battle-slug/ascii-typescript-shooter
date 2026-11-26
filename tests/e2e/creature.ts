// Gunner 1 as the e2e tests find it on the built page (R9's hit cue): its
// cells through the frame's entity plane, the art frame they hold (the slot
// and pose of CREATURE_ART whose footprint inside the grid is exactly its
// cells, its letter in the art's letter cell), and the look of a hit:
// uppercase, every cell in the tint (HURT_TINT) but a warning letter's, which
// keeps its reverse video in a hit warning's ink (HURT_WARN), in its attack
// pose while it attacks (a hit never cancels a wind-up), else its pain pose,
// the frame text showing it. Gunner 1 is the creature the fire, the fist and
// the kill counter's tests hit: tests/e2e/hurt-creature.e2e.test.ts,
// fist.e2e.test.ts and kills.e2e.test.ts.

import { expect } from 'vitest';
import { Flag } from '../../src/core/cells/roles.ts';
import type { SimSummary } from '../../src/core/session.ts';
import { SPECIES_LETTERS } from '../../src/core/typeset/classes.ts';
import { CREATURE_ART, LETTER_MARK, Pose, POSE_COUNT, SLOT_COUNT, type PoseId } from '../../src/core/typeset/creature-art.ts';
import { HURT_TINT, HURT_WARN } from '../../src/core/typeset/palette.gen.ts';
import { charAt, overlayAt, sceneAt, shown, stateOf, type Look } from './page.ts';

/** Gunner 1: its entity id, and its species' art (CREATURE_ART's first: the gunner, hitscan). */
export const GUNNER = 1;
const ART = CREATURE_ART[0] ?? [];
const UPPER = SPECIES_LETTERS.hitscan.toUpperCase().charCodeAt(0) - 0x20;
const LOWER = SPECIES_LETTERS.hitscan.charCodeAt(0) - 0x20;

/** Entity e's scene cells in the look: [logical column, row] (the spare columns too), and their scene texel indices. */
export function entityCells(v: Look, e: number): { readonly at: readonly (readonly [number, number])[]; readonly index: ReadonlySet<number> } {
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
export function drawnArt(v: Look, at: readonly (readonly [number, number])[]): { readonly slot: number; readonly pose: PoseId; readonly letter: readonly [number, number] } | null {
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

export const gunnerOf = (s: SimSummary): SimSummary['actors'][number] => {
  const a = s.actors.find((x) => x.id === GUNNER);
  if (a === undefined) throw new Error('no gunner 1');
  return a;
};

/** Some cell of the gunner's is in the tint or a hit warning's ink. */
export const anyRed = (v: Look): boolean => entityCells(v, GUNNER).at.some(([c, r]) => [HURT_TINT, HURT_WARN].includes(sceneAt(v, c, r).fg));

/**
 * The look's checks of the gunner while it is red: drawn as its art, uppercase, every cell in the tint but a warning
 * letter's (a hit warning's ink, reverse video kept), the frame text showing it; its pose: attack while it attacks,
 * else pain. The pose.
 */
export function expectRed(v: Look, what: string): PoseId {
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
