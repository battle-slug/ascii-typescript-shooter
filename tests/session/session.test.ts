// The Session (task 0.9): the one DOM-free entry point. Behavior first; the
// frame goldens recorded through it live in golden.test.ts.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { cellIndex, createCellBuffer, createOverlayBuffer, GLYPH, overlayIndex, ROLE, TEXEL_BYTES } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { parseFrame, toClipboardText } from '../../src/core/cells/text.ts';
import { createSession } from '../../src/core/dev-formats.ts';
import { GEN_HASH as FONT_HASH } from '../../src/core/font/glyphs.gen.ts';
import { LAYOUT_PRESET_IDS, presetLayout } from '../../src/core/layout/presets.ts';
import { fovFor, LAYOUT_MAX_ROWS, solveLayout } from '../../src/core/layout/solve.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { BAM_QUARTER } from '../../src/core/math/angle.ts';
import { DEFAULT_RENDER_OPTIONS, DEGRADE_MAX, optionBits, withOptions } from '../../src/core/options.ts';
import { castFrame, createCaster } from '../../src/core/render/caster.ts';
import { createShotView } from '../../src/core/render/contracts.ts';
import { createHitRecord, hitBeforeTick, recordHits } from '../../src/core/render/hit-record.ts';
import { createProjection, renderYawFor } from '../../src/core/render/projection.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { sessionForReplay } from '../../src/core/replay/run.ts';
import { createSession as createBareSession, createLockstepClock, SessionError, type RenderMode, type Session } from '../../src/core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { GEN_HASH as RAMP_HASH } from '../../src/core/typeset/tone-ramp.gen.ts';
import { aimMarkCells } from '../../src/core/typeset/aim.ts';
import { createTypesetter, typesetFrame, type OverlayFrame } from '../../src/core/typeset/typesetter.ts';
import { poseInto } from '../../src/core/sim/player.ts';
import { createSim, stepSim } from '../../src/core/sim/state.ts';
import { KEY_TURN_BAM_PER_TICK, LAYOUT_MAX_COLS_LANDSCAPE, MAX_RANGE, PICKUP_DRAW_RADIUS, PICKUP_FORM_ENTER_COLS, PICKUP_FORM_EXIT_COLS, PLAYER_MAX_HEALTH, PLAYER_START_AMMO, RIFLE_PERIOD_TICKS } from '../../src/core/tuning.ts';
import { SPECIES_LETTERS } from '../../src/core/typeset/classes.ts';
import { level as levelText, replay, REPLAY_NAMES, REPLAY_TIMEOUT_MS } from '../determinism/shared.ts';

const LEVEL = readFileSync(fileURLToPath(new URL('../../levels/typesetter-test.txt', import.meta.url)), 'utf8');
const PORTRAIT = 'pixel4a-portrait';
const LANDSCAPE = 'pixel4a-landscape';

const open = (layout: string = PORTRAIT, seed = 42): Session => createSession({ level: LEVEL, seed, layout, name: 'test' });
const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const TURN = intent({ turnBam: KEY_TURN_BAM_PER_TICK });
const WALK = intent({ move: 1, turnBam: 3_000_000 });
const walkTicks = (n: number): TickIntent[] => Array.from({ length: n }, (_, t) => intent({ move: t % 90 < 60 ? 1 : 0, strafe: t % 50 < 10 ? 1 : 0, turnBam: ((t * 37) % 11) * 2_000_000 - 9_000_000, use: t % 45 === 0 ? 1 : 0 }));

describe('createSession', () => {
  it('starts at tick 0 with the frame of the start view already typeset', () => {
    const s = open();
    const L = presetLayout(PORTRAIT)!;
    expect(s.tick).toBe(0);
    expect(s.layout).toEqual(L);
    expect(s.layoutName).toBe(PORTRAIT);
    expect(s.typesets).toBe(1);
    const cells = s.frame('cells');
    expect(cells.meta).toMatchObject({ cols: L.cols, rows: L.rows, tick: 0, M: createProjection(L.cols, L.rows, fovFor(L)).M });
  });

  it('the start frame is the typesetter on the cast of the player start, lit by the tick-0 lights', () => {
    const s = open();
    const L = s.layout;
    const proj = createProjection(L.cols, L.rows, fovFor(L));
    const c = createCaster(proj);
    const lv = parseLevel(LEVEL);
    if (!lv.ok) throw new Error(lv.reason);
    const sim = createSim(lv.level, 42);
    const pose = poseInto(sim.player, { x: 0, y: 0, eyeZ: 0 });
    const ry = renderYawFor(proj, sim.player.yaw);
    castFrame(c, sim.world.grid, pose, ry, MAX_RANGE);
    const buf = createCellBuffer({ cols: L.cols, rows: L.rows, M: proj.M });
    const ov = createOverlayBuffer(L.cols, L.rows);
    // The Session's overlay passes at tick 0: the selected rifle at rest and the aim mark.
    const view: OverlayFrame = { weapon: 1, sinceShot: -1, wait: 0, aim: 1, shots: createShotView(0) };
    typesetFrame(createTypesetter(c), c, sim.world.grid, pose, ry, sim.lights.events, sim.lights.count, 0, s.frame('cells').meta.layoutId, buf, 0, 0, sim.actors, sim.projectiles, sim.pickups, undefined, ov, view);
    expect(s.frame('cells').gpu).toEqual(buf.gpu);
    expect(s.overlay.gpu).toEqual(ov.gpu);
    expect(s.frame('text')).toBe(toClipboardText(buf, ov));
    expect(s.frame('text')).not.toBe(toClipboardText(buf)); // the weapon and the mark are in the copy
  });

  it('exposes the overlay layer at the frame size: at tick 0 the weapon and the aim mark only, also after setLayout', () => {
    const s = open();
    const check = (): void => {
      const { cols, rows } = s.layout;
      expect(s.overlay).toMatchObject({ cols, rows });
      const roles = new Map<number, number>();
      const aim: [number, number][] = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const role = s.overlay.gpu[overlayIndex(cols, c, r) * TEXEL_BYTES + ROLE]!;
          roles.set(role, (roles.get(role) ?? 0) + 1);
          if (role === Role.aim) aim.push([c, r]);
        }
      }
      expect([...roles.keys()].sort((a, b) => a - b)).toEqual([Role.empty, Role.weapon, Role.aim]);
      expect(roles.get(Role.weapon)).toBeGreaterThan(20);
      expect(aim).toEqual(aimMarkCells(cols, rows));
    };
    check();
    s.setLayout(LANDSCAPE);
    expect(s.overlay.cols).toBe(s.layout.cols);
    check();
  });

  it('rejects a bad level, layout, seed or degrade step with a SessionError', () => {
    expect(() => createSession({ level: 'nope', seed: 1, layout: PORTRAIT })).toThrow(SessionError);
    expect(() => createSession({ level: LEVEL, seed: 1, layout: 'no-such-phone' })).toThrow(/layout/);
    expect(() => createSession({ level: LEVEL, seed: -1, layout: PORTRAIT })).toThrow(/seed/);
    expect(() => createSession({ level: LEVEL, seed: 1, layout: PORTRAIT, degradeStep: DEGRADE_MAX + 1 })).toThrow(/degrade/);
  });
});

describe('step', () => {
  it('runs one tick per intent and, by default, typesets once at the last tick', () => {
    const s = open();
    s.step(TURN);
    expect(s.tick).toBe(1);
    expect(s.typesets).toBe(2);
    s.step([TURN, TURN, TURN]);
    expect(s.tick).toBe(4);
    expect(s.typesets).toBe(3);
    expect(s.frame('cells').meta.tick).toBe(4);
  });

  it("render: 'every' typesets each tick, 'none' leaves the last frame in place", () => {
    const s = open();
    s.step([TURN, TURN, TURN], { render: 'every' });
    expect(s.typesets).toBe(4);
    const before = s.frame('text');
    s.step([TURN, TURN], { render: 'none' });
    expect(s.tick).toBe(5);
    expect(s.typesets).toBe(4);
    expect(s.frame('cells').meta.tick).toBe(3);
    expect(s.frame('text')).toBe(before);
    s.render();
    expect(s.frame('cells').meta.tick).toBe(5);
  });

  it("'every' and 'last' end on the same frame and sim state", () => {
    const a = open();
    const b = open();
    a.step(walkTicks(120), { render: 'every' });
    b.step(walkTicks(120));
    expect(a.simHash()).toBe(b.simHash());
    expect(a.frame('golden')).toBe(b.frame('golden'));
  });

  it('a keyboard turn moves the view right: col0 grows', () => {
    const s = open();
    const c0 = s.frame('cells').meta.col0;
    s.step(Array.from({ length: 30 }, () => TURN));
    const { col0, M } = s.frame('cells').meta;
    expect((col0 - c0 + M) % M).toBeGreaterThan(0);
    expect((col0 - c0 + M) % M).toBeLessThan(M / 2);
  });

  it('rejects an invalid intent without running any tick', () => {
    const s = open();
    expect(() => s.step([TURN, { ...IDLE_INTENT, move: 2 } as unknown as TickIntent])).toThrow(SessionError);
    expect(() => s.step({ ...IDLE_INTENT, turnBam: 2 ** 31 })).toThrow(/turnBam/);
    expect(() => s.step({ ...IDLE_INTENT, weapon: 1.5 } as unknown as TickIntent)).toThrow(/weapon/);
    for (const bad of [5, -1, '3', '4', null]) expect(() => s.step({ ...IDLE_INTENT, weapon: bad } as unknown as TickIntent), String(bad)).toThrow('intent 0: weapon must be 0, 1, 2, 3 or 4');
    for (const bad of [2, -1, '1', true, null]) expect(() => s.step({ ...IDLE_INTENT, toggleImmortal: bad } as unknown as TickIntent), String(bad)).toThrow('intent 0: toggleImmortal must be 0 or 1');
    expect(() => s.step([IDLE_INTENT, { ...IDLE_INTENT, toggleImmortal: 2 } as unknown as TickIntent])).toThrow('intent 1: toggleImmortal must be 0 or 1');
    expect(s.tick).toBe(0);
    // Optional: an intent without it (an older agent's) is valid, and so are 0 and 1.
    const { toggleImmortal: _, ...old } = IDLE_INTENT;
    s.step([old as TickIntent, intent({ toggleImmortal: 0 }), intent({ toggleImmortal: 1 })]);
    expect(s.tick).toBe(3);
  });

  it('takes a strafe as an amount: every multiple of 1/8 from −1 to 1, 0 and −0 among them, steps the sim, half a walk at ±½', () => {
    const eighths = Array.from({ length: 17 }, (_, k) => (k - 8) / 8);
    const s = open();
    s.step([...eighths, -0, 0.0].map((strafe) => intent({ strafe })), { render: 'none' });
    expect(s.tick).toBe(19);
    // The sim steps the amount: ½ is half a walk sideways (sim/player.ts), as the twin shows.
    const half = open();
    const whole = open();
    half.step(intent({ strafe: 0.5 }));
    whole.step(intent({ strafe: 1 }));
    const start = open().state().player;
    const [h, w] = [half.state().player, whole.state().player];
    expect(Math.hypot(h.x - start.x, h.y - start.y)).toBeCloseTo(Math.hypot(w.x - start.x, w.y - start.y) / 2, 12);
  });

  it('refuses a strafe that is not a number, a multiple of 1/8, from −1 to 1, with its message, before any tick runs', () => {
    const message = 'intent 0: strafe must be a multiple of 1/8 from -1 to 1';
    const bad: unknown[] = [0.3, 1.125, -1.125, 2, -2, 1 / 16, -1 / 16, 0.1, 1e-9, NaN, Infinity, -Infinity, '0.5', '0', '0.0', '-0.0', '0.000', '1', '', true, null, undefined, {}, [0.5], 0n];
    const s = open();
    const before = s.simHash();
    for (const strafe of bad) {
      expect(() => s.step({ ...IDLE_INTENT, strafe } as unknown as TickIntent), String(strafe)).toThrow(message);
      expect(() => s.step([IDLE_INTENT, { ...IDLE_INTENT, strafe } as unknown as TickIntent]), String(strafe)).toThrow('intent 1: strafe must be a multiple of 1/8 from -1 to 1');
    }
    expect(s.tick).toBe(0);
    expect(s.simHash()).toBe(before);
  });

  it('takes weapon 3, the fist, as an intent: the summary’s weapon is 3 from that tick, and 1 and 2 pick the guns again', () => {
    const s = open();
    s.step(intent({ weapon: 3 }));
    expect(s.state().player.weapon).toBe(3);
    s.step([intent({ weapon: 2 }), intent({ weapon: 3 })]);
    expect(s.state().player.weapon).toBe(3);
    s.step(intent({ weapon: 1 }));
    expect(s.state().player.weapon).toBe(1);
  });
});

describe('immortal mode through the Session', () => {
  it('Session.immortal and state().player.immortal follow the sim: off at the start, on from the toggle tick; the summary has the fire cooldown too', () => {
    const s = open();
    expect(s.immortal).toBe(false);
    expect(s.state().player).toMatchObject({ immortal: false, fireCooldown: 0 });
    s.step(intent({ toggleImmortal: 1, fire: 1 }));
    expect(s.immortal).toBe(true);
    expect(s.state().player).toMatchObject({ immortal: true, fireCooldown: RIFLE_PERIOD_TICKS });
    s.step([IDLE_INTENT, intent({ toggleImmortal: 1 })]);
    expect(s.immortal).toBe(false);
    expect(s.state().player.immortal).toBe(false);
  });

  it('a batch that repeats one toggle toggles once: step() with 60 of them, and the lockstep clock\'s advance(60); a 0 between two toggles makes two', () => {
    const T = intent({ toggleImmortal: 1 });
    const a = open();
    a.step(Array<TickIntent>(60).fill(T));
    expect([a.tick, a.immortal]).toEqual([60, true]);
    const b = open();
    const clock = createLockstepClock(b, () => T);
    expect(clock.advance(60)).toBe(60);
    expect(b.immortal).toBe(true);
    expect(b.simHash()).toBe(a.simHash());
    const c = open();
    c.step([T, IDLE_INTENT, T]);
    expect(c.immortal).toBe(false);
  });

  it('a snapshot taken with the mode on restores it, and the run goes on identically', () => {
    const a = open();
    a.step([intent({ toggleImmortal: 1 }), ...walkTicks(30)]);
    const snap = a.snapshot();
    const b = open();
    b.restore(snap);
    expect(b.immortal).toBe(true);
    expect(b.state()).toEqual(a.state());
    const more = walkTicks(120);
    a.step(more);
    b.step(more);
    expect([b.simHash(), b.state().player.health]).toEqual([a.simHash(), PLAYER_MAX_HEALTH]);
    // The control: the same walk with the mode off is hurt.
    const c = open();
    c.step([IDLE_INTENT, ...walkTicks(30), ...more]);
    expect(c.state().player.health).toBeLessThan(PLAYER_MAX_HEALTH);
  });
});

// Immortal mode's reads (requirement R22's immortal mode, at the user's request: the IMMORTAL box shows the hits taken
// and the health going below 0). Session.immortalHits and Session.wouldHealth read the hit record's ledger
// (render/hit-record.ts) without allocating, so the page can read them on every upload: the hits landed since the
// switch-on, and the health at the switch-on less what those hits would have taken, armor absorbing its usual share
// while the would-be armor lasts, below 0 too; no pickup moves it. state().player carries both, and the would-be
// armor, which the box never shows. While the mode is off they read 0 hits and the real health and armor. A tick is
// named by the sim.tick it ends with: the first stepSim is tick 1.

/** A stream's intents with immortal mode's toggle on the given ticks. */
const toggledOn = (xs: readonly TickIntent[], ticks: readonly number[]): TickIntent[] => xs.map((x, t) => (ticks.includes(t + 1) ? { ...x, toggleImmortal: 1 } : x));

interface ReadStream {
  readonly name: string;
  readonly level: string;
  readonly seed: number;
  readonly intents: readonly TickIntent[];
  readonly open: () => Session;
}
const STRESS_ARENA = replay('stress-arena');
/**
 * The toggled streams. Each stint keeps hits: the page's through armor 0, stress-arena's on at tick 1 through armor 0
 * (its armor pickups underfoot stay on the floor) and then 100 (taken on the switch-off tick, mortal), and on at tick 2
 * through armor 100 (tick 1 takes them, mortal).
 */
const READ_STREAMS: readonly ReadStream[] = [
  { name: 'the page’s level at seed 0, idle, on at 2, off at 401 and on again at 601', level: 'typesetter-test', seed: 0, intents: toggledOn(Array<TickIntent>(1500).fill(IDLE_INTENT), [2, 401, 601]), open: () => open(PORTRAIT, 0) },
  ...[
    [1, 301, 401],
    [2, 301, 401],
  ].map(
    (on): ReadStream => ({
      name: `stress-arena, on at ${on[0]}, off at ${on[1]} and on again at ${on[2]}`,
      level: STRESS_ARENA.header.level,
      seed: STRESS_ARENA.header.seed,
      intents: toggledOn(expandReplay(STRESS_ARENA), on),
      open: () => sessionForReplay(STRESS_ARENA, levelText(STRESS_ARENA.header.level), { name: 'stress-arena' }),
    }),
  ),
];

/**
 * What a bare sim and a hit record around every stepSim, as the Session keeps them, read after each tick (index 0:
 * before any): the hits kept, the real health less the health kept, and the real armor less the armor kept.
 */
function ledgerReads(c: ReadStream): (readonly [number, number, number])[] {
  const lv = parseLevel(levelText(c.level));
  if (!lv.ok) throw new Error(lv.reason);
  const sim = createSim(lv.level, c.seed);
  const r = createHitRecord(sim.act.n);
  const out: (readonly [number, number, number])[] = [[0, sim.act.health, sim.act.armor]];
  for (const x of c.intents) {
    hitBeforeTick(r, sim);
    stepSim(sim, x);
    recordHits(r, sim);
    out.push([r.immHits, sim.act.health - r.keptHealth, sim.act.armor - r.keptArmor]);
  }
  return out;
}

/** The step paths: one intent a call runs the Session's tick(), as a list with render 'every' does; other lists run its batch loop. */
const READ_PATHS: readonly { readonly name: string; readonly ticks: number; readonly render: RenderMode }[] = [
  { name: "one intent a call, render 'none'", ticks: 1, render: 'none' },
  { name: "one intent a call, render 'every'", ticks: 1, render: 'every' },
  { name: "one intent a call, render 'last'", ticks: 1, render: 'last' },
  { name: "a list of 2, render 'every'", ticks: 2, render: 'every' },
  { name: "a list of 2, render 'last' (the 30 Hz tier)", ticks: 2, render: 'last' },
  { name: "a list of 3, render 'none'", ticks: 3, render: 'none' },
  { name: "a list of 7, render 'last' (a catch-up)", ticks: 7, render: 'last' },
];

/** The page's idle stream at seed 0, on at tick 1: each change of the box's two numbers (hits/health), the mortal twin dying on tick 683 at −4. */
const PAGE_CHANGES = [
  't16 1/94',
  't74 2/86',
  't106 3/80',
  't163 4/72',
  't196 5/66',
  't258 6/58',
  't286 7/52',
  't353 8/44',
  't376 9/38',
  't463 10/30',
  't466 11/24',
  't556 12/18',
  't573 13/10',
  't646 14/4',
  't683 15/-4',
  't736 16/-10',
  't793 17/-18',
];

describe('immortal mode’s reads: Session.immortalHits, Session.wouldHealth and state().player’s ledger fields', () => {
  it.each(READ_PATHS)(
    '$name: after every call on each toggled stream, the getters are state().player’s immortalHits and wouldHealth, and its three fields the ledger a bare sim and a hit record beside the session keep (the hits, the real health less the health kept, the real armor less the armor kept): 0 hits and the real health and armor whenever the mode is off',
    { timeout: 120_000 },
    (p) => {
      let absorbed = 0;
      for (const c of READ_STREAMS) {
        const ref = ledgerReads(c);
        const s = c.open();
        const wrong: string[] = [];
        let held = 0;
        for (let t = 0; t < c.intents.length; t += p.ticks) {
          const xs = c.intents.slice(t, t + p.ticks);
          if (p.ticks === 1) s.step(xs[0]!, { render: p.render });
          else s.step(xs, { render: p.render });
          const pl = s.state().player;
          const got = [s.immortalHits, s.wouldHealth, pl.immortalHits, pl.wouldHealth, pl.wouldArmor];
          const [hits, health, armor] = ref[s.tick]!;
          if (got.join() !== [hits, health, hits, health, armor].join()) wrong.push(`tick ${s.tick}: ${got.join(' ')} for ${[hits, health, armor].join(' ')}`);
          if (!pl.immortal && got.join() !== [0, pl.health, 0, pl.health, pl.armor].join()) wrong.push(`tick ${s.tick}, the mode off: ${got.join(' ')}`);
          if (pl.immortalHits > 0) held += xs.length;
          if (pl.wouldArmor < pl.armor) absorbed += xs.length;
        }
        expect(s.tick).toBe(c.intents.length);
        expect(wrong.slice(0, 5), `${c.name}: ${wrong.length} calls read otherwise`).toEqual([]);
        expect(held, `${c.name}: ticks with hits kept`).toBeGreaterThan(700);
      }
      expect(absorbed, 'ticks with the armor’s share kept').toBeGreaterThan(400);
    },
  );

  it.each(REPLAY_NAMES)(
    'normal mode, %s: on every tick that ends with the mode off (all of them, but the dry run’s stint from tick 1 to 1059 and the key-doors run’s from tick 1 to its end), the getters read 0 hits and the real health, and state().player 0 hits, the real health and the real armor',
    { timeout: REPLAY_TIMEOUT_MS },
    (name) => {
      const rp = replay(name);
      const xs = expandReplay(rp);
      const s = sessionForReplay(rp, levelText(rp.header.level), { name });
      const wrong: number[] = [];
      let off = 0;
      const check = (): void => {
        const pl = s.state().player;
        if (pl.immortal) return;
        off++;
        if ([s.immortalHits, s.wouldHealth, pl.immortalHits, pl.wouldHealth, pl.wouldArmor].join() !== [0, pl.health, 0, pl.health, pl.armor].join()) wrong.push(s.tick);
      };
      check();
      for (const x of xs) {
        s.step(x, { render: 'none' });
        check();
      }
      expect(wrong).toEqual([]);
      expect(off, 'ticks checked, tick 0 included').toBe(name === 'dry-run' ? 3 : name === 'key-doors' ? 1 : xs.length + 1);
    },
  );

  it('the mortal twin, an oracle the ledger’s code never runs: on the page’s level at seed 0, idle, on at tick 1, the box’s numbers change only on the twin’s hit ticks, t16 1/94 to the twin’s death on t683 at 15/−4, and on after it; to that death wouldHealth and state().player’s are the twin’s health on every tick, immortalHits its hits so far, and the would-be armor its armor; the real health and armor stay 100/0, and the dead twin reads 0 hits and its own health, −4', () => {
    const s = open(PORTRAIT, 0);
    const twin = open(PORTRAIT, 0);
    const changes: string[] = [];
    const wrong: string[] = [];
    let last = `${s.immortalHits}/${s.wouldHealth}`;
    let hits = 0;
    let health = twin.state().player.health;
    for (let t = 1; t <= 800; t++) {
      s.step(t === 1 ? intent({ toggleImmortal: 1 }) : IDLE_INTENT, { render: 'none' });
      twin.step(IDLE_INTENT, { render: 'none' });
      const tw = twin.state().player;
      const pl = s.state().player;
      if (t <= 683) {
        if (tw.health < health) hits++;
        const got = [s.immortalHits, s.wouldHealth, pl.immortalHits, pl.wouldHealth, pl.wouldArmor];
        if (got.join() !== [hits, tw.health, hits, tw.health, tw.armor].join()) wrong.push(`tick ${t}: ${got.join(' ')} for the twin’s ${hits} ${tw.health} ${tw.armor}`);
      }
      health = tw.health;
      const box = `${s.immortalHits}/${s.wouldHealth}`;
      if (box !== last) changes.push(`t${t} ${box}`);
      last = box;
      expect([pl.health, pl.armor], `tick ${t}: the real health and armor`).toEqual([PLAYER_MAX_HEALTH, 0]);
    }
    expect(wrong.slice(0, 5), `${wrong.length} ticks read otherwise`).toEqual([]);
    expect(changes).toEqual(PAGE_CHANGES);
    expect(twin.state().player).toMatchObject({ health: -4, alive: false, immortal: false, immortalHits: 0, wouldHealth: -4, wouldArmor: 0 });
    expect([twin.immortalHits, twin.wouldHealth]).toEqual([0, -4]);
  });

  it('a Session without the dev formats, the production page’s kind: state() throws SessionError, and the getters answer as the dev Session’s on every tick of the page’s stream on at tick 1 (15/−4 on tick 683), then off and on again', () => {
    const bare = createBareSession({ level: LEVEL, seed: 0, layout: PORTRAIT });
    const dev = open(PORTRAIT, 0);
    const wrong: number[] = [];
    for (let t = 1; t <= 900; t++) {
      const x = t === 1 || t === 700 || t === 750 ? intent({ toggleImmortal: 1 }) : IDLE_INTENT;
      bare.step(x, { render: 'none' });
      dev.step(x, { render: 'none' });
      if (bare.immortalHits !== dev.immortalHits || bare.wouldHealth !== dev.wouldHealth) wrong.push(t);
      if (t === 683) {
        expect([bare.immortalHits, bare.wouldHealth], 'tick 683').toEqual([15, -4]);
        expect(() => bare.state(), 'tick 683').toThrow(SessionError);
      }
    }
    expect(wrong).toEqual([]);
    expect(() => bare.state()).toThrow(/state\(\) needs the dev formats/);
    expect(dev.state().player).toMatchObject({ immortal: true, immortalHits: bare.immortalHits, wouldHealth: bare.wouldHealth });
  });
});

describe('Session.immortalHits and Session.wouldHealth allocate nothing', () => {
  const READS = fileURLToPath(new URL('./immortal-reads.ts', import.meta.url));
  const measure = (control: boolean): { reads: number; ledger: number[]; getters: number[]; counted: number; minorGc: number; heapGrowth: number; baseline: number } =>
    JSON.parse(execFileSync(process.execPath, ['--expose-gc', READS, ...(control ? ['--control'] : [])], { encoding: 'utf8' }));

  it('10,000 calls of recordHits on a 3-hit immortal tick (stress-arena’s tick 16, on at tick 2: 18 damage through armor 100, 6 of it the armor’s share), each with both getters read, in their own process: no minor GC, and the heap flat (under 1 KB over the measurement’s own cost)', () => {
    const r = measure(false);
    expect(r.getters, 'the getters at tick 16').toEqual([3, 88]);
    // From an empty ledger: 3 hits a call; the armor's 6 a call until 100 is kept (the 17th takes 4), the rest to health.
    expect(r.ledger).toEqual([30_000, 18 * 10_000 - 100, 100]);
    expect([r.reads, r.counted]).toEqual([10_000, 10_000 * (3 + 88)]);
    expect(r.minorGc).toBe(0);
    expect(r.heapGrowth - r.baseline).toBeLessThan(1024);
  }, 60_000);

  it('the control: a fresh object kept per read is caught (a minor GC, or 1 KB or more over the measurement’s own cost)', () => {
    const r = measure(true);
    expect(r.counted).toBe(10_000 * (3 + 88));
    expect(r.minorGc > 0 || r.heapGrowth - r.baseline >= 1024).toBe(true);
  }, 60_000);
});

describe('setLayout', () => {
  it('re-renders at the current tick without touching the sim', () => {
    const s = open();
    s.step(walkTicks(40));
    const h = s.simHash();
    const id = s.frame('cells').meta.layoutId;
    s.setLayout(LANDSCAPE);
    expect(s.tick).toBe(40);
    expect(s.simHash()).toBe(h);
    expect(s.layoutName).toBe(LANDSCAPE);
    expect(s.frame('cells').meta).toMatchObject({ cols: presetLayout(LANDSCAPE)!.cols, tick: 40, layoutId: id + 1 });
  });

  it('accepts a measured size, solved like the browser', () => {
    const s = open();
    s.setLayout({ devW: 1000, devH: 700 });
    expect(s.layout).toEqual(solveLayout({ devW: 1000, devH: 700 }));
    expect(s.layoutName).toBe('custom');
  });

  it('rejects an unknown preset and keeps the current layout', () => {
    const s = open();
    expect(() => s.setLayout('pager')).toThrow(SessionError);
    expect(s.layoutName).toBe(PORTRAIT);
  });

  // A failed setLayout changes nothing: the layout, its name, the frame (and its
  // layoutId), the typeset count, and the frames of the run that follows, which
  // equal a twin session's that never saw the call.
  const BAD_LAYOUTS: readonly [string, unknown][] = [
    ['an unknown preset', 'pager'],
    ['a prototype key', '__proto__'],
    ['null', null],
    ['a number', 42],
    ['a negative size', { devW: -1, devH: 700 }],
    ['a NaN size', { devW: Number.NaN, devH: 700 }],
    ['an infinite size', { devW: 1000, devH: Number.POSITIVE_INFINITY }],
    ['a stage too tall for any grid', { devW: 1000, devH: 1e7 }],
    ['a layout with no columns', { ...solveLayout({ devW: 1000, devH: 700 }), cols: 0 }],
    ['a layout with fractional rows', { ...solveLayout({ devW: 1000, devH: 700 }), rows: 30.5 }],
    ['a layout with too many rows', { ...solveLayout({ devW: 1000, devH: 700 }), rows: LAYOUT_MAX_ROWS + 1 }],
    ['a layout wider than its orientation allows', { ...solveLayout({ devW: 1000, devH: 700 }), cols: LAYOUT_MAX_COLS_LANDSCAPE + 1 }],
    ['a layout whose cell size is not its scale', { ...solveLayout({ devW: 1000, devH: 700 }), cellW: 7 }],
    ['a layout with a non-boolean orientation', { ...solveLayout({ devW: 1000, devH: 700 }), portrait: 'yes' }],
  ];
  for (const [what, bad] of BAD_LAYOUTS) {
    it(`rejects ${what} with a SessionError and changes nothing`, () => {
      const s = open();
      const twin = open();
      s.step(walkTicks(20));
      twin.step(walkTicks(20));
      const before = { layout: s.layout, name: s.layoutName, golden: s.frame('golden'), meta: s.frame('cells').meta, typesets: s.typesets };
      expect(() => s.setLayout(bad as Parameters<Session['setLayout']>[0])).toThrow(SessionError);
      expect(s.layout).toBe(before.layout);
      expect(s.layoutName).toBe(before.name);
      expect(s.frame('golden')).toBe(before.golden);
      expect(s.frame('cells').meta).toEqual(before.meta);
      expect(s.typesets).toBe(before.typesets);
      for (const x of walkTicks(40).slice(20)) {
        s.step(x);
        twin.step(x);
        expect(s.frame('golden')).toBe(twin.frame('golden'));
      }
    });
  }

  it('accepts every preset and a solved layout object (the browser path)', () => {
    const s = open();
    for (const id of LAYOUT_PRESET_IDS) {
      s.setLayout(id);
      expect(s.layout).toEqual(presetLayout(id));
    }
    const L = solveLayout({ devW: 777, devH: 1500 });
    s.setLayout(L);
    expect(s.layout).toBe(L);
    expect(s.frame('cells').meta).toMatchObject({ cols: L.cols, rows: L.rows });
  });
});

describe('setLayout keeps the bands (plan: State Lifecycle, "Persists across layout changes")', () => {
  it('a pickup inside the BANDS.pickupForm hysteresis band keeps `{+}` through a layout change; only the sticky offsets reset', () => {
    const wall = '#'.repeat(32);
    const plan = [wall, ...Array.from({ length: 5 }, () => `#${'.'.repeat(30)}#`), wall];
    const fill = (d: string): string[] => plan.map((r) => [...r].map((c) => (c === '#' ? '0' : d)).join(''));
    const PX = 22.5;
    const text = ['#level format=v1 id=bands', '[plan]', ...plan, '[floor]', ...fill('0'), '[ceil]', ...fill('8'), '[things]', 'player 2.5 3.5 0', `health ${PX} 3.5`, ''].join('\n');
    const s = createSession({ level: text, seed: 1, layout: PORTRAIT });
    const L = s.layout;
    const dt = createProjection(L.cols, L.rows, fovFor(L)).dtheta;
    const dAt = (cols: number): number => (2 * PICKUP_DRAW_RADIUS) / (cols * dt);
    const dEnter = dAt(PICKUP_FORM_ENTER_COLS);
    const dExit = dAt(PICKUP_FORM_EXIT_COLS);
    const dist = (): number => PX - s.state().player.x;
    const form = (): string => (s.frame('text').includes('{+}') ? '{+}' : s.frame('text').includes('$') ? '$' : '');
    expect(form()).toBe('$');
    while (dist() > dEnter - 0.5) s.step(intent({ move: 1 }));
    expect(form()).toBe('{+}');
    const mid = (dEnter + dExit) / 2;
    while (dist() < mid) s.step(intent({ move: -1 }));
    expect(dist()).toBeLessThan(dExit);
    expect(form()).toBe('{+}'); // latched inside the band
    // A rows-only change: the same columns, FOV and projected width.
    const next = { ...L, rows: L.rows - 1 };
    expect(createProjection(next.cols, next.rows, fovFor(next)).dtheta).toBe(dt);
    s.setLayout(next);
    expect(s.layout.rows).toBe(L.rows - 1);
    expect(form()).toBe('{+}');
  });

  it('a restore into another grid takes the latches from the snapshot, never from what the session held before', () => {
    const wall = '#'.repeat(32);
    const plan = [wall, ...Array.from({ length: 5 }, () => `#${'.'.repeat(30)}#`), wall];
    const fill = (d: string): string[] => plan.map((r) => [...r].map((c) => (c === '#' ? '0' : d)).join(''));
    const PX = 22.5;
    const text = ['#level format=v1 id=bands', '[plan]', ...plan, '[floor]', ...fill('0'), '[ceil]', ...fill('8'), '[things]', 'player 2.5 3.5 0', `health ${PX} 3.5`, ''].join('\n');
    const form = (x: Session): string => (x.frame('text').includes('{+}') ? '{+}' : x.frame('text').includes('$') ? '$' : '');
    const s = createSession({ level: text, seed: 1, layout: PORTRAIT });
    const L = s.layout;
    const dt = createProjection(L.cols, L.rows, fovFor(L)).dtheta;
    const dAt = (cols: number): number => (2 * PICKUP_DRAW_RADIUS) / (cols * dt);
    const dEnter = dAt(PICKUP_FORM_ENTER_COLS);
    const dExit = dAt(PICKUP_FORM_EXIT_COLS);
    const mid = (dEnter + dExit) / 2;
    const dist = (x: Session): number => PX - x.state().player.x;
    // Unlatched in the band: approached from far, so still `$`.
    while (dist(s) > mid) s.step(intent({ move: 1 }));
    expect(dist(s)).toBeGreaterThan(dEnter);
    expect(form(s)).toBe('$');
    const unlatched = s.snapshot();
    // Latched in the band: in past the enter width, then back out to the middle.
    while (dist(s) > dEnter - 0.5) s.step(intent({ move: 1 }));
    while (dist(s) < mid) s.step(intent({ move: -1 }));
    expect(dist(s)).toBeLessThan(dExit);
    expect(form(s)).toBe('{+}');
    const latched = s.snapshot();
    const next = { ...L, rows: L.rows - 1 }; // a rows-only change: the same columns, FOV and projected width
    expect(createProjection(next.cols, next.rows, fovFor(next)).dtheta).toBe(dt);
    // A fresh session on the other grid, and one that has latched `{+}` itself, each restore both snapshots.
    const fresh = createSession({ level: text, seed: 1, layout: next });
    const busy = createSession({ level: text, seed: 1, layout: next });
    busy.restore(latched);
    expect(form(busy)).toBe('{+}');
    for (const x of [fresh, busy]) {
      x.restore(latched);
      expect(form(x), 'the latched snapshot').toBe('{+}');
      x.restore(unlatched);
      expect(form(x), 'the unlatched snapshot').toBe('$');
    }
    // As a layout change would have it: the source restored on its own grid, then moved to the other one.
    const twin = createSession({ level: text, seed: 1, layout: PORTRAIT });
    twin.restore(latched);
    twin.setLayout(next);
    fresh.restore(latched);
    busy.restore(latched);
    const golden = (x: Session): string => x.frame('golden').replace(/layoutId=\d+/, ''); // counts the session's layouts
    for (let k = 0; k < 30; k++) {
      const i = intent({ move: k % 3 === 0 ? -1 : 1 });
      for (const x of [twin, fresh, busy]) x.step(i);
      expect(golden(fresh), `fresh, step ${k}`).toBe(golden(twin));
      expect(golden(busy), `busy, step ${k}`).toBe(golden(twin));
    }
    expect(Buffer.from(fresh.snapshot()).equals(Buffer.from(twin.snapshot()))).toBe(true);
    expect(Buffer.from(busy.snapshot()).equals(Buffer.from(twin.snapshot()))).toBe(true);
  });
});

describe('setOptions', () => {
  it('sets FrameMeta.options and re-renders, and never changes the sim', () => {
    const s = open();
    s.step(walkTicks(30));
    const h = s.simHash();
    s.setOptions({ mono: true });
    expect(s.options).toMatchObject({ mono: true, degradeStep: 0 });
    expect(s.frame('cells').meta.options).toBe(optionBits(withOptions(DEFAULT_RENDER_OPTIONS, { mono: true })));
    s.setOptions({ degradeStep: 1 });
    expect(s.options).toMatchObject({ mono: true, degradeStep: 1 });
    expect(s.simHash()).toBe(h);
    expect(() => s.setOptions({ degradeStep: DEGRADE_MAX + 1 })).toThrow(SessionError);
  });

  // URL, debug-key and Session parity and the option-toggle simHash test: options.test.ts.

  it('degrade.rangeCut shortens the cast: the far wall of the dark room drops out', () => {
    // From the start, the view east runs through the lit, dim and dark rooms to a wall
    // about 34 cells away: inside MAX_RANGE, beyond MAX_RANGE_CUT.
    const full = open(LANDSCAPE);
    const cut = open(LANDSCAPE);
    cut.setOptions({ degradeStep: 1 });
    expect(cut.frame('golden')).not.toBe(full.frame('golden'));
    cut.setOptions({ degradeStep: 0 });
    expect(cut.frame('golden')).toBe(full.frame('golden'));
  });
});

describe('snapshot and restore', () => {
  it('restore returns to the snapshot tick, and the run continues identically', () => {
    const s = open();
    s.step(walkTicks(60));
    const snap = s.snapshot();
    const frame60 = s.frame('golden');
    const later = walkTicks(200).slice(60, 160);
    s.step(later);
    const h = s.simHash();
    const f = s.frame('golden');
    s.restore(snap);
    expect(s.tick).toBe(60);
    expect(s.frame('golden')).toBe(frame60);
    s.step(later);
    expect(s.simHash()).toBe(h);
    expect(s.frame('golden')).toBe(f);
  });

  it('carries the render options; bytes are deterministic', () => {
    const a = open();
    const b = open();
    a.setOptions({ reducedFlash: true, degradeStep: 2 });
    b.setOptions({ reducedFlash: true, degradeStep: 2 });
    a.step(walkTicks(20));
    b.step(walkTicks(20));
    expect(a.snapshot()).toEqual(b.snapshot());
    const c = open();
    c.restore(a.snapshot());
    expect(c.options).toEqual(a.options);
    expect(c.frame('golden')).toBe(a.frame('golden'));
  });

  it('rejects bytes from another seed or garbage, keeping the state', () => {
    const s = open();
    s.step(walkTicks(10));
    const h = s.simHash();
    expect(() => s.restore(open(PORTRAIT, 7).snapshot())).toThrow(/seed/);
    expect(() => s.restore(new Uint8Array(12))).toThrow(SessionError);
    expect(s.simHash()).toBe(h);
    expect(s.tick).toBe(10);
  });
});

describe('state', () => {
  it('summarises the player, doors and lifts, the creatures, projectiles, pickups and the hitscan warnings', () => {
    const s = open();
    s.step(intent({ turnBam: BAM_QUARTER }));
    const st = s.state();
    expect(st.tick).toBe(1);
    expect(st.player.yawDeg).toBeCloseTo(90 + 0, 6);
    expect(st.player).toMatchObject({ health: PLAYER_MAX_HEALTH, armor: 0, ammo: PLAYER_START_AMMO, weapon: 1, keys: 0, alive: true, immortal: false, fireCooldown: 0 });
    expect(st.movers.length).toBeGreaterThan(0);
    expect(st.movers.every((m) => m.phase === 'rest')).toBe(true);
    const lv = parseLevel(LEVEL);
    if (!lv.ok) throw new Error(lv.reason);
    const things = lv.level.things;
    expect(st.actors.map((a) => a.kind)).toEqual(things.filter((t) => t.kind === 'gunner' || t.kind === 'spitter').map((t) => t.kind));
    expect(st.actors.filter((a) => a.kind === 'gunner').every((a) => a.letter === SPECIES_LETTERS.hitscan)).toBe(true);
    expect(st.actors.filter((a) => a.kind === 'spitter').every((a) => a.letter === SPECIES_LETTERS.projectile)).toBe(true);
    expect(new Set(st.actors.map((a) => a.id)).size).toBe(st.actors.length);
    expect(st.pickups.map((p) => p.kind).sort()).toEqual(['ammo', 'armor', 'health', 'key1', 'key2', 'key3']);
    expect(st.projectiles).toEqual([]);
    // The lit-room gunner sees the player at the start: its warning begins on tick 1, in slot 0.
    const gunner = st.actors.find((a) => a.kind === 'gunner' && a.state === 'attacking')!;
    expect(st.warnings).toEqual([{ id: 1, attacker: gunner.id, ticks: 0, slot: 0 }]);
    expect(gunner.windup).toBe(0);
    expect(st.warnQueue).toEqual([]);
    expect(st.hits).toEqual([]);
    expect(s.activeWarnings).toBe(1);
    expect(JSON.parse(JSON.stringify(st))).toEqual(st);
  });
});

describe('frame formats', () => {
  it("'text' is the copy text, 'annotated' agrees with it", () => {
    const s = open();
    s.step(walkTicks(25));
    const a = s.frame('annotated');
    expect(a.text.join('\n')).toBe(s.frame('text'));
    expect(a.tick).toBe(25);
    // The actors in view: every entity is a creature, projectile or pickup from state(); a creature
    // is drawn with its identity letter, a projectile with its head.
    expect(a.entities.length).toBeGreaterThan(0);
    const st = s.state();
    const actors = new Map(st.actors.map((c) => [c.id, c]));
    const others = new Set([...st.projectiles.map((p) => p.id), ...st.pickups.map((p) => p.id)]);
    for (const e of a.entities) {
      const c = actors.get(e.id);
      if (c === undefined) {
        expect(others.has(e.id), `entity ${e.id}`).toBe(true);
        continue;
      }
      if (e.role !== 'creatureLetter') continue;
      expect(e.glyph.toLowerCase()).toBe(c!.letter);
      expect(e.case).toBe(c!.state === 'unaware' ? 'lower' : 'upper');
    }
  });

  it("'golden' is a v1 golden frame whose header names the replay, seed, layout, degrade step and hashes", () => {
    const s = open(LANDSCAPE);
    s.setOptions({ degradeStep: 1 });
    s.step(walkTicks(5));
    const p = parseFrame(s.frame('golden'));
    expect(p.header).toMatchObject({ replay: 'test', seed: 42, layout: LANDSCAPE, degrade: 1, font: FONT_HASH, ramp: RAMP_HASH });
    expect(p.header.tuning).toMatch(/^[0-9a-f]{8}$/);
    expect(p.meta.tick).toBe(5);
    const cells = s.frame('cells');
    expect(p.glyph[0]).toBe(cells.gpu[cellIndex(cells.meta.stride, 0, 0) * TEXEL_BYTES + GLYPH]);
  });
});

describe('phase timings', () => {
  it('with an injected clock, phaseMs holds the sim, cast and typeset time of the last step', () => {
    let t = 0;
    const s = createSession({ level: LEVEL, seed: 42, layout: PORTRAIT, now: () => (t += 1) });
    s.step([TURN, TURN, TURN]);
    expect([...s.phaseMs]).toEqual([1, 1, 1]); // [sim, cast, typeset], one clock tick between reads
    s.step([TURN, TURN], { render: 'every' });
    expect([...s.phaseMs]).toEqual([2, 2, 2]);
    s.step(TURN, { render: 'none' });
    expect([...s.phaseMs]).toEqual([1, 0, 0]);
  });

  it('without a clock, phaseMs stays zero', () => {
    const s = open();
    s.step(walkTicks(5));
    expect([...s.phaseMs]).toEqual([0, 0, 0]);
  });
});

describe('createLockstepClock', () => {
  it('advance(n) runs n ticks with one typeset and one onFrame per tick', () => {
    const s = open();
    let frames = 0;
    let n = 0;
    const clock = createLockstepClock(s, () => (n++ % 2 === 0 ? TURN : WALK), () => {
      frames++;
      expect(s.frame('cells').meta.tick).toBe(s.tick);
    });
    expect(clock.advance(5)).toBe(5);
    expect(s.tick).toBe(5);
    expect(s.typesets).toBe(6);
    expect(frames).toBe(5);
  });

  it('is a no-op while paused, and resumes where it stopped', () => {
    const s = open();
    const clock = createLockstepClock(s, () => TURN);
    clock.advance(3);
    clock.pause();
    expect(clock.paused).toBe(true);
    expect(clock.advance(30)).toBe(0);
    expect(s.tick).toBe(3);
    clock.resume();
    expect(clock.advance(2)).toBe(2);
    expect(s.tick).toBe(5);
  });

  it('matches Session.step with render every', () => {
    const a = open();
    const b = open();
    const script = walkTicks(50);
    let i = 0;
    createLockstepClock(a, () => script[i++]!).advance(50);
    b.step(script, { render: 'every' });
    expect(a.frame('golden')).toBe(b.frame('golden'));
  });

  it("tells next() each call's first tick, as a frame's first tick takes the keyboard's latches (main.ts advance(n, 'keys')); advance(0) and a paused call ask for none", () => {
    const s = open();
    const seen: boolean[] = [];
    const clock = createLockstepClock(s, (first) => {
      seen.push(first);
      return IDLE_INTENT;
    });
    clock.advance(3);
    clock.advance(0);
    clock.advance(1);
    clock.pause();
    clock.advance(4);
    clock.resume();
    clock.advance(2);
    expect(seen).toEqual([true, false, false, true, true, false]);
    expect(s.tick).toBe(6);
  });
});

// The allocation-free frame path (plan: Phase 0 follow-up "Allocations";
// tools/alloc-check.ts is the gate): the per-frame objects are rewritten in
// place, never replaced.
describe('the frame path keeps its objects', () => {
  it('frame meta is one object rewritten in place by every typeset, with the new tick and pan', () => {
    const s = open();
    const meta = s.frame('cells').meta;
    const col0 = meta.col0;
    s.step(Array.from({ length: 20 }, () => TURN));
    expect(s.frame('cells').meta).toBe(meta);
    expect(meta.tick).toBe(20);
    expect(meta.col0).not.toBe(col0);
    expect(Object.isFrozen(meta)).toBe(false);
  });

  it('a layout change makes a new frame meta for the new grid', () => {
    const s = open();
    const meta = s.frame('cells').meta;
    s.setLayout(LANDSCAPE);
    expect(s.frame('cells').meta).not.toBe(meta);
    expect(s.frame('cells').meta.cols).toBe(presetLayout(LANDSCAPE)!.cols);
  });

  it('options is the same frozen object until the options or the degrade step change', () => {
    const s = open();
    const a = s.options;
    s.step(TURN);
    expect(s.options).toBe(a);
    expect(Object.isFrozen(a)).toBe(true);
    s.setOptions({ mono: true });
    const b = s.options;
    expect(b).not.toBe(a);
    expect(b).toMatchObject({ mono: true, degradeStep: 0 });
    s.setOptions({ degradeStep: 1 });
    expect(s.options).not.toBe(b);
    expect(s.options.degradeStep).toBe(1);
    const snap = s.snapshot();
    const c = s.options;
    s.restore(snap);
    expect(s.options).not.toBe(c);
    expect(s.options).toEqual(c);
  });
});
