// The doors, switches and lifts through the Session (origin R7 and R1's door frames, plan task 2.3; drawn before
// Stage 2 at the user's request): render/door-look.ts drawDoors runs in Session.render right after typesetFrame, over
// the frame typeset from the same cast, and before the map (render/map-plate.ts drawMap). Pinned here:
// - on every typeset path (each tick of a step, a step's last tick, render(), setOptions, setLayout, a restore) the
//   frame is the pass's over that tick's typeset frame: a twin made with `doors: false` gives the typeset frame, and
//   drawDoors, run over a copy of it from a cast of the sim's pose on the Session's layout with the live grid and the
//   pristine level's ceilings (each door's open height), gives the frame; a step that typesets nothing leaves it.
//   door-use's plain door, its switch and the lift; lift-ride's lift and switch; the keys room's three locked doors,
//   each its key's sign in its key's entry, on every preset and the 9- and 10-row grids;
// - nothing in the snapshot: a twin restored at every tick of door-use, lift-ride and crowd-alert draws the source's
//   frame, a door shut, opening or open, and so does a fresh Session restored at the last tick; restored into another
//   grid with a door opening, it draws the layout change's frame. The control: the snapshot with its movers' travel
//   dropped (each mover at rest, its cells as the level loads them) restores another frame on the ticks a door or a
//   lift is away from rest, and the same frame on every tick where all rest;
// - the options change nothing in a door cell: under every option set each door, switch and lift cell is the
//   default's, glyph, fg, role and flags, and only the frame's option bits (the sink's palette row: mono, the threat
//   presets, `?cvd=`) differ;
// - `doors: false` is test-only, as `governor: false` is: no URL, debug key or setOptions call reaches it, and the
//   page never passes it. With it the Session draws no door, switch or lift cell; cell for cell its frame is the
//   pass's but for the door cells, each the wall's or the floor's tone cell; its map is the same. Every committed
//   replay run with it hashes as committed in its tick, sim, entity, depth and map columns on every tick, and in
//   every column on every tick whose frame shows no door, switch or lift in its logical window (the composite the
//   hashes read); with the pass on, the frames that show one, and only those, differ from it, in the glyph, fg and
//   semantic columns alone (crowd-alert 102 ticks, door-use 393, key-doors 932, lift-ride 412, turn-sweep 76,
//   walk-route 107, weapon-switch 60, the others none);
// - copy as text shows the doors.

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createCellBuffer, FG, FLAGS, GLYPH, ROLE, setFrameMeta, TEXEL_BYTES, type CellView } from '../../src/core/cells/buffer.ts';
import { mapHash } from '../../src/core/cells/planes.ts';
import { GLYPH_POOLS, Role } from '../../src/core/cells/roles.ts';
import { forEachTexel, toClipboardText } from '../../src/core/cells/text.ts';
import { DEV_FORMATS, createSession as createDevSession } from '../../src/core/dev-formats.ts';
import { LAYOUT_PRESET_IDS } from '../../src/core/layout/presets.ts';
import { fovFor } from '../../src/core/layout/solve.ts';
import { createRenderYawSlot } from '../../src/core/math/angle.ts';
import { hex32 } from '../../src/core/math/hash.ts';
import { DEFAULT_RENDER_OPTIONS, leverActive, OPTION_DEFS, optionBits, optionsFromPairs, optionsFromQuery, toggleForDebugKey, withOptions, type RenderOptions } from '../../src/core/options.ts';
import { castFrame, createCaster, type Caster } from '../../src/core/render/caster.ts';
import { createDoorLook, drawDoors, SIGN_FG, SIGN_GLYPH } from '../../src/core/render/door-look.ts';
import { createProjection, renderYawOf } from '../../src/core/render/projection.ts';
import { expandReplay, type Replay } from '../../src/core/replay/format.ts';
import { parseHashes, sessionForReplay } from '../../src/core/replay/run.ts';
import { createSession, SessionError, type DevFormats, type LayoutInput, type Session, type SessionConfig, type SessionIO } from '../../src/core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { poseInto } from '../../src/core/sim/player.ts';
import type { Sim } from '../../src/core/sim/state.ts';
import { MoverPhase } from '../../src/core/sim/world.ts';
import { MAX_RANGE, MAX_RANGE_CUT } from '../../src/core/tuning.ts';
import { Family } from '../../src/core/typeset/palette.gen.ts';
import { parseUrlParams } from '../../src/core/url-params.ts';
import { HASHES, level, REPLAY_NAMES, REPLAY_TIMEOUT_MS, replay } from '../determinism/shared.ts';

// ---------------------------------------------------------------------------
// Helpers

/** The door look's roles: a door's sign and frame (door, keyDoor), a switch's and a lift's sign. */
const DOOR_ROLES: ReadonlySet<number> = new Set([Role.door, Role.switch, Role.lift, Role.keyDoor]);
const isDoorRole = (role: number): boolean => DOOR_ROLES.has(role);

type Cfg = Omit<SessionConfig, 'devFormats'>;

/**
 * A Session made with the dev formats, one of whose reads hands the test its SessionIO: so the test reads the sim the
 * Session draws from, never touching the Session's state itself (tests/session/map.test.ts's pattern).
 */
function capturing(cfg: Cfg): { s: Session; sim: () => Sim } {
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

/** The Session's config for a committed replay: its level, seed and options, at its header's layout or `layout`. */
function replayCfg(rp: Replay, name: string, layout?: string | LayoutInput): Cfg {
  const o = optionsFromPairs(rp.header.options);
  if (!o.ok) throw new Error(o.reason);
  return { level: level(rp.header.level), seed: rp.header.seed, layout: layout ?? rp.header.layout, options: o.options, degradeStep: o.degradeStep, name };
}

/** A Session drawing the doors (capturing its sim) and its twin with `doors: false`, from one config. */
interface Pair {
  readonly s: Session;
  readonly sim: () => Sim;
  readonly off: Session;
}
function pair(cfg: Cfg): Pair {
  const { s, sim } = capturing(cfg);
  return { s, sim, off: createDevSession({ ...cfg, doors: false }) };
}
const onReplay = (name: string, layout?: string | LayoutInput): Pair & { readonly intents: TickIntent[] } => {
  const rp = replay(name);
  return { ...pair(replayCfg(rp, name, layout)), intents: expandReplay(rp) };
};

const casters = new Map<string, Caster>();
/** A caster on the Session's grid (cached per grid: only its cast changes). */
function casterOn(s: Session): Caster {
  const L = s.layout;
  const key = `${L.cols}x${L.rows}x${fovFor(L)}`;
  let c = casters.get(key);
  if (c === undefined) {
    c = createCaster(createProjection(L.cols, L.rows, fovFor(L)));
    casters.set(key, c);
  }
  return c;
}

/**
 * The frame the pass draws over the twin's typeset frame of the same tick: a copy of the doors-off twin's frame, with
 * drawDoors run over it from a cast of the sim's pose on the Session's layout (at the degrade step's range), the live
 * grid and the pristine level's ceilings, each door's open height. Its texels.
 */
function drawnOver(p: Pair): Uint8Array {
  const sim = p.sim();
  const c = casterOn(p.s);
  const pose = poseInto(sim.player, { x: 0, y: 0, eyeZ: 0 });
  castFrame(c, sim.world.grid, pose, renderYawOf(c.proj, sim.player, createRenderYawSlot()), leverActive(p.s.options.degradeStep, 'degrade.rangeCut') ? MAX_RANGE_CUT : MAX_RANGE);
  const typeset = p.off.frame('cells');
  const m = typeset.meta;
  const buf = createCellBuffer({ cols: m.cols, rows: m.rows, M: m.M });
  buf.gpu.set(typeset.gpu);
  setFrameMeta(buf, m.cols, m.rows, m.M, m.col0, m.frac, m.tick, m.layoutId, m.options);
  drawDoors(createDoorLook(c), c, sim.world.grid, sim.level.grid.ceilH, pose, buf);
  return buf.gpu;
}

/** Each door role's count of frames that draw it (the spare columns included). */
type Seen = Map<number, number>;
function tally(cv: CellView, seen: Seen): void {
  const roles = new Set<number>();
  for (let o = 0; o < cv.gpu.length; o += TEXEL_BYTES) if (isDoorRole(cv.gpu[o + ROLE] ?? 0)) roles.add(cv.gpu[o + ROLE] ?? 0);
  for (const r of roles) seen.set(r, (seen.get(r) ?? 0) + 1);
}
const seenOf = (seen: Seen): Record<string, number> => ({ door: seen.get(Role.door) ?? 0, switch: seen.get(Role.switch) ?? 0, lift: seen.get(Role.lift) ?? 0, keyDoor: seen.get(Role.keyDoor) ?? 0 });

/**
 * Checks the Session's frame against the pass's over its twin's (every texel, the spare columns included), and that the
 * entity and depth planes, which the pass never writes, are the twin's; pushes `what` to `bad` where not.
 */
function check(p: Pair, what: string, bad: string[], seen: Seen): void {
  const got = p.s.frame('cells');
  const twin = p.off.frame('cells');
  if (!Buffer.from(got.gpu).equals(Buffer.from(drawnOver(p)))) bad.push(`${what}: texels`);
  if (!Buffer.from(got.entity.buffer).equals(Buffer.from(twin.entity.buffer)) || !Buffer.from(got.depth.buffer).equals(Buffer.from(twin.depth.buffer))) bad.push(`${what}: entity or depth`);
  tally(got, seen);
}

/** Steps both Sessions of the pair. */
function stepBoth(p: Pair, intents: TickIntent | readonly TickIntent[], render: 'every' | 'last' | 'none' = 'every'): void {
  p.s.step(intents, { render });
  p.off.step(intents, { render });
}

/** The door cells of a frame (every column), as text: each one's column, row and texel. */
function doorCells(cv: CellView): string {
  const out: string[] = [];
  const { stride } = cv.meta;
  for (let o = 0; o < cv.gpu.length; o += TEXEL_BYTES) {
    if (!isDoorRole(cv.gpu[o + ROLE] ?? 0)) continue;
    const i = o / TEXEL_BYTES;
    out.push(`${(i % stride) - 1},${Math.floor(i / stride)}:${cv.gpu[o + GLYPH]}/${cv.gpu[o + FG]}/${cv.gpu[o + ROLE]}/${cv.gpu[o + FLAGS]}`);
  }
  return out.join(' ');
}

/** Whether the composite logical window (what the plane hashes read) shows a door, switch or lift cell. */
function showsDoor(s: Session): boolean {
  const cv = s.frame('cells');
  let any = false;
  forEachTexel(cv, s.overlay, 0, cv.meta.rows, (gpu, o) => {
    if (isDoorRole(gpu[o + ROLE] ?? 0)) any = true;
  });
  return any;
}

/** Whether any mover is away from rest (dev formats: the debug summary). */
const awayFromRest = (s: Session): boolean => s.state().movers.some((m) => m.travel > 0);

/** The level text with the player moved: the keys room at (41.5, 19.5), facing south, the three locked doors ahead. */
const KEYS_ROOM = level('typesetter-test').replace(/^player .*$/m, 'player 41.5 19.5 90');

/** Every preset, and the 9- and 10-row grids. */
const LAYOUTS: readonly (string | LayoutInput)[] = [...LAYOUT_PRESET_IDS, { devW: 1366, devH: 216 }, { devW: 1366, devH: 240 }];
const label = (l: string | LayoutInput): string => (typeof l === 'string' ? l : `${(l as { devW: number }).devW}x${(l as { devH: number }).devH}`);

// ---------------------------------------------------------------------------

describe('the Session draws the doors on every typeset, over the frame typeset from the same cast', () => {
  it(
    'door-use: each tick of a step, a step’s last tick, render(), setOptions, setLayout and a restore draw the pass’s frame; a step that typesets nothing leaves it; the plain door, its frame, the switch and the lift',
    () => {
      const p = onReplay('door-use');
      const bad: string[] = [];
      const seen: Seen = new Map();
      // Tick 194: the mech door, used on tick 187, opening.
      const AT = 194;
      for (let t = 0; t < AT; t++) {
        stepBoth(p, p.intents[t]!);
        check(p, `tick ${p.s.tick}`, bad, seen);
      }
      expect(awayFromRest(p.s), 'the door opening').toBe(true);
      const snap = p.s.snapshot();
      const twinSnap = p.off.snapshot();
      const before = Buffer.from(p.s.frame('cells').gpu);
      stepBoth(p, p.intents.slice(AT, AT + 6), 'none');
      expect(Buffer.from(p.s.frame('cells').gpu).equals(before), 'render none').toBe(true);
      stepBoth(p, p.intents.slice(AT + 6, AT + 12), 'last');
      check(p, 'render last', bad, seen);
      p.s.render();
      p.off.render();
      check(p, 'render()', bad, seen);
      p.s.setOptions({ mono: true });
      p.off.setOptions({ mono: true });
      check(p, 'setOptions', bad, seen);
      for (const l of LAYOUTS) {
        p.s.setLayout(l);
        p.off.setLayout(l);
        check(p, `setLayout ${label(l)}`, bad, seen);
      }
      // Into the last layout's grid: a layout change at the snapshot's tick, the door opening.
      p.s.restore(snap);
      p.off.restore(twinSnap);
      check(p, 'restore', bad, seen);
      for (let t = AT; t < p.intents.length; t++) {
        stepBoth(p, p.intents[t]!);
        check(p, `after the restore, tick ${p.s.tick}`, bad, seen);
      }
      expect(bad.slice(0, 10)).toEqual([]);
      // The frames that draw each: the door's sign and frame, the switch (ticks 215-267 at the header's layout), the lift.
      expect(seenOf(seen)).toEqual({ door: 340, switch: 53, lift: 29, keyDoor: 0 });
    },
    2 * REPLAY_TIMEOUT_MS,
  );

  it(
    'lift-ride: every tick draws the pass’s frame: the lift’s riser and top, the switch, the plain door',
    () => {
      const p = onReplay('lift-ride');
      const bad: string[] = [];
      const seen: Seen = new Map();
      check(p, 'tick 0', bad, seen);
      for (const i of p.intents) {
        stepBoth(p, i);
        check(p, `tick ${p.s.tick}`, bad, seen);
      }
      expect(bad.slice(0, 10)).toEqual([]);
      expect(seenOf(seen)).toEqual({ door: 294, switch: 78, lift: 215, keyDoor: 0 });
    },
    REPLAY_TIMEOUT_MS,
  );

  it('the keys room on every preset and the 9- and 10-row grids: the pass’s frame, the three locked doors each its key’s sign in its key’s entry, framed in wood', () => {
    const p = pair({ level: KEYS_ROOM, seed: 1, layout: 'pixel4a-portrait', name: 'keys' });
    const bad: string[] = [];
    const seen: Seen = new Map();
    const signs: string[] = [];
    for (const l of LAYOUTS) {
      p.s.setLayout(l);
      p.off.setLayout(l);
      check(p, label(l), bad, seen);
      const cv = p.s.frame('cells');
      // Each key door's sign, by key 1-3, in its key's entry and role keyDoor; and no key colour on a frame.
      const found = [1, 2, 3].map((k) => {
        let n = 0;
        for (let o = 0; o < cv.gpu.length; o += TEXEL_BYTES) if (cv.gpu[o + GLYPH] === SIGN_GLYPH[k] && cv.gpu[o + ROLE] === Role.keyDoor && cv.gpu[o + FG] === SIGN_FG[k]) n++;
        return n;
      });
      let keyFrame = 0;
      for (let o = 0; o < cv.gpu.length; o += TEXEL_BYTES) if (cv.gpu[o + ROLE] === Role.door && (cv.gpu[o + FG] ?? 0) >> 2 !== Family.wood) keyFrame++;
      signs.push(`${label(l)} ${found.map((n) => (n > 0 ? 'y' : 'n')).join('')} ${keyFrame}`);
    }
    expect(bad).toEqual([]);
    expect(signs).toEqual(LAYOUTS.map((l) => `${label(l)} yyy 0`));
    expect(seenOf(seen)).toEqual({ door: LAYOUTS.length, switch: 0, lift: 0, keyDoor: LAYOUTS.length });
  });
});

describe('the doors hold nothing a snapshot needs', () => {
  /** The ticks whose frame shows a door, switch or lift in its logical window, and those of them with a door or lift away from rest. */
  const SHOWN: Readonly<Record<string, { shown: number; moving: number }>> = { 'door-use': { shown: 393, moving: 262 }, 'lift-ride': { shown: 412, moving: 281 }, 'crowd-alert': { shown: 102, moving: 0 } };
  for (const name of ['door-use', 'lift-ride', 'crowd-alert']) {
    it(
      `${name}: a twin restored at every tick draws the source’s frame, a door shut, opening or open, and so does a fresh Session restored at the last tick (${SHOWN[name]!.shown} ticks show a door, ${SHOWN[name]!.moving} of them with a mover away from rest)`,
      () => {
        const rp = replay(name);
        const intents = expandReplay(rp);
        const s = sessionForReplay(rp, level(rp.header.level), { name });
        const twin = sessionForReplay(rp, level(rp.header.level), { name });
        const differed: number[] = [];
        let shown = 0;
        let moving = 0;
        let last = new Uint8Array(0);
        for (const i of intents) {
          s.step(i, { render: 'every' });
          last = s.snapshot();
          twin.restore(last);
          if (twin.frame('golden') !== s.frame('golden')) differed.push(s.tick);
          if (showsDoor(s)) {
            shown++;
            if (awayFromRest(s)) moving++;
          }
        }
        expect(differed).toEqual([]);
        expect({ shown, moving }).toEqual(SHOWN[name]);
        const fresh = sessionForReplay(rp, level(rp.header.level), { name });
        fresh.restore(last);
        expect(fresh.frame('golden'), 'a fresh Session restored at the last tick').toBe(s.frame('golden'));
      },
      2 * REPLAY_TIMEOUT_MS,
    );
  }

  it('restored into another grid with a door opening or a lift moving, the frame is the layout change’s, doors drawn', () => {
    for (const [name, at, from, to] of [
      // The mech door opening (used on tick 187), and the lift lowering (from tick 333).
      ['door-use', 190, 'pixel4a-portrait', 'desktop-1920'],
      ['door-use', 190, 'desktop-1920', 'pixel4a-portrait'],
      ['lift-ride', 340, 'pixel4a-portrait', 'iphone11-landscape'],
      ['lift-ride', 340, 'iphone11-landscape', 'pixel4a-portrait'],
    ] as const) {
      const rp = replay(name);
      const a = sessionForReplay(rp, level(rp.header.level), { name, layout: from });
      a.step(expandReplay(rp).slice(0, at), { render: 'last' });
      expect(awayFromRest(a), `${name} at ${at}: a mover away from rest`).toBe(true);
      const snap = a.snapshot();
      a.setLayout(to);
      const b = sessionForReplay(rp, level(rp.header.level), { name, layout: to });
      b.restore(snap);
      const what = `${name} at ${at}, ${from} into ${to}`;
      expect(showsDoor(b), `${what}: a door cell drawn`).toBe(true);
      expect(doorCells(b.frame('cells')), what).toBe(doorCells(a.frame('cells')));
      expect(Buffer.from(b.frame('cells').gpu).equals(Buffer.from(a.frame('cells').gpu)), what).toBe(true);
    }
  });

  /**
   * sim/state.ts encodeSim's layout, after the snapshot's 12-byte head (core/dev-formats.ts): a 60-byte header, 24
   * bytes per mover (its travel a float64 first, then its timer, then its phase at 16), then the grid's floorH and
   * ceilH, an int16 a cell each.
   */
  const SIM_AT = 12;
  const SIM_HEADER = 60;
  const MOVER_BYTES = 24;
  /**
   * The snapshot with every mover's travel dropped: each at rest (its travel and its timer 0), its cells as the level
   * loads them (a door shut, a lift at its top), a record the restore check takes (a mover at rest holds no travel,
   * and an open door its full travel).
   */
  function travelDropped(snap: Uint8Array, sim: Sim): Uint8Array {
    const out = snap.slice();
    const v = new DataView(out.buffer);
    const movers = sim.world.movers;
    const g = sim.world.grid;
    const floorAt = SIM_AT + SIM_HEADER + MOVER_BYTES * movers.length;
    const ceilAt = floorAt + 2 * g.w * g.h;
    movers.forEach((m, k) => {
      const o = SIM_AT + SIM_HEADER + MOVER_BYTES * k;
      // The layout, read back against the sim the snapshot holds.
      expect([v.getFloat64(o, true), v.getFloat64(o + 8, true), v.getUint8(o + 16)]).toEqual([m.travel, m.timer, m.phase]);
      v.setFloat64(o, 0, true);
      v.setFloat64(o + 8, 0, true);
      v.setUint8(o + 16, MoverPhase.rest);
      m.cells.forEach((i, j) => {
        const at = m.kind === 'door' ? ceilAt + 2 * i : floorAt + 2 * i;
        expect(v.getInt16(at, true)).toBe(m.kind === 'door' ? g.ceilH[i] : g.floorH[i]);
        v.setInt16(at, m.rest[j] ?? 0, true);
      });
    });
    return out;
  }

  /** The ticks with a door or lift away from rest, and those of them whose frame the dropped travel changes (the others show no moved part). */
  const DROPPED: Readonly<Record<string, { away: number; differed: number }>> = { 'door-use': { away: 283, differed: 249 }, 'lift-ride': { away: 329, differed: 169 } };
  for (const name of ['door-use', 'lift-ride']) {
    it(`negative control, ${name}: with its movers’ travel dropped, a snapshot restores another frame on the ticks a door or lift is away from rest, and the same on every tick where all rest`, () => {
      const rp = replay(name);
      const { s, sim } = capturing(replayCfg(rp, name));
      const twin = sessionForReplay(rp, level(rp.header.level), { name });
      let away = 0;
      let differed = 0;
      const restingDiffered: number[] = [];
      for (const i of expandReplay(rp)) {
        s.step(i, { render: 'every' });
        twin.restore(travelDropped(s.snapshot(), sim()));
        const differs = twin.frame('golden') !== s.frame('golden');
        if (awayFromRest(s)) {
          away++;
          if (differs) differed++;
        } else if (differs) restingDiffered.push(s.tick);
      }
      expect(restingDiffered).toEqual([]);
      expect({ away, differed }).toEqual(DROPPED[name]);
    }, REPLAY_TIMEOUT_MS);
  }
});

describe('the options change nothing in a door cell', () => {
  /** Each option at each of its non-default values, then every option at its last value (tests/session/options.test.ts's sets). */
  const OPTION_SETS: readonly Partial<RenderOptions>[] = [
    ...OPTION_DEFS.flatMap((d) => d.values.slice(1).map((v) => ({ [d.name]: v }) as Partial<RenderOptions>)),
    Object.fromEntries(OPTION_DEFS.map((d) => [d.name, d.values.at(-1)])) as Partial<RenderOptions>,
  ];

  it(
    'door-use and lift-ride: on every tick, under every option set, each door, switch and lift cell is the default’s, and only the frame’s option bits (the sink’s palette row) differ',
    () => {
      const differed: string[] = [];
      const frames: Record<string, number> = {};
      for (const name of ['door-use', 'lift-ride']) {
        const rp = replay(name);
        const intents = expandReplay(rp);
        const base = sessionForReplay(rp, level(rp.header.level), { name });
        const others = OPTION_SETS.map((o) => {
          const s = sessionForReplay(rp, level(rp.header.level), { name });
          s.setOptions(o);
          return s;
        });
        frames[name] = 0;
        for (const i of intents) {
          base.step(i, { render: 'every' });
          const want = doorCells(base.frame('cells'));
          if (want !== '') frames[name]++;
          for (const [k, s] of others.entries()) {
            s.step(i, { render: 'every' });
            const o = OPTION_SETS[k]!;
            if (doorCells(s.frame('cells')) !== want) differed.push(`${name} ${JSON.stringify(o)} tick ${s.tick}`);
            const bits = optionBits(withOptions(DEFAULT_RENDER_OPTIONS, o));
            if (s.frame('cells').meta.options !== bits || bits === base.frame('cells').meta.options) differed.push(`${name} ${JSON.stringify(o)} tick ${s.tick}: option bits`);
          }
        }
      }
      expect(differed.slice(0, 10)).toEqual([]);
      // The frames with a door, switch or lift cell, the spare columns included.
      expect(frames).toEqual({ 'door-use': 393, 'lift-ride': 413 });
    },
    4 * REPLAY_TIMEOUT_MS,
  );
});

describe('doors: false, test-only', () => {
  it('no URL, debug key or setOptions call reaches it, and the page never passes it', () => {
    const s = createDevSession({ level: level('typesetter-test'), seed: 1, layout: 'pixel4a-portrait' });
    expect(() => s.setOptions({ doors: false } as never)).toThrow(SessionError);
    expect(Object.keys(DEFAULT_RENDER_OPTIONS)).not.toContain('doors');
    expect(OPTION_DEFS.map((d) => d.name)).not.toContain('doors');
    for (const value of ['0', 'false', '1']) {
      expect(optionsFromQuery(DEFAULT_RENDER_OPTIONS, (k) => (k === 'doors' ? value : null), true)).toEqual(DEFAULT_RENDER_OPTIONS);
      for (const dev of [false, true]) {
        const u = parseUrlParams(`?doors=${value}`, dev);
        expect(u.options).toEqual(DEFAULT_RENDER_OPTIONS);
        expect(Object.keys(u)).not.toContain('doors');
      }
    }
    for (const d of OPTION_DEFS) expect(Object.keys(toggleForDebugKey(DEFAULT_RENDER_OPTIONS, d.debugKey) ?? {})).not.toContain('doors');
    // The page: no module under src/web passes the switch (a `doors` key, as in a Session's config) or reads one;
    // comments left out. The scan's control: it finds the key in a config that passes it.
    const switches = (src: string): string[] => src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '').match(/\bdoors\s*\??:|\.doors\b/g) ?? [];
    expect(switches('createSession({ level, seed: 0, layout, doors: false })')).toEqual(['doors:']);
    const web = fileURLToPath(new URL('../../src/web/', import.meta.url));
    const modules = readdirSync(web, { recursive: true }).map(String).filter((f) => f.endsWith('.ts'));
    expect(modules).toContain('main.ts');
    expect(modules.filter((f) => switches(readFileSync(web + f, 'utf8')).length > 0)).toEqual([]);
  });

  it('read once, when the Session is made, as governor is: the caller’s config object changed after createSession changes nothing drawn, on render() and on a step, either way', () => {
    // The bare Session (core/session.ts, the page's), in the keys room facing its three locked doors, beside a twin
    // made from an untouched config with the same switch: each one's door cells, and whether the two frames are equal.
    type Mutable = { -readonly [K in keyof SessionConfig]: SessionConfig[K] };
    const doorsOf = (s: Session): number => doorCells(s.frame('cells')).split(' ').filter((t) => t !== '').length;
    const drawn = (s: Session, twin: Session): [number, number, boolean] => [doorsOf(s), doorsOf(twin), Buffer.from(s.frame('cells').gpu).equals(Buffer.from(twin.frame('cells').gpu))];
    for (const made of [true, false]) {
      const cfg: Mutable = { level: KEYS_ROOM, seed: 1, layout: 'desktop-1920', doors: made };
      const s = createSession(cfg);
      const twin = createSession({ level: KEYS_ROOM, seed: 1, layout: 'desktop-1920', doors: made });
      const n = made ? doorsOf(twin) : 0;
      if (made) expect(n, 'the door cells in view').toBeGreaterThan(100);
      expect(drawn(s, twin), `made with doors: ${made}`).toEqual([n, n, true]);
      cfg.doors = !made;
      s.render();
      twin.render();
      expect(drawn(s, twin), `made with doors: ${made}, then set ${!made}: render()`).toEqual([n, n, true]);
      s.step(IDLE_INTENT);
      twin.step(IDLE_INTENT);
      expect(drawn(s, twin), `made with doors: ${made}, then set ${!made}: a step`).toEqual([n, n, true]);
    }
  });

  it(
    'every committed replay: with it, no door, switch or lift is drawn, the frame is the pass’s but for each door cell, a tone cell of the wall’s or the floor’s, and the map is the same; its hashes are the committed ones but where a door shows, and the pass changes exactly those ticks, in the glyph, fg and semantic columns',
    () => {
      /** The ticks whose frame shows a door, switch or lift in its logical window, per replay (the others none). */
      const DOOR_TICKS: Readonly<Record<string, number>> = { 'crowd-alert': 102, 'door-use': 393, 'key-doors': 932, 'lift-ride': 412, 'turn-sweep': 76, 'walk-route': 107, 'weapon-switch': 60 };
      const TONE = new Set([...GLYPH_POOLS.tone.replace(' ', '')].map((ch) => ch.charCodeAt(0) - 0x20));
      const TONE_FAMILIES = new Set<number>([Family.stone, Family.floor, Family.ceiling]);
      const COLUMNS = ['sim', 'glyph', 'fg', 'semantic', 'entity', 'depth', 'map'] as const;
      const faults: string[] = [];
      const bad = { push: (m: string): void => void (faults.length < 100 && faults.push(m)) };
      const doorTicks: Record<string, number> = {};
      for (const name of REPLAY_NAMES) {
        const rp = replay(name);
        const committed = parseHashes(HASHES.get(name) ?? '');
        if (!committed.ok) throw new Error(`${name}: ${committed.reason}`);
        const on = sessionForReplay(rp, level(rp.header.level), { name });
        const off = sessionForReplay(rp, level(rp.header.level), { name, doors: false });
        const intents = expandReplay(rp);
        doorTicks[name] = 0;
        for (let t = 0; t <= intents.length; t++) {
          if (t > 0) {
            on.step(intents[t - 1]!, { render: 'every' });
            off.step(intents[t - 1]!, { render: 'every' });
          }
          const a = on.frame('cells');
          const b = off.frame('cells');
          for (let o = 0; o < a.gpu.length; o += TEXEL_BYTES) {
            const roleOff = b.gpu[o + ROLE] ?? 0;
            if (isDoorRole(roleOff)) bad.push(`${name} tick ${t}: doors off, a door role at texel ${o / TEXEL_BYTES}`);
            if (a.gpu[o + FLAGS] !== b.gpu[o + FLAGS]) bad.push(`${name} tick ${t}: flags at texel ${o / TEXEL_BYTES}`);
            if (a.gpu[o] === b.gpu[o] && a.gpu[o + FG] === b.gpu[o + FG] && a.gpu[o + ROLE] === roleOff) continue;
            // A cell the pass drew: a door role over a tone cell of the wall's or the floor's.
            if (!isDoorRole(a.gpu[o + ROLE] ?? 0) || roleOff !== Role.architecture || !TONE.has(b.gpu[o] ?? 0) || !TONE_FAMILIES.has((b.gpu[o + FG] ?? 0) >> 2)) bad.push(`${name} tick ${t}: texel ${o / TEXEL_BYTES} is no door cell over a tone cell`);
          }
          if (!Buffer.from(a.entity.buffer).equals(Buffer.from(b.entity.buffer)) || !Buffer.from(a.depth.buffer).equals(Buffer.from(b.depth.buffer))) bad.push(`${name} tick ${t}: entity or depth`);
          if (mapHash(on.map.plate) !== mapHash(off.map.plate)) bad.push(`${name} tick ${t}: the map`);
          const pa = { sim: on.simHash(), ...on.planeHashes(), map: mapHash(on.map.plate) };
          const pb = { sim: off.simHash(), ...off.planeHashes(), map: mapHash(off.map.plate) };
          const c = committed.hashes.ticks[t];
          if (c === undefined) {
            bad.push(`${name} tick ${t}: no committed row`);
            break;
          }
          const door = showsDoor(on);
          if (door) doorTicks[name]++;
          for (const k of COLUMNS) {
            const frame = k === 'glyph' || k === 'fg' || k === 'semantic';
            // Doors off: as committed, but a door tick's frame columns.
            if ((!door || !frame) && pb[k] !== c[k]) bad.push(`${name} tick ${t}: doors off, ${k} ${hex32(pb[k])}, committed ${hex32(c[k])}`);
            // The pass: a door tick's frame columns, and nothing else.
            if ((door && frame) !== (pa[k] !== pb[k])) bad.push(`${name} tick ${t}: ${k} ${hex32(pa[k])} with the pass, ${hex32(pb[k])} without, on a tick ${door ? 'with' : 'without'} a door`);
          }
        }
      }
      expect(faults.slice(0, 10)).toEqual([]);
      expect(doorTicks).toEqual(Object.fromEntries(REPLAY_NAMES.map((n) => [n, DOOR_TICKS[n] ?? 0])));
    },
    6 * REPLAY_TIMEOUT_MS,
  );
});

describe('copy as text', () => {
  it('shows the doors: the mech door from the corridor framed, `[`, its field of `=`, `]`; with the pass off, none', () => {
    const rp = replay('door-use');
    const on = sessionForReplay(rp, level(rp.header.level), { name: 'door-use' });
    const off = sessionForReplay(rp, level(rp.header.level), { name: 'door-use', doors: false });
    const intents = expandReplay(rp).slice(0, 100);
    on.step(intents, { render: 'last' });
    off.step(intents, { render: 'last' });
    const text = on.frame('text');
    expect(text).toBe(toClipboardText(on.frame('cells'), on.overlay));
    const framed = text.split('\n').filter((row) => /\[=+\]/.test(row));
    expect(framed.length).toBeGreaterThan(0);
    expect(off.frame('text').split('\n').filter((row) => /\[=+\]/.test(row))).toEqual([]);
  });
});
