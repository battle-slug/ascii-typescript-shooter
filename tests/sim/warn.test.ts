// The hitscan warning lifecycle (task 1.5; plan: "Actor channel", Hitscan
// warning lifecycle; origin R6). Written before sim/warn.ts. The unit half
// drives sim/warn.ts with synthetic line-of-sight bits, so the in-tick order
// can be pinned exactly; the integration half drives stepSim.
//
// Every tuning value is used by name: WARN_TICKS, WARN_MAX, REWARN_COOLDOWN,
// GUNNER_COOLDOWN_TICKS, GUNNER_DAMAGE.

import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/core/dev-formats.ts';
import { AlertState } from '../../src/core/render/contracts.ts';
import { CreatureState } from '../../src/core/sim/actors.ts';
import { IDLE_INTENT, type TickIntent } from '../../src/core/sim/input.ts';
import { createSim, decodeSimInto, encodeSim, stepSim, warnByteRange, type Sim } from '../../src/core/sim/state.ts';
import { createWarnState, leaveQueue, requestWarn, resolveWarnings, Warn, type WarnState } from '../../src/core/sim/warn.ts';
import { createLockstepClock } from '../../src/core/session.ts';
import { GUNNER_COOLDOWN_TICKS, GUNNER_DAMAGE, PLAYER_MAX_HEALTH, REWARN_COOLDOWN, WARN_MAX, WARN_TICKS } from '../../src/core/tuning.ts';
import { level } from '../render/scene.ts';

const intent = (o: Partial<TickIntent>): TickIntent => ({ ...IDLE_INTENT, ...o });

/** One resolve with these line-of-sight bits and dead bits (1 per creature). */
function tickW(w: WarnState, sees: readonly number[], dead: readonly number[] = []): readonly number[] {
  const s = Uint8Array.from(sees);
  const d = Uint8Array.from({ length: w.n }, (_, i) => dead[i] ?? 0);
  resolveWarnings(w, s, d);
  return [...w.fired.subarray(0, w.nFired)];
}

const warning = (w: WarnState): number[] => [...Array(w.n).keys()].filter((i) => w.state[i] === Warn.warning);
const queued = (w: WarnState): number[] => [...w.queue.subarray(0, w.qLen)];

describe('sim/warn.ts: the lifecycle, unit', () => {
  it('a granted warning fires exactly WARN_TICKS resolves after its grant, and only then', () => {
    const w = createWarnState(1);
    requestWarn(w, 0);
    expect(tickW(w, [1])).toEqual([]);
    expect(warning(w)).toEqual([0]);
    expect(w.count[0]).toBe(0);
    for (let t = 1; t < WARN_TICKS; t++) {
      expect(tickW(w, [1]), `resolve ${t}`).toEqual([]);
      expect(w.count[0]).toBe(t);
    }
    expect(tickW(w, [1])).toEqual([0]);
    expect(warning(w)).toEqual([]);
    expect(w.state[0]).toBe(Warn.none);
  });

  it('at most WARN_MAX warnings at once; the rest wait in a FIFO in request order and are granted as slots free', () => {
    const n = WARN_MAX + 3;
    const w = createWarnState(n);
    const order = [4, 1, 5, 0, 3, 2].slice(0, n);
    for (const i of order) requestWarn(w, i);
    const all = Array(n).fill(1);
    tickW(w, all);
    expect(warning(w).sort()).toEqual(order.slice(0, WARN_MAX).sort());
    expect(queued(w)).toEqual(order.slice(WARN_MAX));
    const granted: number[] = [];
    const firedAt = new Map<number, number>();
    for (let t = 1; t <= 3 * WARN_TICKS; t++) {
      const before = new Set(warning(w));
      for (const i of tickW(w, all)) firedAt.set(i, t);
      expect(warning(w).length).toBeLessThanOrEqual(WARN_MAX);
      granted.push(...warning(w).filter((i) => !before.has(i)).sort((x, y) => w.id[x]! - w.id[y]!));
    }
    // The queue drained in FIFO order, into the slots the first batch freed on the tick it fired.
    expect(granted).toEqual(order.slice(WARN_MAX));
    for (const i of order.slice(0, WARN_MAX)) expect(firedAt.get(i)).toBe(WARN_TICKS);
    for (const i of order.slice(WARN_MAX)) expect(firedAt.get(i)).toBe(2 * WARN_TICKS);
  });

  it('in-tick order: a cancel or a shot frees its slot before the FIFO head is granted, on the same resolve', () => {
    const w = createWarnState(WARN_MAX + 1);
    for (let i = 0; i <= WARN_MAX; i++) requestWarn(w, i);
    const sees = Array(WARN_MAX + 1).fill(1);
    tickW(w, sees);
    expect(queued(w)).toEqual([WARN_MAX]);
    sees[0] = 0; // creature 0 loses line of sight
    tickW(w, sees);
    expect(w.state[0]).toBe(Warn.none);
    expect(w.state[WARN_MAX]).toBe(Warn.warning);
    expect(w.count[WARN_MAX]).toBe(0);
  });

  it('losing line of sight or dying cancels: no shot, ever, even on the firing resolve', () => {
    for (const how of ['los', 'dead'] as const) {
      const w = createWarnState(1);
      requestWarn(w, 0);
      tickW(w, [1]);
      for (let t = 1; t < WARN_TICKS; t++) tickW(w, [1]);
      // The resolve that would fire: the attacker died this tick, or lost sight.
      const fired = how === 'los' ? tickW(w, [0]) : tickW(w, [1], [1]);
      expect(fired, how).toEqual([]);
      expect(w.state[0], how).toBe(Warn.none);
    }
  });

  it('a cancelled attacker may not request again for REWARN_COOLDOWN resolves; then it re-enters at the FIFO tail', () => {
    const n = WARN_MAX + 2;
    const w = createWarnState(n);
    for (let i = 0; i < WARN_MAX; i++) requestWarn(w, i);
    const sees = Array(n).fill(1);
    tickW(w, sees);
    sees[0] = 0;
    tickW(w, sees); // 0 cancelled: its slot frees
    sees[0] = 1;
    for (let t = 0; t < REWARN_COOLDOWN; t++) {
      expect(requestWarn(w, 0), `resolve ${t} after the cancel`).toBe(false);
      if (t === 0) expect(requestWarn(w, WARN_MAX)).toBe(true); // a newcomer queues meanwhile (and takes the free slot)
      if (t === 1) expect(requestWarn(w, WARN_MAX + 1)).toBe(true);
      tickW(w, sees);
    }
    expect(requestWarn(w, 0)).toBe(true);
    expect(queued(w).at(-1)).toBe(0);
  });

  it('requests are idempotent; leaveQueue removes a queued creature and keeps the order of the rest', () => {
    const w = createWarnState(5);
    for (const i of [3, 1, 4, 1, 3]) requestWarn(w, i);
    expect(queued(w)).toEqual([3, 1, 4]);
    leaveQueue(w, 1);
    expect(queued(w)).toEqual([3, 4]);
    expect(w.state[1]).toBe(Warn.none);
  });

  it('warning ids are unique and increasing, one per grant', () => {
    const w = createWarnState(2);
    requestWarn(w, 0);
    requestWarn(w, 1);
    tickW(w, [1, 1]);
    expect(w.id[1]).toBeGreaterThan(w.id[0]!);
    expect(w.id[0]).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Through stepSim

const wall = '#'.repeat(14);
/** An open room, 12 by 5 cells inside, with these things. */
const room = (things: string[]) => level({ plan: [wall, ...Array.from({ length: 5 }, () => `#${'.'.repeat(12)}#`), wall], things });
const run = (s: Sim, n: number, i: TickIntent = IDLE_INTENT): void => {
  for (let t = 0; t < n; t++) stepSim(s, i);
};
const warnFlags = (s: Sim): number[] => [...s.actors.warn.subarray(0, s.actors.count)];

describe('warnings in the sim', () => {
  it('a gunner in sight warns on the tick it attacks; WARN_TICKS ticks later its shot lands, and the hit is recorded', () => {
    const s = createSim(room(['player 1.5 3.5 0', 'gunner 8.5 3.5 180']), 1);
    const on: number[] = [];
    let hitAt = -1;
    for (let t = 0; t < WARN_TICKS + 5; t++) {
      stepSim(s, IDLE_INTENT);
      if (s.actors.warn[0] === 1) on.push(s.tick);
      if (s.act.hitN > 0) {
        expect(hitAt).toBe(-1);
        hitAt = s.tick;
        expect([...s.act.hitBy.subarray(0, s.act.hitN)]).toEqual([s.act.cId[0]]);
      }
    }
    expect(on[0]).toBe(1);
    expect(on).toEqual(Array.from({ length: WARN_TICKS }, (_, k) => 1 + k));
    expect(hitAt).toBe(1 + WARN_TICKS);
    expect(s.act.health).toBe(PLAYER_MAX_HEALTH - GUNNER_DAMAGE);
    expect(s.actors.alert[0]).toBe(AlertState.alerted);
  });

  it(`with WARN_MAX + 2 gunners in sight, at most WARN_MAX warn at once, and every hit had its warning`, () => {
    const things = ['player 1.5 3.5 0'];
    for (let k = 0; k < WARN_MAX + 2; k++) things.push(`gunner ${7.5 + (k % 3)} ${1.5 + k} 180`);
    const s = createSim(room(things), 1);
    s.act.health = 100000;
    const runOf = new Map<number, number>();
    let hits = 0;
    for (let t = 0; t < 4 * (WARN_TICKS + GUNNER_COOLDOWN_TICKS); t++) {
      stepSim(s, IDLE_INTENT);
      for (let h = 0; h < s.act.hitN; h++) {
        expect(runOf.get(s.act.hitBy[h]!) ?? 0, `tick ${s.tick}`).toBe(WARN_TICKS);
        hits++;
      }
      const flags = warnFlags(s);
      expect(flags.filter((f) => f === 1).length, `tick ${s.tick}`).toBeLessThanOrEqual(WARN_MAX);
      for (let k = 0; k < s.actors.count; k++) {
        const id = s.actors.entity[k]!;
        runOf.set(id, flags[k] === 1 ? (runOf.get(id) ?? 0) + 1 : 0);
      }
    }
    expect(hits).toBeGreaterThanOrEqual(2 * (WARN_MAX + 2));
  });

  it('a kill on the warning’s last tick cancels the shot', () => {
    // Fire on the tick before the shot would land: the rifle kills a 1-health gunner in step 1.
    const s = createSim(room(['player 1.5 3.5 0', 'gunner 8.5 3.5 180']), 1);
    run(s, WARN_TICKS);
    expect(s.actors.warn[0]).toBe(1);
    s.act.cHealth[0] = 1;
    stepSim(s, intent({ fire: 1 }));
    expect(s.act.cState[0]).toBe(CreatureState.dead);
    expect(s.act.hitN).toBe(0);
    expect(s.act.health).toBe(PLAYER_MAX_HEALTH);
    expect(s.act.warn.state[0]).toBe(Warn.none);
  });

  it('breaking line of sight reverts the cell on that tick and fires nothing; no new warning for REWARN_COOLDOWN ticks', () => {
    // A doorway at x = 1: the player steps south out of the gunner's row, then back.
    const lv = level({ plan: ['#########', '#.......#', '#.#######', '#.......#', '#########'], things: ['player 1.5 1.5 90', 'gunner 7.5 1.5 180'] });
    const s = createSim(lv, 1);
    stepSim(s, IDLE_INTENT);
    expect(s.actors.warn[0]).toBe(1);
    let cancelled = -1;
    for (let t = 0; t < WARN_TICKS && cancelled < 0; t++) {
      stepSim(s, intent({ move: 1 }));
      if (s.actors.warn[0] === 0) cancelled = s.tick;
    }
    expect(cancelled).toBeGreaterThan(1);
    expect(s.act.hitN).toBe(0);
    // Walk straight back into sight: still no warning until the cooldown has run.
    const back: number[] = [];
    for (let t = 0; t < REWARN_COOLDOWN + 40; t++) {
      stepSim(s, intent({ move: s.player.body.y > 1.5 ? -1 : 0 }));
      if (s.actors.warn[0] === 1) back.push(s.tick);
    }
    expect(back.length).toBeGreaterThan(0);
    expect(back[0]! - cancelled).toBeGreaterThan(REWARN_COOLDOWN);
  });

  it('the warning state round-trips through the snapshot, mid-warning and with a queue', () => {
    const things = ['player 1.5 3.5 0'];
    for (let k = 0; k < WARN_MAX + 1; k++) things.push(`gunner 8.5 ${1.5 + k} 180`);
    const lv = room(things);
    const a = createSim(lv, 7);
    run(a, 5);
    expect(a.act.warn.qLen).toBe(1);
    const bytes = encodeSim(a);
    const b = createSim(lv, 7);
    expect(decodeSimInto(b, bytes)).toEqual({ ok: true });
    expect(encodeSim(b)).toEqual(bytes);
    for (let t = 0; t < 60; t++) {
      stepSim(a, IDLE_INTENT);
      stepSim(b, IDLE_INTENT);
      expect(encodeSim(b)).toEqual(encodeSim(a));
    }
  });

  it('a queued gunner that dies leaves the FIFO: it is never granted a slot, and the snapshot round-trips on every tick', () => {
    // WARN_MAX gunners take the slots; the last one, in the aim line, waits in the queue.
    const things = ['player 1.5 3.5 0', 'gunner 8.5 1.5 180', 'gunner 8.5 2.5 180', 'gunner 8.5 4.5 180'];
    for (let k = 3; k < WARN_MAX; k++) things.push(`gunner 10.5 ${1.5 + k - 3} 180`);
    things.push('gunner 8.5 3.5 180');
    const lv = room(things);
    const s = createSim(lv, 7);
    run(s, 3);
    const q = WARN_MAX;
    expect(queued(s.act.warn)).toEqual([q]);
    s.act.cHealth[q] = 1;
    stepSim(s, intent({ fire: 1 }));
    expect(s.act.cState[q]).toBe(CreatureState.dead);
    const twin = createSim(lv, 7);
    for (let t = 0; t < 3 * (WARN_TICKS + REWARN_COOLDOWN); t++) {
      const w = s.act.warn;
      expect(w.state[q], `tick ${s.tick}`).toBe(Warn.none);
      expect(queued(w), `tick ${s.tick}`).not.toContain(q);
      expect([...w.slot], `tick ${s.tick}`).not.toContain(q);
      expect(decodeSimInto(twin, encodeSim(s)), `tick ${s.tick}`).toEqual({ ok: true });
      stepSim(s, IDLE_INTENT);
    }
  });

  it('resolveWarnings never grants a slot to a dead creature at the FIFO head; the live one behind it gets it on that resolve', () => {
    const w = createWarnState(WARN_MAX + 2);
    const all = Array.from({ length: w.n }, () => 1);
    for (let i = 0; i < w.n; i++) requestWarn(w, i);
    tickW(w, all);
    expect(queued(w)).toEqual([WARN_MAX, WARN_MAX + 1]);
    // The queue head dies, and slot 0's attacker loses sight: one slot frees.
    const sees = all.slice();
    sees[0] = 0;
    sees[WARN_MAX] = 0;
    const dead: number[] = [];
    dead[WARN_MAX] = 1;
    tickW(w, sees, dead);
    expect(w.slot[0]).toBe(WARN_MAX + 1);
    expect(w.state[WARN_MAX]).toBe(Warn.none);
    expect(queued(w)).toEqual([]);
  });

  it('a snapshot with a corrupt queue or slot is refused and changes nothing', () => {
    const things = ['player 1.5 3.5 0'];
    for (let k = 0; k < WARN_MAX + 1; k++) things.push(`gunner 8.5 ${1.5 + k} 180`);
    const lv = room(things);
    const a = createSim(lv, 7);
    run(a, 5);
    const good = encodeSim(a);
    const b = createSim(lv, 7);
    const before = encodeSim(b);
    // Flip every byte of the warning block in turn: each either decodes or is refused, leaving b untouched.
    const [at, len] = warnByteRange(a);
    expect(len).toBeGreaterThan(0);
    let refused = 0;
    for (let o = at; o < at + len; o++) {
      const bad = good.slice();
      bad[o] = (bad[o]! ^ 0x5a) & 0xff;
      const r = decodeSimInto(b, bad);
      if (!r.ok) {
        refused++;
        expect(encodeSim(b), `byte ${o}`).toEqual(before);
      } else decodeSimInto(b, before);
    }
    expect(refused).toBeGreaterThan(0);
  });
});

describe('pause freezes the count', () => {
  it('a paused lockstep clock runs no ticks: the warning count and its shot wait', () => {
    const plan = [wall, ...Array.from({ length: 5 }, () => `#${'.'.repeat(12)}#`), wall];
    const digits = (d: string) => plan.map((r) => [...r].map((c) => (c === '#' ? '0' : d)).join(''));
    const text = ['#level format=v1 id=t', '[plan]', ...plan, '[floor]', ...digits('0'), '[ceil]', ...digits('8'), '[things]', 'player 1.5 3.5 0', 'gunner 8.5 3.5 180', ''].join('\n');
    const s = createSession({ level: text, seed: 1, layout: 'pixel4a-portrait' });
    const clock = createLockstepClock(s, () => IDLE_INTENT);
    clock.advance(5);
    const w0 = s.state().warnings;
    expect(w0).toHaveLength(1);
    clock.pause();
    expect(clock.advance(30)).toBe(0);
    expect(s.state().warnings).toEqual(w0);
    clock.resume();
    clock.advance(WARN_TICKS - w0[0]!.ticks - 1);
    expect(s.state().player.health).toBe(PLAYER_MAX_HEALTH);
    clock.advance(1);
    expect(s.state().player.health).toBe(PLAYER_MAX_HEALTH - GUNNER_DAMAGE);
    expect(s.state().hits).toEqual([w0[0]!.attacker]);
  });
});
