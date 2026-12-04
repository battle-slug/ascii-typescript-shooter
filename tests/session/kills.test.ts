// The kill count (origin R24, at the user's request: "Add a counter of
// monsters killed"). Every death is the player's kill
// (tests/sim/only-the-player-kills.test.ts), so the count is the creatures in
// state dead in the encoded sim state. Session.kills counts them on demand,
// with no state of its own: every restore restores it, and nothing within a
// session resets it (a death keeps it). It allocates nothing, so the page can
// read it on every upload, as it reads immortal and hurtBorder, and a Session
// without the dev formats (the production page's) serves it the same.
// state().player carries it for agents, with refill (the refill count,
// sim/actors.ts stepRefill) and shot (this tick's shot: 0 none, 1 the rifle,
// 2 the launcher, 4 the bomb's throw).

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/core/dev-formats.ts';
import { expandReplay } from '../../src/core/replay/format.ts';
import { sessionForReplay } from '../../src/core/replay/run.ts';
import { createSession as createBareSession, type Session } from '../../src/core/session.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { PLAYER_START_AMMO, REFILL_AMMO, REFILL_TICKS, RIFLE_AMMO, RIFLE_PERIOD_TICKS } from '../../src/core/tuning.ts';
import { level, replay, REPLAY_NAMES, REPLAY_TIMEOUT_MS } from '../determinism/shared.ts';

/** The creatures dead in state(): what Session.kills must count. */
const deadIn = (s: Session): number => s.state().actors.filter((x) => x.state === 'dead').length;
const open = (name: string): Session => {
  const rp = replay(name);
  return sessionForReplay(rp, level(rp.header.level), { name });
};

/**
 * Each committed replay's kills: its kill ticks, in order, a tick once per kill on it (the rifle's, but the dry run's
 * first two, a shell's and the fist's, and bomb-throw's, two to each burst).
 */
const KILLS: Readonly<Record<string, readonly number[]>> = {
  'bomb-throw': [41, 41, 279, 279],
  'crowd-alert': [32, 56, 121, 497],
  'dry-run': [39, 600, 650, 993],
  'stress-arena': [31, 61, 97, 121, 157, 181, 205, 241, 289, 319, 355, 403],
  'weapon-switch': [46],
};

describe('Session.kills is the creatures in state dead', () => {
  it.each(REPLAY_NAMES)('%s: on every tick, tick 0 included, the dead count in state(), and state().player.kills; it rises on each kill tick by the kills of that tick, and never falls', { timeout: REPLAY_TIMEOUT_MS }, (name) => {
    const s = open(name);
    const rises: number[] = [];
    let last = 0;
    const check = (): void => {
      const d = deadIn(s);
      expect([s.tick, s.kills, s.state().player.kills]).toEqual([s.tick, d, d]);
      for (let k = last; k < d; k++) rises.push(s.tick);
      expect(d).toBeGreaterThanOrEqual(last);
      last = d;
    };
    check();
    for (const x of expandReplay(replay(name))) {
      s.step(x, { render: 'none' });
      check();
    }
    expect(rises).toEqual(KILLS[name] ?? []);
  });

  it('after a restore: a fresh session restored at each kill tick, the tick before it and every 100th tick holds the count of its snapshot; restored to an earlier one, the count goes back', { timeout: REPLAY_TIMEOUT_MS }, () => {
    const stream = expandReplay(replay('crowd-alert'));
    const at = new Set([...KILLS['crowd-alert']!.flatMap((t) => [t - 1, t]), ...Array.from({ length: 11 }, (_, k) => 100 * k)]);
    const s = open('crowd-alert');
    const snaps = new Map<number, { bytes: Uint8Array; kills: number }>();
    if (at.has(0)) snaps.set(0, { bytes: s.snapshot(), kills: s.kills });
    for (const x of stream) {
      s.step(x, { render: 'none' });
      if (at.has(s.tick)) snaps.set(s.tick, { bytes: s.snapshot(), kills: deadIn(s) });
    }
    expect(snaps.size).toBe(at.size);
    for (const [tick, { bytes, kills }] of snaps) {
      const twin = open('crowd-alert');
      twin.restore(bytes);
      expect([twin.tick, twin.kills, deadIn(twin)], `restored at ${tick}`).toEqual([tick, kills, kills]);
    }
    expect(s.kills).toBe(KILLS['crowd-alert']!.length);
    s.restore(snaps.get(100)!.bytes);
    expect(s.kills).toBe(KILLS['crowd-alert']!.filter((t) => t <= 100).length);
    s.restore(snaps.get(0)!.bytes);
    expect(s.kills).toBe(0);
  });

  it('nothing resets it within a session: weapon-switch’s kill stays counted after the player, left idle, dies', { timeout: REPLAY_TIMEOUT_MS }, () => {
    const s = open('weapon-switch');
    s.step(expandReplay(replay('weapon-switch')), { render: 'none' });
    expect(s.kills).toBe(1);
    let t = 0;
    while (s.state().player.alive && t++ < 3000) s.step(IDLE_INTENT, { render: 'none' });
    expect(s.state().player.alive).toBe(false);
    s.step(Array.from({ length: 600 }, () => IDLE_INTENT), { render: 'none' });
    expect([s.kills, deadIn(s)]).toEqual([1, 1]);
  });

  it('a Session without the dev formats, the production page’s kind, counts the same on every tick', { timeout: REPLAY_TIMEOUT_MS }, () => {
    const rp = replay('stress-arena');
    const bare = createBareSession({ level: level(rp.header.level), seed: rp.header.seed, layout: rp.header.layout });
    const dev = open('stress-arena');
    expect(bare.kills).toBe(0);
    for (const x of expandReplay(rp)) {
      bare.step(x, { render: 'none' });
      dev.step(x, { render: 'none' });
      expect(bare.kills, `tick ${bare.tick}`).toBe(dev.kills);
    }
    expect(bare.kills).toBe(KILLS['stress-arena']!.length);
  });
});

describe('state().player: kills, refill and shot', () => {
  it('shot is this tick’s shot: 1 on each of the rifle’s ticks, 2 on the launcher’s, 0 on every other (weapon-switch)', { timeout: REPLAY_TIMEOUT_MS }, () => {
    const s = open('weapon-switch');
    const shots: [number, number][] = [];
    expect(s.state().player.shot).toBe(0);
    for (const x of expandReplay(replay('weapon-switch'))) {
      s.step(x, { render: 'none' });
      const p = s.state().player;
      if (p.shot !== 0) shots.push([s.tick, p.shot]);
    }
    // The rifle on 28, 34, 40, 46, 52 and 139; the launcher on 59 and 99 (tests/determinism/replays.shared.test.ts).
    expect(shots).toEqual([
      [28, 1],
      [34, 1],
      [40, 1],
      [46, 1],
      [52, 1],
      [59, 2],
      [99, 2],
      [139, 1],
    ]);
  });

  it('refill is the refill count: 0 with rounds, 1 on the tick they run out, up to REFILL_TICKS on the tick before REFILL_AMMO rounds land', { timeout: REPLAY_TIMEOUT_MS }, () => {
    // The shipped level, fire held from tick 2 (tick 1 toggles immortal mode): the start's rounds run out on dry.
    const s = createSession({ level: level('typesetter-test'), seed: 42, layout: 'pixel4a-portrait' });
    const at = (k: number): TickIntent => (k === 0 ? { ...IDLE_INTENT, toggleImmortal: 1 } : { ...IDLE_INTENT, fire: 1 });
    const dry = 2 + (PLAYER_START_AMMO / RIFLE_AMMO - 1) * RIFLE_PERIOD_TICKS;
    const seen: [number, number, number][] = [];
    for (let k = 0; k < dry + REFILL_TICKS + 1; k++) {
      s.step(at(k), { render: 'none' });
      const p = s.state().player;
      seen.push([s.tick, p.ammo, p.refill]);
    }
    expect(seen.map(([t, , r]) => [t, r])).toEqual(seen.map(([t]) => [t, t < dry ? 0 : t < dry + REFILL_TICKS ? t - dry + 1 : 0]));
    expect(seen[dry + REFILL_TICKS - 1]).toEqual([dry + REFILL_TICKS, REFILL_AMMO, 0]);
  });
});

describe('Session.kills allocates nothing', () => {
  const READS = fileURLToPath(new URL('./kills-reads.ts', import.meta.url));
  const measure = (control: boolean): { reads: number; counted: number; kills: number; minorGc: number; heapGrowth: number; baseline: number } =>
    JSON.parse(execFileSync(process.execPath, ['--expose-gc', READS, ...(control ? ['--control'] : [])], { encoding: 'utf8' }));

  it('10,000 reads in their own process, with crowd-alert’s 3 kills by tick 130: no minor GC, and the heap flat (under 1 KB over the measurement’s own cost)', () => {
    const r = measure(false);
    expect([r.reads, r.kills, r.counted]).toEqual([10_000, 3, 30_000]);
    expect(r.minorGc).toBe(0);
    expect(r.heapGrowth - r.baseline).toBeLessThan(1024);
  }, 60_000);

  it('the control: a fresh object kept per read is caught (a minor GC, or 1 KB or more over the measurement’s own cost)', () => {
    const r = measure(true);
    expect(r.counted).toBe(30_000);
    expect(r.minorGc > 0 || r.heapGrowth - r.baseline >= 1024).toBe(true);
  }, 60_000);
});
