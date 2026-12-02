// Drops drawn as ammo (origin R24, at the user's request: killed creatures drop some ammo; R3: ammo's own look).
//
// The pickup view (sim/actors.ts fillPickupView) lists, after the level's pickups, every dead creature's drop not yet
// taken, in creature order: kind ammo, at the point the creature fell (dX, dY), its entity the pickup range continued
// (pickupId(nPickups + i), 1 + n + MAX_PROJECTILES + nPickups + i), on the live floor under it (its height through
// floorUnderIn's slot every tick, so on a lift it rides the lift's floor). A taken drop leaves it on its own tick, so
// that tick's frame no longer draws it. The view holds the level's pickups and every creature's drop at once (sim/
// state.ts sizes it nPickups + n), and the typesetter's pickup-form latch, sized from it (session.ts), holds them all
// without growing.
//
// The actor pass draws a drop exactly as level ammo (typeset/actor-pass.ts claimPickups): `{=}` (AMMO_MID) near, `$`
// far, the pickup family, the BANDS.pickupForm hysteresis keyed by its entity. It is drawn from the kill tick, under
// the dying hold (R9): the dying creature claims at body priority, which beats the pickup's, so until M (the first
// multiple of SIZE_EPOCH_TICKS at or after kill + HURT_TICKS) the drop shows only in the figure's holes, and from M
// whole, its cells unchanged while the camera holds still. In place a drop's cells change only on the kill's typeset,
// on a size epoch inside the hold (the held figure re-sized), at M and on the take (R14), so a kill with no epoch in
// its hold leaves each cell one rise. A shut door hides one in its cell (the depth clip) while the view still lists
// it; the door opened, it is drawn again (only a restored state holds a drop under a shut door: a door, once opened,
// stays open, and a drop lies where its creature fell, in an open cell). Its latch entry is render state in the
// snapshot: a twin restored at every
// tick of a drop stream draws the same frame, and with the latch emptied it draws `$` where the band kept `{=}`.
//
// Some cases script a kill on a bare sim (a creature's health set to one shot's damage, or a creature placed by hand),
// and a session starts from that state through a restore of an edited snapshot.

import { describe, expect, it } from 'vitest';
import { cellIndex, createCellBuffer, FG, FLAGS, GLYPH, ROLE, TEXEL_BYTES, type CellView } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { createSession } from '../../src/core/dev-formats.ts';
import { parseLevel, type Level } from '../../src/core/level/format.ts';
import { simYaw } from '../../src/core/math/angle.ts';
import { castFrame, createCaster } from '../../src/core/render/caster.ts';
import { createActorView, createPickupView, createProjectileView, MAX_ACTORS, PickupKind, type PickupView } from '../../src/core/render/contracts.ts';
import { HURT_TICKS } from '../../src/core/render/hit-record.ts';
import { createProjection, renderYawFor } from '../../src/core/render/projection.ts';
import type { Session } from '../../src/core/session.ts';
import { CreatureState, pickupId } from '../../src/core/sim/actors.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, decodeSimInto, encodeSim, stepSim, type Sim } from '../../src/core/sim/state.ts';
import { floorUnder, MoverPhase, useCell } from '../../src/core/sim/world.ts';
import { AMMO_DROP, EYE_HEIGHT, MAX_PROJECTILES, MAX_RANGE, PICKUP_RADIUS, PLAYER_RADIUS, RIFLE_DAMAGE, STEP_HEIGHT, USE_REACH } from '../../src/core/tuning.ts';
import { AMMO_MID } from '../../src/core/typeset/actor-pass.ts';
import { findR3Violation } from '../../src/core/typeset/classes.ts';
import { SIZE_EPOCH_TICKS, SIZE_EPOCH_WINDOW } from '../../src/core/typeset/creature-art.ts';
import { Family, SHADES } from '../../src/core/typeset/palette.gen.ts';
import { createTypesetter, typesetFrame } from '../../src/core/typeset/typesetter.ts';
import { level as levelText } from '../determinism/shared.ts';
import { gateLayouts } from '../gate-matrix.ts';
import { level as sceneLevel } from '../render/scene.ts';

const PORTRAIT = 'pixel4a-portrait';
const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const FIRE = intent({ fire: 1 });
const WALK = intent({ move: 1 });
const BACK = intent({ move: -1 });
const USE = intent({ use: 1 });
const NEAR_FORM = `{${AMMO_MID}}`;
/** A drop's colour in full light: the pickup family's lit shade. */
const LIT = Family.pickup * SHADES + 3;
/** M: the first multiple of SIZE_EPOCH_TICKS at or after kill + HURT_TICKS, the first tick the dying hold no longer draws. */
const holdEnd = (kill: number): number => Math.ceil((kill + HURT_TICKS) / SIZE_EPOCH_TICKS) * SIZE_EPOCH_TICKS;
const CADENCES = [
  { label: '60 Hz', every: 1, phase: 0 },
  { label: '30 Hz, the typesets on even ticks', every: 2, phase: 0 },
  { label: '30 Hz, the typesets on odd ticks', every: 2, phase: 1 },
] as const;

/** Level text: the plan's '#' cells solid, the rest ceiling digit 8 and floor 0 unless `floor` is given, in full light (the default), with `tags` when given. */
function text(plan: readonly string[], things: readonly string[], o: { readonly tags?: readonly string[]; readonly floor?: readonly string[] } = {}): string {
  const fill = (d: string): string[] => plan.map((row) => [...row].map((c) => (c === '#' ? '0' : d)).join(''));
  return ['#level format=v1 id=drops', '[plan]', ...plan, '[floor]', ...(o.floor ?? fill('0')), '[ceil]', ...fill('8'), ...(o.tags === undefined ? [] : ['[tags]', ...o.tags]), '[things]', ...things, ''].join('\n');
}
function parsed(t: string): Level {
  const r = parseLevel(t);
  if (!r.ok) throw new Error(`${r.line}:${r.col}: ${r.reason}`);
  return r.level;
}
/** A room `w` cells long (x 1..w) and `rows` deep (y 1..rows) inside. */
const roomText = (w: number, rows: number, things: readonly string[]): string =>
  text(['#'.repeat(w + 2), ...Array.from({ length: rows }, () => `#${'.'.repeat(w)}#`), '#'.repeat(w + 2)], things);
/** A corridor 13 cells long (x 1-13 on y = 1) whose cell x = 7 carries `tag` (a door '=' or a lift '~'); the player at x 2.5 facing east, an unaware gunner beyond it. */
const corridor = (tag: string, floor?: readonly string[]): string =>
  text(['#'.repeat(15), `#${'.'.repeat(13)}#`, '#'.repeat(15)], ['player 2.5 1.5 0', 'gunner 11.5 1.5 0'], {
    tags: ['.'.repeat(15), `${'.'.repeat(7)}${tag}${'.'.repeat(7)}`, '.'.repeat(15)],
    ...(floor === undefined ? {} : { floor }),
  });

/** Creature i's drop's entity: the pickup range continued past the level's pickups. */
const dropId = (s: Sim, i: number): number => 1 + s.act.n + MAX_PROJECTILES + s.act.nPickups + i;

/** A session on `t` at pixel4a-portrait, from the state a bare sim of it reaches under `edit` (restored from an edited snapshot). */
function sessionWith(t: string, edit: (s: Sim) => void, layout = PORTRAIT): Session {
  const s = createSession({ level: t, seed: 1, layout, name: 'drops' });
  const bare = createSim(parsed(t), 1);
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
  readonly ent: number;
}
/** The cells of a frame's logical window whose texel passes `keep`, "col,row" → its texel. */
function cellsWhere(cv: CellView, keep: (ent: number, role: number) => boolean): Map<string, Look> {
  const out = new Map<string, Look>();
  for (let row = 0; row < cv.meta.rows; row++) {
    for (let col = 0; col < cv.meta.cols; col++) {
      const i = cellIndex(cv.meta.stride, col, row);
      const o = i * TEXEL_BYTES;
      const ent = cv.entity[i]!;
      const role = cv.gpu[o + ROLE]!;
      if (keep(ent, role)) out.set(`${col},${row}`, { glyph: String.fromCharCode(0x20 + cv.gpu[o + GLYPH]!), fg: cv.gpu[o + FG]!, role, flags: cv.gpu[o + FLAGS]!, ent });
    }
  }
  return out;
}
const cellsOf = (cv: CellView, ent: number): Map<string, Look> => cellsWhere(cv, (e) => e === ent);
const pickupCells = (cv: CellView): Map<string, Look> => cellsWhere(cv, (_, role) => role === Role.pickup);
const creatureCells = (cv: CellView, ent: number): Map<string, Look> => cellsWhere(cv, (e, role) => e === ent && (role === Role.creatureLetter || role === Role.creatureBody));
const xy = (k: string): [number, number] => k.split(',').map(Number) as [number, number];
/** The glyphs of `cells` in reading order. */
const textOf = (cells: Map<string, Look>): string =>
  [...cells]
    .map(([k, c]) => [...xy(k), c.glyph] as const)
    .sort((a, b) => a[1] - b[1] || a[0] - b[0])
    .map((c) => c[2])
    .join('');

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

const run = (s: Sim, n: number, i: TickIntent = IDLE_INTENT): void => {
  for (let t = 0; t < n; t++) stepSim(s, i);
};
/** The view's row whose entity is `ent`, or -1. */
const rowOf = (v: PickupView, ent: number): number => {
  for (let k = 0; k < v.count; k++) if (v.entity[k] === ent) return k;
  return -1;
};
/** The view's rows as plain values. */
const rowsOf = (v: PickupView): { x: number; y: number; z: number; kind: number; entity: number }[] =>
  Array.from({ length: v.count }, (_, k) => ({ x: v.x[k]!, y: v.y[k]!, z: v.z[k]!, kind: v.kind[k]!, entity: v.entity[k]! }));

/** Puts gunner i at (x, y) at 1 health on the tick the rifle is ready, and shoots it there. */
function shootAt(s: Sim, i: number, x: number, y: number): void {
  while (s.act.fireCooldown > 1) stepSim(s, IDLE_INTENT);
  const b = s.act.cBody[i]!;
  b.x = x;
  b.y = y;
  s.act.cHealth[i] = 1;
  stepSim(s, FIRE);
  if (s.act.cState[i] !== CreatureState.dead) throw new Error(`gunner ${i} should be dead`);
}

describe('the pickup view lists the drops after the level pickups (sim/actors.ts fillPickupView)', () => {
  it('a kill puts its drop in the view on its own tick: kind ammo where the creature fell, its entity the pickup range continued, on the floor under it; in creature order, whatever the order of the kills; gone from the view on the tick it is taken', () => {
    // A health pickup out of the player's way stays on the floor throughout: the view keeps its row first.
    const s = createSim(parsed(roomText(12, 3, ['player 1.5 2.5 0', 'health 11.5 3.5', 'gunner 6.5 2.5 0', 'gunner 9.5 2.5 0'])), 1);
    const level = { x: 11.5, y: 3.5, z: 0, kind: PickupKind.health, entity: pickupId(s.act, 0) };
    expect(rowsOf(s.pickups)).toEqual([level]);
    const drop = (i: number, x: number, y: number) => ({ x, y, z: floorUnder(s.world, x, y, PICKUP_RADIUS) / 16, kind: PickupKind.ammo, entity: dropId(s, i) });
    expect(dropId(s, 0)).toBe(pickupId(s.act, s.act.nPickups));
    // Creature 1 dies first, at 4.5: its drop is listed on the kill's own tick.
    shootAt(s, 1, 4.5, 2.5);
    expect(rowsOf(s.pickups)).toEqual([level, drop(1, 4.5, 2.5)]);
    // Then creature 0, at 8.5: listed before creature 1's, in creature order.
    shootAt(s, 0, 8.5, 2.5);
    expect(rowsOf(s.pickups)).toEqual([level, drop(0, 8.5, 2.5), drop(1, 4.5, 2.5)]);
    run(s, 100);
    expect(rowsOf(s.pickups), 'a drop never expires').toEqual([level, drop(0, 8.5, 2.5), drop(1, 4.5, 2.5)]);
    // Walked over, creature 1's drop is taken, and leaves the view on that tick; creature 0's stays.
    const ammo = s.act.ammo;
    let t = 0;
    while (s.act.cDrop[1] === 0 && t++ < 200) stepSim(s, WALK);
    expect([s.act.cDrop[1], s.act.ammo]).toEqual([1, ammo + AMMO_DROP]);
    expect(rowsOf(s.pickups)).toEqual([level, drop(0, 8.5, 2.5)]);
  });

  it('on a lift the drop rides the lift’s floor: its row’s z is the lift’s height under it on every tick as the lift rises back, and the frame draws it higher', () => {
    // The lift at x = 7: floor digit 2 at rest, too high to climb, lowered to 0. A gunner killed 0.1 inside it.
    const t = corridor('~', ['0'.repeat(15), `0${'0'.repeat(6)}2${'0'.repeat(6)}0`, '0'.repeat(15)]);
    const edit = (b: Sim): void => {
      const lift = b.world.grid.w + 7;
      useCell(b.world, lift, 0);
      for (let k = 0; k < 60 && b.world.grid.floorH[lift] !== 0; k++) stepSim(b, IDLE_INTENT);
      const g = b.act.cBody[0]!;
      g.x = 7.1;
      g.y = 1.5;
      g.z = 0;
      b.act.cHealth[0] = 1;
    };
    const s = createSim(parsed(t), 1);
    edit(s);
    const g = s.world.grid;
    const lift = g.w + 7;
    expect(g.floorH[lift]).toBe(0);
    const top = createSim(parsed(t), 1).world.grid.floorH[lift]!;
    expect(top).toBeGreaterThan(STEP_HEIGHT);
    stepSim(s, FIRE);
    expect(s.act.cState[0]).toBe(CreatureState.dead);
    const heights = new Set<number>();
    for (let k = 0; k < 400; k++) {
      const r = rowOf(s.pickups, dropId(s, 0));
      expect(r, `tick ${s.tick}`).toBeGreaterThanOrEqual(0);
      expect([s.pickups.x[r], s.pickups.y[r], s.pickups.z[r]], `tick ${s.tick}`).toEqual([7.1, 1.5, g.floorH[lift]! / 16]);
      heights.add(g.floorH[lift]!);
      stepSim(s, IDLE_INTENT);
    }
    expect(g.floorH[lift], 'the lift back at its top').toBe(top);
    expect(heights.size, 'every height of its rise').toBeGreaterThan(2);
    // Drawn: with the lift lowered (once the dying hold is over) and again at its top, a row higher.
    const ss = sessionWith(t, edit);
    ss.step(FIRE, { render: 'every' });
    const kill = ss.tick;
    expect(ss.state().actors[0]!.state).toBe('dead');
    const rowsAt = new Map<number, number>();
    for (let k = 0; k < 400; k++) {
      const d = cellsOf(ss.frame('cells'), dropId(s, 0));
      if (ss.tick >= holdEnd(kill) && d.size > 0) {
        expect(textOf(d), `tick ${ss.tick}`).toBe(NEAR_FORM);
        rowsAt.set(ss.tick, xy([...d.keys()][0]!)[1]);
      }
      ss.step(IDLE_INTENT, { render: 'every' });
    }
    const rows = [...rowsAt.values()];
    expect(rows.length, 'drawn on the lift lowered and raised').toBeGreaterThan(300);
    expect(Math.min(...rows), 'higher on the raised lift').toBeLessThan(rows[0]!);
    expect(rows.at(-1)).toBe(Math.min(...rows));
  });

  it.each(['typesetter-test', 'stress-arena', 'alloc-range', 'bakeoff'])('%s: the view holds every level pickup and every creature’s drop at once (capacity nPickups + n); with every creature dead it lists them all, the drops last', (id) => {
    const lv = parsed(levelText(id));
    const bare = createSim(lv, 42);
    expect(bare.pickups.capacity).toBe(bare.act.nPickups + bare.act.n);
    for (let i = 0; i < bare.act.n; i++) bare.act.cState[i] = CreatureState.dead;
    const s = createSim(lv, 42);
    expect(decodeSimInto(s, encodeSim(bare))).toEqual({ ok: true });
    expect(s.pickups.count).toBe(s.act.nPickups + s.act.n);
    for (let i = 0; i < s.act.n; i++) {
      const k = s.act.nPickups + i;
      expect([s.pickups.kind[k], s.pickups.entity[k], s.pickups.x[k], s.pickups.y[k]], `creature ${i}`).toEqual([PickupKind.ammo, dropId(s, i), s.act.cBody[i]!.x, s.act.cBody[i]!.y]);
    }
  });
});

describe('drawn as ammo', () => {
  it.each([
    ['near', 5, NEAR_FORM],
    ['far', 12, '$'],
  ] as const)('%s (%i cells): a drop is drawn exactly as a level ammo pickup at its point, `{=}` near and `$` far in the pickup family; only the entity differs, the drop’s', (_, d, form) => {
    const x = (1.5 + d).toFixed(3);
    const level = sessionWith(roomText(18, 3, ['player 1.5 2.5 0', `ammo ${x} 2.5`]), () => {});
    const killText = roomText(18, 3, ['player 1.5 2.5 0', `gunner ${x} 2.5 180`]);
    const drop = sessionWith(killText, (b) => {
      b.act.cHealth[0] = RIFLE_DAMAGE;
    });
    const xs = [FIRE, ...Array<TickIntent>(holdEnd(1) + 10).fill(IDLE_INTENT)];
    for (const i of xs) {
      level.step(i, { render: 'every' });
      drop.step(i, { render: 'every' });
    }
    expect(drop.state().actors[0]!.state).toBe('dead');
    const a = pickupCells(level.frame('cells'));
    const b = pickupCells(drop.frame('cells'));
    expect(textOf(b)).toBe(form);
    for (const c of b.values()) expect([c.fg, c.ent]).toEqual([LIT, dropId(createSim(parsed(killText), 1), 0)]);
    const look = (m: Map<string, Look>) => [...m].map(([k, c]) => [k, c.glyph, c.fg, c.role, c.flags]);
    expect(look(b)).toEqual(look(a));
  });

  it('a shut door hides a drop in its cell, while the view still lists it; the door opened from beside it, the drop is drawn again, and not taken', () => {
    // The corridor's door at x = 7, opened by hand on the bare sim; a gunner killed 0.1 inside it, the door open.
    const t = corridor('=');
    const s = sessionWith(t, (b) => {
      const door = b.world.grid.w + 7;
      useCell(b.world, door, 0);
      for (let k = 0; k < 60 && b.world.movers[0]!.phase !== MoverPhase.open; k++) stepSim(b, IDLE_INTENT);
      const g = b.act.cBody[0]!;
      g.x = 7.1;
      g.y = 1.5;
      b.act.cHealth[0] = 1;
    });
    const id = dropId(createSim(parsed(t), 1), 0);
    s.step(FIRE, { render: 'every' });
    const kill = s.tick;
    expect(s.state().actors[0]!.state).toBe('dead');
    const listed = (): boolean => s.state().pickups.some((p) => p.id === id && !p.taken);
    const open = (): boolean => s.state().movers[0]!.travel === s.state().movers[0]!.span;
    // Open: drawn once the dying hold is over.
    while (s.tick < holdEnd(kill)) s.step(IDLE_INTENT, { render: 'every' });
    expect(open()).toBe(true);
    expect(textOf(cellsOf(s.frame('cells'), id))).toBe(NEAR_FORM);
    // Shut over the drop by hand, as a restored state can hold it: the snapshot's sim (after its 12-byte head; encodeSim's
    // layout, a 60-byte header, 24 bytes a mover, then the grid's floorH and ceilH, an int16 a cell) with the door's
    // record at rest (travel 0, timer 0) and its cell's ceiling at its floor, as sim/world.ts applyMover leaves a door
    // at travel 0. The restore check takes it, and the restore draws it.
    const snap = s.snapshot();
    const v = new DataView(snap.buffer, snap.byteOffset, snap.byteLength);
    const lv = parsed(t);
    const cell = lv.grid.w + 7;
    v.setFloat64(12 + 60, 0, true);
    v.setFloat64(12 + 60 + 8, 0, true);
    v.setUint8(12 + 60 + 16, MoverPhase.rest);
    v.setInt16(12 + 60 + 24 + 2 * lv.grid.w * lv.grid.h + 2 * cell, lv.grid.floorH[cell]!, true);
    s.restore(snap);
    expect([s.state().movers[0]!.phase, s.state().movers[0]!.travel]).toEqual(['rest', 0]);
    // Shut, it hides the drop, which the view still lists; nothing opens it but a use.
    let shut = 0;
    for (let k = 0; k < 200; k++) {
      if (k > 0) s.step(IDLE_INTENT, { render: 'every' });
      if (s.state().movers[0]!.travel !== 0) continue;
      shut++;
      expect(cellsOf(s.frame('cells'), id).size, `tick ${s.tick}: shut`).toBe(0);
      expect(listed(), `tick ${s.tick}`).toBe(true);
    }
    expect(shut, 'ticks shut').toBe(200);
    // The player walks to within USE_REACH of the door, outside the take radius, and opens it.
    while (s.state().player.x < 6.1) s.step(WALK, { render: 'every' });
    expect(7 - s.state().player.x).toBeLessThanOrEqual(USE_REACH);
    expect(7.1 - s.state().player.x).toBeGreaterThan(PLAYER_RADIUS + PICKUP_RADIUS);
    const ammo = s.state().player.ammo;
    s.step(USE, { render: 'every' });
    let shown = -1;
    for (let k = 0; k < 60 && shown < 0; k++) {
      if (cellsOf(s.frame('cells'), id).size > 0) shown = s.tick;
      else s.step(IDLE_INTENT, { render: 'every' });
    }
    expect(shown, 'drawn again').toBeGreaterThan(0);
    expect(textOf(cellsOf(s.frame('cells'), id))).toBe(NEAR_FORM);
    expect([s.state().player.ammo, listed()]).toEqual([ammo, true]);
  });
});

describe('under the dying hold (R9): the dying creature’s cells win until M, then the drop shows whole', () => {
  /** The gunner `d` cells ahead of the player, killed by the first shot on tick 1. */
  const scene = (d: number): { text: string; id: number } => {
    const t = roomText(24, 5, ['player 1.5 3.5 0', `gunner ${(1.5 + d).toFixed(3)} 3.5 180`]);
    return { text: t, id: dropId(createSim(parsed(t), 1), 0) };
  };
  const KILL = 1;
  const M = holdEnd(KILL);

  /** Every typeset of the kill stream at a cadence: the drop's cells and the dying creature's, by tick. */
  function hold(d: number, cadence: { every: number; phase: number }): { drop: Map<number, Map<string, Look>>; creature: Map<number, Map<string, Look>> } {
    const { text: t, id } = scene(d);
    const s = sessionWith(t, (b) => {
      b.act.cHealth[0] = RIFLE_DAMAGE;
    });
    const drop = new Map<number, Map<string, Look>>();
    const creature = new Map<number, Map<string, Look>>();
    play(s, [FIRE, ...Array<TickIntent>(M + 2 * SIZE_EPOCH_TICKS).fill(IDLE_INTENT)], cadence, (x) => {
      if (x.tick === KILL) expect(x.state().actors[0]!.state, 'the kill').toBe('dead');
      if (x.tick < KILL) return;
      const cv = x.frame('cells');
      drop.set(x.tick, cellsOf(cv, id));
      creature.set(x.tick, creatureCells(cv, 1));
    });
    return { drop, creature };
  }

  /** The drop's cells from M: `{=}` in one row, the same cells and colours on every typeset (the camera holds still), the creature gone. */
  function whole(h: ReturnType<typeof hold>): Map<string, Look> {
    const from = [...h.drop].filter(([t]) => t >= M);
    expect(from.length).toBeGreaterThan(10);
    const first = from[0]![1];
    expect(textOf(first)).toBe(NEAR_FORM);
    expect(new Set([...first.keys()].map((k) => xy(k)[1])).size, 'one row').toBe(1);
    for (const c of first.values()) expect([c.role, c.fg]).toEqual([Role.pickup, LIT]);
    for (const [t, cells] of from) {
      expect([...cells], `tick ${t}`).toEqual([...first]);
      expect(h.creature.get(t)!.size, `tick ${t}: the hold is over`).toBe(0);
    }
    return first;
  }

  it.each(CADENCES)('3 cells away ($label): from the kill tick its braces show in the figure’s holes and its `=` is the dying creature’s, until M; from M, `{=}` whole', (cadence) => {
    const h = hold(3, cadence);
    const cells = whole(h);
    const before = [...h.drop].filter(([t]) => t < M);
    expect(before.length, 'typesets during the hold').toBeGreaterThan(5);
    expect(before[0]![0], 'from the first typeset at or after the kill').toBeLessThanOrEqual(KILL + cadence.every);
    for (const [t, shown] of before) {
      const dying = h.creature.get(t)!;
      expect(dying.size, `tick ${t}: held`).toBeGreaterThan(0);
      expect(textOf(shown), `tick ${t}: the braces in the holes`).toBe(`{}`);
      for (const [k, c] of cells) {
        if (shown.has(k)) expect(shown.get(k), `tick ${t}, ${k}`).toEqual(c);
        else expect(dying.has(k), `tick ${t}, ${k}: the dying creature’s cell`).toBe(true);
      }
    }
  });

  it('5 cells away: the dying figure covers the whole drop until M; from M, `{=}` whole', () => {
    const h = hold(5, CADENCES[0]);
    const cells = whole(h);
    for (const [t, shown] of h.drop) {
      if (t >= M) continue;
      expect(shown.size, `tick ${t}`).toBe(0);
      for (const k of cells.keys()) expect(h.creature.get(t)!.has(k), `tick ${t}, ${k}`).toBe(true);
    }
  });
});

describe('in place, a drop’s cells change only on its kill’s tick, a size epoch of its hold, M and its take (R14)', () => {
  // With the camera still, whether a cell shows the drop, and its look, can change only where something else in the
  // frame does: the kill's own typeset (the drop appears in the figure's holes), a size epoch inside the dying hold
  // (the held figure takes its new size there: typeset/creature-art.ts, at most 3 a second), M (the figure goes), and
  // the take. A kill whose hold holds no epoch (one on tick 1: M is 20) leaves each cell one rise, then one look to the
  // last frame.
  const isEpoch = (t: number): boolean => t % SIZE_EPOCH_TICKS < SIZE_EPOCH_WINDOW;
  /** An unaware gunner facing away `d` cells ahead in the room, one shot from death. */
  const ahead = (d: number): { text: string; edit: (b: Sim) => void } => ({
    text: roomText(18, 3, ['player 1.5 2.5 0', `gunner ${(1.5 + d).toFixed(3)} 2.5 0`]),
    edit: (b) => {
      b.act.cHealth[0] = RIFLE_DAMAGE;
    },
  });
  /** The corridor's gunner, latched at its spawn 9 cells ahead, moved to 4.6 cells on tick 8 and one shot from death: its size lags until the epoch of tick 20. */
  const lagging = {
    text: corridor('.'),
    edit: (b: Sim): void => {
      run(b, 8);
      b.act.cBody[0]!.x = 7.1;
      b.act.cHealth[0] = 1;
    },
  };
  it.each([
    { name: 'far, 12 cells, killed on tick 1', ...ahead(12), kill: 1, form: '$' },
    { name: 'near, 5 cells, killed on tick 1', ...ahead(5), kill: 1, form: NEAR_FORM },
    { name: 'in the holes, 3 cells, killed on tick 1', ...ahead(3), kill: 1, form: NEAR_FORM },
    { name: 'far, 12 cells, killed on tick 9 (M 40)', ...ahead(12), kill: 9, form: '$' },
    { name: 'in the holes, 3 cells, killed on tick 9', ...ahead(3), kill: 9, form: NEAR_FORM },
    { name: 'its size lagging, 4.6 cells, killed on tick 9: the held figure re-sized at the epoch of tick 20 changes a drop cell, whole again at M', ...lagging, kill: 9, form: NEAR_FORM },
  ])('$name: with the camera still for 300 ticks, each change of a drop cell lands on the kill tick, an epoch inside the hold or M; from M one look to the last frame; the take, the player walking, ends it', ({ text: t, edit, kill, form }) => {
    const s = sessionWith(t, edit);
    const id = dropId(createSim(parsed(t), 1), 0);
    const m = holdEnd(kill);
    const look = (c: Look): string => `${c.glyph} ${c.fg} ${c.role} ${c.flags}`;
    let prev = new Map<string, string>();
    const changed = new Set<number>();
    /** Per cell: the ticks it shows the drop, and its looks from M. */
    const runs = new Map<string, { ticks: number[]; looks: Set<string> }>();
    while (s.tick < kill + 300) {
      s.step(s.tick + 1 === kill ? FIRE : IDLE_INTENT, { render: 'every' });
      if (s.tick === kill) expect(s.state().actors[0]!.state, 'the kill').toBe('dead');
      const cur = new Map([...cellsOf(s.frame('cells'), id)].map(([key, c]) => [key, look(c)] as const));
      for (const key of new Set([...prev.keys(), ...cur.keys()])) if (prev.get(key) !== cur.get(key)) changed.add(s.tick);
      for (const [key, l] of cur) {
        const e = runs.get(key) ?? { ticks: [], looks: new Set<string>() };
        e.ticks.push(s.tick);
        if (s.tick >= m) e.looks.add(l);
        runs.set(key, e);
      }
      prev = cur;
    }
    const last = s.tick;
    expect(textOf(cellsOf(s.frame('cells'), id))).toBe(form);
    expect([...changed].filter((x) => !(x === kill || x === m || (x > kill && x < m && isEpoch(x)))), 'changes off the kill, the epochs and M').toEqual([]);
    if (t === lagging.text) expect([...changed].filter((x) => x > kill && x < m), 'the re-size at the epoch').toEqual([SIZE_EPOCH_TICKS]);
    expect(runs.size, 'the cells it draws').toBe(form.length);
    for (const [key, e] of runs) {
      expect(e.looks.size, `${key}: one look from M`).toBe(1);
      expect(e.ticks.filter((x) => x >= m), `${key}: from M on every frame`).toEqual(Array.from({ length: last - m + 1 }, (_, k) => m + k));
      if (kill === 1) expect(e.ticks, `${key}: one rise, then shown to the last frame`).toEqual(Array.from({ length: last - e.ticks[0]! + 1 }, (_, k) => e.ticks[0]! + k));
    }
    // The take: the player walks to it, and the take tick's own frame no longer draws it.
    let taken = -1;
    for (let k = 0; k < 400 && taken < 0; k++) {
      s.step(WALK, { render: 'every' });
      if (!s.state().pickups.some((p) => p.id === id)) taken = s.tick;
    }
    expect(taken, 'taken').toBeGreaterThan(0);
    expect(cellsOf(s.frame('cells'), id).size).toBe(0);
  });
});

describe('the pickup-form latch holds every pickup and drop without growing (the allocation-free frame path)', () => {
  /** The combat tests' lit 48 × 21 room, its eye at (2.5, 10.5) looking east along y = 10.5. */
  const world = () => {
    const rows = ['#'.repeat(48)];
    for (let y = 1; y < 20; y++) rows.push(`#${'.'.repeat(46)}#`);
    rows.push('#'.repeat(48));
    const lv = sceneLevel({ plan: rows, things: ['player 2.5 10.5'] });
    lv.grid.staticLight.fill(255);
    const proj = createProjection(40, 16, 70);
    const c = createCaster(proj);
    return { g: lv.grid, proj, c, buf: createCellBuffer({ cols: 40, rows: 16, M: proj.M }), pose: { x: 2.5, y: 10.5, eyeZ: EYE_HEIGHT / 16 } };
  };
  /** `n` rows of `from` (kinds and entities kept), every one on the eye's line ahead, half a cell apart. */
  const inView = (from: PickupView, n: number): PickupView => {
    const v = createPickupView(n);
    for (let k = 0; k < n; k++) {
      v.x[k] = 4 + k / 2;
      v.y[k] = 10.5;
      v.z[k] = 0;
      v.kind[k] = from.kind[k] ?? PickupKind.ammo;
      v.entity[k] = from.entity[k] ?? 1000 + k;
    }
    v.count = n;
    return v;
  };

  it('typesetter-test, the biggest level (6 pickups, 26 creatures), every creature dead: a typesetter sized for the sim’s views draws all 32 rows and latches each, its latch arrays never replaced; control: MAX_ACTORS + 1 rows drawn grow them', () => {
    const lv = parsed(levelText('typesetter-test'));
    for (const id of ['stress-arena', 'alloc-range', 'bakeoff']) {
      const o = createSim(parsed(levelText(id)), 42);
      expect(o.act.nPickups + o.act.n, id).toBeLessThan(32);
    }
    const bare = createSim(lv, 42);
    for (let i = 0; i < bare.act.n; i++) bare.act.cState[i] = CreatureState.dead;
    const sim = createSim(lv, 42);
    expect(decodeSimInto(sim, encodeSim(bare))).toEqual({ ok: true });
    expect([sim.act.nPickups, sim.act.n, sim.pickups.count]).toEqual([6, 26, 32]);
    const w = world();
    const draw = (ts: ReturnType<typeof createTypesetter>, v: PickupView): void => {
      const ry = renderYawFor(w.proj, simYaw(0));
      castFrame(w.c, w.g, w.pose, ry, MAX_RANGE);
      typesetFrame(ts, w.c, w.g, w.pose, ry, [], 0, 0, 0, w.buf, 0, 0, createActorView(), createProjectileView(8), v);
    };
    const caps = { actors: sim.actors.capacity, projectiles: sim.projectiles.capacity, pickups: sim.pickups.capacity };
    const ts = createTypesetter(w.c, caps);
    const form = ts.actors.pickupForm;
    expect(form.ent.length).toBeGreaterThanOrEqual(sim.pickups.capacity);
    /** The latch's arrays as created: a frame swaps them, and only a grown latch replaces one (identity, not contents). */
    const arrays = new Set<unknown>([form.ent, form.on, form.nextEnt, form.nextOn]);
    const kept = (): boolean => [form.ent, form.on, form.nextEnt, form.nextOn].every((a) => arrays.has(a));
    const all = inView(sim.pickups, sim.pickups.count);
    for (let f = 0; f < 4; f++) {
      draw(ts, all);
      expect(form.n, `frame ${f}: every row latched`).toBe(32);
      expect(kept(), `frame ${f}: the latch's arrays kept`).toBe(true);
    }
    expect(pickupCells(w.buf).size).toBeGreaterThan(0);
    // The control: one row more than the latch's MAX_ACTORS floor grows it.
    const over = createTypesetter(w.c, caps);
    const ent = over.actors.pickupForm.nextEnt;
    draw(over, inView(createPickupView(0), MAX_ACTORS + 1));
    expect(over.actors.pickupForm.n).toBe(MAX_ACTORS + 1);
    expect(over.actors.pickupForm.ent).not.toBe(ent);
    expect(over.actors.pickupForm.ent.length).toBeGreaterThan(MAX_ACTORS);
  });
});

describe('restores', () => {
  /** The snapshot with its render section's pickup-form latch emptied (the grid, sticky offsets, approach latch and size list kept). */
  function formEmptied(snap: Uint8Array): Uint8Array {
    const v = new DataView(snap.buffer, snap.byteOffset, snap.byteLength);
    const t = 12 + v.getUint32(8, true);
    const r = t + 13 + v.getUint32(t + 9, true);
    const rn = v.getUint32(r, true);
    let o = r + 4 + 6;
    o += 2 + 7 * v.getUint16(o, true);
    o += 2 + 3 * v.getUint16(o, true);
    const n = v.getUint16(o, true);
    const out = new Uint8Array(snap.length - 3 * n);
    out.set(snap.subarray(0, o), 0);
    out.set([0, 0], o);
    out.set(snap.subarray(o + 2 + 3 * n), o + 2);
    new DataView(out.buffer).setUint32(r, rn - 3 * n, true);
    return out;
  }
  const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a).equals(Buffer.from(b));
  const frameOf = (s: Session): string => `${s.frame('golden')}\n${JSON.stringify(s.planeHashes())}`;

  it('a twin restored at every tick of a drop stream (the kill, the hold, `$` far, `{=}` near and kept back through the hysteresis band, the take) draws the same frame, and run on a tick reaches the same frame and snapshot; control: with the pickup-form latch emptied it draws `$` where the band kept `{=}`', () => {
    // A gunner 12 cells ahead, killed on tick 1; the player walks in until the drop is under 9 cells away (inside the
    // near form's distance on pixel4a-portrait), backs off to 11.5 (inside the hysteresis band), and walks on over it.
    const t = roomText(18, 3, ['player 1.5 2.5 0', 'gunner 13.5 2.5 180']);
    const edit = (b: Sim): void => {
      b.act.cHealth[0] = RIFLE_DAMAGE;
    };
    const plan = createSim(parsed(t), 1);
    edit(plan);
    const xs: TickIntent[] = [];
    const go = (x: TickIntent): void => {
      xs.push(x);
      stepSim(plan, x);
    };
    const dist = (): number => Math.hypot(plan.act.dX[0]! - plan.player.body.x, plan.act.dY[0]! - plan.player.body.y);
    go(FIRE);
    expect(plan.act.cState[0]).toBe(CreatureState.dead);
    while (plan.tick < holdEnd(1) + 5) go(IDLE_INTENT);
    while (dist() > 9) go(WALK);
    while (dist() < 11.5) go(BACK);
    for (let k = 0; k < 10; k++) go(IDLE_INTENT);
    while (plan.act.cDrop[0] === 0 && xs.length < 1000) go(WALK);
    const taken = plan.tick;
    expect(plan.act.cDrop[0]).toBe(1);
    for (let k = 0; k < 5; k++) go(IDLE_INTENT);

    const id = dropId(plan, 0);
    const s = sessionWith(t, edit);
    const twin = sessionWith(t, edit);
    const differed: number[] = [];
    const ranOn: number[] = [];
    const matters: number[] = [];
    const forms = new Map<number, string>();
    for (let k = 0; k < xs.length; k++) {
      s.step(xs[k]!, { render: 'every' });
      const snap = s.snapshot();
      const f = frameOf(s);
      forms.set(s.tick, textOf(cellsOf(s.frame('cells'), id)));
      if (k > 0) {
        twin.step(xs[k]!, { render: 'every' });
        if (frameOf(twin) !== f || !same(twin.snapshot(), snap)) ranOn.push(s.tick);
      }
      twin.restore(formEmptied(snap));
      if (frameOf(twin) !== f) {
        matters.push(s.tick);
        expect([forms.get(s.tick), textOf(cellsOf(twin.frame('cells'), id))], `tick ${s.tick}`).toEqual([NEAR_FORM, '$']);
      }
      twin.restore(snap);
      if (frameOf(twin) !== f) differed.push(s.tick);
    }
    expect(differed, 'ticks whose restored frame differed').toEqual([]);
    expect(ranOn, 'ticks whose twin, restored the tick before, ran on to another frame or state').toEqual([]);
    const ticks = (form: string): number => [...forms.values()].filter((x) => x === form).length;
    expect(ticks('$'), 'ticks drawn far').toBeGreaterThan(40);
    expect(ticks(NEAR_FORM), 'ticks drawn near').toBeGreaterThan(100);
    expect(matters.length, 'ticks the latch kept `{=}` in the band').toBeGreaterThan(10);
    // Taken: the take tick's own frame no longer draws it, nor any after; the one before did.
    expect(forms.get(taken - 1)).toBe(NEAR_FORM);
    for (const [tick, form] of forms) if (tick >= taken) expect(form, `tick ${tick}`).toBe('');
  }, 60_000);
});

/** Each layout: a portrait phone, a landscape phone and a desktop; in a gate run (tests/gate-matrix.ts), every preset. */
const DROP_LAYOUTS = gateLayouts([PORTRAIT, 'pixel4a-landscape', 'desktop-1920']);

describe('at each layout, a drop is drawn as ammo', () => {
  it.each(DROP_LAYOUTS)('%s: 5 cells ahead, once the dying hold is over, its cells are `{=}` (or `$`) in the pickup family with the drop’s entity, R3-clean', (layout) => {
    const t = roomText(18, 3, ['player 1.5 2.5 0', 'gunner 6.5 2.5 180']);
    const s = sessionWith(
      t,
      (b) => {
        b.act.cHealth[0] = RIFLE_DAMAGE;
      },
      layout,
    );
    s.step([FIRE, ...Array<TickIntent>(holdEnd(1)).fill(IDLE_INTENT)], { render: 'last' });
    const cells = pickupCells(s.frame('cells'));
    expect([NEAR_FORM, '$']).toContain(textOf(cells));
    for (const c of cells.values()) expect([c.fg, c.ent]).toEqual([LIT, dropId(createSim(parsed(t), 1), 0)]);
    expect(findR3Violation(s.frame('cells'), s.overlay)).toBeNull();
  });
});
