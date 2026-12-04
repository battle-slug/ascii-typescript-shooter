// The map in the view's lower-right corner (at the user's request, before Stage 2) through the Session: Session.map,
// the plate render/map-plate.ts drawMap rasterizes on every typeset, after the typesetter, from the sim's encoded
// state, the pristine level's room kinds and the layout. Pinned here:
// - Session.map is one object, the same on every read (the page reads it on every upload), its plate the frame's on
//   every typeset path (each tick of a step, render(), setOptions, setLayout, a restore), byte for byte the plate
//   drawMap draws from the sim's state on the layout's square; and a step that typesets nothing leaves it as it was;
// - no map with a probe view (the dev bakeoff), under 9 rows or under 40 columns;
// - the dots and marks follow the sim: a creature dead on tick t has no dot on t's typeset, and its drop draws `=`
//   where it fell; a taken pickup's mark goes; while immortal, the health and armor packs left on the floor stay
//   on the map;
// - nothing in the snapshot: a twin restored at every tick of crowd-alert, stress-arena and door-use has the same
//   plate, so has a fresh Session restored at a far tick, and a restore into another grid equals the layout change;
// - the options change nothing in it (mono, the threat presets and ?cvd= are the sink's palette row);
// - every tick of every committed replay: the plate lint (tests/render/map-checks.ts); the rim and the arrowhead
//   the same on every frame; the cap acts only where a plate cell reaches BUDGET's 0.0986: on 25 of the key-doors
//   run's ticks at 108 px, in the keys room, where a plate cell holds the `?` or the `&` door's bright sign, its bars
//   and its closet's pickup, and there it takes walls and door bars only, never a mark's pixel; elsewhere the plate
//   equals the one drawn with no cap (the heaviest cell two drops' `=` at 108 px, 0.0939, the keys room's 0.0985 on
//   the key-doors run, and at 36 px 0.0721, the key-doors run's 0.0820); and at 108 px, every second tick the cap
//   leaves the plate as drawn, marks that meet clip in the stamp order: no locked door loses a pixel, a key only
//   under a creature's dot, and every pixel another mark takes lies under a mark stamped later (a later drop's `=`
//   or a creature's dot over a drop, a dot over a dot or a key);
// - the map is not in the cells: the committed hash files' planes hold on every tick with the plate drawn, and copy
//   text and the planes do not read it.

import { describe, expect, it } from 'vitest';
import { mapHash } from '../../src/core/cells/planes.ts';
import { toClipboardText } from '../../src/core/cells/text.ts';
import { DEV_FORMATS, createSession as createDevSession } from '../../src/core/dev-formats.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { solveLayout } from '../../src/core/layout/solve.ts';
import { OPTION_DEFS, optionsFromPairs, type RenderOptions } from '../../src/core/options.ts';
import { createProbeView, PickupKind, type WorldGrid } from '../../src/core/render/contracts.ts';
import { BUDGET, createMapPlate, createMapRect, drawMap, MAP_CREATURE, MAP_DOOR, MAP_KEY, MAP_PICKUP, MAP_PLAYER, MAP_RIM, MAP_WALL, MAP_WEIGHTS, MARK_ENEMY, MARK_PICKUP, MARK_PLAYER, mapRect, mapScale, type MapMark } from '../../src/core/render/map-plate.ts';
import { roomKinds } from '../../src/core/render/map-rooms.ts';
import { expandReplay, type Replay } from '../../src/core/replay/format.ts';
import { firstDivergence, parseHashes, runReplay, sessionForReplay } from '../../src/core/replay/run.ts';
import { createSession, type DevFormats, type LayoutInput, type Session, type SessionIO } from '../../src/core/session.ts';
import type { TickIntent } from '../../src/core/sim/input.ts';
import { poseInto } from '../../src/core/sim/player.ts';
import type { Sim } from '../../src/core/sim/state.ts';
import { WEAPON_SIZES, weaponSize } from '../../src/core/typeset/weapon.ts';
import { HASHES, level, REPLAY_NAMES, REPLAY_TIMEOUT_MS, replay } from '../determinism/shared.ts';
import { dist2, doorMarks, heaviestCell, inHalo, keyDoorsOf, onRim, pickupMark, planText, plateLint, platePoint, radiusOf, stamped, type LintFrame } from '../render/map-checks.ts';

// ---------------------------------------------------------------------------
// Helpers

/** The frame's plate: its side, then its size² bytes. */
const plateBytes = (s: Session): Buffer => Buffer.concat([Buffer.from([s.map.plate.size]), Buffer.from(s.map.plate.px.subarray(0, s.map.plate.size * s.map.plate.size))]);

/**
 * A Session made with the dev formats, one of whose reads hands the test its SessionIO: so the test reads the sim the
 * Session draws from, never touching the Session's state itself.
 */
function capturing(cfg: Omit<Parameters<typeof createSession>[0], 'devFormats'>): { s: Session; sim: () => Sim } {
  let io: SessionIO | null = null;
  const devFormats: DevFormats = {
    ...DEV_FORMATS,
    simHash: (x) => {
      io = x;
      return DEV_FORMATS.simHash(x);
    },
  };
  const s = createSession({ ...cfg, devFormats });
  return {
    s,
    sim: () => {
      s.simHash();
      return (io as SessionIO | null)!.sim;
    },
  };
}

/** A capturing Session on a committed replay, at its header's layout or `layout`. */
function onReplay(name: string, layout?: string | LayoutInput): { s: Session; sim: () => Sim; intents: TickIntent[]; rp: Replay } {
  const rp = replay(name);
  const o = optionsFromPairs(rp.header.options);
  if (!o.ok) throw new Error(o.reason);
  const { s, sim } = capturing({ level: level(rp.header.level), seed: rp.header.seed, layout: layout ?? rp.header.layout, options: o.options, degradeStep: o.degradeStep, name });
  return { s, sim, intents: expandReplay(rp), rp };
}

/** The widest weapon's width on a cols × rows grid (0: none). */
const weaponW = (cols: number, rows: number): number => {
  const i = weaponSize(cols, rows);
  return i < 0 ? 0 : (WEAPON_SIZES[i]?.w ?? 0);
};

/**
 * The plate drawMap draws from the sim's state on the Session's layout, drawn afresh: its side, then its bytes. With
 * `uncapped`, its weights are all 0, so its cap never acts.
 */
function expected(s: Session, sim: Sim, uncapped = false): Buffer {
  const rect = mapRect(s.layout.cols, s.layout.rows, weaponW(s.layout.cols, s.layout.rows), createMapRect());
  const p = createMapPlate(sim.level.grid.w * sim.level.grid.h);
  p.size = 12 * rect.h;
  if (uncapped) p.wt.fill(0);
  drawMap(p, roomKinds(sim.level.grid), sim.world.grid, poseInto(sim.player, { x: 0, y: 0, eyeZ: 0 }), sim.player, sim.actors, sim.pickups);
  return Buffer.concat([Buffer.from([p.size]), Buffer.from(p.px.subarray(0, p.size * p.size))]);
}

/** MAP_WEIGHTS as a table by plate value. */
const WT = ((): Uint16Array => {
  const t = new Uint16Array(256);
  for (const [v, w] of MAP_WEIGHTS) t[v] = w;
  return t;
})();

const SPECIES_OF: Readonly<Record<string, number>> = { gunner: 0, spitter: 1 };
const KIND_OF: Readonly<Record<string, number>> = { health: PickupKind.health, ammo: PickupKind.ammo, armor: PickupKind.armor, key1: PickupKind.key1, key2: PickupKind.key2, key3: PickupKind.key3 };

/** The lint's view of the Session's frame, from its summary (the live creatures, the untaken pickups) and the level's key doors. */
function lintFrame(s: Session, keyDoors: LintFrame['keyDoors']): LintFrame {
  const st = s.state();
  return {
    size: s.map.plate.size,
    player: { x: st.player.x, y: st.player.y, yaw: st.player.yaw },
    creatures: st.actors.filter((a) => a.state !== 'dead').map((a) => ({ x: a.x, y: a.y, species: SPECIES_OF[a.kind] ?? 0 })),
    pickups: st.pickups.filter((p) => !p.taken).map((p) => ({ x: p.x, y: p.y, kind: KIND_OF[p.kind] ?? 0 })),
    keyDoors,
  };
}

/** Whether every ink pixel of mark m at world point (x, y) holds value v on the Session's plate. */
function drawsMark(s: Session, m: MapMark, v: number, x: number, y: number): boolean {
  const st = s.state();
  const size = s.map.plate.size;
  const [u, t] = platePoint(size, st.player.x, st.player.y, st.player.yaw, x, y);
  return stamped(m, u, t).ink.every(([a, b]) => s.map.plate.px[b * size + a] === v);
}

/** How many pixels of the Session's plate hold value v. */
const count = (s: Session, v: number): number => s.map.plate.px.subarray(0, s.map.plate.size * s.map.plate.size).filter((x: number) => x === v).length;

// ---------------------------------------------------------------------------

describe('Session.map: the plate the Session draws on every typeset', () => {
  it('one object, the same on every read: the plate, its square on the layout and the level’s room kinds', () => {
    const { s, sim } = onReplay('walk-route');
    const m = s.map;
    expect(s.map).toBe(m);
    expect(s.map.plate).toBe(m.plate);
    s.step({ move: 1, strafe: 0, turnBam: 0, fire: 0, use: 0, weapon: 0 });
    expect(s.map).toBe(m);
    expect(m.rect).toEqual(mapRect(s.layout.cols, s.layout.rows, weaponW(s.layout.cols, s.layout.rows), createMapRect()));
    expect(m.rect).toEqual({ c0: 42, r0: 56, h: 9 });
    expect(m.plate.size).toBe(108);
    expect(Buffer.from(m.kinds).equals(Buffer.from(roomKinds(sim().level.grid)))).toBe(true);
  });

  it(
    'on every typeset path its plate is drawMap’s of the sim’s state on the layout’s square: each tick of a step, render(), setOptions, setLayout and a restore; a step that typesets nothing leaves it',
    () => {
      const { s, sim, intents } = onReplay('crowd-alert');
      for (let t = 0; t < 700; t++) {
        s.step(intents[t]!, { render: 'every' });
        if (t % 5 === 0) expect(plateBytes(s).equals(expected(s, sim())), `tick ${s.tick}`).toBe(true);
      }
      const snap = s.snapshot();
      const before = plateBytes(s);
      // Steps that typeset nothing leave the frame's plate, though the sim moves on and would draw another.
      s.step(intents.slice(700, 760), { render: 'none' });
      expect(plateBytes(s).equals(before), 'render none').toBe(true);
      expect(expected(s, sim()).equals(before), 'the sim moved on').toBe(false);
      s.step(intents.slice(760, 780), { render: 'last' });
      expect(plateBytes(s).equals(expected(s, sim())), 'render last').toBe(true);
      s.render();
      expect(plateBytes(s).equals(expected(s, sim())), 'render()').toBe(true);
      s.setOptions({ mono: true });
      expect(plateBytes(s).equals(expected(s, sim())), 'setOptions').toBe(true);
      for (const layout of ['iphone11-portrait', 'desktop-1920', 'a51-landscape', { devW: 1366, devH: 216 }, 'pixel4a-portrait'] as const) {
        s.setLayout(layout);
        expect(plateBytes(s).equals(expected(s, sim())), `setLayout ${JSON.stringify(layout)}`).toBe(true);
      }
      s.restore(snap);
      expect(plateBytes(s).equals(before), 'restore').toBe(true);
    },
    REPLAY_TIMEOUT_MS,
  );

  it('no map with a probe view (the dev bakeoff), under 9 rows or under 40 columns; it comes back with the layout', () => {
    const text = level('typesetter-test');
    const probe = createSession({ level: text, seed: 1, layout: 'desktop-1920', probe: createProbeView(4) });
    expect([probe.map.plate.size, probe.map.rect.h]).toEqual([0, 0]);
    probe.step({ move: 0, strafe: 0, turnBam: 0, fire: 0, use: 0, weapon: 0 });
    expect(probe.map.plate.size).toBe(0);
    const s = createDevSession({ level: text, seed: 1, layout: { devW: 1366, devH: 192 } });
    expect([s.layout.rows, s.map.plate.size]).toEqual([8, 0]);
    s.setLayout({ devW: 200, devH: 600 });
    expect([s.layout.cols, s.map.plate.size]).toEqual([33, 0]);
    s.setLayout({ devW: 1366, devH: 216 });
    expect([s.layout.cols, s.layout.rows, s.map.plate.size, mapScale(s.map.plate.size)]).toEqual([113, 9, 36, 2]);
    s.setLayout('iphone11-portrait');
    expect(s.map.plate.size).toBe(132);
    expect(solveLayout({ devW: 1366, devH: 192 }).rows).toBe(8);
  });
});

describe('the dots and marks follow the sim', () => {
  it(
    'a creature dead on tick t has no dot on t’s typeset, and its drop draws `=` where it fell (the stress arena, one room)',
    () => {
      const { s, intents } = onReplay('stress-arena');
      let checked = 0;
      let drops = 0;
      let alive = new Map(s.state().actors.filter((a) => a.state !== 'dead').map((a) => [a.id, a]));
      let before = Buffer.alloc(0);
      for (let t = 0; t < intents.length; t++) {
        before = Buffer.from(s.map.plate.px.subarray(0, 108 * 108));
        const prev = s.state();
        s.step(intents[t]!, { render: 'every' });
        const st = s.state();
        const now = new Map(st.actors.filter((a) => a.state !== 'dead').map((a) => [a.id, a]));
        for (const [id, a] of alive) {
          if (now.has(id)) continue;
          // Far enough from the player that the arrowhead never covers it, inside the disc, with no live creature
          // whose dot could reach it.
          const [u, tt] = platePoint(108, st.player.x, st.player.y, st.player.yaw, a.x, a.y);
          const [u0, t0] = platePoint(108, prev.player.x, prev.player.y, prev.player.yaw, a.x, a.y);
          const near = st.actors.some((b) => b.id !== id && b.state !== 'dead' && Math.hypot(b.x - a.x, b.y - a.y) < 2);
          if (near || Math.hypot(a.x - st.player.x, a.y - st.player.y) < 3 || dist2(108, Math.floor(u), Math.floor(tt)) > (radiusOf(108) - 6) ** 2) continue;
          checked++;
          const dot = stamped(MARK_ENEMY, u, tt).ink;
          const was = stamped(MARK_ENEMY, u0, t0).ink;
          expect(was.filter(([x, y]) => before[y * 108 + x] === MAP_CREATURE[SPECIES_OF[a.kind] ?? 0]).length, `tick ${s.tick}: the dot the tick before`).toBe(4);
          expect(dot.filter(([x, y]) => MAP_CREATURE.includes(s.map.plate.px[y * 108 + x] ?? 0)), `tick ${s.tick}: no dot`).toEqual([]);
          const drop = st.pickups.find((p) => p.from === id && !p.taken);
          expect(drop, `tick ${s.tick}: its drop`).toBeDefined();
          // A pickup stamped after it (a later drop) could clip it; none lies near.
          if (st.pickups.some((p) => p !== drop && !p.taken && Math.hypot(p.x - drop!.x, p.y - drop!.y) < 2.5)) continue;
          drops++;
          expect(drawsMark(s, MARK_PICKUP[PickupKind.ammo]!, MAP_PICKUP, drop!.x, drop!.y), `tick ${s.tick}: its drop's =`).toBe(true);
        }
        alive = now;
      }
      expect(checked).toBeGreaterThanOrEqual(5);
      expect(drops).toBeGreaterThanOrEqual(3);
    },
    REPLAY_TIMEOUT_MS,
  );

  // A room with an armor pack and key 1 ahead of the player, who walks east over both and on.
  const ROOM = ['############', '#..........#', '#..........#', '#..........#', '############'];
  const things = ['player 1.5 2.5 0', 'armor 3.5 2.5', 'key1 5.5 2.5'];
  const walk = (immortal: boolean): Session => {
    const s = createDevSession({ level: planText(ROOM, things), seed: 1, layout: 'desktop-1920' });
    const intent = (t: number): TickIntent => ({ move: 1, strafe: 0, turnBam: 0, fire: 0, use: 0, weapon: 0, toggleImmortal: immortal && t === 0 ? 1 : 0 });
    expect(drawsMark(s, MARK_PICKUP[PickupKind.armor]!, MAP_PICKUP, 3.5, 2.5), 'the armor ahead').toBe(true);
    expect(drawsMark(s, MARK_PICKUP[PickupKind.key1]!, MAP_KEY[0]!, 5.5, 2.5), 'the key ahead').toBe(true);
    for (let t = 0; t < 120 && s.state().player.x < 8.5; t++) s.step(intent(t));
    expect(s.state().player.x).toBeGreaterThanOrEqual(8.5);
    return s;
  };

  it('a taken pickup’s mark goes: walked over, the armor and the key leave the map', () => {
    const s = walk(false);
    expect(s.state().pickups.map((p) => [p.kind, p.taken])).toEqual([
      ['armor', true],
      ['key1', true],
    ]);
    expect([count(s, MAP_PICKUP), count(s, MAP_KEY[0]!)]).toEqual([0, 0]);
  });

  it('while immortal the armor pack stays on the floor and on the map, behind the player; the key is taken', () => {
    const s = walk(true);
    expect(s.immortal).toBe(true);
    expect(s.state().pickups.map((p) => [p.kind, p.taken])).toEqual([
      ['armor', false],
      ['key1', true],
    ]);
    expect(drawsMark(s, MARK_PICKUP[PickupKind.armor]!, MAP_PICKUP, 3.5, 2.5)).toBe(true);
    expect(count(s, MAP_KEY[0]!)).toBe(0);
  });
});

describe('the map holds nothing a snapshot needs', () => {
  for (const name of ['crowd-alert', 'stress-arena', 'door-use']) {
    it(
      `${name}: a twin restored at every tick draws the same plate, the one drawn afresh from that state, and so does a fresh Session restored at the last`,
      () => {
        const { s, sim, intents, rp } = onReplay(name);
        const open = (): Session => sessionForReplay(rp, level(rp.header.level), { name });
        const twin = open();
        const differed: number[] = [];
        const stale: number[] = [];
        let last = new Uint8Array(0);
        for (let t = 0; t < intents.length; t++) {
          s.step(intents[t]!, { render: 'every' });
          last = s.snapshot();
          twin.restore(last);
          if (!plateBytes(twin).equals(plateBytes(s))) differed.push(s.tick);
          // Against a plate whose rooms are searched afresh, so a depth cache no Session refreshes shows too.
          if (t % 5 === 0 && !plateBytes(twin).equals(expected(s, sim()))) stale.push(s.tick);
        }
        expect(differed).toEqual([]);
        expect(stale).toEqual([]);
        const fresh = open();
        fresh.restore(last);
        expect(plateBytes(fresh).equals(expected(s, sim())), 'a fresh Session restored at the last tick').toBe(true);
      },
      2 * REPLAY_TIMEOUT_MS,
    );
  }

  it(
    'a restore into another grid draws the plate of the layout change at the same tick',
    () => {
      const rp = replay('crowd-alert');
      const intents = expandReplay(rp);
      for (const [from, to] of [
        ['pixel4a-portrait', 'desktop-1920'],
        ['desktop-1920', { devW: 1366, devH: 216 }],
        ['iphone11-portrait', 'a51-landscape'],
      ] as const) {
        const a = sessionForReplay(rp, level(rp.header.level), { name: 'crowd-alert', layout: from });
        a.step(intents.slice(0, 600), { render: 'last' });
        const snap = a.snapshot();
        a.setLayout(to);
        const b = sessionForReplay(rp, level(rp.header.level), { name: 'crowd-alert', layout: to });
        b.restore(snap);
        expect(plateBytes(b).equals(plateBytes(a)), `${JSON.stringify(from)} to ${JSON.stringify(to)}`).toBe(true);
        expect(b.map.rect).toEqual(a.map.rect);
      }
    },
    REPLAY_TIMEOUT_MS,
  );
});

describe('the options change nothing in the map', () => {
  /** Each option at each of its non-default values, then every option at its last value (tests/session/options.test.ts's sets). */
  const OPTION_SETS: readonly Partial<RenderOptions>[] = [
    ...OPTION_DEFS.flatMap((d) => d.values.slice(1).map((v) => ({ [d.name]: v }) as Partial<RenderOptions>)),
    Object.fromEntries(OPTION_DEFS.map((d) => [d.name, d.values.at(-1)])) as Partial<RenderOptions>,
  ];

  it(
    'walk-route and weapon-switch: the same plate on every tick under every option set (reduced motion included: the map turns as the view does)',
    () => {
      for (const name of ['walk-route', 'weapon-switch']) {
        const rp = replay(name);
        const intents = expandReplay(rp);
        const base = sessionForReplay(rp, level(rp.header.level), { name });
        const others = OPTION_SETS.map((o) => {
          const s = sessionForReplay(rp, level(rp.header.level), { name });
          s.setOptions(o);
          return s;
        });
        const differed: string[] = [];
        for (let t = 0; t < intents.length; t++) {
          base.step(intents[t]!, { render: 'every' });
          for (const [i, s] of others.entries()) {
            s.step(intents[t]!, { render: 'every' });
            if (!plateBytes(s).equals(plateBytes(base))) differed.push(`${name} ${JSON.stringify(OPTION_SETS[i])} tick ${s.tick}`);
          }
        }
        expect(differed.slice(0, 10)).toEqual([]);
      }
    },
    4 * REPLAY_TIMEOUT_MS,
  );
});

describe('every committed replay, every tick', () => {
  const keyDoors = (id: string): LintFrame['keyDoors'] => {
    const r = parseLevel(level(id));
    if (!r.ok) throw new Error(r.reason);
    return keyDoorsOf(r.level.grid);
  };

  it(
    'at its layout (108 px): the plate lint holds, the rim and the arrowhead never change, the cap acts only on the key-doors run in the keys room and takes walls and door bars only (elsewhere the heaviest cell, two drops’ `=`, 0.0939), and every second tick marks that meet clip in the stamp order, no locked door losing a pixel and a key only under a creature’s dot',
    () => {
      const lint: string[] = [];
      const moved: string[] = [];
      const lost: string[] = [];
      const capped: string[] = [];
      const took: string[] = [];
      /** Per replay, the heaviest cell of the plates the cap leaves as drawn, and the tick it is on. */
      const heaviest: Record<string, [number, number]> = {};
      let heaviestDrawn = 0;
      const tally = new Map<string, { frames: number; hit: number; worst: number }>();
      const sizes = new Set<number>();
      for (const name of REPLAY_NAMES) {
        const { s, sim, intents, rp } = onReplay(name);
        const doors = keyDoors(rp.header.level);
        const fixedAt = fixedPixels(108);
        let fixed: Buffer | null = null;
        for (let t = 0; t < intents.length; t++) {
          s.step(intents[t]!, { render: 'every' });
          const p = s.map.plate;
          sizes.add(p.size);
          const f = lintFrame(s, doors);
          lint.push(...plateLint(p.px, f).map((x) => `${name} tick ${s.tick}: ${x}`));
          // The rim and the arrowhead: its ink and its halo.
          const now = Buffer.from(fixedAt.map((i) => p.px[i] ?? 0));
          if (fixed === null) fixed = now;
          else if (!now.equals(fixed)) moved.push(`${name} tick ${s.tick}`);
          // Drawn with no cap, the plate is the same where the cap does not act. Where it acts, it has taken only
          // walls and doors' fills and bars, never a mark's pixel. The heaviest cell, by the weights: of the plates
          // the cap leaves as drawn, and of every plate as drawn.
          const uncapped = expected(s, sim(), true);
          const drawn = plateBytes(s);
          heaviestDrawn = Math.max(heaviestDrawn, heaviestCell(drawn.subarray(1), 108, WT));
          if (!uncapped.equals(drawn)) {
            capped.push(`${name} tick ${s.tick}`);
            for (let i = 1; i < drawn.length; i++) if (drawn[i] !== uncapped[i] && (drawn[i] !== 0 || (uncapped[i] !== MAP_WALL && uncapped[i] !== MAP_DOOR))) took.push(`${name} tick ${s.tick}: plate px ${i - 1} ${uncapped[i]} -> ${drawn[i]}`);
            continue;
          }
          const h = heaviestCell(uncapped.subarray(1), 108, WT);
          if (h > (heaviest[name]?.[0] ?? -1)) heaviest[name] = [h, s.tick];
          if (t % 2 === 0) lost.push(...marksMeet(s, sim().world.grid, f, tally).map((x) => `${name} tick ${s.tick}: ${x}`));
        }
      }
      expect([...sizes]).toEqual([108]);
      expect(lint.slice(0, 10)).toEqual([]);
      expect(moved.slice(0, 10)).toEqual([]);
      // The cap acts only on the key-doors run, in the keys room (from its doorway in the north wall to beside the
      // locked doors), where a plate cell holds the `?` or the `&` door's bright sign, its bars and its closet's pickup,
      // the walls there too at times (render/map-plate.ts: walls and doors go first).
      expect(capped.filter((c) => !c.startsWith('key-doors ')).slice(0, 10)).toEqual([]);
      expect([capped.length, capped[0], capped.at(-1)]).toEqual([25, 'key-doors tick 662', 'key-doors tick 1224']);
      expect(took.slice(0, 10)).toEqual([]);
      // Two drops' `=` in one plate cell (stress-arena, tick 247): 6,760 per mille, under BUDGET; and on the key-doors
      // run, where the cap leaves the plate as drawn, the keys room's heaviest cell is just under it.
      const others = Object.entries(heaviest).filter(([name]) => name !== 'key-doors');
      expect(Math.max(...others.map(([, [h]]) => h))).toBeCloseTo(6760 / 72000, 6);
      expect(heaviest['stress-arena']).toEqual([expect.closeTo(6760 / 72000, 6), 247]);
      expect(heaviest['key-doors']).toEqual([expect.closeTo(7089 / 72000, 6), 746]);
      expect(heaviest['key-doors']![0]).toBeLessThan(BUDGET / 72000);
      expect(heaviestDrawn).toBeLessThan(BUDGET / 72000);
      expect(lost.slice(0, 10)).toEqual([]);
      // The shut locked doors keep every pixel. A key loses one only under a creature's dot, stamped after it (the
      // key-doors run's chasers on the keys row: 4 frames, 1 px at most); the drops' `=` and the dots pay where they
      // meet. A locked door's mark is on 1,507 of the frames: the `?` door's, opened, never comes back (1,793 when
      // that door shut again after its wait). bomb-throw adds 217 creature marks and 402 pickup marks, its drops among
      // them, 41 of those clipped by a mark stamped after them.
      expect(Object.fromEntries(tally)).toEqual({
        'locked door': { frames: 1507, hit: 0, worst: 0 },
        key: { frames: 2170, hit: 4, worst: 1 },
        pickup: { frames: 6094, hit: 709, worst: 5 },
        creature: { frames: 8515, hit: 225, worst: 4 },
      });
    },
    4 * REPLAY_TIMEOUT_MS,
  );

  it(
    'on the 1366×216 stage (9 rows, 36 px at 2 px a cell): the plate lint holds, the cap never acts and the heaviest plate cell is under BUDGET (0.0721; on the key-doors run, beside the doors as the player turns, 0.0820)',
    () => {
      const lint: string[] = [];
      const capped: string[] = [];
      /** Per replay, the heaviest cell, and the tick it is on. */
      const heaviest: Record<string, [number, number]> = {};
      for (const name of REPLAY_NAMES) {
        const { s, sim, intents, rp } = onReplay(name, { devW: 1366, devH: 216 });
        const doors = keyDoors(rp.header.level);
        for (let t = 0; t < intents.length; t++) {
          s.step(intents[t]!, { render: 'every' });
          if (s.map.plate.size !== 36) lint.push(`${name} tick ${s.tick}: size ${s.map.plate.size}`);
          lint.push(...plateLint(s.map.plate.px, lintFrame(s, doors)).map((x) => `${name} tick ${s.tick}: ${x}`));
          const uncapped = expected(s, sim(), true);
          if (!uncapped.equals(plateBytes(s))) capped.push(`${name} tick ${s.tick}`);
          const h = heaviestCell(uncapped.subarray(1), 36, WT);
          if (h > (heaviest[name]?.[0] ?? -1)) heaviest[name] = [h, s.tick];
        }
      }
      expect(lint.slice(0, 10)).toEqual([]);
      expect(capped.slice(0, 10)).toEqual([]);
      const others = Object.entries(heaviest).filter(([name]) => name !== 'key-doors');
      expect(Math.max(...others.map(([, [h]]) => h))).toBeCloseTo(5192 / 72000, 6);
      // On the key-doors run, a plate cell beside the doors during the full turn: the `&` door's sign and bars, a
      // closet's pickup and the walls by the open `?` doorway (0.0805 in the `?` closet, on tick 999, when that door
      // shut again after its wait).
      expect(heaviest['key-doors']).toEqual([expect.closeTo(5903 / 72000, 6), 1156]);
      expect(heaviest['key-doors']![0]).toBeLessThan(BUDGET / 72000);
    },
    4 * REPLAY_TIMEOUT_MS,
  );
});

describe('the map is not in the cells', () => {
  it(
    'walk-route and door-use: every tick’s sim hash and planes equal the committed hash files, with the plate drawn on every tick',
    () => {
      for (const name of ['walk-route', 'door-use']) {
        const drawn: number[] = [];
        const { hashes } = runReplay(replay(name), level(replay(name).header.level), { name, onTick: (s) => drawn.push(count(s, MAP_RIM) > 0 && count(s, MAP_PLAYER) === 13 ? 1 : 0) });
        const committed = parseHashes(HASHES.get(name) ?? '');
        if (!committed.ok) throw new Error(`${name}: ${committed.reason}`);
        expect(firstDivergence(committed.hashes, hashes), name).toBeNull();
        expect(drawn.every((d) => d === 1), name).toBe(true);
      }
    },
    REPLAY_TIMEOUT_MS,
  );

  it('copy as text and the cell planes never read the plate: scribbled over, they are as they were; only the map’s own hash moves', () => {
    const { s, intents } = onReplay('crowd-alert');
    s.step(intents.slice(0, 300), { render: 'last' });
    const text = s.frame('text');
    const planes = s.planeHashes();
    const map = mapHash(s.map.plate);
    expect(text).toBe(toClipboardText(s.frame('cells'), s.overlay));
    s.map.plate.px.fill(7);
    expect(s.frame('text')).toBe(text);
    expect(s.planeHashes()).toEqual(planes);
    expect(mapHash(s.map.plate), 'the map column reads the plate').not.toBe(map);
  });
});

// ---------------------------------------------------------------------------
// The replay sweep's checks

/** The rim's pixels and the arrowhead's box with its halo, on a plate of side `size`. */
function fixedPixels(size: number): number[] {
  const c = size / 2;
  const out: number[] = [];
  for (let t = 0; t < size; t++) for (let u = 0; u < size; u++) if (onRim(size, u, t) || inHalo(MARK_PLAYER, c - 2, c - 2, u, t)) out.push(t * size + u);
  return out;
}

/**
 * Marks that meet on the Session's plate, as drawMap stamps them in order: the untaken pickups in shown rooms (the
 * PickupView's order: the level's, then the drops by creature), the shut locked doors in the shown rooms and the
 * doorways out (bars and sign), the live creatures in shown rooms, the arrowhead last. Each mark whose ink lies 2 px
 * or more inside the disc's edge is counted in `tally` by kind; the ink it has lost on the plate, but what the
 * arrowhead's halo covers (as it covers that mark alone on a plate too), is counted and must lie under the box or the
 * halo of a mark stamped after it. Returns the pixels that break that rule. `g` is the live grid.
 */
function marksMeet(s: Session, g: WorldGrid, f: LintFrame, tally: Map<string, { frames: number; hit: number; worst: number }>): string[] {
  const p = s.map.plate;
  const size = p.size;
  const r = radiusOf(size);
  const c = size / 2;
  const shown = (x: number, y: number, most: number): boolean => (p.depth[Math.floor(y) * g.w + Math.floor(x)] ?? 255) <= most;
  type Stamp = { kind: string; marks: readonly (readonly [MapMark, number])[]; x: number; y: number; u: number; t: number };
  const order: Stamp[] = [];
  const add = (kind: string, marks: readonly (readonly [MapMark, number])[], x: number, y: number): void => {
    const [u, t] = platePoint(size, f.player.x, f.player.y, f.player.yaw, x, y);
    order.push({ kind, marks, x, y, u, t });
  };
  for (const pk of f.pickups) if (shown(pk.x, pk.y, 2)) add(pk.kind >= PickupKind.key1 ? 'key' : 'pickup', [pickupMark(pk.kind)], pk.x, pk.y);
  for (const d of f.keyDoors) {
    const i = d.cy * g.w + d.cx;
    if (shown(d.cx + 0.5, d.cy + 0.5, 3) && (g.ceilH[i] ?? 0) <= (g.floorH[i] ?? 0)) add('locked door', doorMarks(d.key), d.cx + 0.5, d.cy + 0.5);
  }
  for (const a of f.creatures) if (shown(a.x, a.y, 2)) add('creature', [[MARK_ENEMY, MAP_CREATURE[a.species]!]], a.x, a.y);
  const bad: string[] = [];
  order.forEach((m, i) => {
    const ink: [number, number, number][] = [];
    for (const [mk, v] of m.marks) for (const [a, b] of stamped(mk, m.u, m.t).ink) if (dist2(size, a, b) <= r * r && !inHalo(MARK_PLAYER, c - 2, c - 2, a, b)) ink.push([a, b, v]);
    if (ink.length === 0 || ink.some(([a, b]) => dist2(size, a, b) > (r - 2) * (r - 2))) return;
    const e = tally.get(m.kind) ?? { frames: 0, hit: 0, worst: 0 };
    e.frames++;
    const gone = ink.filter(([a, b, v]) => p.px[b * size + a] !== v);
    if (gone.length > 0) {
      e.hit++;
      e.worst = Math.max(e.worst, gone.length);
    }
    tally.set(m.kind, e);
    for (const [a, b] of gone) {
      const later = order.slice(i + 1).some((n) => n.marks.some(([mk]) => inHalo(mk, stamped(mk, n.u, n.t).u0, stamped(mk, n.u, n.t).t0, a, b)));
      if (!later) bad.push(`${m.kind} at (${m.x.toFixed(2)}, ${m.y.toFixed(2)}) lost (${a}, ${b}) under no later mark`);
    }
  });
  return bad;
}
