// Every creature's death is the player's kill (origin R24, at the user's
// request: "Add a counter of monsters killed"). The kill count is the
// creatures in state dead in the encoded sim state (Session.kills), so nothing
// but the player's own shots, blows and bombs may lower a creature's health.
// Today only damageCreature (sim/actors.ts) does, and its callers are the
// rifle, the player's shells, a shell landing after the player died included,
// the fist, and a bomb's blast, a bomb bursting after the player died included.
// Creature and spawner projectiles test only the player; the one splash is a
// bomb's blast (R24, at the user's request: "all creatures are wiped in a
// reasonable distance"); a door, once opened, stays open, so it never closes on
// a body, lifts rise only where a body fits, and nothing falls. A future cause
// of a creature's death would have to tell the count apart before it lands,
// and these tests fail until it does:
// - behavioural: on every tick of the committed replays, and of scripted
//   streams that put spawner shells, spits and a gunner's shots through live
//   creatures, hold a door open on one, carry one on a lift, punch two and
//   throw a bomb into a pair, a creature's health falls only by the player's
//   shots, blows and bombs of that tick: RIFLE_DAMAGE when the rifle's shot
//   report names it, LAUNCHER_DAMAGE for each of the player's shells that
//   stopped that tick within its reach, FIST_DAMAGE for one creature within
//   the fist's reach on a tick the fist struck (no report names a blow: a
//   strike is the fist in hand, the strike bit set and the shared cooldown at
//   FIST_PERIOD_TICKS after a live tick), and all of its health left, to 0,
//   when one of the player's bombs burst that tick within BOMB_RADIUS of where
//   it stood (a bomb's slot is its throw's report's; its burst is that slot's
//   stop);
// - a source scan: in src/, only damageCreature sets a creature dead or writes
//   its health, besides its creation and a restore.
//
// Some cases place a creature by hand, to stand it in a doorway.

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { HEIGHT_PER_DIGIT, parseLevel, type Level } from '../../src/core/level/format.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { CreatureState } from '../../src/core/sim/actors.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, stepSim, type Sim } from '../../src/core/sim/state.ts';
import { MoverPhase } from '../../src/core/sim/world.ts';
import { BOMB_RADIUS, CREATURE_RADIUS, FIST_DAMAGE, FIST_PERIOD_TICKS, FIST_REACH, GUNNER_HEALTH, LAUNCHER_DAMAGE, PROJECTILE_RADIUS, RIFLE_DAMAGE, RIFLE_PERIOD_TICKS, SPITTER_HEALTH } from '../../src/core/tuning.ts';
import { level as levelText, replay, REPLAY_NAMES, REPLAY_TIMEOUT_MS } from '../determinism/shared.ts';
import { level } from '../render/scene.ts';

const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });
const TOGGLE = intent({ toggleImmortal: 1 });
const FIRE = intent({ fire: 1 });

/** The falls a run saw: by the rifle, by shells, by the fist, by bombs, and every one no shot, blow or bomb of the player's accounts for. */
interface Falls {
  rifle: number;
  shell: number;
  fist: number;
  bomb: number;
  readonly unexplained: string[];
}
const NONE = (): Falls => ({ rifle: 0, shell: 0, fist: 0, bomb: 0, unexplained: [] });

/**
 * Steps `s` through `intents`. On every tick each creature's health may fall only by RIFLE_DAMAGE when the rifle's
 * shot report names it, plus LAUNCHER_DAMAGE for each shell of the player's that stopped that tick within
 * CREATURE_RADIUS + PROJECTILE_RADIUS of it (where it stood: no creature moves before the shells, a lift moves only
 * its height), plus FIST_DAMAGE on a tick the fist struck, for one creature at most, standing within the reach of a
 * blow: FIST_REACH along the aim and CREATURE_RADIUS off it, so within their hypotenuse of the player (where both
 * stood in step 3: the player moves before it, creatures after). The shells' damage is at most one per stop. Or, when
 * one of the player's bombs burst that tick within BOMB_RADIUS of where the creature stood (across the floor), by all
 * its health left, to exactly 0: the blast takes it whatever else hit it first that tick. The bombs are the slots the
 * throws' reports name, from their throw until their stop. Anything else is unexplained.
 */
function playerFalls(s: Sim, intents: Iterable<TickIntent>, falls: Falls = NONE()): Falls {
  const a = s.act;
  const x = new Float64Array(a.n);
  const y = new Float64Array(a.n);
  const hp = new Int32Array(a.n);
  /** The player's bombs in flight, by slot. */
  const bombs = new Set<number>();
  for (const i of intents) {
    for (let c = 0; c < a.n; c++) {
      x[c] = a.cBody[c]!.x;
      y[c] = a.cBody[c]!.y;
      hp[c] = a.cHealth[c]!;
    }
    const alive = a.health > 0;
    stepSim(s, i);
    // A strike this tick: a live tick that left the fist in hand, its bit set and the shared cooldown at its period.
    let blow = alive && a.weapon === 3 && a.struck === 1 && a.fireCooldown === FIST_PERIOD_TICKS ? 1 : 0;
    const p = s.player.body;
    // This tick's throw (step 3), then this tick's stops (step 5): a bomb's stop is its burst; the rest are shells'.
    if (a.shotWeapon === 4) bombs.add(a.shotSlot);
    const bursts: [number, number][] = [];
    const stops: [number, number][] = [];
    for (let e = 0; e < a.endN; e++) (bombs.delete(a.endSlot[e]!) ? bursts : stops).push([a.endAt[3 * e]!, a.endAt[3 * e + 1]!]);
    let shells = 0;
    for (let c = 0; c < a.n; c++) {
      const fall = hp[c]! - a.cHealth[c]!;
      if (fall === 0) continue;
      if (a.cHealth[c] === 0 && a.cState[c] === CreatureState.dead && bursts.some(([bx, by]) => Math.hypot(bx - x[c]!, by - y[c]!) <= BOMB_RADIUS)) {
        falls.bomb++;
        continue;
      }
      const rifle = a.shotWeapon === 1 && a.shotTarget === c ? RIFLE_DAMAGE : 0;
      const reach = blow === 1 && Math.hypot(x[c]! - p.x, y[c]! - p.y) <= Math.hypot(FIST_REACH, CREATURE_RADIUS);
      const near = stops.filter(([sx, sy]) => Math.hypot(sx - x[c]!, sy - y[c]!) <= CREATURE_RADIUS + PROJECTILE_RADIUS).length;
      // Shells alone first, then with the tick's one blow when the creature stood within its reach.
      const fist = [0, ...(reach ? [FIST_DAMAGE] : [])].find((f) => {
        const m = (fall - rifle - f) / LAUNCHER_DAMAGE;
        return Number.isInteger(m) && m >= 0 && m <= near;
      });
      if (fist === undefined) {
        falls.unexplained.push(`tick ${s.tick}: creature ${c} fell by ${fall} (the rifle's ${rifle}, ${reach ? 'a blow in reach' : 'no blow'}, ${near} shell stops in reach)`);
        continue;
      }
      const m = (fall - rifle - fist) / LAUNCHER_DAMAGE;
      if (rifle > 0) falls.rifle++;
      if (fist > 0) {
        falls.fist++;
        blow = 0;
      }
      falls.shell += m;
      shells += m;
    }
    if (shells > stops.length) falls.unexplained.push(`tick ${s.tick}: ${shells} shell hits from ${stops.length} stops`);
  }
  return falls;
}

const dead = (s: Sim): number[] => [...s.act.cState].flatMap((st, c) => (st === CreatureState.dead ? [c] : []));

describe('behavioural: a creature’s health falls only by the player’s shots and blows of that tick', () => {
  it.each(REPLAY_NAMES)('%s: on every tick', { timeout: REPLAY_TIMEOUT_MS }, (name) => {
    const rp = replay(name);
    const parsed = parseLevel(levelText(rp.header.level));
    if (!parsed.ok) throw new Error(parsed.reason);
    const s = createSim(parsed.level, rp.header.seed);
    const falls = playerFalls(s, expandReplay(rp));
    expect(falls.unexplained).toEqual([]);
    // Every kill is accounted for: the dead fell, every bit of it, by the player's shots.
    for (const c of dead(s)) expect(s.act.cHealth[c]).toBeLessThanOrEqual(0);
  });

  it('the committed replays’ falls: the rifle’s hits, and no shell hit or blow among them but the dry run’s one shell kill and two blows (the scripted streams below have more)', () => {
    let rifle = 0;
    const others = { shell: 0, fist: 0 };
    let dry: Falls = NONE();
    for (const name of REPLAY_NAMES) {
      const rp = replay(name);
      const parsed = parseLevel(levelText(rp.header.level));
      if (!parsed.ok) throw new Error(parsed.reason);
      const f = playerFalls(createSim(parsed.level, rp.header.seed), expandReplay(rp));
      rifle += f.rifle;
      if (name === 'dry-run') dry = f;
      else {
        others.shell += f.shell;
        others.fist += f.fist;
      }
    }
    expect(rifle).toBeGreaterThan(50);
    expect(others).toEqual({ shell: 0, fist: 0 });
    // tools/bots/dry-run.ts: the launcher's first shell kills the lit-room spitter, and the fist's two blows the dim-room gunner.
    expect([dry.shell, dry.fist]).toEqual([1, 2]);
  }, REPLAY_TIMEOUT_MS);

  /** A room 20 by 3 cells inside (x 1-20, y 1-3) with `things`. */
  const long = (things: readonly string[]): Level => {
    const wall = '#'.repeat(22);
    return level({ plan: [wall, ...Array.from({ length: 3 }, () => `#${'.'.repeat(20)}#`), wall], things: [...things] });
  };

  it('spawner shells fly through two creatures to the player; then the rifle kills one, and the other, woken, comes at the player, shooting, and a shell kills it', () => {
    // The gunners face away from the player, so they never see it: only the spawner, down the room, hurts it.
    const s = createSim(long(['player 1.5 2.5 0', 'gunner 8.5 2.5 0', 'gunner 12.5 2.5 0', 'spawner 19.5 2.5 180']), 1);
    const hits: number[] = [];
    let shots = 0;
    const watch = function* (n: number, at: (k: number) => TickIntent): Generator<TickIntent> {
      for (let k = 0; k < n; k++) {
        yield at(k);
        if (s.act.hurtN > 0) hits.push(s.tick);
        shots += s.act.hitN;
      }
    };
    // Immortal mode, so the hits land and the spawner keeps throwing at the live player.
    const falls = playerFalls(s, watch(700, (k) => (k === 0 ? TOGGLE : IDLE_INTENT)));
    expect(hits.length, 'spawner shells reached the player, through both gunners').toBeGreaterThanOrEqual(3);
    expect(shots, 'no gunner shot: only the spawner hit').toBe(0);
    expect([...s.act.cHealth]).toEqual([GUNNER_HEALTH, GUNNER_HEALTH]);
    expect([...s.act.cState]).toEqual([CreatureState.unaware, CreatureState.unaware]);
    // The rifle kills the nearer gunner with its fourth round; its noise wakes the other, which shoots the player and
    // comes at it; fire held from 2 until a shell goes kills it on the way.
    const rifleHits = GUNNER_HEALTH / RIFLE_DAMAGE;
    playerFalls(s, watch(1 + (rifleHits - 1) * RIFLE_PERIOD_TICKS, () => FIRE), falls);
    expect(dead(s)).toEqual([0]);
    let launched = false;
    const launch = function* (): Generator<TickIntent> {
      yield intent({ weapon: 2 });
      for (let k = 0; k < 200; k++) {
        yield launched ? IDLE_INTENT : FIRE;
        if (s.act.shotWeapon === 2) launched = true;
        shots += s.act.hitN;
      }
    };
    playerFalls(s, launch(), falls);
    expect(launched).toBe(true);
    expect(shots, 'the woken gunner’s shots landed').toBeGreaterThan(0);
    expect(dead(s)).toEqual([0, 1]);
    expect(falls).toMatchObject({ rifle: rifleHits, shell: 1, fist: 0, unexplained: [] });
  });

  it('the fist, fire held: it kills a gunner within reach and a spitter that comes at the player, while spawner shells fly through an unaware gunner on the aim line, which the strikes past them never touch', () => {
    // Gunner 0 stands within reach, facing away; gunner 1 farther on the aim line, facing away, never wakes (the fist
    // makes no noise); the spitter between them sees the player, spits and comes at it down the aim line, into reach.
    // Immortal mode, so the hits land.
    const s = createSim(long(['player 1.5 2.5 0', 'gunner 2.4 2.5 0', 'gunner 8.5 2.5 0', 'spitter 6.5 2.5 180', 'spawner 19.5 2.5 180']), 1);
    let hits = 0;
    const watch = function* (): Generator<TickIntent> {
      for (let k = 0; k < 900; k++) {
        yield k === 0 ? TOGGLE : intent({ weapon: 3, fire: 1 });
        hits += s.act.hurtN;
      }
    };
    const falls = playerFalls(s, watch());
    expect(falls).toEqual({ rifle: 0, shell: 0, fist: Math.ceil(GUNNER_HEALTH / FIST_DAMAGE) + Math.ceil(SPITTER_HEALTH / FIST_DAMAGE), bomb: 0, unexplained: [] });
    expect(dead(s)).toEqual([0, 2]);
    expect([s.act.cHealth[1], s.act.cState[1]]).toEqual([GUNNER_HEALTH, CreatureState.unaware]);
    expect(hits, 'shells, spits and a gunner’s shots landed').toBeGreaterThan(3);
  });

  it('a bomb thrown into a pair: its blast takes both, whole, on its burst’s tick; the rifle’s hits before it count as the rifle’s', () => {
    // Two gunners beside the bomb's landing (7.9 cells out), each 0.8 off the aim line, so autoaim takes neither. The
    // rifle first hits the gunner far down the line beyond them, which comes at the player but stays out of the blast;
    // the bomb is thrown once the shared cooldown runs out.
    const s = createSim(long(['player 1.5 2.5 0', 'gunner 9 1.7 0', 'gunner 10 3.3 0', 'gunner 19.5 2.5 0']), 1);
    const script = function* (): Generator<TickIntent> {
      yield FIRE;
      for (let k = 0; k < RIFLE_PERIOD_TICKS; k++) yield IDLE_INTENT;
      yield intent({ weapon: 4, fire: 1 });
      for (let k = 0; k < 60; k++) yield IDLE_INTENT;
    };
    const falls = playerFalls(s, script());
    expect(falls).toEqual({ rifle: 1, shell: 0, fist: 0, bomb: 2, unexplained: [] });
    expect(dead(s)).toEqual([0, 1]);
    expect([...s.act.cHealth]).toEqual([0, 0, GUNNER_HEALTH - RIFLE_DAMAGE]);
  });

  it('spits and a gunner’s shots pass a creature between them and the player', () => {
    // An unaware gunner, facing away, stands between the player and a spitter and a gunner that see it.
    const s = createSim(long(['player 1.5 2.5 0', 'gunner 6.5 2.5 0', 'spitter 10.5 2.5 180', 'gunner 13.5 2.5 180']), 1);
    let hits = 0;
    let shots = 0;
    const watch = function* (): Generator<TickIntent> {
      for (let k = 0; k < 400; k++) {
        yield k === 0 ? TOGGLE : IDLE_INTENT;
        hits += s.act.hurtN;
        shots += s.act.hitN;
      }
    };
    const falls = playerFalls(s, watch());
    expect(shots, 'the gunner’s shots landed').toBeGreaterThan(0);
    expect(hits - shots, 'spits landed').toBeGreaterThan(0);
    expect(falls).toEqual(NONE());
    expect([...s.act.cHealth]).toEqual([GUNNER_HEALTH, SPITTER_HEALTH, GUNNER_HEALTH]);
  });

  it('an opened door with a creature standing in it stays open, and the creature is unhurt', () => {
    // A door at x = 6 in a 1-row corridor; the player beside it opens it, and a gunner stands in it, facing away.
    const s = createSim(
      level({ plan: ['############', '#..........#', '############'], tags: ['............', '......=.....', '............'], things: ['player 5.5 1.5 0', 'gunner 9.5 1.5 0'] }),
      1,
    );
    const door = s.world.movers[0]!;
    playerFalls(s, [intent({ use: 1 }), ...Array.from({ length: 60 }, () => IDLE_INTENT)]);
    expect(door.phase).not.toBe(0);
    const g = s.act.cBody[0]!;
    g.x = 6.5;
    g.y = 1.5;
    const phases = new Set<number>();
    const watch = function* (): Generator<TickIntent> {
      for (let k = 0; k < 900; k++) {
        yield IDLE_INTENT;
        phases.add(door.phase);
      }
    };
    expect(playerFalls(s, watch())).toEqual(NONE());
    expect([...phases], 'the phases seen: open on every tick, a door once opened staying open').toEqual([MoverPhase.open]);
    expect(door.travel).toBe(door.span);
    expect([g.x, s.act.cHealth[0], s.act.cState[0]]).toEqual([6.5, GUNNER_HEALTH, CreatureState.unaware]);
  });

  it('a lift carries a creature down and up again, and it is unhurt', () => {
    // A platform two digits up with a lift cell in front of it; the player at the switch (tests/sim/world.test.ts).
    const s = createSim(
      level({
        plan: ['#######', '#.....#', '#.....#', '#######'],
        floor: ['0000000', '0002220', '0000000', '0000000'],
        ceil: ['0000000', '0888cc0', '0888880', '0000000'],
        tags: ['.......', '...~...', '.......', '..^....'],
        links: ['2 3 3 1'],
        things: ['player 2.5 2.5 90', 'gunner 3.5 1.5 270'],
      }),
      1,
    );
    const top = 2 * HEIGHT_PER_DIGIT;
    const g = s.act.cBody[0]!;
    expect(g.z).toBe(top);
    const z = new Set<number>();
    const watch = function* (): Generator<TickIntent> {
      for (let k = 0; k < 400; k++) {
        yield k === 0 ? intent({ use: 1 }) : IDLE_INTENT;
        z.add(g.z);
      }
    };
    expect(playerFalls(s, watch())).toEqual(NONE());
    expect(z.has(0) && z.has(top), 'it rode the lift down and back up').toBe(true);
    expect([g.z, s.act.cHealth[0], s.act.cState[0]]).toEqual([top, GUNNER_HEALTH, CreatureState.unaware]);
  });
});

describe('a source scan: only damageCreature sets a creature dead or writes its health', () => {
  /**
   * In one source text, the places that set a creature dead or write its health, as `function: kind`: an assignment of
   * CreatureState.dead, of its value (3) to cState, or a fill or set of cState; any write to cHealth. Comments are
   * left out; the function is the last top-level declaration before the place.
   */
  function writes(text: string): string[] {
    const code = text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, '');
    const fns = [...code.matchAll(/^(?:export )?function (\w+)/gm)];
    const fn = (at: number): string => fns.filter((m) => m.index <= at).pop()?.[1] ?? '(top level)';
    const found: [number, string][] = [];
    for (const m of code.matchAll(/(?<![=!<>])=(?!=)\s*CreatureState\.dead\b/g)) found.push([m.index, 'dead']);
    for (const m of code.matchAll(/cState\[[^\]]*\]\s*=(?!=)\s*3\b|cState\.(?:fill|set)\(/g)) found.push([m.index, 'dead']);
    for (const m of code.matchAll(/cHealth\[[^\]]*\]\s*(?:[-+*/]?=)(?!=)|cHealth\.(?:fill|set)\(/g)) found.push([m.index, 'health']);
    return found.sort(([p], [q]) => p - q).map(([at, kind]) => `${fn(at)}: ${kind}`);
  }

  const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));

  it('in src/, the dead state and a creature’s health are written in damageCreature only, besides createActorState and decodeActors', () => {
    // Each file by its path under src/ with '/', as on Windows too, where node:path writes '\'.
    const all = files(SRC).flatMap((f) => writes(readFileSync(f, 'utf8')).map((w) => `${relative(SRC, f).split(sep).join('/')} ${w}`));
    expect(all).toEqual(['core/sim/actors.ts createActorState: health', 'core/sim/actors.ts damageCreature: health', 'core/sim/actors.ts damageCreature: dead', 'core/sim/actors.ts decodeActors: health']);
  });

  it('controls: a planted death or health write elsewhere is found, with its function; reads and comments are not', () => {
    const planted = [
      'function damageCreature(a) {',
      '  a.cHealth[i] = h;',
      '}',
      'export function stepProjectiles(a) {',
      '  if (a.cState[c] === CreatureState.dead || a.cState[c] !== CreatureState.dead) return;',
      '  // a.cState[c] = CreatureState.dead;',
      '  a.cState[c] = CreatureState.dead;',
      '}',
      'function crush(a) {',
      '  a.cHealth[c] -= 4;',
      '  a.cState[c] = 3;',
      '}',
      'function reset(a) {',
      '  a.cState.fill(0);',
      '  const st = a.cState[i] ?? CreatureState.dead;',
      '}',
    ].join('\n');
    expect(writes(planted)).toEqual(['damageCreature: health', 'stepProjectiles: dead', 'crush: health', 'crush: dead', 'reset: dead']);
  });
});
