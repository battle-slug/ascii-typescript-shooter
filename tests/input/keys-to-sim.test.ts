// From key codes to the sim: every binding and chord of
// core/input/controls.ts, pressed as src/web/input/devices.ts presses them
// (each keydown, with Shift or as a key repeat, sets Shift's level from its
// Shift, syncShift, then keyDown; each keyup, shiftUp then keyUp), taken by
// sim/input.ts takeIntent as main.ts's frame loop takes them (a frame's first
// tick takes the latched presses, the weapon and the toggle; later ticks the
// held keys), and stepped through a Session on the page's level and seed
// (typesetter-test, seed 0) at pixel4a-landscape.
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
//   browser reports them. Without Shift (R22, at the user's request: slower to
//   aim at far creatures) A and D strafe KEY_STRAFE_SLOW of a walk and the turn
//   follows the profile, keyTurnBam: the slow cases pin both, the hit on gunner
//   1 after a slow hold among them, and Shift pressed and released mid-hold.
// - Negative controls in every case: the same script with each key replaced
//   by KeyQ (no game key), and with no key at all, gives the idle twin, and the
//   named effect fails there. Plain I, Shift+I as a key repeat, Shift+I
//   dropped by a resume and two Shift+I before a tick toggle nothing (their
//   controls: the same script with one fresh Shift+I toggles). The chords that
//   cancel give the idle twin (their controls: each key alone does not).
//   Shift changes only the turn and the strafe: every case with no turn or
//   strafe key gives its twin with ShiftLeft held, and every Shift case gives
//   its slow twin, not its own, with KeyQ in Shift's place.
// - The page's own wiring, real keys into main.ts in lockstep, is checked on the
//   page (tests/gl/agent-hook.browser.test.ts).

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/core/dev-formats.ts';
import { IMMORTAL_KEY, KEY_BUTTONS, KEY_WEAPONS, createControls, dropControls, keyDown, keyUp, shiftUp, syncShift } from '../../src/core/input/controls.ts';
import { BAM_TURN } from '../../src/core/math/angle.ts';
import { expandReplay, parseReplay } from '../../src/core/replay/format.ts';
import type { Session, SimSummary } from '../../src/core/session.ts';
import { IDLE_INTENT, keyTurnBam, takeIntent, type TickIntent } from '../../src/core/sim/input.ts';
import {
  BOMB_AMMO, BOMB_PERIOD_TICKS, DOOR_SPEED, FIST_PERIOD_TICKS, GUNNER_DAMAGE, GUNNER_HEALTH, KEY_SLOW_TURN_BAM_PER_TICK, KEY_STRAFE_SLOW, KEY_TURN_BAM_PER_TICK as K, LAUNCHER_AMMO, LAUNCHER_PERIOD_TICKS,
  PLAYER_MAX_HEALTH, PLAYER_START_AMMO, PLAYER_WALK_PER_TICK as WALK, RIFLE_AMMO, RIFLE_DAMAGE, RIFLE_PERIOD_TICKS, SPIT_DAMAGE,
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

/** Drives a fresh Controls with the script, as devices.ts does, and the Session with each frame's intents, as main.ts's frame loop does. */
function keys(script: readonly Step[], setup: readonly TickIntent[] = []): Run {
  const session = open(setup);
  const c = createControls();
  const states: SimSummary[] = [];
  for (const st of script) {
    if (st.kind === 'down') {
      syncShift(c, st.shift);
      keyDown(c, st.code, st.repeat, st.shift);
    } else if (st.kind === 'up') {
      shiftUp(c, st.code, st.shift);
      keyUp(c, st.code);
    } else if (st.kind === 'drop') dropControls(c);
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
/** The script with ShiftLeft replaced by KeyQ, no game key: no key event reports Shift any more. */
const shiftAsQ = (script: readonly Step[]): Step[] => script.map((st) => (st.kind === 'down' || st.kind === 'up' ? { ...st, code: st.code === 'ShiftLeft' ? 'KeyQ' : st.code, shift: false } : st));
const codesOf = (script: readonly Step[]): string[] => script.flatMap((st) => (st.kind === 'down' ? [st.code] : []));
/** The keys whose rate Shift sets: the turn and the strafe. */
const TURN_AND_STRAFE: readonly string[] = ['ArrowLeft', 'ArrowRight', 'KeyA', 'KeyD'];

// ---------------------------------------------------------------------------
// What the effects read

const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const FWD = intent({ move: 1 });
const BACK = intent({ move: -1 });
const LEFT = intent({ turnBam: -K });
const FIRE = intent({ fire: 1 });
const TOGGLE = intent({ toggleImmortal: 1 });
/** The keyboard's turn without Shift on the nth tick of a hold of ArrowLeft (sim/input.ts keyTurnBam). */
const slowLeft = (n: number): TickIntent => intent({ turnBam: -keyTurnBam(n, false) });
/** The slow turns of a hold of ArrowLeft's first `n` ticks. */
const slowLefts = (n: number): TickIntent[] => Array.from({ length: n }, (_, i) => slowLeft(i + 1));
const DEG_PER_BAM = 360 / BAM_TURN;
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
  /** A Shift case's: the intents the same keys give without Shift (the slow rates). */
  readonly slow?: readonly TickIntent[];
  readonly setup?: readonly TickIntent[];
  /** The binding's named effect, from the state before the script; it must fail on the idle run (the control). */
  readonly effect: (r: Run, s0: SimSummary) => void;
}

/**
 * One key held for 2 frames, then a frame with it released: each held tick steps the player by `step` (dx, dy) and
 * turns it by `turn` BAM, and the released tick does neither. With `slow`, the intents of its two ticks without Shift,
 * ShiftLeft is held around the key, and the name says Shift+.
 */
function moveCase(code: string, does: string, want: TickIntent, step: readonly [number, number], turn: number, slow?: readonly [TickIntent, TickIntent]): Case {
  const keys = hold([code], 2);
  return {
    name: `${slow !== undefined ? 'Shift+' : ''}${code} ${does} a tick while held, and nothing once released`,
    script: [...(slow !== undefined ? shifted(keys) : keys), frame()],
    want: [want, want, IDLE_INTENT],
    ...(slow !== undefined ? { slow: [...slow, IDLE_INTENT] } : {}),
    effect(r, s0) {
      expect(moves(r, s0), 'its step a tick').toEqual([step, step, [0, 0]]);
      expect(r.states.map((s) => s.player.yaw), 'its turn a tick').toEqual([1, 2, 2].map((n) => (s0.player.yaw + n * turn + BAM_TURN) % BAM_TURN));
    },
  };
}

/**
 * One key held for `ticks` frames, then a frame with it released: the nth held tick gives `want(n)`, so the player
 * steps by `step` (dx, dy) and turns by its turnBam each held tick, and the released tick does neither.
 */
function heldCase(code: string, does: string, ticks: number, want: (n: number) => TickIntent, step: readonly [number, number]): Case {
  const wants = Array.from({ length: ticks }, (_, i) => want(i + 1));
  return {
    name: `${code} ${does} a tick while held, and nothing once released`,
    script: [...hold([code], ticks), frame()],
    want: [...wants, IDLE_INTENT],
    effect(r, s0) {
      expect(moves(r, s0), 'its step a tick').toEqual([...wants.map(() => step), [0, 0]]);
      let yaw = s0.player.yaw;
      const yaws = [...wants, IDLE_INTENT].map((x) => (yaw = (yaw + x.turnBam + BAM_TURN) % BAM_TURN));
      expect(r.states.map((s) => s.player.yaw), 'its turn a tick').toEqual(yaws);
    },
  };
}

// At the start the player faces east (yaw 0): forward is +x, screen-right +y.
const CASES: readonly Case[] = [
  moveCase('KeyW', 'moves 0.08 forward', FWD, [near(WALK), 0], 0),
  moveCase('ArrowUp', 'moves 0.08 forward', FWD, [near(WALK), 0], 0),
  moveCase('KeyS', 'moves 0.08 back', BACK, [near(-WALK), 0], 0),
  moveCase('ArrowDown', 'moves 0.08 back', BACK, [near(-WALK), 0], 0),
  moveCase('KeyA', 'strafes 0.08 left', intent({ strafe: -1 }), [0, near(-WALK)], 0, [intent({ strafe: -KEY_STRAFE_SLOW }), intent({ strafe: -KEY_STRAFE_SLOW })]),
  moveCase('KeyD', 'strafes 0.08 right', intent({ strafe: 1 }), [0, near(WALK)], 0, [intent({ strafe: KEY_STRAFE_SLOW }), intent({ strafe: KEY_STRAFE_SLOW })]),
  moveCase('ArrowLeft', 'turns KEY_TURN_BAM_PER_TICK left', LEFT, [0, 0], -K, [slowLeft(1), slowLeft(2)]),
  moveCase('ArrowRight', 'turns KEY_TURN_BAM_PER_TICK right', intent({ turnBam: K }), [0, 0], K, [intent({ turnBam: keyTurnBam(1, false) }), intent({ turnBam: keyTurnBam(2, false) })]),
  heldCase('KeyA', 'strafes left, KEY_STRAFE_SLOW of a walk, without Shift', 3, () => intent({ strafe: -KEY_STRAFE_SLOW }), [0, near(-WALK * KEY_STRAFE_SLOW)]),
  heldCase('KeyD', 'strafes right, KEY_STRAFE_SLOW of a walk, without Shift', 3, () => intent({ strafe: KEY_STRAFE_SLOW }), [0, near(WALK * KEY_STRAFE_SLOW)]),
  heldCase('ArrowLeft', 'turns left at the fine start, KEY_FINE_TURN_BAM_PER_TICK, without Shift', 3, slowLeft, [0, 0]),
  heldCase('ArrowRight', 'turns right at the fine start, KEY_FINE_TURN_BAM_PER_TICK, without Shift', 3, (n) => intent({ turnBam: keyTurnBam(n, false) }), [0, 0]),
  {
    name: 'ArrowLeft held 40 ticks, Shift held with it for the next 20, then released for 20: the fine start and the ramp, KEY_TURN_BAM_PER_TICK while Shift is down, then the cruise (the hold went on), 68.30 degrees in all',
    script: [down('ArrowLeft'), ...frames(40), down('ShiftLeft', { shift: true }), ...frames(20), up('ShiftLeft'), ...frames(20), up('ArrowLeft'), frame()],
    want: [...slowLefts(40), ...Array<TickIntent>(20).fill(LEFT), ...slowLefts(80).slice(60), IDLE_INTENT],
    effect(r, s0) {
      // Each tick's turn to the left, in BAM.
      const yaws = [s0.player.yaw, ...r.states.map((s) => s.player.yaw)];
      const turned = yaws.slice(1).map((y, i) => ((yaws[i] ?? 0) - y + BAM_TURN) % BAM_TURN);
      expect(turned.slice(40, 60), 'with Shift: KEY_TURN_BAM_PER_TICK a tick').toEqual(Array<number>(20).fill(K));
      expect(turned.slice(60, 80), 'Shift released: the cruise, KEY_SLOW_TURN_BAM_PER_TICK a tick').toEqual(Array<number>(20).fill(KEY_SLOW_TURN_BAM_PER_TICK));
      expect(turned[80], 'released').toBe(0);
      expect(turned.reduce((a, b) => a + b, 0) * DEG_PER_BAM, 'the turn in all, in degrees').toBeCloseTo(68.3, 4);
    },
  },
  {
    name: "W+D without Shift: W's forward step is a walk's on the diagonal, as with Shift, and the strafe KEY_STRAFE_SLOW of it: hypot(1, KEY_STRAFE_SLOW) / √2 of a walk in all",
    script: hold(['KeyW', 'KeyD'], 1),
    want: [intent({ move: 1, strafe: KEY_STRAFE_SLOW })],
    effect(r, s0) {
      expect(moves(r, s0)).toEqual([[near(WALK / Math.SQRT2), near((WALK / Math.SQRT2) * KEY_STRAFE_SLOW)]]);
      const [dx, dy] = moves(r, s0)[0] ?? [0, 0];
      expect(Math.hypot(dx, dy) / WALK).toBeCloseTo(Math.hypot(1, KEY_STRAFE_SLOW) / Math.SQRT2, 9);
    },
  },
  {
    name: 'ArrowLeft for 38 ticks without Shift, then a tap of Space: the rifle hits gunner 1 (20 to 15)',
    script: [...hold(['ArrowLeft'], 38), ...tap('Space'), frame()],
    want: [...slowLefts(38), FIRE],
    effect(r) {
      expect([gunner1(at(r, 38)), gunner1(at(r, 39))]).toEqual([GUNNER_HEALTH, GUNNER_HEALTH - RIFLE_DAMAGE]);
      expect(at(r, 39).player.ammo).toBe(PLAYER_START_AMMO - RIFLE_AMMO);
    },
  },
  {
    name: 'ArrowLeft for 37 ticks without Shift, then a tap of Space: the shot is spent and misses gunner 1, off the aim by one tick of turn',
    script: [...hold(['ArrowLeft'], 37), ...tap('Space'), frame()],
    want: [...slowLefts(37), FIRE],
    effect(r) {
      expect(at(r, 38).player.ammo).toBe(PLAYER_START_AMMO - RIFLE_AMMO);
      expect(gunner1(at(r, 38))).toBe(GUNNER_HEALTH);
    },
  },
  {
    name: '3, then D and Space held without Shift: the fist strikes on the first Space tick while the player strafes KEY_STRAFE_SLOW of a walk a tick, never rooted',
    script: [...tap('Digit3'), frame(), down('KeyD'), down('Space'), ...frames(5), up('Space'), up('KeyD')],
    want: [intent({ weapon: 3 }), ...Array<TickIntent>(5).fill(intent({ strafe: KEY_STRAFE_SLOW, fire: 1 }))],
    effect(r, s0) {
      expect(at(r, 2).player, 'the strike').toMatchObject({ weapon: 3, fireCooldown: FIST_PERIOD_TICKS, struck: true, ammo: PLAYER_START_AMMO });
      expect(moves(r, s0).slice(1), 'a slow strafe on every tick of it').toEqual(Array.from({ length: 5 }, () => [0, near(WALK * KEY_STRAFE_SLOW)]));
    },
  },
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
    slow: [...slowLefts(7), FIRE],
    effect(r) {
      expect([gunner1(at(r, 7)), gunner1(at(r, 8))]).toEqual([GUNNER_HEALTH, GUNNER_HEALTH - RIFLE_DAMAGE]);
      expect(at(r, 8).player.ammo).toBe(PLAYER_START_AMMO - RIFLE_AMMO);
    },
  },
  {
    name: 'Shift+ArrowLeft for 6 ticks, then a tap of Space: the shot is spent and misses gunner 1, off the aim by one tick of turn',
    script: [...shifted(hold(['ArrowLeft'], 6)), ...tap('Space'), frame()],
    want: [...Array<TickIntent>(6).fill(LEFT), FIRE],
    slow: [...slowLefts(6), FIRE],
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
    name: '4 selects the bomb on the next tick and Space throws it (BOMB_AMMO rounds, its cooldown, the throw reported); 1 then the rifle',
    script: [...tap('Digit4'), frame(), ...tap('Space'), frame(), ...tap('Digit1'), frame()],
    want: [intent({ weapon: 4 }), FIRE, intent({ weapon: 1 })],
    effect(r) {
      expect(r.states.map((s) => s.player.weapon)).toEqual([4, 4, 1]);
      expect(at(r, 2).player, 'the throw').toMatchObject({ shot: 4, ammo: PLAYER_START_AMMO - BOMB_AMMO, fireCooldown: BOMB_PERIOD_TICKS });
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
    slow: [intent({ move: 1, strafe: KEY_STRAFE_SLOW })],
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
    slow: [intent({ move: 1, turnBam: -keyTurnBam(1, false), fire: 1 })],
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
    slow: [intent({ move: 1, turnBam: -keyTurnBam(1, false), fire: 1, use: 1, weapon: 2 })],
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

  it.each(CASES.filter((c) => !codesOf(c.script).some((k) => TURN_AND_STRAFE.includes(k) || k === IMMORTAL_KEY.code || k === 'ShiftLeft')))('Shift changes only the turn and the strafe: with ShiftLeft held, $name', (c) => {
    expectTwin(keys(shifted(c.script), c.setup), twin(c.want, c.setup), 'with Shift held');
  });

  it.each(CASES.filter((c) => c.slow !== undefined))("KeyQ in Shift's place: the slow twin, not the case's own ($name)", (c) => {
    const slow = c.slow ?? [];
    expect(slow, 'a tick each').toHaveLength(c.want.length);
    const q = keys(shiftAsQ(c.script), c.setup);
    expectTwin(q, twin(slow, c.setup), 'the slow twin');
    expect(q.session.simHash(), "not the twin with Shift's rates").not.toBe(twin(c.want, c.setup).simHash());
  });

  it("without Shift the fire test's 7 ticks of ArrowLeft miss gunner 1, KeyQ in Shift's place: the fine start is a thirtieth of the full turn", () => {
    const c = CASES.find((x) => x.name.startsWith('Shift+ArrowLeft for 7 ticks'));
    if (c === undefined) throw new Error('no 7-tick hit case');
    const q = keys(shiftAsQ(c.script));
    expect(at(q, 8).player.ammo, 'the shot spent').toBe(PLAYER_START_AMMO - RIFLE_AMMO);
    expect(gunner1(at(q, 8)), 'and gunner 1 missed').toBe(GUNNER_HEALTH);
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

describe("a scripted session's intents, tick by tick: with Shift held today's keyboard exactly; without it the slow rates, W, S, Up and Down unchanged", () => {
  /** The keys a session presses: every game key, KeyI among them, and KeyQ, which is none. */
  const CODES: readonly string[] = ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyE', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'KeyI', 'KeyQ'];

  /** A seeded session: keydowns (some of them repeats), keyups of held keys, and frames of 0 to 3 ticks. */
  function session(seed: number, events: number): Step[] {
    let x = seed >>> 0;
    const next = (n: number): number => {
      x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
      return x % n;
    };
    const held: string[] = [];
    const out: Step[] = [];
    for (let i = 0; i < events; i++) {
      const r = next(10);
      if (r < 4) {
        const code = CODES[next(CODES.length)] ?? 'KeyQ';
        out.push(down(code, { repeat: held.includes(code) }));
        if (!held.includes(code)) held.push(code);
      } else if (r < 6 && held.length > 0) {
        const [code] = held.splice(next(held.length), 1);
        out.push(up(code ?? 'KeyQ'));
      } else out.push(frame(next(4)));
    }
    return [...out, ...held.map((c) => up(c)), frame()];
  }

  /** Today's keyboard, independent of sim/input.ts takeIntent: from the pending input before the tick, a turn of KEY_TURN_BAM_PER_TICK and a whole walk's strafe. */
  function today(p: { readonly held: number; readonly pressed: number; readonly weapon: 0 | 1 | 2 | 3 | 4; readonly immortal: 0 | 1 }, first: boolean): TickIntent {
    const bits = first ? p.held | p.pressed : p.held;
    const axis = (plus: number, minus: number): -1 | 0 | 1 => {
      const v = ((bits & plus) !== 0 ? 1 : 0) - ((bits & minus) !== 0 ? 1 : 0);
      return v === 1 ? 1 : v === -1 ? -1 : 0;
    };
    return {
      move: axis(1, 2),
      strafe: axis(8, 4),
      turnBam: axis(32, 16) * K,
      fire: (bits & 64) !== 0 ? 1 : 0,
      use: (bits & 128) !== 0 ? 1 : 0,
      weapon: first ? p.weapon : 0,
      toggleImmortal: first ? p.immortal : 0,
    };
  }

  /** Runs the script's key events as devices.ts does and its frames' ticks through takeIntent; each tick's intent and today's for the same pending input. */
  function intents(script: readonly Step[]): { readonly got: TickIntent[]; readonly want: TickIntent[] } {
    const c = createControls();
    const got: TickIntent[] = [];
    const want: TickIntent[] = [];
    for (const st of script) {
      if (st.kind === 'down') {
        syncShift(c, st.shift);
        keyDown(c, st.code, st.repeat, st.shift);
      } else if (st.kind === 'up') {
        shiftUp(c, st.code, st.shift);
        keyUp(c, st.code);
      } else if (st.kind === 'frame') {
        for (let i = 0; i < st.ticks; i++) {
          want.push(today({ ...c.pending }, i === 0));
          got.push(takeIntent(c.pending, i === 0));
        }
      }
    }
    return { got, want };
  }

  it.each([1, 2, 3, 42, 2026])('seed %i, 2,000 events with ShiftLeft held throughout: every intent is the one today\'s keyboard builds', (seed) => {
    const { got, want } = intents(shifted(session(seed, 2000)));
    expect(got.length, 'ticks run').toBeGreaterThan(500);
    expect(got.filter((x) => x.turnBam !== 0).length, 'it turns').toBeGreaterThan(50);
    expect(got.filter((x) => x.strafe !== 0).length, 'it strafes').toBeGreaterThan(50);
    expect(got).toEqual(want);
  });

  it.each([1, 2, 3, 42, 2026])('seed %i, the same events without Shift: move, fire, use, the weapon and the toggle are today\'s; the strafe is KEY_STRAFE_SLOW of today\'s, the slow strafe; the turn follows the hold, counted here on its own', (seed) => {
    const { got, want } = intents(session(seed, 2000));
    let hold = 0;
    for (let t = 0; t < got.length; t++) {
      const g = got[t] as TickIntent;
      const w = want[t] as TickIntent;
      const way = Math.sign(w.turnBam);
      hold = way === 0 ? 0 : Math.sign(hold) === way ? hold + way : way;
      expect({ ...g, strafe: g.strafe / KEY_STRAFE_SLOW, turnBam: Math.sign(g.turnBam) }, `tick ${t + 1}`).toEqual({ ...w, turnBam: way });
      expect(Math.abs(g.turnBam), `tick ${t + 1}: the turn, the hold's ${Math.abs(hold)}th tick`).toBe(way === 0 ? 0 : keyTurnBam(Math.abs(hold), false));
    }
    expect(got.some((x) => Math.abs(x.turnBam) === KEY_SLOW_TURN_BAM_PER_TICK), 'some hold reaches the cruise').toBe(true);
  });
});
