import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FONT_CELL_W } from '../src/core/font/glyphs.gen.ts';
import { createControls, dropControls, keyDown, keyUp } from '../src/core/input/controls.ts';
import { LAYOUT_PRESET_IDS, presetLayout } from '../src/core/layout/presets.ts';
import { fovFor, solveLayout, type Layout } from '../src/core/layout/solve.ts';
import { HEIGHT_PER_DIGIT, LEVEL_MAX_DIGIT, parseLevel } from '../src/core/level/format.ts';
import { BAM_TURN } from '../src/core/math/angle.ts';
import { isClosed } from '../src/core/render/contracts.ts';
import { columnsPerTurn } from '../src/core/render/projection.ts';
import { takeIntent } from '../src/core/sim/input.ts';
import { createLoopState, pace, type PacingTier } from '../src/core/sim/loop.ts';
import { lineOfSight, LOS_SLOTS } from '../src/core/sim/los.ts';
import { createSim } from '../src/core/sim/state.ts';
import * as T from '../src/core/tuning.ts';
import { aimMarkCells } from '../src/core/typeset/aim.ts';
import { WEAPON_KICK } from '../src/core/typeset/weapon.ts';

describe('tuning', () => {
  it('pins the cadence contract values from the plan', () => {
    expect(T.TICK_HZ).toBe(60);
    expect(T.DT_MS).toBe(1000 / 60);
    expect(T.MAX_TICKS_PER_FRAME).toBe(3);
    expect(T.WARN_MIN_PRESENTED).toBe(4);
    expect(T.WARN_TICKS).toBe(15);
  });

  it('a warning lasts long enough to be presented WARN_MIN_PRESENTED times at maximum catch-up', () => {
    expect(Math.floor(T.WARN_TICKS / T.MAX_TICKS_PER_FRAME)).toBeGreaterThanOrEqual(T.WARN_MIN_PRESENTED);
  });

  it('keeps sim durations in whole ticks and BAM rates in whole units', () => {
    for (const v of [T.WARN_TICKS, T.KEY_TURN_BAM_PER_TICK, T.MAX_TICKS_PER_FRAME, T.TIER30_MIN_TICKS, T.FIST_PERIOD_TICKS, T.REFILL_TICKS, T.BOMB_PERIOD_TICKS]) expect(Number.isInteger(v)).toBe(true);
  });

  it('pins the slow refill the user asked for: REFILL_AMMO 5 rounds once the player has been out of ammo for 5 s of sim time', () => {
    expect(T.REFILL_TICKS).toBe(5 * T.TICK_HZ);
    expect(T.REFILL_AMMO).toBe(5);
  });

  it('pins the fist as settled for the playtest: a strike every 20 ticks, 10 a blow, a reach of 1 cell along the aim; so a gunner falls to 2 blows and a spitter to 3', () => {
    expect([T.FIST_PERIOD_TICKS, T.FIST_DAMAGE, T.FIST_REACH]).toEqual([20, 10, 1]);
    expect([Math.ceil(T.GUNNER_HEALTH / T.FIST_DAMAGE), Math.ceil(T.SPITTER_HEALTH / T.FIST_DAMAGE)]).toEqual([2, 3]);
  });

  it('pins the bomb as approved (R24, 2026-12-03): a throw every 60 ticks for 20 rounds, 0.2 cells a tick, falling faster by 0.0125 sixteenths of a cell a tick every tick, a 4-cell blast', () => {
    expect([T.BOMB_PERIOD_TICKS, T.BOMB_AMMO, T.BOMB_SPEED, T.BOMB_FALL, T.BOMB_RADIUS]).toEqual([60, 20, 0.2, 0.0125, 4]);
    expect(Number.isInteger(T.BOMB_AMMO), 'whole rounds').toBe(true);
    expect(T.BOMB_SPEED * T.TICK_HZ, 'cells a second').toBeCloseTo(12, 9);
  });

  it('a throw costs one ammo pickup, so the start’s rounds give two throws and leave 10, under BOMB_AMMO', () => {
    expect(T.BOMB_AMMO).toBe(T.AMMO_PICKUP);
    expect(Math.floor(T.PLAYER_START_AMMO / T.BOMB_AMMO)).toBe(2);
    expect(T.PLAYER_START_AMMO % T.BOMB_AMMO).toBe(10);
    expect(T.PLAYER_START_AMMO % T.BOMB_AMMO).toBeLessThan(T.BOMB_AMMO);
  });

  it('the bomb’s period runs past every other weapon’s by at least the throw’s frames (the fist’s blow, WEAPON_KICK), so no other weapon’s cooldown plays a throw', () => {
    // With the bomb in hand the overlay plays the throw at sinceShot = BOMB_PERIOD_TICKS − cooldown (session.ts
    // overlayFrameInto); a cooldown another weapon left is at most its period, so it lands past the blow's last frame.
    const blow = WEAPON_KICK[3] as Uint8Array;
    expect(blow.length).toBe(12);
    const others = Math.max(T.RIFLE_PERIOD_TICKS, T.LAUNCHER_PERIOD_TICKS, T.FIST_PERIOD_TICKS);
    expect(T.BOMB_PERIOD_TICKS - others).toBeGreaterThanOrEqual(blow.length);
  });

  it('the toss from the eye on level ground lands after 40 ticks, about 8 cells out: the smallest n with BOMB_FALL·n(n + 1)/2 ≥ EYE_HEIGHT', () => {
    const fall = (n: number): number => (T.BOMB_FALL * n * (n + 1)) / 2;
    let n = 1;
    while (fall(n) < T.EYE_HEIGHT) n++;
    expect(n).toBe(40);
    // It meets the floor inside its 40th tick of flight: past 39 ticks' flight, within 40's.
    expect((n - 1) * T.BOMB_SPEED).toBeCloseTo(7.8, 9);
    expect(n * T.BOMB_SPEED).toBeCloseTo(8, 9);
  });

  it('a bomb lands long before its projectile time runs out: from the eye over the deepest floor a level can hold, it falls for under 160 of PROJECTILE_TTL_TICKS', () => {
    const deepest = T.EYE_HEIGHT + LEVEL_MAX_DIGIT * HEIGHT_PER_DIGIT;
    let n = 1;
    while ((T.BOMB_FALL * n * (n + 1)) / 2 < deepest) n++;
    expect(n).toBeLessThan(160);
    expect(n).toBeLessThan(T.PROJECTILE_TTL_TICKS);
  });

  it('the blast reaches less far than the boom is heard: BOMB_RADIUS < NOISE_RANGE, so creatures beyond it wake', () => {
    expect(T.BOMB_RADIUS).toBeLessThan(T.NOISE_RANGE);
  });

  it('a refill brings at most a launcher shot of rounds, so the out-of-ammo signal never blinks off', () => {
    expect(
      T.REFILL_AMMO,
      'REFILL_AMMO <= LAUNCHER_AMMO: the signal shows LOW AMMO at 1 to LAUNCHER_AMMO rounds, so a refill turns OUT OF AMMO into LOW AMMO in place; more rounds would hide the box until the next shots bring LOW and OUT back, a blink every refill with fire held',
    ).toBeLessThanOrEqual(T.LAUNCHER_AMMO);
  });

  it('TUNING collects every exported constant and is frozen', () => {
    const { TUNING, ...rest } = T;
    expect(TUNING).toEqual(rest);
    expect(Object.isFrozen(TUNING)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// The keyboard's turn and strafe without Shift (R12, R22; the plan's follow-up "A slow-turn key"), at the user's
// request: "Turn and strafe should be done slower to be able to aim to the monsters far away, adding shift should
// allow to do it faster". With Shift held the keyboard keeps KEY_TURN_BAM_PER_TICK and a whole walk. Without it the
// rates are bounded here, each bound derived from the sim's own constants, levels and pacing, never from a literal:
// a moved creature, a new level, a new tier or a new grid re-checks them.

const DEG_PER_BAM = 360 / BAM_TURN;
const deg = (bam: number): number => bam * DEG_PER_BAM;
const RAD = Math.PI / 180;
/** The rifle's hit window at range d, in degrees: aimTarget (sim/actors.ts) hits a creature whose centre is within CREATURE_RADIUS of the aim ray. */
const windowDeg = (d: number): number => (2 * Math.asin(T.CREATURE_RADIUS / d)) / RAD;

/**
 * The pacing a tap meets: each tier on the displays it runs on (main.ts passes pace() the measured display period).
 * 60 and 120 on their own displays; the 30 Hz tier, which latch exhaustion selects on any display, on 60, 120 and
 * 144 Hz; the accumulator on every other display, from a phone's 30 Hz low-power rAF to 360 Hz.
 */
const PACINGS: readonly (readonly [tier: PacingTier, periodMs: number])[] = [
  [60, 1000 / 60],
  [120, 1000 / 120],
  [30, 1000 / 60],
  [30, 1000 / 120],
  [30, 1000 / 144],
  ...[30, 48, 50, 75, 90, 100, 144, 165, 240, 360].map((hz) => ['acc', 1000 / hz] as const),
];

/** A pacing's rAFs as the real pace() runs them: each one's timestamp (ms) and the ticks it runs. No key changes either. */
interface Frames {
  readonly t: Float64Array;
  readonly ticks: Uint8Array;
}

/** rAF timestamps every `period` ms from 0 until `until`; with `late`, rAF `late.at` and every one after it `late.by` ms late. */
function framesOf(tier: PacingTier, period: number, until: number, late?: { readonly at: number; readonly by: number }): Frames {
  const loop = createLoopState();
  const t: number[] = [];
  const ticks: number[] = [];
  for (let f = 0, time = 0; time < until; f++) {
    time += period + (late !== undefined && f === late.at ? late.by : 0);
    t.push(time);
    ticks.push(pace(loop, time, period, tier).ticks);
  }
  return { t: Float64Array.from(t), ticks: Uint8Array.from(ticks) };
}

const controls = createControls();
/** After the release, a frame of every pacing has run and the press is consumed: no later tick can turn. */
const SETTLE_MS = 100;

/**
 * The ticks that turn for an ArrowLeft tap `ms` long pressed at `t0`, through the real controls and takeIntent as
 * main.ts's frame() runs them on `f`: the keydown and the keyup are handled before the first rAF after each, and each
 * rAF's first tick takes the latched press, so a tap between two ticks still turns one.
 */
function tapTicks(f: Frames, ms: number, t0: number): number {
  dropControls(controls);
  let k = 0;
  while ((f.t[k] ?? Infinity) <= t0) k++;
  keyDown(controls, 'ArrowLeft', false);
  let up = false;
  let turned = 0;
  for (; k < f.t.length; k++) {
    const t = f.t[k] ?? 0;
    if (!up && t > t0 + ms) {
      keyUp(controls, 'ArrowLeft');
      up = true;
    }
    const n = f.ticks[k] ?? 0;
    for (let i = 0; i < n; i++) if (takeIntent(controls.pending, i === 0).turnBam !== 0) turned++;
    if (up && t > t0 + ms + SETTLE_MS) return turned;
  }
  throw new Error(`a ${ms} ms tap at ${t0} ms outruns its frames`);
}

/** Presses from here on meet a loop past its primed frame. */
const T_SETTLED = 100;
/** Press times per pacing, spread evenly over a second of its frames (every pacing's cycle repeats within one). */
const PHASES = 2000;

const steady = new Map<number, { readonly most: number; readonly mean: number }>();
/** On steady frames, over every pacing and press time: the most ticks a tap of `ms` spans, and the largest mean over one pacing's press times. */
function steadyTaps(ms: number): { readonly most: number; readonly mean: number } {
  const hit = steady.get(ms);
  if (hit !== undefined) return hit;
  let most = 0;
  let mean = 0;
  for (const [tier, period] of PACINGS) {
    const f = framesOf(tier, period, T_SETTLED + 1000 + ms + 2 * SETTLE_MS);
    let sum = 0;
    for (let k = 0; k < PHASES; k++) {
      const n = tapTicks(f, ms, T_SETTLED + (k / PHASES) * 1000);
      most = Math.max(most, n);
      sum += n;
    }
    mean = Math.max(mean, sum / PHASES);
  }
  const out = { most, mean };
  steady.set(ms, out);
  return out;
}
/** The most ticks a tap of `ms` spans on steady frames, on any tier. */
const steadyTapTicks = (ms: number): number => steadyTaps(ms).most;

/**
 * The most ticks a tap of `ms` spans when one frame is up to 60 ms late around it, so pace() catches up with up to
 * MAX_TICKS_PER_FRAME ticks in one frame, on any tier: the late frame at each of 12 consecutive rAFs, 0 to 60 ms late
 * (2 ms steps), the press from just before the late frame's due time less the tap to 60 ms after it (1 ms steps).
 */
function catchUpTapTicks(ms: number): number {
  let most = 0;
  for (const [tier, period] of PACINGS) {
    for (let j = 0; j < 12; j++) {
      const at = Math.ceil(T_SETTLED / period) + 6 + j;
      const due = (at + 1) * period;
      for (let by = 0; by <= 60; by += 2) {
        const f = framesOf(tier, period, due + 60 + ms + 2 * SETTLE_MS + by, { at, by });
        for (let t0 = due - ms - period; t0 <= due + 60; t0 += 1) most = Math.max(most, tapTicks(f, ms, t0));
      }
    }
  }
  return most;
}

interface Sighting {
  readonly d: number;
  readonly level: string;
  readonly from: readonly [number, number];
  readonly creature: readonly [number, number];
}

const LEVELS = fileURLToPath(new URL('../levels/', import.meta.url));

/**
 * The farthest creature in sight on every level under levels/ that has one, by the sim's own line of sight (sim/los.ts)
 * from the player's eye to the creature's mid-height, as aimTarget tests it: from the centre of every cell the player
 * can reach (a flood fill from its start over open cells with PLAYER_HEIGHT of headroom and risers of at most
 * STEP_HEIGHT), to every creature where the level places it, with the doors open (the level's grid) and shut (the
 * sim's at load). With `cap`, only distances up to it count; with `without`, the creature placed there is left out.
 */
function farthestSighting({ cap = Infinity, without }: { readonly cap?: number; readonly without?: readonly [number, number] } = {}): Sighting {
  let best: Sighting = { d: 0, level: '', from: [0, 0], creature: [0, 0] };
  const p = new Float64Array(LOS_SLOTS);
  for (const file of readdirSync(LEVELS).filter((f) => f.endsWith('.txt')).sort()) {
    const parsed = parseLevel(readFileSync(`${LEVELS}${file}`, 'utf8'));
    if (!parsed.ok) throw new Error(`${file}:${parsed.line}: ${parsed.reason}`);
    const level = parsed.level;
    const creatures = level.things.filter((t) => (t.kind === 'gunner' || t.kind === 'spitter') && !(without !== undefined && t.x === without[0] && t.y === without[1]));
    if (creatures.length === 0) continue;
    const open = level.grid;
    const shut = createSim(level, 0).world.grid;
    const { w, h } = open;
    const start = level.things.find((t) => t.kind === 'player');
    if (start === undefined) throw new Error(`${file}: no player start`);
    const reach = new Uint8Array(w * h);
    const s0 = Math.floor(start.y) * w + Math.floor(start.x);
    const todo = [s0];
    reach[s0] = 1;
    while (todo.length > 0) {
      const i = todo.pop() as number;
      const x = i % w;
      const y = (i - x) / w;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]] as const) {
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (reach[j] === 1 || isClosed(open, j) || (open.ceilH[j] ?? 0) - (open.floorH[j] ?? 0) < T.PLAYER_HEIGHT) continue;
        if ((open.floorH[j] ?? 0) - (open.floorH[i] ?? 0) > T.STEP_HEIGHT) continue;
        reach[j] = 1;
        todo.push(j);
      }
    }
    for (let a = 0; a < w * h; a++) {
      if (reach[a] !== 1) continue;
      const ax = (a % w) + 0.5;
      const ay = Math.floor(a / w) + 0.5;
      for (const c of creatures) {
        const d = Math.hypot(c.x - ax, c.y - ay);
        if (d <= best.d || d > cap) continue;
        const ci = Math.floor(c.y) * w + Math.floor(c.x);
        const sees = [open, shut].some((g) => {
          p.set([ax, ay, (g.floorH[a] ?? 0) + T.EYE_HEIGHT, c.x, c.y, (g.floorH[ci] ?? 0) + T.CREATURE_HEIGHT / 2]);
          return lineOfSight(g, p);
        });
        if (sees) best = { d, level: level.id, from: [ax, ay], creature: [c.x, c.y] };
      }
    }
  }
  return best;
}

/** The aim mark's gap in columns on a grid `cols` wide: the aim cells between its arms, columns (cols − 1) >> 1 to cols >> 1 (typeset/aim.ts). */
const aimGap = (cols: number): number => (cols >> 1) - ((cols - 1) >> 1) + 1;
/** The gap's angle on a layout, in degrees: a column is 360/M with M = columnsPerTurn (render/projection.ts). */
const gapDeg = (L: Layout): number => (aimGap(L.cols) * 360) / columnsPerTurn(L.cols, fovFor(L));

/** Every column count a layout can take, from 1 to LAYOUT_MAX_COLS in each orientation, as the solver gives it. */
const ENVELOPE: readonly Layout[] = [true, false].flatMap((portrait) =>
  Array.from({ length: portrait ? T.LAYOUT_MAX_COLS_PORTRAIT : T.LAYOUT_MAX_COLS_LANDSCAPE }, (_, k) => {
    const devW = FONT_CELL_W * (k + 1);
    return solveLayout({ devW, devH: portrait ? devW + 1 : devW });
  }),
);
const PRESETS: readonly Layout[] = LAYOUT_PRESET_IDS.map((id) => presetLayout(id) as Layout);

/** The column bound on a set of grids: `ticks` ticks of `fine` turn less than the aim gap on every one. */
const underGap = (ticks: number, fine: number, grids: readonly Layout[]): boolean => grids.every((L) => ticks * deg(fine) < gapDeg(L));

describe('the keyboard’s rates without Shift: a fine start, a ramp, a slow cruise and a slow strafe', () => {
  const K = T.KEY_TURN_BAM_PER_TICK;
  const FINE = T.KEY_FINE_TURN_BAM_PER_TICK;
  const SLOW = T.KEY_SLOW_TURN_BAM_PER_TICK;

  it('keeps them whole: the fine and slow turns in whole BAM a tick, the fine phase and the ramp in whole ticks, at least one each', () => {
    for (const v of [FINE, SLOW]) expect(Number.isInteger(v), String(v)).toBe(true);
    for (const v of [T.KEY_FINE_TURN_TICKS, T.KEY_TURN_RAMP_TICKS]) {
      expect(Number.isInteger(v), String(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(1);
    }
  });

  it('orders the turns: fine under slow under KEY_TURN_BAM_PER_TICK (Shift’s); slow is exactly a third of it, 40°/s, and fine a thirtieth, floored, 4°/s', () => {
    expect(FINE).toBeGreaterThan(0);
    expect(FINE).toBeLessThan(SLOW);
    expect(SLOW).toBeLessThan(K);
    expect(SLOW * 3).toBe(K);
    expect(FINE).toBe(Math.floor(K / 30));
    expect([deg(SLOW) * T.TICK_HZ, deg(FINE) * T.TICK_HZ].map((v) => v.toFixed(2))).toEqual(['40.00', '4.00']);
  });

  it('takes the taps in ticks from pace() on every tier: on steady frames 50 ms spans at most 4, 80 ms at most 6 and 120 ms at most 8, and a 120 ms tap 7.2 on average; with one frame up to 60 ms late, 80 ms spans up to 9 and 120 ms up to 11, which no bound promises', () => {
    expect([steadyTapTicks(50), steadyTapTicks(80), steadyTapTicks(120)]).toEqual([4, 6, 8]);
    // A tap spans 60 ticks a second of its length on average, on every pacing.
    expect(steadyTaps(120).mean).toBeCloseTo((120 * T.TICK_HZ) / 1000, 1);
    // A tap under a frame still turns: the press latches to the next frame's first tick (sim/input.ts takeIntent).
    expect(steadyTapTicks(1)).toBeGreaterThanOrEqual(1);
    expect([catchUpTapTicks(80), catchUpTapTicks(120)]).toEqual([9, 11]);
  }, 30_000);

  it('the fine phase holds every tap up to 120 ms on steady frames, so each bound below turns at the fine rate only', () => {
    expect(steadyTapTicks(120)).toBeLessThanOrEqual(T.KEY_FINE_TURN_TICKS);
  }, 30_000);

  it('finds the farthest creature in sight on any level: the corridor gunner (76.5, 14.5), 74.01 cells from (2.5, 15.5) on the test level, longer than MAX_RANGE (sight has no range); every other creature’s farthest is 31.24 cells; the control: a search capped at MAX_RANGE misses it', () => {
    const pin = { level: 'typesetter-test', from: [2.5, 15.5], creature: [76.5, 14.5] };
    const far = farthestSighting();
    expect(far).toMatchObject(pin);
    expect(far.d).toBeCloseTo(74.01, 2);
    expect(far.d).toBeGreaterThan(T.MAX_RANGE);
    expect(farthestSighting({ without: far.creature }).d).toBeCloseTo(31.24, 2);
    // Capped, the search sees the same gunner from at most 40 cells down the corridor, and fails the pin.
    const capped = farthestSighting({ cap: T.MAX_RANGE });
    expect(capped.d).toBeLessThanOrEqual(T.MAX_RANGE);
    expect(capped).not.toMatchObject(pin);
  }, 30_000);

  it('the hit bound: on steady frames every tap up to 80 ms turns at most the rifle’s window on that creature, the player anywhere in its cell (√½ farther); today’s rate and a twentieth of it fail it, and a search capped at MAX_RANGE would let the twentieth through (the controls)', () => {
    const window = windowDeg(farthestSighting().d + Math.SQRT1_2);
    expect(window).toBeCloseTo(0.4601, 4);
    const within = (fine: number, w: number): boolean => steadyTapTicks(80) * deg(fine) <= w;
    expect(within(FINE, window), `${steadyTapTicks(80)} ticks of ${deg(FINE)}° against ${window}°`).toBe(true);
    expect(within(K, window)).toBe(false);
    expect(within(Math.floor(K / 20), window)).toBe(false);
    expect(within(Math.floor(K / 20), windowDeg(farthestSighting({ cap: T.MAX_RANGE }).d + Math.SQRT1_2))).toBe(true);
  }, 30_000);

  it('the column bound: on steady frames every tap up to 120 ms turns less than the aim mark’s gap at every column count a layout can take, from 1 column, portrait and landscape; the tightest is 159 landscape columns, 0.997 of its gap', () => {
    // The envelope is the solver's: every column count from 1 up, in each orientation, its field of view the layout's.
    expect(ENVELOPE.map((L) => `${L.portrait ? 'p' : 'l'}${L.cols}`)).toEqual([
      ...Array.from({ length: T.LAYOUT_MAX_COLS_PORTRAIT }, (_, k) => `p${k + 1}`),
      ...Array.from({ length: T.LAYOUT_MAX_COLS_LANDSCAPE }, (_, k) => `l${k + 1}`),
    ]);
    for (const L of PRESETS) expect(ENVELOPE.some((E) => E.portrait === L.portrait && E.cols === L.cols), `${L.cols} ${L.portrait}`).toBe(true);
    // The gap is the aim mark's own: one column between the arms on an odd count, two on an even one (both arms are drawn from 5 columns).
    for (const L of ENVELOPE.filter((E) => E.cols >= 5)) {
      const [[left], [right]] = aimMarkCells(L.cols, L.rows) as [[number, number], [number, number]];
      expect(right - left - 1, `${L.cols}`).toBe(aimGap(L.cols));
    }
    const ticks = steadyTapTicks(120);
    expect(underGap(ticks, FINE, ENVELOPE)).toBe(true);
    const ratios = ENVELOPE.map((L) => [`${L.portrait ? 'portrait' : 'landscape'} ${L.cols}`, (ticks * deg(FINE)) / gapDeg(L)] as const).sort((a, b) => b[1] - a[1]);
    expect(ratios[0]?.[0]).toBe('landscape 159');
    expect(ratios[0]?.[1]).toBeCloseTo(0.997, 3);
  }, 30_000);

  it('the column bound’s controls: today’s rate and a 24th of it fail it; a 29th meets it on every layout preset and still fails at 159 columns, so the envelope, not the presets alone, decides', () => {
    const ticks = steadyTapTicks(120);
    expect(underGap(ticks, K, PRESETS)).toBe(false);
    expect(underGap(ticks, Math.floor(K / 24), ENVELOPE)).toBe(false);
    const k29 = Math.floor(K / 29);
    expect(underGap(ticks, k29, PRESETS)).toBe(true);
    expect(underGap(ticks, k29, ENVELOPE)).toBe(false);
    const over = ENVELOPE.filter((L) => ticks * deg(k29) >= gapDeg(L));
    expect(over.map((L) => `${L.portrait ? 'portrait' : 'landscape'} ${L.cols}`)).toContain('landscape 159');
    expect(over.filter((L) => PRESETS.some((P) => P.portrait === L.portrait && P.cols === L.cols))).toEqual([]);
  }, 30_000);

  it('the tracking bound: the slow cruise keeps up with the fastest creature crossing at the range where a fast 50 ms tap’s largest turn overshoots the rifle’s window; a cruise of a quarter of KEY_TURN_BAM_PER_TICK fails it (the control)', () => {
    // A fast tap of 50 ms turns steadyTapTicks(50) ticks of KEY_TURN_BAM_PER_TICK, 8°: wider than the window nearer than d8.
    const d8 = T.CREATURE_RADIUS / Math.sin((steadyTapTicks(50) * deg(K) * RAD) / 2);
    expect(d8).toBeCloseTo(4.3, 2);
    const fastest = Math.max(T.GUNNER_SPEED, T.SPITTER_SPEED) * T.TICK_HZ;
    const need = fastest / d8 / RAD;
    expect(need).toBeCloseTo(32.0, 1);
    const keepsUp = (slow: number): boolean => deg(slow) * T.TICK_HZ >= need;
    expect(keepsUp(SLOW)).toBe(true);
    expect(keepsUp(Math.floor(K / 4))).toBe(false);
  }, 30_000);

  it('the band bound: without Shift a strafe tap up to 120 ms never crosses the rifle’s band, 2·CREATURE_RADIUS at every range, and averages within half of it; the slow strafe is an eighth in (0, 1); a whole walk and 5/8 fail it (the controls)', () => {
    const s = T.KEY_STRAFE_SLOW;
    expect(s).toBeGreaterThan(0);
    expect(s).toBeLessThan(1);
    expect(Number.isInteger(s * 8), `${s} is a multiple of 1/8`).toBe(true);
    const { most, mean } = steadyTaps(120);
    const inBand = (amount: number): boolean => most * amount * T.PLAYER_WALK_PER_TICK < 2 * T.CREATURE_RADIUS && mean * amount * T.PLAYER_WALK_PER_TICK <= T.CREATURE_RADIUS;
    expect(inBand(s)).toBe(true);
    expect(inBand(1)).toBe(false);
    expect(inBand(5 / 8)).toBe(false);
  }, 30_000);
});
