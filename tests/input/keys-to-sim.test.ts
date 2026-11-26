// From key codes to the sim: every binding and chord of
// core/input/controls.ts, pressed as keyDown and keyUp calls (with Shift, or
// as a key repeat), taken by sim/input.ts takeIntent as main.ts's frame loop
// takes them (a frame's first tick takes the latched presses, the weapon and
// the toggle; later ticks the held keys), and stepped through a Session on the
// page's level and seed (typesetter-test, seed 0) at pixel4a-landscape.
//
// - Each case checks the sim against a twin Session stepped with the intents
//   the keys must give (state() and simHash(), exactly), and the binding's
//   named effect: the step along the facing, the strafe, the turn, the
//   rifle's shots and its hit on gunner 1, the door, the weapons and the
//   cooldown they share, the fist's strike, immortal mode.
// - The cases that pin the keyboard's full turn and strafe rates
//   (KEY_TURN_BAM_PER_TICK a tick, a whole walk) hold ShiftLeft through their
//   keys, as a player does for them: its keydown, which reports Shift, Shift
//   on every keydown and keyup between, then its keyup, which does not, as the
//   browser reports them.
// - Negative controls in every case: the same script with each key replaced
//   by KeyQ (no game key), and with no key at all, gives the idle twin, and the
//   named effect fails there. Plain I, Shift+I as a key repeat, Shift+I
//   dropped by a resume and two Shift+I before a tick toggle nothing (their
//   controls: the same script with one fresh Shift+I toggles). The chords that
//   cancel give the idle twin (their controls: each key alone does not).
//   Shift changes no other binding: every case gives its twin with Shift held.
// - The page's own wiring, real keys into main.ts in lockstep, is checked on the
//   page (tests/gl/agent-hook.browser.test.ts).

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/core/dev-formats.ts';
import { IMMORTAL_KEY, KEY_BUTTONS, KEY_WEAPONS, createControls, dropControls, keyDown, keyUp } from '../../src/core/input/controls.ts';
import { BAM_TURN } from '../../src/core/math/angle.ts';
import { expandReplay, parseReplay } from '../../src/core/replay/format.ts';
import type { Session, SimSummary } from '../../src/core/session.ts';
import { IDLE_INTENT, takeIntent, type TickIntent } from '../../src/core/sim/input.ts';
import {
  DOOR_SPEED, FIST_PERIOD_TICKS, GUNNER_DAMAGE, GUNNER_HEALTH, KEY_TURN_BAM_PER_TICK as K, LAUNCHER_AMMO, LAUNCHER_PERIOD_TICKS, PLAYER_MAX_HEALTH, PLAYER_START_AMMO,
  PLAYER_WALK_PER_TICK as WALK, RIFLE_AMMO, RIFLE_DAMAGE, RIFLE_PERIOD_TICKS, SPIT_DAMAGE,
} from '../../src/core/tuning.ts';

const read = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const LEVEL = read('../../levels/typesetter-test.txt');

// ---------------------------------------------------------------------------
// Key scripts

/** A key script's step: a keydown (with Shift, or as a key repeat), a keyup (with Shift or not), a resume's drop (dropControls), or one frame. */
type Step =
  | { readonly kind: 'down'; readonly code: string; readonly shift: boolean; readonly repeat: boolean }
  | { readonly kind: 'up'; readonly code: string; readonly shift: boolean }
  | { readonly kind: 'drop' }
  | { readonly kind: 'frame'; readonly ticks: number };

const down = (code: string, o: { readonly shift?: boolean; readonly repeat?: boolean } = {}): Step => ({ kind: 'down', code, shift: o.shift ?? false, repeat: o.repeat ?? false });
const up = (code: string, o: { readonly shift?: boolean } = {}): Step => ({ kind: 'up', code, shift: o.shift ?? false });
const DROP: Step = { kind: 'drop' };
/** One frame of `ticks` ticks (main.ts frame(): the first takes the latched presses). */
const frame = (ticks = 1): Step => ({ kind: 'frame', ticks });
/** `n` frames of one tick each, the 60 Hz tier. */
const frames = (n: number): Step[] => Array.from({ length: n }, () => frame());
/** Keys pressed in order, held for `n` 60 Hz frames, then released. */
const hold = (codes: readonly string[], n: number): Step[] => [...codes.map((c) => down(c)), ...frames(n), ...codes.map((c) => up(c))];
/** A press and its release between two frames. */
const tap = (code: string, o: { readonly shift?: boolean; readonly repeat?: boolean } = {}): Step[] => [down(code, o), up(code, o)];
/** ShiftLeft held through the script: its keydown reports Shift, so does every keydown and keyup between, and its own keyup does not. */
const shifted = (script: readonly Step[]): Step[] => [down('ShiftLeft', { shift: true }), ...script.map((st) => (st.kind === 'down' || st.kind === 'up' ? { ...st, shift: true } : st)), up('ShiftLeft')];
const SHIFT_I = { shift: IMMORTAL_KEY.shift };

/** The page's Session (its level and seed 0) at pixel4a-landscape, after the setup intents. */
function open(setup: readonly TickIntent[] = []): Session {
  const s = createSession({ level: LEVEL, seed: 0, layout: 'pixel4a-landscape', name: 'keys-to-sim' });
  s.step(setup, { render: 'none' });
  return s;
}

interface Run {
  readonly session: Session;
  /** state() after each tick of the script (not the setup's). */
  readonly states: readonly SimSummary[];
}

/** Drives a fresh Controls with the script, and the Session with each frame's intents, as main.ts's frame loop does. */
function keys(script: readonly Step[], setup: readonly TickIntent[] = []): Run {
  const session = open(setup);
  const c = createControls();
  const states: SimSummary[] = [];
  for (const st of script) {
    if (st.kind === 'down') keyDown(c, st.code, st.repeat, st.shift);
    else if (st.kind === 'up') keyUp(c, st.code);
    else if (st.kind === 'drop') dropControls(c);
    else
      for (let i = 0; i < st.ticks; i++) {
        session.step(takeIntent(c.pending, i === 0), { render: 'none' });
        states.push(session.state());
      }
  }
  return { session, states };
}

/** The twin: the same Session stepped with the intents the keys must give. */
function twin(want: readonly TickIntent[], setup: readonly TickIntent[] = []): Session {
  const s = open(setup);
  s.step(want, { render: 'none' });
  return s;
}
/** The run's sim is the twin's, exactly. */
function expectTwin(r: Run, t: Session, what: string): void {
  expect(r.session.state(), what).toEqual(t.state());
  expect(r.session.simHash(), what).toBe(t.simHash());
}

const ticksOf = (script: readonly Step[]): number => script.reduce((n, st) => n + (st.kind === 'frame' ? st.ticks : 0), 0);
const idleTicks = (n: number): TickIntent[] => Array<TickIntent>(n).fill(IDLE_INTENT);
/** The script with every key replaced by KeyQ, which is no game key. */
const withQ = (script: readonly Step[]): Step[] => script.map((st) => (st.kind === 'down' || st.kind === 'up' ? { ...st, code: 'KeyQ' } : st));
/** The script's frames and drops alone: no key. */
const noKeys = (script: readonly Step[]): Step[] => script.filter((st) => st.kind === 'frame' || st.kind === 'drop');
/** The script with Shift held on every keydown. */
const withShift = (script: readonly Step[]): Step[] => script.map((st) => (st.kind === 'down' ? { ...st, shift: true } : st));
const codesOf = (script: readonly Step[]): string[] => script.flatMap((st) => (st.kind === 'down' ? [st.code] : []));

// ---------------------------------------------------------------------------
// What the effects read

const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const FWD = intent({ move: 1 });
const BACK = intent({ move: -1 });
const LEFT = intent({ turnBam: -K });
const FIRE = intent({ fire: 1 });
const TOGGLE = intent({ toggleImmortal: 1 });
const near = (v: number, digits = 9): number => expect.closeTo(v, digits) as number;
/** Each script tick's step of the player, [dx, dy], from the state before it. */
const moves = (r: Run, s0: SimSummary): [number, number][] =>
  r.states.map((s, i) => {
    const p = (i === 0 ? s0 : (r.states[i - 1] as SimSummary)).player;
    return [s.player.x - p.x, s.player.y - p.y];
  });
const at = (r: Run, tick: number): SimSummary => {
  const s = r.states[tick - 1];
  if (s === undefined) throw new Error(`no script tick ${tick}`);
  return s;
};
const gunner1 = (s: SimSummary): number => s.actors.find((a) => a.id === 1)?.health ?? NaN;
/** The mech-room door, the mover at (7, 16). */
const mechDoor = (s: SimSummary): { phase: string; travel: number } => {
  const m = s.movers.find((x) => x.at[0] === 7 && x.at[1] === 16);
  return { phase: m?.phase ?? '-', travel: m?.travel ?? NaN };
};
/** The bearing a left turn of one tick gives, in radians. */
const LEFT_RAD = (-2 * Math.PI * K) / BAM_TURN;

/** door-use's first 186 ticks (5 idle, 50 east, a quarter turn right, 130 south): at seed 0 the player stands against the closed mech-room door, facing it. */
const AT_DOOR: readonly TickIntent[] = (() => {
  const parsed = parseReplay(read('../replays/door-use.replay.txt'));
  if (!parsed.ok) throw new Error(parsed.reason);
  return expandReplay(parsed.replay).slice(0, 186);
})();

interface Case {
  readonly name: string;
  readonly script: readonly Step[];
  /** The intents the keys must give, a tick each. */
  readonly want: readonly TickIntent[];
  readonly setup?: readonly TickIntent[];
  /** The binding's named effect, from the state before the script; it must fail on the idle run (the control). */
  readonly effect: (r: Run, s0: SimSummary) => void;
}

/**
 * One key held for 2 frames, then a frame with it released: each held tick steps the player by `step` (dx, dy) and
 * turns it by `turn` BAM, and the released tick does neither. With `shift` ShiftLeft is held around the key, and the
 * name says Shift+.
 */
function moveCase(code: string, does: string, want: TickIntent, step: readonly [number, number], turn: number, shift = false): Case {
  const keys = hold([code], 2);
  return {
    name: `${shift ? 'Shift+' : ''}${code} ${does} a tick while held, and nothing once released`,
    script: [...(shift ? shifted(keys) : keys), frame()],
    want: [want, want, IDLE_INTENT],
    effect(r, s0) {
      expect(moves(r, s0), 'its step a tick').toEqual([step, step, [0, 0]]);
      expect(r.states.map((s) => s.player.yaw), 'its turn a tick').toEqual([1, 2, 2].map((n) => (s0.player.yaw + n * turn + BAM_TURN) % BAM_TURN));
    },
  };
}

// At the start the player faces east (yaw 0): forward is +x, screen-right +y.
const CASES: readonly Case[] = [
  moveCase('KeyW', 'moves 0.08 forward', FWD, [near(WALK), 0], 0),
  moveCase('ArrowUp', 'moves 0.08 forward', FWD, [near(WALK), 0], 0),
  moveCase('KeyS', 'moves 0.08 back', BACK, [near(-WALK), 0], 0),
  moveCase('ArrowDown', 'moves 0.08 back', BACK, [near(-WALK), 0], 0),
  moveCase('KeyA', 'strafes 0.08 left', intent({ strafe: -1 }), [0, near(-WALK)], 0, true),
  moveCase('KeyD', 'strafes 0.08 right', intent({ strafe: 1 }), [0, near(WALK)], 0, true),
  moveCase('ArrowLeft', 'turns KEY_TURN_BAM_PER_TICK left', LEFT, [0, 0], -K, true),
  moveCase('ArrowRight', 'turns KEY_TURN_BAM_PER_TICK right', intent({ turnBam: K }), [0, 0], K, true),
  {
    name: 'a tap between two frames still counts once: the first tick of a 3-tick frame takes it, the next two are idle',
    script: [...tap('KeyW'), frame(3)],
    want: [FWD, IDLE_INTENT, IDLE_INTENT],
    effect: (r, s0) => expect(moves(r, s0)).toEqual([[near(WALK), 0], [0, 0], [0, 0]]),
  },
  {
    name: 'a key held through a 3-tick frame counts on every tick of it',
    script: [down('KeyW'), frame(3), up('KeyW')],
    want: [FWD, FWD, FWD],
    effect: (r, s0) => expect(moves(r, s0)).toEqual([[near(WALK), 0], [near(WALK), 0], [near(WALK), 0]]),
  },
  {
    name: 'Space held fires the rifle: ammo 49 from tick 1, a shot on ticks 1, 7 and 13',
    script: hold(['Space'], 13),
    want: Array<TickIntent>(13).fill(FIRE),
    effect: (r) => expect(r.states.map((s) => s.player.ammo)).toEqual(Array.from({ length: 13 }, (_, i) => PLAYER_START_AMMO - RIFLE_AMMO * (1 + Math.floor(i / RIFLE_PERIOD_TICKS)))),
  },
  {
    name: 'Shift+ArrowLeft for 7 ticks, then a tap of Space: the rifle hits gunner 1 (20 to 15)',
    script: [...shifted(hold(['ArrowLeft'], 7)), ...tap('Space'), frame()],
    want: [...Array<TickIntent>(7).fill(LEFT), FIRE],
    effect(r) {
      expect([gunner1(at(r, 7)), gunner1(at(r, 8))]).toEqual([GUNNER_HEALTH, GUNNER_HEALTH - RIFLE_DAMAGE]);
      expect(at(r, 8).player.ammo).toBe(PLAYER_START_AMMO - RIFLE_AMMO);
    },
  },
  {
    name: 'Shift+ArrowLeft for 6 ticks, then a tap of Space: the shot is spent and misses gunner 1, off the aim by one tick of turn',
    script: [...shifted(hold(['ArrowLeft'], 6)), ...tap('Space'), frame()],
    want: [...Array<TickIntent>(6).fill(LEFT), FIRE],
    effect(r) {
      expect(at(r, 7).player.ammo).toBe(PLAYER_START_AMMO - RIFLE_AMMO);
      expect(gunner1(at(r, 7))).toBe(GUNNER_HEALTH);
    },
  },
  {
    name: "E at the mech-room door (door-use's first 186 ticks): the door opens on that tick, by DOOR_SPEED",
    setup: AT_DOOR,
    script: [...tap('KeyE'), frame()],
    want: [intent({ use: 1 })],
    effect(r, s0) {
      expect(mechDoor(s0), 'closed before').toEqual({ phase: 'rest', travel: 0 });
      expect(mechDoor(at(r, 1))).toEqual({ phase: 'active', travel: DOOR_SPEED });
    },
  },
  {
    name: '2 selects the launcher and 1 the rifle, each on the next tick',
    script: [...tap('Digit2'), frame(), ...tap('Digit1'), frame()],
    want: [intent({ weapon: 2 }), intent({ weapon: 1 })],
    effect: (r) => expect(r.states.map((s) => s.player.weapon)).toEqual([2, 1]),
  },
  {
    name: '3 selects the fist on the next tick, from the rifle and from the launcher, and 1 the rifle again',
    script: [...tap('Digit3'), frame(), ...tap('Digit2'), frame(), ...tap('Digit3'), frame(), ...tap('Digit1'), frame()],
    want: [intent({ weapon: 3 }), intent({ weapon: 2 }), intent({ weapon: 3 }), intent({ weapon: 1 })],
    effect: (r) => expect(r.states.map((s) => s.player.weapon)).toEqual([3, 2, 3, 1]),
  },
  {
    name: '3, then Space held: the fist strikes on the first Space tick and again FIST_PERIOD_TICKS later, spending no ammo, the strike bit set',
    script: [...tap('Digit3'), frame(), down('Space'), ...frames(FIST_PERIOD_TICKS + 1), up('Space')],
    want: [intent({ weapon: 3 }), ...Array<TickIntent>(FIST_PERIOD_TICKS + 1).fill(FIRE)],
    effect(r) {
      expect(r.states.map((s) => s.player.ammo), 'no ammo spent').toEqual(Array<number>(FIST_PERIOD_TICKS + 2).fill(PLAYER_START_AMMO));
      expect(at(r, 2).player, 'the first strike').toMatchObject({ weapon: 3, fireCooldown: FIST_PERIOD_TICKS, struck: true });
      expect(at(r, 2 + FIST_PERIOD_TICKS).player.fireCooldown, 'the next strike').toBe(FIST_PERIOD_TICKS);
    },
  },
  {
    name: '3 and Space in one tick: the fist strikes on that tick, spending no ammo',
    script: hold(['Digit3', 'Space'], 1),
    want: [intent({ weapon: 3, fire: 1 })],
    effect: (r) => expect(at(r, 1).player).toMatchObject({ weapon: 3, ammo: PLAYER_START_AMMO, fireCooldown: FIST_PERIOD_TICKS, struck: true }),
  },
  {
    name: 'after 2 and a launcher shot, 1 with Space held fires the rifle first 40 ticks after the launcher (the shared cooldown)',
    script: [...tap('Digit2'), frame(), ...tap('Space'), frame(), ...tap('Digit1'), down('Space'), ...frames(40), up('Space')],
    want: [intent({ weapon: 2 }), FIRE, intent({ weapon: 1, fire: 1 }), ...Array<TickIntent>(39).fill(FIRE)],
    effect(r) {
      const shot = at(r, 2);
      expect(shot.player).toMatchObject({ weapon: 2, ammo: PLAYER_START_AMMO - LAUNCHER_AMMO, fireCooldown: LAUNCHER_PERIOD_TICKS });
      expect(shot.projectiles.filter((p) => p.fromPlayer)).toHaveLength(1);
      const first = 2 + LAUNCHER_PERIOD_TICKS;
      expect(r.states.slice(2).map((s) => s.player.weapon), 'the rifle from tick 3').toEqual(Array<number>(40).fill(1));
      expect(r.states.slice(2, first - 1).map((s) => s.player.ammo), 'Space held, no shot until the cooldown ends').toEqual(Array<number>(first - 3).fill(PLAYER_START_AMMO - LAUNCHER_AMMO));
      expect(at(r, first).player.ammo, `the rifle's first shot, on tick ${first}`).toBe(PLAYER_START_AMMO - LAUNCHER_AMMO - RIFLE_AMMO);
    },
  },
  {
    // At idle gunner 1's hitscan lands on ticks 16 and 106 (in state().hits) and the spitter's spit on ticks 74 and 163.
    name: "Shift+I turns immortal mode on at the first tick: gunner 1's hits on ticks 16 and 106 land and no hit lowers health or armor; Shift+I again turns it off, keeping health, and the next hit (a spit, tick 163) lowers it",
    script: [...tap(IMMORTAL_KEY.code, SHIFT_I), ...frames(120), ...tap(IMMORTAL_KEY.code, SHIFT_I), ...frames(43)],
    want: [TOGGLE, ...idleTicks(119), TOGGLE, ...idleTicks(42)],
    effect(r) {
      const on = r.states.slice(0, 120);
      expect(on.every((s) => s.player.immortal), 'on from tick 1 to 120').toBe(true);
      expect(on.map((s) => [s.player.health, s.player.armor]), 'no hit lowers health or armor').toEqual(Array.from({ length: 120 }, () => [PLAYER_MAX_HEALTH, 0]));
      expect([at(r, 16).hits, at(r, 106).hits], "gunner 1's hits land").toEqual([[1], [1]]);
      expect(at(r, 121).player, 'off, health kept').toMatchObject({ immortal: false, health: PLAYER_MAX_HEALTH });
      const lowered = r.states.findIndex((s, i) => i >= 121 && s.player.health < PLAYER_MAX_HEALTH) + 1;
      expect(lowered, 'the next hit lowers it').toBe(163);
      expect(at(r, 163).player.health).toBe(PLAYER_MAX_HEALTH - SPIT_DAMAGE);
    },
  },
  {
    name: 'Shift+W+D moves along the diagonal, 0.08 a tick in all',
    script: shifted(hold(['KeyW', 'KeyD'], 1)),
    want: [intent({ move: 1, strafe: 1 })],
    effect(r, s0) {
      expect(moves(r, s0)).toEqual([[near(WALK / Math.SQRT2), near(WALK / Math.SQRT2)]]);
      const [dx, dy] = moves(r, s0)[0] ?? [0, 0];
      expect(Math.hypot(dx, dy)).toBeCloseTo(WALK, 9);
    },
  },
  {
    name: 'W and ArrowUp are one button: together 0.08 a tick, not 0.16, and W released leaves Up holding it',
    script: [down('KeyW'), down('ArrowUp'), frame(), up('KeyW'), frame(), up('ArrowUp'), frame()],
    want: [FWD, FWD, IDLE_INTENT],
    effect: (r, s0) => expect(moves(r, s0)).toEqual([[near(WALK), 0], [near(WALK), 0], [0, 0]]),
  },
  {
    name: 'Shift+W+ArrowLeft+Space: the turn first, then the step along the new bearing, and a rifle shot',
    script: shifted(hold(['KeyW', 'ArrowLeft', 'Space'], 1)),
    want: [intent({ move: 1, turnBam: -K, fire: 1 })],
    effect(r, s0) {
      expect(at(r, 1).player.yaw).toBe(BAM_TURN - K);
      expect(moves(r, s0)).toEqual([[near(WALK * Math.cos(LEFT_RAD), 6), near(WALK * Math.sin(LEFT_RAD), 6)]]);
      expect(at(r, 1).player.ammo).toBe(PLAYER_START_AMMO - RIFLE_AMMO);
    },
  },
  {
    name: 'Shift+W+ArrowLeft+Space+E+2, five keys in one tick with Shift held: the turn and the step, the launcher selected and fired',
    script: shifted(hold(['KeyW', 'ArrowLeft', 'Space', 'KeyE', 'Digit2'], 1)),
    want: [intent({ move: 1, turnBam: -K, fire: 1, use: 1, weapon: 2 })],
    effect(r, s0) {
      expect(at(r, 1).player).toMatchObject({ yaw: BAM_TURN - K, weapon: 2, ammo: PLAYER_START_AMMO - LAUNCHER_AMMO });
      expect(moves(r, s0)).toEqual([[near(WALK * Math.cos(LEFT_RAD), 6), near(WALK * Math.sin(LEFT_RAD), 6)]]);
      expect(at(r, 1).projectiles.filter((p) => p.fromPlayer)).toHaveLength(1);
    },
  },
];

describe('every binding and chord, from key codes to the sim', () => {
  it.each(CASES)('$name', (c) => {
    const s0 = open(c.setup).state();
    const r = keys(c.script, c.setup);
    expect(r.states, 'a state per tick').toHaveLength(c.want.length);
    expectTwin(r, twin(c.want, c.setup), 'the keys give the twin');
    c.effect(r, s0);
    // The controls: KeyQ for every key, or no key at all, gives the idle twin, and the effect is not there.
    const idle = twin(idleTicks(c.want.length), c.setup);
    for (const [what, script] of [['KeyQ', withQ(c.script)], ['no key', noKeys(c.script)]] as const) {
      const q = keys(script, c.setup);
      expectTwin(q, idle, `${what}: the idle twin`);
      expect(() => c.effect(q, s0), `${what}: the effect is the key's`).toThrow();
    }
  });

  it.each(CASES.filter((c) => !codesOf(c.script).includes(IMMORTAL_KEY.code)))('Shift changes nothing: $name', (c) => {
    expectTwin(keys(withShift(c.script), c.setup), twin(c.want, c.setup), 'with Shift held');
  });

  it('every key the controls bind is pressed by some case: each button key, each weapon key and the immortal key', () => {
    const pressed = new Set(CASES.flatMap((c) => codesOf(c.script)));
    for (const { code } of [...KEY_BUTTONS, ...KEY_WEAPONS, IMMORTAL_KEY]) expect(pressed.has(code), code).toBe(true);
  });
});

describe('what never toggles immortal mode, and the chords that cancel', () => {
  /** 16 idle-key ticks after the script's keys: gunner 1's first hit lands on tick 16. */
  const TICKS = 16;
  /** Each script toggles nothing; with its fix (one fresh Shift+I) it toggles: the control. */
  const NO_TOGGLE: readonly (readonly [string, readonly Step[], readonly Step[]])[] = [
    ['plain I (no Shift)', tap(IMMORTAL_KEY.code), tap(IMMORTAL_KEY.code, SHIFT_I)],
    ['Shift+I as a key repeat', tap(IMMORTAL_KEY.code, { ...SHIFT_I, repeat: true }), tap(IMMORTAL_KEY.code, SHIFT_I)],
    ['Shift+I dropped by a resume (dropControls)', [...tap(IMMORTAL_KEY.code, SHIFT_I), DROP], tap(IMMORTAL_KEY.code, SHIFT_I)],
    ['two Shift+I before a tick (they cancel)', [...tap(IMMORTAL_KEY.code, SHIFT_I), ...tap(IMMORTAL_KEY.code, SHIFT_I)], [...tap(IMMORTAL_KEY.code, SHIFT_I), ...tap(IMMORTAL_KEY.code, SHIFT_I), ...tap(IMMORTAL_KEY.code, SHIFT_I)]],
  ];

  it.each(NO_TOGGLE)('%s: the idle twin, and the hit on tick 16 lowers health; the same with one fresh Shift+I toggles (the control)', (_, script, fixed) => {
    const r = keys([...script, ...frames(TICKS)]);
    expectTwin(r, twin(idleTicks(TICKS)), 'no toggle');
    expect(r.states.some((s) => s.player.immortal)).toBe(false);
    expect(at(r, TICKS).hits).toEqual([1]);
    expect(at(r, TICKS).player.health).toBe(PLAYER_MAX_HEALTH - GUNNER_DAMAGE);
    const f = keys([...fixed, ...frames(TICKS)]);
    expectTwin(f, twin([TOGGLE, ...idleTicks(TICKS - 1)]), 'the control toggles');
    expect([at(f, 1).player.immortal, at(f, TICKS).player.health]).toEqual([true, PLAYER_MAX_HEALTH]);
  });

  const CANCEL: readonly (readonly [string, string])[] = [
    ['KeyW', 'KeyS'],
    ['KeyA', 'KeyD'],
    ['ArrowLeft', 'ArrowRight'],
  ];
  it.each(CANCEL)('%s+%s cancel: the idle twin; each key alone is not (the control)', (a, b) => {
    const idle = twin(idleTicks(2));
    expectTwin(keys(hold([a, b], 2)), idle, `${a}+${b}`);
    for (const k of [a, b]) {
      const alone = keys(hold([k], 2)).session;
      expect(alone.simHash(), k).not.toBe(idle.simHash());
      expect(alone.state().player, `${k} alone moves or turns`).not.toEqual(idle.state().player);
    }
  });
});
