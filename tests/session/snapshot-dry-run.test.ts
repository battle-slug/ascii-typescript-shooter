// The dry run's snapshots (tools/bots/dry-run.ts; origin R24, at the user's
// request: the rifle taking over the launcher, the fist, a drop taken, the slow
// refill), as tests/session/snapshot.test.ts checks the other replays' (a file
// of its own, so vitest runs it beside that one): at every tick a twin
// restored from its snapshot draws the source's frame and reads its
// hurtBorder and the page's getters, Session.kills, Session.ammoState and
// immortal mode's Session.immortalHits and Session.wouldHealth, and run on a
// tick it is in the source's state, byte for byte, the refill count, the
// strike bit and the drop taken among the bytes; each record's control as
// there. Its own controls edit the snapshot's bytes: with the refill count
// zeroed, the twin reads another ammoState on dry ticks (and on no other); with
// the strike bit cleared, it draws another frame while the fist is in hand
// after a strike (and on no other tick); with a dead creature set alive, it
// counts one kill fewer; with immortal mode's ledger zeroed (the hit record's
// last 12 bytes, the snapshot's last), it reads other hits and health on every
// tick the source has kept hits (and on no other).

import { describe, expect, it } from 'vitest';
import { parseLevel } from '../../src/core/level/format.ts';
import { ACTOR_HEADER_BYTES, CREATURE_DROP_AT, CREATURE_STATE_AT, CreatureState } from '../../src/core/sim/actors.ts';
import { createSim, creatureByteOffset } from '../../src/core/sim/state.ts';
import { REFILL_TICKS } from '../../src/core/tuning.ts';
import { readLevel, readReplay, replayPath } from '../../tools/lib/files.ts';
import { BORDER_FRAMES, CUE_FRAMES, DRY, everyTick, intents, K, open, rerun, RING_FRAMES, STRIDE } from './snapshot-twins.ts';

/** As tests/session/snapshot.test.ts's: the every-tick cases take up to 82 s on a fast machine beside other suites, and a slower one (a Windows laptop) several times that. */
const EVERY_TICK_TIMEOUT_MS = 300_000;

/**
 * The dry run's twin restores with one fact edited in the snapshot's sim bytes, at every tick: the refill count and
 * the strike bit (the combat header's u16 @18, sim/actors.ts) and a creature's state (@36). Each edit leaves a state
 * the sim accepts.
 */
interface DryEdits {
  /** Ticks whose twin, restored with the refill count zeroed (the strike bit kept), read another ammoState. */
  readonly refill: number[];
  /** Ticks whose twin, restored with the strike bit cleared (the count kept), drew another frame. */
  readonly strike: number[];
  /** Ticks whose twin, restored with a dead creature whose drop lies untaken set alerted, read other kills. */
  readonly kill: number[];
  /** Ticks whose twin, restored with immortal mode's ledger zeroed, read another Session.immortalHits or Session.wouldHealth. */
  readonly ledger: number[];
  /** The source's ticks at 0 rounds, with the fist in hand and the strike bit set, with a creature dead, and with hits kept. */
  readonly dry: number[];
  readonly struck: number[];
  readonly dead: number[];
  readonly held: number[];
}

function dryEdits(): DryEdits {
  const { s, intents, replay } = open(DRY);
  const twin = open(DRY).s;
  const lv = parseLevel(readLevel(DRY.level));
  if (!lv.ok) throw new Error(lv.reason);
  const sim = createSim(lv.level, replay.header.seed);
  // The sim's bytes start after "GSES", the version and their length (12).
  const creature = (i: number): number => 12 + creatureByteOffset(sim, i);
  const combat = creature(0) - ACTOR_HEADER_BYTES + 18;
  const out: DryEdits = { refill: [], strike: [], kill: [], ledger: [], dry: [], struck: [], dead: [], held: [] };
  for (let t = 0; t < intents.length; t++) {
    s.step(intents[t]!, { render: 'every' });
    const p = s.state().player;
    const snap = s.snapshot();
    const u16 = new DataView(snap.buffer).getUint16(combat, true);
    if (p.ammo === 0) out.dry.push(t + 1);
    if (p.weapon === 3 && p.struck) out.struck.push(t + 1);
    if (s.immortalHits > 0) out.held.push(t + 1);
    const edited = (edit: (b: Uint8Array, v: DataView) => void): Uint8Array => {
      const b = snap.slice();
      edit(b, new DataView(b.buffer));
      return b;
    };
    twin.restore(edited((_, v) => v.setUint16(combat, u16 & ~0x1ff, true)));
    if (twin.ammoState !== s.ammoState) out.refill.push(t + 1);
    twin.restore(edited((_, v) => v.setUint16(combat, u16 & 0x1ff, true)));
    if (twin.frame('golden') !== s.frame('golden')) out.strike.push(t + 1);
    // The ledger is the hit record's last 12 bytes, and the hit record the snapshot's last section.
    twin.restore(edited((b) => b.fill(0, b.length - 12)));
    if (twin.immortalHits !== s.immortalHits || twin.wouldHealth !== s.wouldHealth) out.ledger.push(t + 1);
    const dead = Array.from({ length: sim.act.n }, (_, i) => i).filter((i) => snap[creature(i) + CREATURE_STATE_AT] === CreatureState.dead);
    if (dead.length > 0) out.dead.push(t + 1);
    const i = dead.find((k) => snap[creature(k) + CREATURE_DROP_AT] === 0);
    if (i === undefined) continue;
    twin.restore(edited((b) => (b[creature(i) + CREATURE_STATE_AT] = CreatureState.alerted)));
    if (twin.kills === s.kills - 1) out.kill.push(t + 1);
  }
  return out;
}

describe('dry-run: restore re-renders the uninterrupted frames, and the page’s getters, through the switch, the fist, the drop and the refill', () => {
  let cached: ReturnType<typeof everyTick> | undefined;
  const every = (): ReturnType<typeof everyTick> => (cached ??= everyTick(DRY));
  let editsCached: DryEdits | undefined;
  const edits = (): DryEdits => (editsCached ??= dryEdits());

  it('at every tick, the snapshot restored into a twin session gives the same frame, hurtBorder, Session.kills, Session.ammoState, Session.immortalHits and Session.wouldHealth, with actors in view', () => {
    expect(every().withActors).toBeGreaterThan(intents(DRY).length / 2);
    expect(every().differed, 'ticks whose restored frame or hurtBorder differed').toEqual([]);
    expect(every().getters, 'ticks whose restored kills, ammoState, immortalHits or wouldHealth differed').toEqual([]);
  }, EVERY_TICK_TIMEOUT_MS);

  it('at every tick, the twin restored the tick before runs on to the source’s frame and state, byte for byte (the refill count, the strike bit and the drop taken among them), its size list filled: every creature a frame draws has a latched size', () => {
    expect(every().drawn, 'ticks that draw a creature').toBeGreaterThan(intents(DRY).length / 10);
    expect(every().unlatched, 'ticks that draw a creature with no latched size').toEqual([]);
    expect(every().sized, 'ticks with a latched size').toBeGreaterThanOrEqual(every().drawn);
    expect(every().ranOn, 'ticks whose twin, restored a tick before, differed').toEqual([]);
  }, EVERY_TICK_TIMEOUT_MS);

  it('negative control: the snapshot carries what the getters and the fist’s frames read: restored with the refill count zeroed, a twin reads another ammoState on dry ticks and on no other; with the strike bit cleared, it draws another frame while the fist is in hand after a strike, and on no other tick; with a dead creature set alive, one kill fewer from the first kill on', () => {
    const { refill, strike, kill, dry, struck, dead } = edits();
    expect(refill.length, 'ticks the zeroed count read otherwise').toBeGreaterThan(REFILL_TICKS / 2);
    expect(refill.filter((t) => !dry.includes(t))).toEqual([]);
    expect(strike.length, 'ticks the cleared strike bit drew otherwise').toBeGreaterThan(0);
    expect(strike.filter((t) => !struck.includes(t))).toEqual([]);
    expect(kill).toEqual(dead);
  }, EVERY_TICK_TIMEOUT_MS);

  it('negative control: the snapshot carries immortal mode’s ledger, which Session.immortalHits and Session.wouldHealth read: restored with the ledger zeroed, a twin reads other hits and health on every tick the source has kept hits (from the lit-room gunner’s hit on tick 16 to the switch-off on 1060), and on no other', () => {
    const { ledger, held } = edits();
    expect([held[0], held.at(-1), held.length], 'the ticks with hits kept: the first, the last and their count').toEqual([16, 1059, 1044]);
    expect(ledger).toEqual(held);
  }, EVERY_TICK_TIMEOUT_MS);

  it('negative control: with its size list emptied, a restored twin latches other sizes on its next tick, at some tick', () => {
    expect(every().sizesMatter.length).toBeGreaterThan(0);
  }, EVERY_TICK_TIMEOUT_MS);

  it('negative control: with its render state emptied, a snapshot restores a different frame at some tick', () => {
    expect(every().matters.length).toBeGreaterThan(0);
  }, EVERY_TICK_TIMEOUT_MS);

  it('negative control: with its shot record emptied, a snapshot restores a different frame at each tick a trace or an impact is drawn', () => {
    expect(every().ringMatters.length).toBeGreaterThanOrEqual(RING_FRAMES['dry-run']!);
  }, EVERY_TICK_TIMEOUT_MS);

  it('negative control: with its hit record emptied, a snapshot restores without the frame border on every tick it showed and without the hit cues on every tick its frame drew one, and on no other', () => {
    expect(every().border.length).toBeGreaterThanOrEqual(BORDER_FRAMES['dry-run']!);
    expect(every().cues.length).toBeGreaterThanOrEqual(CUE_FRAMES['dry-run']!);
    expect(every().hitsMatter).toEqual([...new Set([...every().border, ...every().cues])].sort((a, b) => a - b));
  }, EVERY_TICK_TIMEOUT_MS);

  it(`snapshot at t, run to t + ${K}, restore, run again: every frame is the same (t every ${STRIDE} ticks, at each mark, the shell’s kill, the switch, the blows and the refill, and where the record matters)`, () => {
    const marks = [...readReplay(replayPath(DRY.name)).marks.map((m) => m.tick), 39, 341, 387, 388, 580, 600, 601, 974];
    const points = [...marks, ...every().ringMatters.flatMap((t) => [t - 1, t]).filter((_, i) => i % 7 === 0), ...Array.from({ length: Math.ceil(intents(DRY).length / STRIDE) }, (_, i) => i * STRIDE)];
    expect(rerun(DRY, points), 'first diverging tick after each restore').toEqual([]);
  }, EVERY_TICK_TIMEOUT_MS);
});
