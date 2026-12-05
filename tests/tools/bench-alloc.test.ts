// tools/bench.ts (advisory), tools/alloc-check.ts (blocking; its own
// process) and tools/alloc-typeset.ts (the creature art's case, on
// alloc-check's measurement): their CLI contracts. Timing is never asserted
// (Node tests never gate on it); the allocation checks run in a child process,
// never inside the Vitest worker, and each has a negative control.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LAYOUT_PRESET_IDS, presetLayout } from '../../src/core/layout/presets.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { MAX_ACTORS } from '../../src/core/render/contracts.ts';
import { createShotRecord, recordShots, RecordKind } from '../../src/core/render/shot-record.ts';
import { expandReplay, parseReplay } from '../../src/core/replay/format.ts';
import { createLoopState, pace } from '../../src/core/sim/loop.ts';
import { CreatureState } from '../../src/core/sim/actors.ts';
import { createSim, stepSim } from '../../src/core/sim/state.ts';
import { FIST_PERIOD_TICKS, REFILL_AMMO, RIFLE_PERIOD_TICKS } from '../../src/core/tuning.ts';
import { CASES, HEAP_GROWTH_LIMIT, LAYOUT_CHANGE, MEASURED_FRAMES, TIERS, WARMUP_FRAMES } from '../../tools/alloc-check.ts';

const BENCH = fileURLToPath(new URL('../../tools/bench.ts', import.meta.url));
const ALLOC = fileURLToPath(new URL('../../tools/alloc-check.ts', import.meta.url));
const ALLOC_TYPESET = fileURLToPath(new URL('../../tools/alloc-typeset.ts', import.meta.url));
const REPLAYS = fileURLToPath(new URL('../replays/', import.meta.url));

/** The first and last sim tick of the measured window at `tier`, as runCase's rAF clock runs them through pace(). */
function windowOf(tier: 60 | 120 | 30): readonly [number, number] {
  const loop = createLoopState();
  const P = tier === 120 ? 1000 / 120 : 1000 / 60;
  let ticks = 0;
  let typesets = 0;
  let first = -1;
  for (let k = 1; typesets < WARMUP_FRAMES + MEASURED_FRAMES; k++) {
    const r = pace(loop, 1000 + k * P, P, tier);
    ticks += r.ticks;
    if (r.typeset && ++typesets === WARMUP_FRAMES) first = ticks + 1;
  }
  return [first, ticks];
}

function exec(argv: string[]): { code: number; out: string } {
  try {
    return { code: 0, out: execFileSync(process.execPath, argv, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (err) {
    const e = err as { status: number; stdout: string };
    return { code: e.status, out: e.stdout };
  }
}

describe('tools/bench.ts', () => {
  it('--json reports ns per sample and per cell for a portrait and a landscape preset, exit 0', () => {
    const r = exec([BENCH, '--runs', '1', '--json']);
    expect(r.code).toBe(0);
    const v = JSON.parse(r.out);
    expect(v).toMatchObject({ ok: true, advisory: true, runs: 1, regressions: [] });
    expect(v.results.map((x: { layout: string }) => x.layout)).toEqual(['pixel4a-portrait', 'pixel4a-landscape']);
    for (const x of v.results) {
      expect(x.castNsPerSample).toBeGreaterThan(0);
      expect(x.typesetNsPerCell).toBeGreaterThan(0);
    }
  }, 30_000);

  it('is advisory: a regression exits 1 only with --strict; usage errors exit 2', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bench-'));
    const base = join(dir, 'baseline.json');
    const tiny = { castNsPerSample: 1e-6, typesetNsPerCell: 1e-6 };
    writeFileSync(base, JSON.stringify({ results: [{ layout: 'pixel4a-portrait', ...tiny }, { layout: 'pixel4a-landscape', ...tiny }] }));
    expect(exec([BENCH, '--runs', '1', '--baseline', base]).code).toBe(0);
    const strict = exec([BENCH, '--runs', '1', '--baseline', base, '--strict', '--json']);
    expect(strict.code).toBe(1);
    expect(JSON.parse(strict.out).regressions.length).toBe(4);
    expect(exec([BENCH, '--ratio', '-1']).code).toBe(2);
    expect(exec([BENCH, '--baseline', join(dir, 'missing.json')]).code).toBe(2);
  }, 60_000);
});

describe('tools/alloc-check.ts', () => {
  it('refuses to run without --expose-gc (exit 2, JSON error)', () => {
    const r = exec([ALLOC, '--json']);
    expect(r.code).toBe(2);
    expect(JSON.parse(r.out)).toMatchObject({ ok: false, reason: expect.stringContaining('--expose-gc') });
  });

  // One case each, the same but for the injected garbage (the full matrix is
  // `npm run alloc-check`, its own CI step).
  const CASE = ['--expose-gc', ALLOC, '--replay', join(REPLAYS, 'stress-arena.replay.txt'), '--tier', '60', '--frames', '1000', '--json'];

  it('passes on the steady-state frame path: zero minor GC, heap growth within the limit', () => {
    const r = exec(CASE);
    const v = JSON.parse(r.out);
    expect(v).toMatchObject({ ok: true, warmup: WARMUP_FRAMES, frames: 1000, limit: HEAP_GROWTH_LIMIT });
    expect(v.cases).toHaveLength(1);
    expect(v.cases[0]).toMatchObject({ replay: 'stress-arena', tier: 60, minorGc: 0, pass: true });
    expect(v.cases[0].heapGrowth).toBeLessThanOrEqual(HEAP_GROWTH_LIMIT);
    expect(v.pass).toBe(true);
    expect(r.code).toBe(0);
  }, 120_000);

  it('negative control: the same case with garbage injected into the frame path fails (exit 1)', () => {
    const r = exec([...CASE, '--inject-bytes', '256']);
    const v = JSON.parse(r.out);
    expect(v.pass).toBe(false);
    expect(v.cases[0].heapGrowth > HEAP_GROWTH_LIMIT || v.cases[0].minorGc > 0).toBe(true);
    expect(r.code).toBe(1);
  }, 120_000);

  // main.ts's uploadCurrent runs on every typeset; alloc-check's typeset branch must read each Session getter it reads
  // (the palette sync's options, the cells and overlay texels, the map's plate, the frame border, immortal mode and its
  // ledger's getters, the hits taken and the would-be health that the IMMORTAL label shows, the kill count and the ammo
  // signal's state, and the top line's health, armor, ammo, weapon and keys), so an allocating getter fails the gate, not
  // only its own heap test.
  it("reads on every typeset each Session getter main.ts's uploadCurrent reads, immortal mode's ledger getters and the top line's; a getter it misses is caught (the control)", () => {
    const main = readFileSync(fileURLToPath(new URL('../../src/web/main.ts', import.meta.url)), 'utf8');
    const alloc = readFileSync(ALLOC, 'utf8');
    /** The `session.<name>` reads in the text between `from` and the first `to` after it. */
    const readsIn = (src: string, from: string, to: string): string[] => {
      const i = src.indexOf(from);
      const j = src.indexOf(to, i + from.length);
      if (i < 0 || j < 0) throw new Error(`no ${JSON.stringify(from)} … ${JSON.stringify(to)}`);
      return [...new Set([...src.slice(i, j).matchAll(/\bsession\.(\w+)/g)].map((m) => m[1] ?? ''))].sort();
    };
    const upload = readsIn(main, 'function uploadCurrent(): void {', '\n  }\n');
    const typeset = readsIn(alloc, 'if (r.typeset) {', '\n    }\n');
    expect(upload).toEqual(['ammo', 'ammoState', 'armor', 'frame', 'health', 'hurtBorder', 'immortal', 'immortalHits', 'keys', 'kills', 'map', 'options', 'overlay', 'weapon', 'wouldHealth']);
    expect(upload.filter((g) => !typeset.includes(g)), `alloc-check's typeset reads ${typeset.join(', ')}`).toEqual([]);
    expect(['immortalHits', 'wouldHealth', 'health', 'armor', 'ammo', 'weapon', 'keys'].filter((g) => !typeset.includes(g)), `alloc-check's typeset reads ${typeset.join(', ')}`).toEqual([]);
    // The control: a getter uploadCurrent read that alloc-check does not.
    expect([...upload, 'planeHashes'].filter((g) => !typeset.includes(g))).toEqual(['planeHashes']);
  });

  // The map in the view's lower-right corner: the Session draws its plate on every typeset, and the page uploads it from
  // Session.map on every upload (uploadCurrent, above), so alloc-check reads the map on every typeset too, and a getter
  // that allocated would fail the gate.
  it('reads Session.map on every typeset, the plate the Session draws there', () => {
    const alloc = readFileSync(ALLOC, 'utf8');
    const i = alloc.indexOf('if (r.typeset) {');
    const j = alloc.indexOf('\n    }\n', i);
    const typeset = alloc.slice(i, j);
    expect(typeset).toMatch(/\bsession\.map\.plate\b/);
    // The control: the reads of the present branch, which does not typeset, hold no map.
    expect(alloc.slice(alloc.indexOf('if (r.present)'), alloc.indexOf('return r.typeset;'))).not.toMatch(/\bsession\.map\b/);
  });

  it('runs the CI matrix by default: both replays at every tier, the weapon-range, dry-arena and walk-route-mixed streams, the key-doors replay, plus a layout change to the tallest preset', () => {
    expect(CASES.map((c) => `${c.replay}@${c.tier}`)).toEqual([...TIERS.map((t) => `stress-arena@${t}`), ...TIERS.map((t) => `crowd-alert@${t}`), 'weapon-range@60', 'dry-arena@60', 'walk-route-mixed@30', 'key-doors@60', 'stress-arena@60']);
    const last = CASES[CASES.length - 1]!;
    expect(last.layouts).toEqual(LAYOUT_CHANGE);
    const rows = LAYOUT_PRESET_IDS.map((id) => presetLayout(id)!.rows);
    expect(presetLayout(LAYOUT_CHANGE[LAYOUT_CHANGE.length - 1]!)!.rows).toBe(Math.max(...rows));
    expect(Math.max(...rows)).toBeGreaterThan(MAX_ACTORS);
  });

  // Looped, the replays above measure only the slow refill's rifle shots (stress-arena's; crowd-alert's player dies
  // before its refill is due: the case below), so this case is the one that measures both weapons, the swaps, the
  // lowered rifle and every phase of the trace and impact marks.
  it('the weapon-range case: a stream outside tests/replays, on the creature-free alloc-range level, that fires both weapons in every loop of the measured window', () => {
    const c = CASES.find((x) => x.replay === 'weapon-range')!;
    expect(c).toMatchObject({ tier: 60, layouts: [], file: 'tests/fixtures/alloc/weapon-range.replay.txt' });
    const path = fileURLToPath(new URL(`../../${c.file}`, import.meta.url));
    expect(existsSync(path)).toBe(true);
    const rp = parseReplay(readFileSync(path, 'utf8'));
    if (!rp.ok) throw new Error(rp.reason);
    expect(rp.replay.header.level).toBe('alloc-range');
    const text = readFileSync(fileURLToPath(new URL('../../levels/alloc-range.txt', import.meta.url)), 'utf8');
    const lv = parseLevel(text);
    if (!lv.ok) throw new Error(lv.reason);
    // Nothing can hurt the player: no creature, no spawner. The page never bundles the level.
    expect(lv.level.things.filter((t) => t.kind === 'gunner' || t.kind === 'spitter' || t.kind === 'spawner')).toEqual([]);
    expect(readFileSync(fileURLToPath(new URL('../../src/web/main.ts', import.meta.url)), 'utf8')).not.toContain('alloc-range');
    const intents = expandReplay(rp.replay);
    // The warm-up and the measured window never wrap the stream (one tick a typeset at the 60 Hz tier).
    expect(intents.length).toBe(7690);
    expect(intents.length).toBeGreaterThanOrEqual(WARMUP_FRAMES + MEASURED_FRAMES);
    const sim = createSim(lv.level, rp.replay.header.seed);
    const rec = createShotRecord();
    const all = { far: 0, wall: 0, launch: 0, burst: 0 };
    const window = { far: 0, wall: 0, launch: 0, burst: 0, swaps: 0, lowered: 0 };
    let minAmmo = Infinity;
    let weapon = sim.act.weapon;
    for (let t = 0; t < intents.length; t++) {
      stepSim(sim, intents[t]!);
      const head = rec.head;
      recordShots(rec, sim);
      const inWindow = sim.tick > WARMUP_FRAMES && sim.tick <= WARMUP_FRAMES + MEASURED_FRAMES;
      const count = (k: keyof typeof all): void => {
        all[k]++;
        if (inWindow) window[k]++;
      };
      if (rec.head !== head) count(rec.kind[head] === RecordKind.far ? 'far' : rec.kind[head] === RecordKind.wall ? 'wall' : 'launch');
      if (sim.act.endN > 0) count('burst');
      if (inWindow && sim.act.weapon !== weapon) window.swaps++;
      if (inWindow && sim.act.weapon === 1 && sim.act.fireCooldown > RIFLE_PERIOD_TICKS) window.lowered++;
      weapon = sim.act.weapon;
      minAmmo = Math.min(minAmmo, sim.act.ammo);
      expect(sim.act.health, `tick ${sim.tick}`).toBe(100);
    }
    expect(all).toEqual({ far: 16, wall: 16, launch: 16, burst: 16 });
    expect(minAmmo).toBeGreaterThanOrEqual(116);
    // 3,000 measured ticks hold 6 whole loops of 480.
    for (const k of ['far', 'wall', 'launch', 'burst'] as const) expect(window[k], k).toBeGreaterThanOrEqual(6);
    expect(window.swaps).toBeGreaterThanOrEqual(12);
    expect(window.lowered).toBeGreaterThanOrEqual(6 * 25);
  });

  // What the two replays' cases measure, looped as runCase loops them (one sim, intents[i % length]) and paced by its
  // fake rAF clock at each tier: stress-arena's player holds fire until it runs dry, and lives, so the slow refill
  // (sim/actors.ts stepRefill: REFILL_AMMO rounds each time it has been dry REFILL_TICKS) puts rifle shots in its
  // measured windows at every tier; crowd-alert's player dies before its refill is due, so all its shots fall in the
  // warm-up.
  it('the stress-arena loop runs dry and lives: the refill puts its rifle shots in the measured window at every tier; crowd-alert’s player dies dry first, its windows shotless', () => {
    const windows = TIERS.map(windowOf);
    expect(windows[TIERS.indexOf(60)]).toEqual([WARMUP_FRAMES + 1, WARMUP_FRAMES + MEASURED_FRAMES]);
    const end = Math.max(...windows.map(([, last]) => last));
    /** Per tick of the looped stream: the shot's weapon, the ammo and the health after it. */
    const loopOf = (name: string): { shot: number[]; ammo: number[]; health: number[] } => {
      const rp = parseReplay(readFileSync(join(REPLAYS, `${name}.replay.txt`), 'utf8'));
      if (!rp.ok) throw new Error(rp.reason);
      const lv = parseLevel(readFileSync(fileURLToPath(new URL(`../../levels/${rp.replay.header.level}.txt`, import.meta.url)), 'utf8'));
      if (!lv.ok) throw new Error(lv.reason);
      const intents = expandReplay(rp.replay);
      const sim = createSim(lv.level, rp.replay.header.seed);
      const out = { shot: [0], ammo: [sim.act.ammo], health: [sim.act.health] };
      for (let t = 1; t <= end; t++) {
        stepSim(sim, intents[(t - 1) % intents.length]!);
        out.shot.push(sim.act.shotWeapon);
        out.ammo.push(sim.act.ammo);
        out.health.push(sim.act.health);
      }
      return out;
    };
    const stress = loopOf('stress-arena');
    const dry = stress.ammo.indexOf(0);
    expect(dry).toBeGreaterThan(0);
    expect(dry).toBeLessThan(windows[0]![0]);
    expect(stress.health.every((h) => h > 0)).toBe(true);
    for (const [k, [first, last]] of windows.entries()) {
      const shots = stress.shot.slice(first, last + 1).filter((w) => w !== 0);
      expect(shots.length, `stress-arena at ${TIERS[k]}: shots in the window`).toBeGreaterThan(0);
      expect(shots.every((w) => w === 1)).toBe(true);
      // Every round shot there came from the refill: in the window ammo rises only by REFILL_AMMO, from 0.
      for (let t = first; t <= last; t++) if (stress.ammo[t]! > stress.ammo[t - 1]!) expect([t, stress.ammo[t - 1], stress.ammo[t]]).toEqual([t, 0, REFILL_AMMO]);
    }
    const crowd = loopOf('crowd-alert');
    const death = crowd.health.findIndex((h) => h <= 0);
    expect(death).toBeGreaterThan(0);
    expect(crowd.ammo[death]).toBe(0);
    expect(death).toBeLessThan(windows[0]![0]);
    for (const [first, last] of windows) expect(crowd.shot.slice(first, last + 1).every((w) => w === 0)).toBe(true);
  }, 120_000);

  // The dry-arena case (origin R24, at the user's request: drops, the slow refill, a fist): a stream outside
  // tests/replays on levels/stress-arena.txt. Its first 900 ticks are the stress replay's with immortal mode toggled
  // on with the first, so its creatures die there as in the replay, all before the window, and leave their drops, and
  // its player, standing still, lives; then the rifle held to 0; then 600-tick loops of the fist striking and the
  // rifle firing the refill's rounds. 7,690 ticks, never wrapping within warm-up and window (one tick a typeset at
  // 60). No creature lives and the player never walks in its window: chasing, separation, a creature's claim and the
  // player's walk allocate today (the test level's dry run, looped, shows it), so the case keeps to the new paths.
  it('the dry-arena case: a stream outside tests/replays on the stress arena, its creatures dead before the measured window and their drops on the floor, its player still and immortal, striking with the fist and firing the refill’s rounds in every loop of the window', () => {
    const c = CASES.find((x) => x.replay === 'dry-arena')!;
    expect(c).toMatchObject({ tier: 60, layouts: [], file: 'tests/fixtures/alloc/dry-arena.replay.txt' });
    const path = fileURLToPath(new URL(`../../${c.file}`, import.meta.url));
    const rp = parseReplay(readFileSync(path, 'utf8'));
    if (!rp.ok) throw new Error(rp.reason);
    expect(rp.replay.header.level).toBe('stress-arena');
    const stress = parseReplay(readFileSync(join(REPLAYS, 'stress-arena.replay.txt'), 'utf8'));
    if (!stress.ok) throw new Error(stress.reason);
    const intents = expandReplay(rp.replay);
    expect(intents.length).toBe(7690);
    expect(intents.length).toBeGreaterThanOrEqual(WARMUP_FRAMES + MEASURED_FRAMES);
    // The stress replay's ticks, immortal mode toggled on with the first.
    const own = expandReplay(stress.replay);
    expect(intents.slice(0, own.length)).toEqual(own.map((x, k) => ({ ...x, toggleImmortal: k === 0 ? 1 : 0 })));
    const lv = parseLevel(readFileSync(fileURLToPath(new URL('../../levels/stress-arena.txt', import.meta.url)), 'utf8'));
    if (!lv.ok) throw new Error(lv.reason);
    const sim = createSim(lv.level, rp.replay.header.seed);
    const a = sim.act;
    const window = { strikes: 0, refills: 0, shots: 0, swaps: 0, lowered: 0 };
    let weapon = a.weapon;
    let x = 0;
    let y = 0;
    for (let t = 1; t <= intents.length; t++) {
      const ammo = a.ammo;
      stepSim(sim, intents[t - 1]!);
      expect(a.immortal, `tick ${t}`).toBe(1);
      const inWindow = t > WARMUP_FRAMES && t <= WARMUP_FRAMES + MEASURED_FRAMES;
      if (t === WARMUP_FRAMES) {
        // Every creature dead, every drop on the floor, from before the window to its end.
        expect([...a.cState].every((st) => st === CreatureState.dead)).toBe(true);
        expect([...a.cDrop].every((d) => d === 0)).toBe(true);
        [x, y] = [sim.player.body.x, sim.player.body.y];
      }
      if (!inWindow) {
        weapon = a.weapon;
        continue;
      }
      expect([[...a.cDrop].every((d) => d === 0), sim.player.body.x, sim.player.body.y], `tick ${t}: the drops on the floor, the player still`).toEqual([true, x, y]);
      if (a.weapon === 3 && a.struck === 1 && a.fireCooldown === FIST_PERIOD_TICKS) window.strikes++;
      // Every round in the window is the refill's: ammo rises only by REFILL_AMMO, from 0, and only the rifle fires.
      if (a.ammo > ammo) {
        expect([t, ammo, a.ammo]).toEqual([t, 0, REFILL_AMMO]);
        window.refills++;
      }
      if (a.shotWeapon !== 0) {
        expect(a.shotWeapon, `tick ${t}`).toBe(1);
        window.shots++;
      }
      if (a.weapon !== weapon) window.swaps++;
      if (a.weapon === 3 && a.struck === 0 && a.fireCooldown > 0) window.lowered++;
      weapon = a.weapon;
    }
    // 3,000 measured ticks hold 5 whole loops of 600: 6 strikes each, and a refill or two.
    expect(window.strikes).toBeGreaterThanOrEqual(5 * 6);
    expect(window.refills).toBeGreaterThanOrEqual(8);
    expect(window.shots).toBeGreaterThanOrEqual((window.refills - 1) * REFILL_AMMO);
    expect(window.shots).toBeLessThanOrEqual((window.refills + 1) * REFILL_AMMO);
    expect(window.swaps).toBeGreaterThanOrEqual(2 * 5);
    expect(window.lowered, 'the fist lowered after a rifle shot').toBeGreaterThan(0);
  });

  // The walk-route-mixed case (TickIntent.strafe is an amount, a multiple of 1/8 of a walk, at the user's request: the
  // keyboard's slow strafe, KEY_STRAFE_SLOW, is a fraction of one): walk-route with every other strafe tick at half a
  // walk, so one stream's intents hold whole and half strafes, small integers and doubles, which Session.step's intent
  // check reads on every tick, at the 30 Hz tier (two ticks a typeset). Looped, its player dies in the warm-up, as
  // walk-route's does, so the window checks the strafes on a dead player: a walking player allocates today (the
  // player's walk, moveBody), so no case's window walks.
  it('the walk-route-mixed case: walk-route with every other strafe tick at half a walk, written intent=v4, at the 30 Hz tier; its window checks whole and half strafes on every loop', () => {
    const c = CASES.find((x) => x.replay === 'walk-route-mixed');
    expect(c).toMatchObject({ tier: 30, layouts: [], file: 'tests/fixtures/alloc/walk-route-mixed.replay.txt' });
    const text = readFileSync(fileURLToPath(new URL(`../../${c?.file ?? ''}`, import.meta.url)), 'utf8');
    expect(text.split('\n')[0]).toMatch(/^#replay format=v1 intent=v4 /);
    const mixed = parseReplay(text);
    const walk = parseReplay(readFileSync(join(REPLAYS, 'walk-route.replay.txt'), 'utf8'));
    if (!mixed.ok || !walk.ok) throw new Error('unreadable stream');
    expect(mixed.replay.header).toEqual(walk.replay.header);
    expect(mixed.replay.marks).toEqual(walk.replay.marks);
    // Derived from walk-route: its strafe ticks alternate whole and half, the first whole; every other field is walk-route's.
    let k = 0;
    const want = expandReplay(walk.replay).map((x) => (x.strafe === 0 ? x : { ...x, strafe: k++ % 2 === 1 ? x.strafe / 2 : x.strafe }));
    const intents = expandReplay(mixed.replay);
    expect(intents).toEqual(want);
    expect(k).toBe(12);
    expect([...new Set(intents.map((x) => x.strafe))].sort((a, b) => a - b)).toEqual([-1, -0.5, 0, 0.5, 1]);
    // The window, looped as runCase loops it: the intents checked there include both kinds on every loop.
    const [first, last] = windowOf(30);
    const seen = { whole: 0, half: 0 };
    for (let t = first; t <= last; t++) {
      const s = intents[(t - 1) % intents.length]?.strafe ?? 0;
      if (s !== 0) seen[Number.isInteger(s) ? 'whole' : 'half']++;
    }
    const loops = Math.floor((last - first + 1) / intents.length);
    expect(seen.whole).toBeGreaterThanOrEqual(6 * loops);
    expect(seen.half).toBeGreaterThanOrEqual(6 * loops);
    // And the player: dead before the window, as in walk-route looped.
    const lv = parseLevel(readFileSync(fileURLToPath(new URL('../../levels/typesetter-test.txt', import.meta.url)), 'utf8'));
    if (!lv.ok) throw new Error(lv.reason);
    const sim = createSim(lv.level, mixed.replay.header.seed);
    let death = -1;
    for (let t = 1; t <= last && death < 0; t++) {
      stepSim(sim, intents[(t - 1) % intents.length]!);
      if (sim.act.health <= 0) death = t;
    }
    expect(death).toBeGreaterThan(0);
    expect(death).toBeLessThan(first);
  });

  // The key-doors case (origin R7, at the user's request: the doors drawn; tools/bots/key-doors.ts): the committed
  // replay at 60, looped as runCase loops it (one sim, intents[i % length]). Its first pass, immortal, draws the doors
  // (the three locked doors framed, key 2 taken, the `?` door opening to stay open), all in the warm-up. The
  // stream toggles immortal mode once, on its first tick, so its second pass's first tick turns the mode off, and its
  // player dies in that pass, before the window, whose dead player's view shows no door, as no case's window does.
  // So the case holds the door pass on every typeset of the window with nothing to draw, and its warm-up the frames
  // that draw the doors. Alone it passes, and with 256 B of garbage injected per typeset it fails (the control).
  it('the key-doors case: the committed replay at 60; its first pass draws the doors in the warm-up, its second turns immortal mode off on its first tick, and its player dies there, before the measured window', () => {
    const c = CASES.find((x) => x.replay === 'key-doors')!;
    expect(c).toMatchObject({ tier: 60, layouts: [] });
    expect(c.file).toBeUndefined();
    const rp = parseReplay(readFileSync(join(REPLAYS, 'key-doors.replay.txt'), 'utf8'));
    if (!rp.ok) throw new Error(rp.reason);
    const intents = expandReplay(rp.replay);
    expect(intents.length).toBe(1701);
    // The stream toggles the mode on its first tick only.
    expect(intents.flatMap((x, t) => (x.toggleImmortal === 1 ? [t + 1] : []))).toEqual([1]);
    const lv = parseLevel(readFileSync(fileURLToPath(new URL('../../levels/typesetter-test.txt', import.meta.url)), 'utf8'));
    if (!lv.ok) throw new Error(lv.reason);
    const [first, last] = windowOf(60);
    const sim = createSim(lv.level, rp.replay.header.seed);
    let mortal = -1;
    let death = -1;
    for (let t = 1; t <= last && death < 0; t++) {
      stepSim(sim, intents[(t - 1) % intents.length]!);
      if (t === 1) expect(sim.act.immortal).toBe(1);
      if (mortal < 0 && sim.act.immortal === 0) mortal = t;
      if (sim.act.health <= 0) death = t;
    }
    expect(mortal).toBe(intents.length + 1);
    expect(death).toBe(2181);
    expect(death).toBeLessThan(first);
  });

  it('the key-doors case alone passes: zero minor GC, heap growth within the limit; with 256 B of garbage per typeset it fails (exit 1)', () => {
    const one = ['--expose-gc', ALLOC, '--replay', join(REPLAYS, 'key-doors.replay.txt'), '--tier', '60', '--frames', '1000', '--json'];
    const r = exec(one);
    const v = JSON.parse(r.out);
    expect(v.cases[0]).toMatchObject({ replay: 'key-doors', tier: 60, minorGc: 0, pass: true });
    expect(v.cases[0].heapGrowth).toBeLessThanOrEqual(HEAP_GROWTH_LIMIT);
    expect(r.code).toBe(0);
    const bad = exec([...one, '--inject-bytes', '256']);
    const b = JSON.parse(bad.out);
    expect(b.pass).toBe(false);
    expect(b.cases[0].heapGrowth > HEAP_GROWTH_LIMIT || b.cases[0].minorGc > 0).toBe(true);
    expect(bad.code).toBe(1);
  }, 120_000);

  it('rejects a bad tier (exit 2)', () => {
    expect(exec(['--expose-gc', ALLOC, '--tier', '75', '--json']).code).toBe(2);
  });
});

// The creature art's case (R4; plan: "Performance"): the committed replays' measured windows hold no creature at every
// size, and no hit, so tools/alloc-typeset.ts drives the typesetter directly with alloc-check's own measurement
// (measureAlloc: its warm-up, its gc observer and both criteria), the hit cues (R9) on a scripted HurtView.
describe('tools/alloc-typeset.ts', () => {
  it('refuses to run without --expose-gc (exit 2, JSON error)', () => {
    const r = exec([ALLOC_TYPESET, '--json']);
    expect(r.code).toBe(2);
    expect(JSON.parse(r.out)).toMatchObject({ ok: false, reason: expect.stringContaining('--expose-gc') });
  });

  const CASE = ['--expose-gc', ALLOC_TYPESET, '--json'];

  it('passes on a creature walking from 12 cells to 0.7 and back at pixel4a-portrait, drawn at every size and in both walk frames through the size epochs, and with the hit cues of a scripted HurtView (its tint, a hit warning, a dying row): zero minor GC, heap growth within the limit', () => {
    const r = exec(CASE);
    const v = JSON.parse(r.out);
    expect(v).toMatchObject({ ok: true, layout: 'pixel4a-portrait', warmup: WARMUP_FRAMES, typesets: 20_000, limit: HEAP_GROWTH_LIMIT, minorGc: 0, pass: true });
    expect(v.heapGrowth).toBeLessThanOrEqual(HEAP_GROWTH_LIMIT);
    // The measured typesets drew the letter alone and every slot (sizes 0..6), both walk frames, and sizes changed on epochs.
    expect(v.sizes).toHaveLength(7);
    for (const [size, n] of (v.sizes as number[]).entries()) expect(n, `size ${size}`).toBeGreaterThan(0);
    expect(v.walk[0]).toBeGreaterThan(0);
    expect(v.walk[1]).toBeGreaterThan(0);
    expect(v.sizeChanges).toBeGreaterThanOrEqual(100);
    // The hit cues were drawn in the measured typesets (R9): the walker in the tint, its warning's letter in a hit
    // warning's ink, and the dying row, each on about the share of the cycle the script gives it.
    expect(v.cues.tinted).toBeGreaterThan(20_000 / 4);
    expect(v.cues.hitWarning).toBeGreaterThan(20_000 / 8);
    expect(v.cues.dying).toBeGreaterThan(20_000 / 4);
    expect(r.code).toBe(0);
  }, 120_000);

  it('negative control: the same case with 256 B of garbage per typeset fails (exit 1), on either criterion', () => {
    const r = exec([...CASE, '--inject-bytes', '256']);
    const v = JSON.parse(r.out);
    expect(v.pass).toBe(false);
    expect(v.heapGrowth > HEAP_GROWTH_LIMIT || v.minorGc > 0).toBe(true);
    expect(r.code).toBe(1);
  }, 120_000);

  it('measures with alloc-check’s measurement, not a copy of it', () => {
    const src = readFileSync(ALLOC_TYPESET, 'utf8');
    expect(src).toContain("from './alloc-check.ts'");
    expect(src).toContain('measureAlloc(');
    expect(src).not.toContain('PerformanceObserver');
    expect(readFileSync(ALLOC, 'utf8')).toContain('export async function measureAlloc(');
  });
});
