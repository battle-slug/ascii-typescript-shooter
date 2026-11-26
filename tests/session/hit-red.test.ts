// A creature turns red for a moment when the player's shot hits it (R9), through the Session: its hit record
// (render/hit-record.ts), taken around every sim tick on every step path, fills each typeset's HurtView, which the
// actor pass draws (tests/typeset/hit-cues.test.ts):
// - a hit: every cell of its creature in the tint (HURT_TINT) from the hit's frame through age HURT_TICKS − 1, none
//   at HURT_TICKS, in bright and in dim light; a creature unaware until hit shows alerted, uppercase and red on the
//   hit's own frame (the hit alerts it); held fire keeps it red; at 30 Hz a hit spans 6 typesets at either phase;
// - a fist blow (weapon 3, origin R24) the same: stamped on its strike's own tick (the HurtView's age 0 there) and red
//   for HURT_TICKS, a strike that lands no blow red never; a killing blow held as any kill, its drop where it fell;
// - a kill: the creature drawn where it fell, in its pain pose, in the tint and uppercase, on every typeset at a tick
//   t < M and on none from M, M the first multiple of SIZE_EPOCH_TICKS at or after kill + HURT_TICKS (a kill on tick
//   9 holds to 39), at 60 Hz and at both 30 Hz phases; in the entity plane meanwhile, and vanish-check takes it as
//   dead. A kill on the player's death tick, and a shell's kill after the player died (shells fly on), hold the same.
//   The player's health is set through a restore (an edited snapshot), as the sim tests set it on a bare sim;
// - the replays: crowd-alert's hits on id2 at 2, 8 and 14 and its kill at 32, by tick; the dry run's two fist blows
//   on id3 at 580 and 600, the second its kill, by tick; the hit-red property on crowd-alert, the dry run (its rifle
//   hits, its shell's kill and its fist's blows) and weapon-switch at pixel4a-landscape (each survivor hit's creature
//   red on each of its next HURT_TICKS frames on screen and on none after unless hit again; each killed creature drawn
//   on every frame before its M on which it stands in view, and on none after); and the threats first: on every frame
//   of the firing replays that holds a dying row, no live letter, warning or projectile has lost a cell to it (the
//   frame of a twin restored with the kills taken out of its hit record, so with no dying row, holds them the same).
// A creature "in view" is found here from the sim, not from the frame: its bearing inside the view by its radius and
// a column, and a clear line of sight from the eye to its mid-height (sim/los.ts).

import { describe, expect, it } from 'vitest';
import { cellIndex, FG, FLAGS, GLYPH, ROLE, TEXEL_BYTES, type CellView } from '../../src/core/cells/buffer.ts';
import { Flag, Role } from '../../src/core/cells/roles.ts';
import { createSession } from '../../src/core/dev-formats.ts';
import { fovFor } from '../../src/core/layout/solve.ts';
import { BAM_TURN } from '../../src/core/math/angle.ts';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { createHurtView } from '../../src/core/render/contracts.ts';
import { createHitRecord, fillHurtView, hitBeforeTick, hitRecordBytes, HURT_TICKS, recordHits } from '../../src/core/render/hit-record.ts';
import { createProjection, type Projection } from '../../src/core/render/projection.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { sessionForReplay } from '../../src/core/replay/run.ts';
import { createVanishCheck, observeVanishFrame } from '../../src/core/replay/vanish-check.ts';
import type { Session } from '../../src/core/session.ts';
import { CreatureState } from '../../src/core/sim/actors.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { lineOfSight, LOS_SLOTS, LOS_X0, LOS_X1, LOS_Y0, LOS_Y1, LOS_Z0, LOS_Z1 } from '../../src/core/sim/los.ts';
import { createSim, encodeSim, stepSim, type Sim } from '../../src/core/sim/state.ts';
import { AMMO_DROP, CREATURE_RADIUS, EYE_HEIGHT, FIST_DAMAGE, FIST_REACH, PLAYER_START_AMMO, RIFLE_PERIOD_TICKS, SPITTER_HEALTH } from '../../src/core/tuning.ts';
import { SPECIES_LETTERS } from '../../src/core/typeset/classes.ts';
import { CREATURE_ART, LETTER_MARK, Pose as ArtPose, SIZE_EPOCH_TICKS } from '../../src/core/typeset/creature-art.ts';
import { Family, HURT_TINT, HURT_WARN, SHADES } from '../../src/core/typeset/palette.gen.ts';
import { gateLayouts, gateTimeout } from '../gate-matrix.ts';
import { level, REPLAY_TIMEOUT_MS, replay } from '../determinism/shared.ts';

const PORTRAIT = 'pixel4a-portrait';
const LANDSCAPE = 'pixel4a-landscape';
const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const FIRE = intent({ fire: 1 });
const LAUNCH = intent({ weapon: 2, fire: 1 });
/** M: the first multiple of SIZE_EPOCH_TICKS at or after kill + HURT_TICKS. */
const holdEnd = (kill: number): number => Math.ceil((kill + HURT_TICKS) / SIZE_EPOCH_TICKS) * SIZE_EPOCH_TICKS;
const CADENCES = [
  { label: '60 Hz', every: 1, phase: 0 },
  { label: '30 Hz, the typesets on even ticks', every: 2, phase: 0 },
  { label: '30 Hz, the typesets on odd ticks', every: 2, phase: 1 },
] as const;

/** A room `rows` cells deep and 12 wide inside, its static light one base-36 digit (z: full light). */
function roomText(rows: number, things: readonly string[], light = 'z'): string {
  const wall = '#'.repeat(14);
  const plan = [wall, ...Array.from({ length: rows }, () => `#${'.'.repeat(12)}#`), wall];
  const fill = (d: string): string[] => plan.map((r) => [...r].map((c) => (c === '#' ? '0' : d)).join(''));
  return ['#level format=v1 id=hit-red', '[plan]', ...plan, '[floor]', ...fill('0'), '[ceil]', ...fill('8'), '[light]', ...plan.map((r) => light.repeat(r.length)), '[things]', ...things, ''].join('\n');
}
const parsed = (text: string): Level => {
  const lv = parseLevel(text);
  if (!lv.ok) throw new Error(lv.reason);
  return lv.level;
};

/** A session on `text` at `layout`, its sim's state at tick 0 edited by `edit` first (a restore of the edited snapshot). */
function sessionWith(text: string, edit?: (s: Sim) => void, layout = PORTRAIT): Session {
  const s = createSession({ level: text, seed: 1, layout, name: 'hit-red' });
  if (edit === undefined) return s;
  const bare = createSim(parsed(text), 1);
  edit(bare);
  const sim = encodeSim(bare);
  const snap = s.snapshot();
  expect(new DataView(snap.buffer).getUint32(8, true), 'the sim section').toBe(sim.length);
  snap.set(sim, 12);
  s.restore(snap);
  return s;
}

interface Look {
  readonly glyph: string;
  readonly fg: number;
  readonly role: number;
  readonly flags: number;
}
/** Entity `ent`'s creature cells (letter and body) in the logical window of a frame, "col,row" → its texel. */
function cellsOf(cv: CellView, ent: number): Map<string, Look> {
  const out = new Map<string, Look>();
  for (let row = 0; row < cv.meta.rows; row++) {
    for (let col = 0; col < cv.meta.cols; col++) {
      const i = cellIndex(cv.meta.stride, col, row);
      const o = i * TEXEL_BYTES;
      const role = cv.gpu[o + ROLE]!;
      if (cv.entity[i] !== ent || (role !== Role.creatureLetter && role !== Role.creatureBody)) continue;
      out.set(`${col},${row}`, { glyph: String.fromCharCode(0x20 + cv.gpu[o + GLYPH]!), fg: cv.gpu[o + FG]!, role, flags: cv.gpu[o + FLAGS]! });
    }
  }
  return out;
}
/** Whether every cell is in the tint (a hit warning's letter in its own ink). */
const allTinted = (cells: Map<string, Look>): boolean => cells.size > 0 && [...cells.values()].every((c) => c.fg === HURT_TINT || (c.fg === HURT_WARN && (c.flags & Flag.reverse) !== 0));
const anyTinted = (cells: Map<string, Look>): boolean => [...cells.values()].some((c) => c.fg === HURT_TINT || c.fg === HURT_WARN);

/**
 * Whether `cells` are drawn in the pain pose of species `sp`: at most one letter, uppercase, and at some slot and
 * placement every other cell a cell of that slot's pain pose with its glyph, and none on the art's letter cell (the
 * letter is in its own cell, or, when that one is hidden, in the nearest visible cell of the art or of the projected
 * box). A cell may be hidden: a live creature, a wall or the grid's edge wins it.
 */
function inPain(cells: Map<string, Look>, sp: number): boolean {
  const xy = (k: string): [number, number] => k.split(',').map(Number) as [number, number];
  const letter = [...cells].filter(([, c]) => c.role === Role.creatureLetter);
  if (letter.length > 1) return false;
  const upper = (sp === 0 ? SPECIES_LETTERS.hitscan : SPECIES_LETTERS.projectile).toUpperCase();
  if (letter.length === 1 && letter[0]![1].glyph !== upper) return false;
  const body = [...cells].filter(([, c]) => c.role !== Role.creatureLetter).map(([k, c]) => [...xy(k), c.glyph] as const);
  if (body.length === 0) return true;
  return (CREATURE_ART[sp] ?? []).some((art) => {
    const glyphAt = (c: number, r: number): string | undefined => {
      if (c < 0 || r < 0 || c >= art.w || r >= art.h) return undefined;
      const g = art.glyph[ArtPose.pain * art.h * art.w + r * art.w + c]!;
      return g === 0 ? undefined : g === LETTER_MARK ? upper : String.fromCharCode(0x20 + g);
    };
    const fits = (dc: number, dr: number): boolean => body.every(([c, r, g]) => glyphAt(c - dc, r - dr) === g && !(c - dc === art.letterC && r - dr === art.letterR));
    const [c0, r0, g0] = body[0]!;
    for (let r = 0; r < art.h; r++) for (let c = 0; c < art.w; c++) if (glyphAt(c, r) === g0 && fits(c0 - c, r0 - r)) return true;
    return false;
  });
}

/** Runs `intents` through `s` at a cadence, calling `each` after every typeset (and once before the first tick). */
function play(s: Session, intents: readonly TickIntent[], cadence: { every: number; phase: number }, each: (s: Session) => void): void {
  each(s);
  let i = 0;
  while (i < intents.length) {
    const n = cadence.every === 1 ? 1 : i === 0 && cadence.phase === 1 ? 1 : 2;
    const batch = intents.slice(i, i + n);
    if (cadence.every === 1) s.step(batch[0]!, { render: 'every' });
    else s.step(batch, { render: 'last' });
    i += batch.length;
    each(s);
  }
}

/** A bare sim and a hit record beside a session: every creature hit, by tick, and whether it killed. */
function hitsOf(lv: Level, seed: number, intents: readonly TickIntent[]): { readonly sim: Sim; readonly hits: { id: number; tick: number; kill: boolean }[] } {
  const sim = createSim(lv, seed);
  const r = createHitRecord(sim.act.n);
  const hits: { id: number; tick: number; kill: boolean }[] = [];
  for (const x of intents) {
    hitBeforeTick(r, sim);
    stepSim(sim, x);
    recordHits(r, sim);
    for (let i = 0; i < sim.act.n; i++) if (r.creature[i] === sim.tick) hits.push({ id: i + 1, tick: sim.tick, kill: sim.act.cState[i] === CreatureState.dead });
  }
  return { sim, hits };
}

const LOS = new Float64Array(LOS_SLOTS);
/** Whether creature `i` of `sim` (alive or dead: its body keeps its place) stands in view from the player, on a grid of projection `proj` (see the header). */
function inView(proj: Projection, sim: Sim, i: number): boolean {
  const b = sim.act.cBody[i]!;
  const p = sim.player.body;
  const dx = b.x - p.x;
  const dy = b.y - p.y;
  const d = Math.hypot(dx, dy);
  const yaw = (2 * Math.PI * sim.player.yaw) / BAM_TURN;
  let rel = Math.atan2(dy, dx) - yaw;
  rel = Math.atan2(Math.sin(rel), Math.cos(rel));
  const half = (proj.N * proj.dtheta) / 2;
  if (Math.abs(rel) + Math.atan(CREATURE_RADIUS / d) + proj.dtheta > half) return false;
  LOS[LOS_X0] = p.x;
  LOS[LOS_Y0] = p.y;
  LOS[LOS_Z0] = p.z + EYE_HEIGHT;
  LOS[LOS_X1] = b.x;
  LOS[LOS_Y1] = b.y;
  LOS[LOS_Z1] = b.z + b.height / 2;
  return lineOfSight(sim.world.grid, LOS);
}

describe('a rifle hit, through the Session (R9)', () => {
  // A spitter (its wind-up has no warning letter) 5 cells ahead, facing away: unaware until hit.
  const TARGET = ['player 1.5 3.5 0', 'spitter 6.5 3.5 0'];

  it.each([
    ['bright', 'z', 3],
    ['dim', '3', 2],
  ] as const)(`in %s light: the creature is red from the hit’s frame through age HURT_TICKS − 1 (${HURT_TICKS - 1}), every cell, and not at HURT_TICKS; unaware until hit, it shows alerted, uppercase and red on the hit’s own frame`, (name, light, shade) => {
    const s = sessionWith(roomText(5, TARGET, light));
    const before = cellsOf(s.frame('cells'), 1);
    if (name === 'bright') expect([...before.values()].find((c) => c.role === Role.creatureLetter)?.glyph, 'unaware: lowercase').toBe(SPECIES_LETTERS.projectile);
    else expect(before.size, 'unaware in the dark beyond D_CLOSE: hidden').toBe(0);
    s.step(FIRE);
    expect(s.state().actors[0]!.health, 'the hit').toBeLessThan(30);
    const hit = s.tick;
    const looks = new Map<number, Map<string, Look>>();
    looks.set(s.tick, cellsOf(s.frame('cells'), 1));
    while (s.tick < hit + HURT_TICKS + 2) {
      s.step(IDLE_INTENT);
      looks.set(s.tick, cellsOf(s.frame('cells'), 1));
    }
    const first = looks.get(hit)!;
    expect([...first.values()].find((c) => c.role === Role.creatureLetter)?.glyph, 'the hit’s frame: uppercase').toBe(SPECIES_LETTERS.projectile.toUpperCase());
    for (let t = hit; t < hit + HURT_TICKS; t++) expect(allTinted(looks.get(t)!), `age ${t - hit}: every cell in the tint`).toBe(true);
    for (const t of [hit + HURT_TICKS, hit + HURT_TICKS + 1]) {
      const cells = looks.get(t)!;
      expect(cells.size, `age ${t - hit}: drawn`).toBeGreaterThan(0);
      for (const [k, c] of cells) expect(c.fg, `age ${t - hit}: ${k}, the alerted shade of its light`).toBe(Family.threatB * SHADES + shade);
    }
  });

  it(`held fire keeps it red with no gap: a hit every RIFLE_PERIOD_TICKS (${RIFLE_PERIOD_TICKS}) ticks starts its HURT_TICKS again; red until HURT_TICKS after the last hit`, () => {
    const s = sessionWith(roomText(5, TARGET));
    const red: number[] = [];
    const drawn: number[] = [];
    const xs = [...Array<TickIntent>(2 * RIFLE_PERIOD_TICKS + 1).fill(FIRE), ...Array<TickIntent>(30).fill(IDLE_INTENT)];
    play(s, xs, { every: 1, phase: 0 }, (x) => {
      const cells = cellsOf(x.frame('cells'), 1);
      if (cells.size > 0) drawn.push(x.tick);
      if (allTinted(cells)) red.push(x.tick);
    });
    const health = s.state().actors[0]!.health;
    expect(health, 'three hits').toBe(30 - 3 * 5);
    const last = 1 + 2 * RIFLE_PERIOD_TICKS;
    expect(red).toEqual(Array.from({ length: last + HURT_TICKS - 1 }, (_, k) => k + 1));
    expect(drawn.filter((t) => t > last + HURT_TICKS).length, 'drawn on after it').toBeGreaterThan(10);
  });

  it.each([0, 1])(`at 30 Hz (the typesets on ticks of parity %i) a hit’s HURT_TICKS (${HURT_TICKS}) ticks span exactly 6 typesets`, (phase) => {
    const s = sessionWith(roomText(5, TARGET));
    const red: number[] = [];
    play(s, [FIRE, ...Array<TickIntent>(40).fill(IDLE_INTENT)], { every: 2, phase }, (x) => {
      if (allTinted(cellsOf(x.frame('cells'), 1))) red.push(x.tick);
    });
    expect(red, `phase ${phase}`).toEqual(Array.from({ length: 6 }, (_, k) => 1 + (1 - phase) + 2 * k));
  });
});

describe('a fist blow, through the Session (R9)', () => {
  // The blow lands on its strike's own tick, as the rifle's shot does, and lowers the creature's health, which is what
  // the hit record sees. A spitter (its wind-up has no warning letter) `d` cells ahead, facing away: unaware until
  // struck. Within FIST_REACH it is drawn large, standing on the view's bottom edge.
  const STRIKE = intent({ weapon: 3, fire: 1 });
  const ahead = (d: number): string[] => ['player 1.5 3.5 0', `spitter ${(1.5 + d).toFixed(3)} 3.5 0`];
  const NEAR = FIST_REACH - 0.1;

  it(`a blow stamps the creature in the hit record on its own tick, its HurtView age 0 on that frame; every cell of it is in the tint from that frame through age HURT_TICKS − 1 (${HURT_TICKS - 1}), and none at HURT_TICKS`, () => {
    const text = roomText(5, ahead(NEAR));
    const sim = createSim(parsed(text), 1);
    const r = createHitRecord(sim.act.n);
    const hv = createHurtView(sim.act.n);
    hitBeforeTick(r, sim);
    stepSim(sim, STRIKE);
    recordHits(r, sim);
    expect([sim.tick, r.creature[0], sim.act.cHealth[0]]).toEqual([1, 1, SPITTER_HEALTH - FIST_DAMAGE]);
    fillHurtView(r, sim, sim.tick, hv);
    expect([hv.age[1], hv.count]).toEqual([0, 0]);
    const s = sessionWith(text);
    expect(anyTinted(cellsOf(s.frame('cells'), 1)), 'before the blow').toBe(false);
    s.step(STRIKE);
    expect(s.state().actors[0]!.health, 'the blow').toBe(SPITTER_HEALTH - FIST_DAMAGE);
    const hit = s.tick;
    const looks = new Map<number, Map<string, Look>>([[hit, cellsOf(s.frame('cells'), 1)]]);
    while (s.tick < hit + HURT_TICKS + 2) {
      s.step(IDLE_INTENT);
      looks.set(s.tick, cellsOf(s.frame('cells'), 1));
    }
    for (let t = hit; t < hit + HURT_TICKS; t++) expect(allTinted(looks.get(t)!), `age ${t - hit}: every cell in the tint`).toBe(true);
    for (const t of [hit + HURT_TICKS, hit + HURT_TICKS + 1]) {
      expect(looks.get(t)!.size, `age ${t - hit}: drawn`).toBeGreaterThan(0);
      expect(anyTinted(looks.get(t)!), `age ${t - hit}: the tint gone`).toBe(false);
    }
  });

  it('control: a strike that lands no blow (the creature a tenth past FIST_REACH) stamps nothing and turns nothing red; it stays unaware', () => {
    const text = roomText(5, ahead(FIST_REACH + 0.1));
    const { hits } = hitsOf(parsed(text), 1, [STRIKE, ...Array<TickIntent>(HURT_TICKS + 2).fill(IDLE_INTENT)]);
    expect(hits).toEqual([]);
    const s = sessionWith(text);
    play(s, [STRIKE, ...Array<TickIntent>(HURT_TICKS + 2).fill(IDLE_INTENT)], { every: 1, phase: 0 }, (x) => {
      const cells = cellsOf(x.frame('cells'), 1);
      expect(cells.size, `tick ${x.tick}: drawn`).toBeGreaterThan(0);
      expect(anyTinted(cells), `tick ${x.tick}`).toBe(false);
    });
    expect(s.state().actors[0]).toMatchObject({ health: SPITTER_HEALTH, state: 'unaware' });
  });

  it.each(CADENCES)('a killing blow: a dying row from its tick, drawn where it fell, in its pain pose and the tint, on every typeset before M and none from M; its drop lies there, and walked over, it is taken ($label)', ({ every, phase }) => {
    const text = roomText(5, ahead(NEAR));
    const sim = createSim(parsed(text), 1);
    sim.act.cHealth[0] = FIST_DAMAGE;
    const r = createHitRecord(sim.act.n);
    const hv = createHurtView(sim.act.n);
    hitBeforeTick(r, sim);
    stepSim(sim, STRIKE);
    recordHits(r, sim);
    fillHurtView(r, sim, sim.tick, hv);
    expect(sim.act.cState[0]).toBe(CreatureState.dead);
    expect([hv.count, hv.entity[0], hv.killAge[0], hv.x[0], hv.y[0]]).toEqual([1, 1, 0, sim.act.cBody[0]!.x, sim.act.cBody[0]!.y]);
    const m = holdEnd(1);
    const s = sessionWith(text, (bare) => {
      bare.act.cHealth[0] = FIST_DAMAGE;
    });
    const shown: number[] = [];
    const typeset: number[] = [];
    const bad: string[] = [];
    play(s, [STRIKE, ...Array<TickIntent>(m + SIZE_EPOCH_TICKS).fill(IDLE_INTENT)], { every, phase }, (x) => {
      if (x.tick < 1) return;
      typeset.push(x.tick);
      const cells = cellsOf(x.frame('cells'), 1);
      if (cells.size === 0) return;
      shown.push(x.tick);
      if (!allTinted(cells) || !inPain(cells, 1)) bad.push(`tick ${x.tick}: ${[...cells.values()].map((c) => `${c.glyph}${c.fg}`).join(' ')}`);
    });
    expect(shown, 'drawn on every typeset before M, and on none from it').toEqual(typeset.filter((t) => t < m));
    expect(bad).toEqual([]);
    const drop = s.state().pickups.find((p) => p.from === 1);
    expect(drop).toMatchObject({ kind: 'ammo', taken: false, x: sim.act.cBody[0]!.x, y: sim.act.cBody[0]!.y });
    for (let k = 0; k < 30 && s.state().player.ammo === PLAYER_START_AMMO; k++) s.step(intent({ move: 1 }));
    expect(s.state().player.ammo).toBe(PLAYER_START_AMMO + AMMO_DROP);
    expect(s.state().pickups.some((p) => p.from === 1)).toBe(false);
  });
});

describe('a kill: the dying hold until M (R9)', () => {
  /** Each kill: its level, the intents, and the kill's tick (measured on a bare sim beside the session below). */
  const KILLS = [
    { name: 'a shell’s kill on tick 9 (M 40: held 31 ticks)', things: ['player 1.5 3.5 0', 'spitter 4.5 3.5 0'], intents: [LAUNCH], kill: 9 },
    { name: 'the rifle’s fourth hit on tick 19 (M 40)', things: ['player 1.5 3.5 0', 'gunner 6.5 3.5 0'], intents: Array<TickIntent>(19).fill(FIRE), kill: 19 },
    { name: 'the rifle’s fourth hit on tick 28 (M 40: the shortest hold, HURT_TICKS)', things: ['player 1.5 3.5 0', 'gunner 6.5 3.5 0'], intents: [...Array<TickIntent>(9).fill(IDLE_INTENT), ...Array<TickIntent>(19).fill(FIRE)], kill: 28 },
    { name: 'the rifle’s fourth hit on tick 29 (M 60)', things: ['player 1.5 3.5 0', 'gunner 6.5 3.5 0'], intents: [...Array<TickIntent>(10).fill(IDLE_INTENT), ...Array<TickIntent>(19).fill(FIRE)], kill: 29 },
  ] as const;

  for (const k of KILLS) {
    it.each(CADENCES)(`${k.name}: drawn where it fell, in its pain pose, in the tint and uppercase, on every typeset before M and on none from M ($label)`, ({ every, phase }) => {
      const text = roomText(5, k.things);
      const xs = [...k.intents, ...Array<TickIntent>(80).fill(IDLE_INTENT)];
      const { hits } = hitsOf(parsed(text), 1, xs);
      expect(hits.filter((h) => h.kill).map((h) => h.tick), 'the kill').toEqual([k.kill]);
      const m = holdEnd(k.kill);
      const sp = k.things[1]!.startsWith('spitter') ? 1 : 0;
      const s = sessionWith(text);
      const shown: number[] = [];
      const typeset: number[] = [];
      const bad: string[] = [];
      const vanish = createVanishCheck();
      play(s, xs, { every, phase }, (x) => {
        const cv = x.frame('cells');
        const ids = x.state().actors.filter((a) => a.state === 'alerted' || a.state === 'attacking').map((a) => a.id);
        observeVanishFrame(vanish, x.tick, cv, ids, ids.length);
        if (x.tick < k.kill) return;
        typeset.push(x.tick);
        const cells = cellsOf(cv, 1);
        if (cells.size === 0) return;
        shown.push(x.tick);
        if (!allTinted(cells) || !inPain(cells, sp)) bad.push(`tick ${x.tick}: ${[...cells.values()].map((c) => `${c.glyph}${c.fg}`).join(' ')}`);
      });
      expect(shown, 'drawn on every typeset before M, and on none from it').toEqual(typeset.filter((t) => t < m));
      expect(typeset.some((t) => t >= m + SIZE_EPOCH_TICKS), 'the run goes on well past M').toBe(true);
      expect(bad, 'in the tint and its pain pose, uppercase').toEqual([]);
      expect(vanish.blinks, 'vanish-check: a dead creature may vanish').toBe(0);
    });
  }

  it('a creature killed on the player’s death tick: the player (at 1 health) and the creature (at 5) both die on tick 16, and the creature is held until M (40), as any other', () => {
    const text = roomText(5, ['player 1.5 3.5 0', 'gunner 4.5 3.5 0', 'gunner 8.5 1.5 180']);
    const s = sessionWith(text, (sim) => {
      sim.act.health = 1;
      sim.act.cHealth[0] = 5;
    });
    const xs = [...Array<TickIntent>(15).fill(IDLE_INTENT), FIRE, ...Array<TickIntent>(50).fill(IDLE_INTENT)];
    const shown: number[] = [];
    let death = -1;
    let kill = -1;
    play(s, xs, { every: 1, phase: 0 }, (x) => {
      const st = x.state();
      if (death < 0 && !st.player.alive) death = x.tick;
      if (kill < 0 && st.actors[0]!.state === 'dead') kill = x.tick;
      const cells = cellsOf(x.frame('cells'), 1);
      if (kill >= 0 && cells.size > 0) {
        shown.push(x.tick);
        expect(allTinted(cells) && inPain(cells, 0), `tick ${x.tick}`).toBe(true);
      }
    });
    expect([death, kill]).toEqual([16, 16]);
    expect(shown).toEqual(Array.from({ length: holdEnd(16) - 16 }, (_, j) => 16 + j));
  });

  it('a shell’s kill after the player died (shells fly on): the player dies on tick 16, its shell kills on 36, and the creature is held until M (60)', () => {
    const text = roomText(5, ['player 1.5 3.5 0', 'gunner 8.5 1.5 180', 'spitter 12.5 3.5 0']);
    const s = sessionWith(text, (sim) => {
      sim.act.health = 1;
    });
    const xs = [LAUNCH, ...Array<TickIntent>(90).fill(IDLE_INTENT)];
    const shown: number[] = [];
    let death = -1;
    let kill = -1;
    play(s, xs, { every: 1, phase: 0 }, (x) => {
      const st = x.state();
      if (death < 0 && !st.player.alive) death = x.tick;
      if (kill < 0 && st.actors[1]!.state === 'dead') kill = x.tick;
      const cells = cellsOf(x.frame('cells'), 2);
      if (kill >= 0 && cells.size > 0) {
        shown.push(x.tick);
        expect(allTinted(cells) && inPain(cells, 1), `tick ${x.tick}`).toBe(true);
      }
    });
    expect([death, kill]).toEqual([16, 36]);
    expect(shown).toEqual(Array.from({ length: holdEnd(36) - 36 }, (_, j) => 36 + j));
  });
});

/** Every typeset of a replay at a layout (60 Hz): the frame's cells by tick, the hits (a bare sim beside), and each creature's in-view ticks. */
function replayLooks(name: string, layout: string): {
  readonly hits: { id: number; tick: number; kill: boolean }[];
  readonly looks: Map<number, Map<number, Map<string, Look>>>;
  readonly inViewAt: Map<number, Set<number>>;
  /** Each creature's species, by id. */
  readonly species: (id: number) => number;
  readonly last: number;
} {
  const rp = replay(name);
  const text = level(rp.header.level);
  const lv = parsed(text);
  const s = sessionForReplay(rp, text, { name, layout });
  const sim = createSim(lv, rp.header.seed);
  const r = createHitRecord(sim.act.n);
  const hits: { id: number; tick: number; kill: boolean }[] = [];
  const looks = new Map<number, Map<number, Map<string, Look>>>();
  const inViewAt = new Map<number, Set<number>>();
  const proj = createProjection(s.layout.cols, s.layout.rows, fovFor(s.layout));
  const look = (): void => {
    const cv = s.frame('cells');
    const per = new Map<number, Map<string, Look>>();
    const seen = new Set<number>();
    for (let i = 0; i < sim.act.n; i++) {
      const cells = cellsOf(cv, i + 1);
      if (cells.size > 0) per.set(i + 1, cells);
      if (inView(proj, sim, i)) seen.add(i + 1);
    }
    looks.set(s.tick, per);
    inViewAt.set(s.tick, seen);
  };
  look();
  for (const x of expandReplay(rp)) {
    hitBeforeTick(r, sim);
    stepSim(sim, x);
    recordHits(r, sim);
    for (let i = 0; i < sim.act.n; i++) if (r.creature[i] === sim.tick) hits.push({ id: i + 1, tick: sim.tick, kill: sim.act.cState[i] === CreatureState.dead });
    s.step(x, { render: 'every' });
    look();
  }
  return { hits, looks, inViewAt, species: (id) => sim.act.cSpecies[id - 1] ?? 0, last: s.tick };
}

describe('the replays', () => {
  it('crowd-alert (pixel4a-portrait): id2’s hits at 2, 8 and 14 (then 20 and 26) keep it red on every frame from 2 to 31, its kill at 32 holds it in pain on 32 and whenever it stands in view before 60, and nothing draws it from 60', () => {
    const { hits, looks, inViewAt, species, last } = replayLooks('crowd-alert', PORTRAIT);
    expect(hits.filter((h) => h.id === 2).map((h) => [h.tick, h.kill])).toEqual([[2, false], [8, false], [14, false], [20, false], [26, false], [32, true]]);
    const id2 = (t: number): Map<string, Look> => looks.get(t)?.get(2) ?? new Map();
    expect(id2(1).size, 'before the first hit: drawn').toBeGreaterThan(0);
    expect(anyTinted(id2(1)), 'before the first hit: not red').toBe(false);
    for (let t = 2; t < 32; t++) expect(allTinted(id2(t)), `tick ${t}`).toBe(true);
    const m = holdEnd(32);
    expect(m).toBe(60);
    const held: number[] = [];
    for (let t = 32; t < m; t++) {
      if (inViewAt.get(t)!.has(2)) expect(id2(t).size, `tick ${t}: in view, held`).toBeGreaterThan(0);
      if (id2(t).size === 0) continue;
      held.push(t);
      expect(allTinted(id2(t)) && inPain(id2(t), species(2)), `tick ${t}: red, in pain`).toBe(true);
    }
    expect(held, 'on the kill’s frame, and back in view before M').toEqual([32, 57, 58, 59]);
    for (let t = m; t <= last; t++) expect(id2(t).size, `tick ${t}`).toBe(0);
  }, REPLAY_TIMEOUT_MS);

  it('the dry run (pixel4a-portrait; tools/bots/dry-run.ts): the fist’s two blows on the dim-room gunner (id3) at 580 and 600, as the player walks into it: red on its first blow’s frame and the HURT_TICKS after, not red again until the second, its kill, which holds it in pain whenever it stands in view before 620, and nothing draws it from 620', () => {
    const { hits, looks, inViewAt, species, last } = replayLooks('dry-run', PORTRAIT);
    expect(hits.filter((h) => h.id === 3).map((h) => [h.tick, h.kill])).toEqual([[580, false], [600, true]]);
    const id3 = (t: number): Map<string, Look> => looks.get(t)?.get(3) ?? new Map();
    expect(id3(579).size, 'before the first blow: drawn').toBeGreaterThan(0);
    expect(anyTinted(id3(579)), 'before the first blow: not red').toBe(false);
    for (let t = 580; t < 580 + HURT_TICKS; t++) expect(allTinted(id3(t)), `tick ${t}`).toBe(true);
    for (let t = 580 + HURT_TICKS; t < 600; t++) {
      expect(id3(t).size, `tick ${t}: drawn`).toBeGreaterThan(0);
      expect(anyTinted(id3(t)), `tick ${t}: not red`).toBe(false);
    }
    const m = holdEnd(600);
    expect(m).toBe(620);
    const held: number[] = [];
    for (let t = 600; t < m; t++) {
      if (inViewAt.get(t)!.has(3)) expect(id3(t).size, `tick ${t}: in view, held`).toBeGreaterThan(0);
      if (id3(t).size === 0) continue;
      held.push(t);
      expect(allTinted(id3(t)) && inPain(id3(t), species(3)), `tick ${t}: red, in pain`).toBe(true);
    }
    expect(held[0], 'on the kill’s frame').toBe(600);
    for (let t = m; t <= last; t++) expect(id3(t).size, `tick ${t}`).toBe(0);
  }, REPLAY_TIMEOUT_MS);

  it.each(['crowd-alert', 'dry-run', 'weapon-switch'])('%s at pixel4a-landscape, the hit-red property: each survivor hit’s creature is red on each of its next HURT_TICKS frames it is drawn on (and on its hit’s frame), and on none after unless hit again; each killed creature is drawn, red, on every frame before its M it stands in view on, and never from M', (name) => {
    const { hits, looks, inViewAt, species, last } = replayLooks(name, LANDSCAPE);
    expect(hits.length).toBe({ 'crowd-alert': 18, 'dry-run': 19, 'weapon-switch': 4 }[name]);
    const cells = (id: number, t: number): Map<string, Look> => looks.get(t)?.get(id) ?? new Map();
    const bad: string[] = [];
    let redFrames = 0;
    let heldFrames = 0;
    for (const h of hits) {
      const next = hits.find((o) => o.id === h.id && o.tick > h.tick)?.tick ?? Infinity;
      if (!h.kill) {
        if (cells(h.id, h.tick).size === 0) bad.push(`id${h.id} not drawn on its hit’s frame ${h.tick}`);
        for (let t = h.tick; t < Math.min(next, last + 1); t++) {
          const c = cells(h.id, t);
          if (c.size === 0) continue;
          if (t < h.tick + HURT_TICKS) {
            redFrames++;
            if (!allTinted(c)) bad.push(`id${h.id} at ${t} (age ${t - h.tick}): not red`);
          } else if (anyTinted(c)) bad.push(`id${h.id} at ${t} (age ${t - h.tick}): still red`);
        }
        continue;
      }
      const m = holdEnd(h.tick);
      for (let t = h.tick; t <= last; t++) {
        const c = cells(h.id, t);
        if (t >= m) {
          if (c.size > 0) bad.push(`id${h.id} killed at ${h.tick}: drawn at ${t}, from M ${m}`);
          continue;
        }
        if (inViewAt.get(t)!.has(h.id) && c.size === 0) bad.push(`id${h.id} killed at ${h.tick}: in view at ${t}, not drawn`);
        if (c.size > 0) {
          heldFrames++;
          if (!allTinted(c) || !inPain(c, species(h.id))) bad.push(`id${h.id} killed at ${h.tick}: not red and in pain at ${t}`);
        }
      }
    }
    expect(bad).toEqual([]);
    expect(redFrames, 'red frames checked').toBeGreaterThanOrEqual(hits.filter((h) => !h.kill).length * 6);
    expect(heldFrames, 'dying frames checked').toBeGreaterThan(10);
  }, 2 * REPLAY_TIMEOUT_MS);

  // R5's threats first, with the dying hold: at every typeset that holds a dying row, a twin restored from the
  // snapshot with the kills' stamps taken out of its hit record (so no dying row) draws every live letter, warning
  // and projectile exactly where, and as, the frame does. The hit record ends the snapshot (render/hit-record.ts:
  // u32 player, u32 n, the n creature stamps, then immortal mode's ledger).
  describe.each(gateLayouts([PORTRAIT, LANDSCAPE]))('at %s: no live letter, warning or projectile loses a cell to a dying row', (layout) => {
    it.each(['crowd-alert', 'dry-run', 'stress-arena', 'weapon-switch'])('%s', (name) => {
      const rp = replay(name);
      const text = level(rp.header.level);
      const s = sessionForReplay(rp, text, { name, layout });
      const twin = sessionForReplay(rp, text, { name, layout });
      const n = s.state().actors.length;
      const threat = (cv: CellView, i: number, dead: Set<number>): boolean => {
        const role = cv.gpu[i * TEXEL_BYTES + ROLE]!;
        if (role === Role.projectileHead || role === Role.projectileTrail) return true;
        return role === Role.creatureLetter && !dead.has(cv.entity[i]!);
      };
      let checked = 0;
      let differed = 0;
      const bad: string[] = [];
      const kills = new Map<number, number>();
      for (const x of expandReplay(rp)) {
        s.step(x, { render: 'every' });
        const st = s.state();
        for (const a of st.actors) if (a.state === 'dead' && !kills.has(a.id)) kills.set(a.id, s.tick);
        const dead = new Set([...kills.keys()]);
        if (![...kills.values()].some((k) => s.tick < holdEnd(k))) continue;
        checked++;
        const snap = s.snapshot();
        const v = new DataView(snap.buffer);
        const stamps = snap.length - hitRecordBytes(n) + 8;
        for (const id of dead) v.setUint32(stamps + 4 * (id - 1), 0, true);
        twin.restore(snap);
        const a = s.frame('cells');
        const b = twin.frame('cells');
        if (!Buffer.from(a.gpu).equals(Buffer.from(b.gpu))) differed++;
        for (let i = 0; i < b.entity.length; i++) {
          if (!threat(b, i, dead)) continue;
          const o = i * TEXEL_BYTES;
          const same = a.gpu.subarray(o, o + TEXEL_BYTES).every((byte, k) => byte === b.gpu[o + k]) && a.entity[i] === b.entity[i] && a.depth[i] === b.depth[i];
          if (!same && bad.length < 10) bad.push(`tick ${s.tick}: cell ${i}, ${b.gpu[o + ROLE] === Role.creatureLetter ? `entity ${b.entity[i]}'s letter` : 'a projectile'} lost`);
        }
        expect(twin.frame('cells').entity.some((e) => dead.has(e)), `tick ${s.tick}: the twin draws no dying row`).toBe(false);
      }
      expect(bad).toEqual([]);
      expect(checked, 'frames with a dying row').toBeGreaterThan(name === 'weapon-switch' ? 10 : 50);
      expect(differed, 'frames the dying rows changed').toBeGreaterThan(0);
    }, gateTimeout(4 * REPLAY_TIMEOUT_MS));
  });
});
