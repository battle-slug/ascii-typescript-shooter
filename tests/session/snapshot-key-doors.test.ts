// The key-doors run's snapshots (tools/bots/key-doors.ts; origin R7, at the user's request: a locked door shows which
// key opens it), as tests/session/snapshot.test.ts checks the other replays' (a file of its own, as the dry run's, so
// vitest runs it beside that one): at every tick a twin restored from its snapshot draws the source's frame, the doors'
// cells among it (the three locked doors framed, the `?` door opening, then open to the end: a door, once opened, stays
// open), reads its hurtBorder and the page's getters, and, run on a tick, is in the source's state, byte for byte, the
// held key among the bytes. The door look is a pure function of the encoded sim and the pristine level
// (render/door-look.ts), so the snapshot carries nothing of its own for it. Its controls edit the snapshot's sim bytes:
// with the `?` door's travel dropped (its mover at rest, its cell shut, as the level loads it), the twin draws another
// frame on ticks that door is away from rest, and on no tick where it rests; with the held keys zeroed, it draws the
// source's frame on every tick, for a locked door looks the same whether its key is held or not. The records' controls
// as there; the run fires no shot, so the shot record's is not among them.

import { describe, expect, it } from 'vitest';
import { ROLE, TEXEL_BYTES } from '../../src/core/cells/buffer.ts';
import { Role } from '../../src/core/cells/roles.ts';
import { parseLevel } from '../../src/core/level/format.ts';
import { createSim } from '../../src/core/sim/state.ts';
import { readLevel } from '../../tools/lib/files.ts';
import { BORDER_FRAMES, everyTick, intents, KEYS, open } from './snapshot-twins.ts';

/** sim/state.ts encodeSim's layout, after the snapshot's 12-byte head (core/dev-formats.ts): the held keys at 53, a mover's travel, timer and phase at 60 + 24 k, then the grid's floorH and ceilH. */
const SIM_AT = 12;
const KEYS_AT = SIM_AT + 53;
const MOVERS_AT = SIM_AT + 60;
const MOVER_BYTES = 24;

const DOOR_ROLES: ReadonlySet<number> = new Set([Role.door, Role.switch, Role.lift, Role.keyDoor]);

interface KeyEdits {
  /** Ticks whose frame draws a door, switch or lift cell; and a key door's. */
  readonly doors: number[];
  readonly keyDoors: number[];
  /** Ticks the `?` door is away from rest. */
  readonly away: number[];
  /** Ticks whose twin, restored with the `?` door's travel dropped, drew another frame. */
  readonly dropped: number[];
  /** Ticks whose twin, restored with the held keys zeroed, drew another frame; and the ticks key 2 is held. */
  readonly keysZeroed: number[];
  readonly held: number[];
}

function keyEdits(): KeyEdits {
  const { s, intents: all, replay } = open(KEYS);
  const twin = open(KEYS).s;
  const lv = parseLevel(readLevel(KEYS.level));
  if (!lv.ok) throw new Error(lv.reason);
  const sim = createSim(lv.level, replay.header.seed);
  const g = sim.world.grid;
  const q = 28 * g.w + 41;
  const k = sim.world.moverOf[q]!;
  const floorAt = MOVERS_AT + MOVER_BYTES * sim.world.movers.length;
  const ceilAt = floorAt + 2 * g.w * g.h;
  const out: KeyEdits = { doors: [], keyDoors: [], away: [], dropped: [], keysZeroed: [], held: [] };
  for (let t = 0; t < all.length; t++) {
    s.step(all[t]!, { render: 'every' });
    const f = s.frame('golden');
    const cv = s.frame('cells');
    let door = false;
    let keyDoor = false;
    for (let o = 0; o < cv.gpu.length; o += TEXEL_BYTES) {
      if (DOOR_ROLES.has(cv.gpu[o + ROLE]!)) door = true;
      if (cv.gpu[o + ROLE] === Role.keyDoor) keyDoor = true;
    }
    if (door) out.doors.push(t + 1);
    if (keyDoor) out.keyDoors.push(t + 1);
    const snap = s.snapshot();
    const v = new DataView(snap.buffer, snap.byteOffset, snap.byteLength);
    const travel = v.getFloat64(MOVERS_AT + MOVER_BYTES * k, true);
    if (travel > 0) out.away.push(t + 1);
    if (snap[KEYS_AT] !== 0) out.held.push(t + 1);
    // The `?` door's travel dropped: at rest, its timer 0, its cell's ceiling at its floor (shut).
    const dropped = snap.slice();
    const dv = new DataView(dropped.buffer);
    dv.setFloat64(MOVERS_AT + MOVER_BYTES * k, 0, true);
    dv.setFloat64(MOVERS_AT + MOVER_BYTES * k + 8, 0, true);
    dv.setUint8(MOVERS_AT + MOVER_BYTES * k + 16, 0);
    dv.setInt16(ceilAt + 2 * q, dv.getInt16(floorAt + 2 * q, true), true);
    twin.restore(dropped);
    if (twin.frame('golden') !== f) out.dropped.push(t + 1);
    const zeroed = snap.slice();
    zeroed[KEYS_AT] = 0;
    twin.restore(zeroed);
    if (twin.frame('golden') !== f) out.keysZeroed.push(t + 1);
  }
  return out;
}

describe('key-doors: restore re-renders the uninterrupted frames, the doors among them, and the page’s getters, through the key, the refused use and the `?` door opening to stay open', () => {
  let cached: ReturnType<typeof everyTick> | undefined;
  const every = (): ReturnType<typeof everyTick> => (cached ??= everyTick(KEYS));
  let editsCached: KeyEdits | undefined;
  const edits = (): KeyEdits => (editsCached ??= keyEdits());

  it('at every tick, the snapshot restored into a twin session gives the same frame, hurtBorder, Session.kills, Session.ammoState, Session.immortalHits and Session.wouldHealth, with actors in view', () => {
    expect(every().withActors).toBeGreaterThan(intents(KEYS).length / 2);
    expect(every().differed, 'ticks whose restored frame or hurtBorder differed').toEqual([]);
    expect(every().getters, 'ticks whose restored kills, ammoState, immortalHits or wouldHealth differed').toEqual([]);
  }, 300_000);

  it('at every tick, the twin restored the tick before runs on to the source’s frame and state, byte for byte (the held key and the doors’ travel among them), its size list filled: every creature a frame draws has a latched size', () => {
    expect(every().drawn, 'ticks that draw a creature').toBeGreaterThan(intents(KEYS).length / 10);
    expect(every().unlatched, 'ticks that draw a creature with no latched size').toEqual([]);
    expect(every().sized, 'ticks with a latched size').toBeGreaterThanOrEqual(every().drawn);
    expect(every().ranOn, 'ticks whose twin, restored a tick before, differed').toEqual([]);
  }, 300_000);

  it('the restored frames draw the doors: a door cell on 933 ticks at the header’s layout, a key door’s on 739 (the spare columns included), and the `?` door away from rest from 944 to the end', () => {
    const { doors, keyDoors, away } = edits();
    // A key door's sign is drawn on 739 ticks: the `?` door's never comes back once it has opened (it came back on 77
    // ticks more, 816, when that door shut again after its wait).
    expect([doors.length, keyDoors.length]).toEqual([933, 739]);
    expect([away[0], away.at(-1), away.length]).toEqual([944, 1701, 758]);
  }, 300_000);

  it('negative control: the snapshot carries the `?` door’s state: restored with its travel dropped, a twin draws another frame on 460 of the 758 ticks that door is away from rest, and on no tick where it rests', () => {
    const { dropped, away } = edits();
    expect(dropped.filter((t) => !away.includes(t)), 'resting ticks that differed').toEqual([]);
    // Open to the end, its doorway is in view on more of them (81 of 181 when the door shut again after its wait).
    expect(dropped.length, 'ticks away from rest that differed').toBe(460);
  }, 300_000);

  it('the look holds no held key: restored with the held keys zeroed, a twin draws the source’s frame on every tick, key 2 held from 708 to 943, until the `?` door’s use takes it', () => {
    const { keysZeroed, held } = edits();
    // Opening a locked door uses up its key (origin R24, at the user's request): key 2 is held from its take to the
    // `?` door's use on 944 (it was held to the end, 994 ticks, when the use kept it).
    expect([held[0], held.at(-1), held.length]).toEqual([708, 943, 943 - 707]);
    expect(keysZeroed).toEqual([]);
  }, 300_000);

  it('negative control: with its size list emptied, a restored twin latches other sizes on its next tick, at some tick', () => {
    expect(every().sizesMatter.length).toBeGreaterThan(0);
  }, 300_000);

  it('negative control: with its render state emptied, a snapshot restores a different frame at some tick', () => {
    expect(every().matters.length).toBeGreaterThan(0);
  }, 300_000);

  it('negative control: with its hit record emptied, a snapshot restores without the frame border on every tick it showed (the hits it takes while immortal), and on no other; it hits no creature, so its frames draw no hit cue', () => {
    expect(every().border.length).toBeGreaterThanOrEqual(BORDER_FRAMES['dry-run']! / 2);
    expect(every().cues).toEqual([]);
    expect(every().hitsMatter).toEqual(every().border);
  }, 300_000);
});
